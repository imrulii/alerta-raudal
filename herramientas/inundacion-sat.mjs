// Mide, con el satélite, cuánta agua desbordada hay cerca de cada ciudad y
// guarda el resultado como JSON. Lo corre GitHub Actions con cada publicación.
//
// Uso: node herramientas/inundacion-sat.mjs <salida.json> [url-de-la-copia-publicada]
//
// Fuente: NASA GIBS, VIIRS_Combined_Flood_3-Day (~250 m por píxel). La misma
// capa violeta del mapa: rojo = inundación fuera de lo común, amarillo = zona
// que suele inundarse (NO se cuenta), gris = nubes. Se prueba la fecha más
// nueva y, donde hay nubes, dos anteriores.
// Límites: no ve bajo las nubes, no distingue calles y puede confundir
// arrozales con agua desbordada. Por eso la app dice «agua cerca», nunca
// «ciudad inundada».
import fs from "node:fs";
import path from "node:path";
import { leerPng } from "./png.mjs";

const [, , out = "inundacion.json", previa] = process.argv;
const RADIO_KM = 3, MIN_KM2 = 0.5, MAX_NUBES = 60, Z = 9;
const UA = { "User-Agent": "raudales-alerta-py (GitHub Actions; lee datos publicos)" };
const ciudades = JSON.parse(fs.readFileSync(new URL("../datos/ciudades.json", import.meta.url))).ciudades;
const fechas = [1, 4, 7].map((k) => new Date(Date.now() - k * 864e5).toISOString().slice(0, 10));

const N = 256 * 2 ** Z;
const px = (lat, lng) => { const s = Math.sin((lat * Math.PI) / 180); return [((lng + 180) / 360) * N, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * N]; };
const kmPx = (lat) => (40075.017 * Math.cos((lat * Math.PI) / 180)) / N;

async function mosaico(f, x, y) {
  const u = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Combined_Flood_3-Day/default/${f}/GoogleMapsCompatible_Level9/${Z}/${y}/${x}.png`;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(20000) });
      if (r.ok) return leerPng(Buffer.from(await r.arrayBuffer()));
      if (r.status === 404) return null;
    } catch (e) { if (i === 2) console.error("Mosaico no leído:", f, x, y, e.message); }
    await new Promise((s) => setTimeout(s, 800 * (i + 1)));
  }
  return null;
}

let data;
try {
  const claves = new Set();
  for (const c of ciudades) {
    const [X, Y] = px(c.lat, c.lng), R = RADIO_KM / kmPx(c.lat);
    for (const x of [X - R, X + R]) for (const y of [Y - R, Y + R]) for (const f of fechas) claves.add([f, Math.floor(x / 256), Math.floor(y / 256)].join());
  }
  const cola = [...claves], M = new Map();
  await Promise.all(Array.from({ length: 12 }, async () => { for (let k; (k = cola.pop());) { const [f, x, y] = k.split(","); M.set(k, await mosaico(f, +x, +y)); } }));
  const leidos = [...M.values()].filter(Boolean).length;
  if (leidos < M.size * 0.6) throw new Error(`sólo se leyeron ${leidos} de ${M.size} mosaicos`);

  const res = ciudades.map((c) => {
    const [X, Y] = px(c.lat, c.lng), k = kmPx(c.lat), R = RADIO_KM / k;
    let agua = 0, ciego = 0, total = 0, fecha = null;
    for (let y = Math.floor(Y - R); y <= Y + R; y++) for (let x = Math.floor(X - R); x <= X + R; x++) {
      if (Math.hypot(x + 0.5 - X, y + 0.5 - Y) > R) continue;
      total++; let visto = false;
      for (const f of fechas) {
        const im = M.get([f, x >> 8, y >> 8].join()); if (!im) continue;
        const i = ((y & 255) * 256 + (x & 255)) * 4, p = im.data;
        if (p[i + 3] && p[i] === 175 && p[i + 1] === 175) continue; // nubes
        visto = true;
        if (p[i + 3] && p[i] >= 240 && p[i + 1] <= 200) { agua++; if (!fecha || f > fecha) fecha = f; }
        break;
      }
      if (!visto) ciego++;
    }
    return { ...c, km2: +(agua * k * k).toFixed(1), nubes: Math.round((ciego / total) * 100), fecha };
  });
  data = { ok: true, radioKm: RADIO_KM, fechas, revisadas: res.length,
    conAgua: res.filter((r) => r.km2 >= MIN_KM2).sort((a, b) => b.km2 - a.km2),
    sinVer: res.filter((r) => r.km2 < MIN_KM2 && r.nubes >= MAX_NUBES).map((r) => r.nombre) };
} catch (e) {
  console.error("Satélite no leído:", e.message);
  data = { ok: false, error: String(e.message) };
  if (previa) {
    try {
      const p = await (await fetch(previa, { headers: UA, signal: AbortSignal.timeout(20000) })).json();
      if (p.ok) data = { ...p, copia: true };
    } catch (e2) { console.error("Tampoco hay copia publicada:", e2.message); }
  }
}
data.fuente = "https://earthdata.nasa.gov/";
if (!data.copia) data.leido = new Date().toISOString();
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
fs.writeFileSync(out, JSON.stringify(data));
console.log(data.ok ? `${data.revisadas} ciudades, ${data.conAgua.length} con agua cerca, ${data.sinVer.length} tapadas por nubes\n` + data.conAgua.map((c) => `${c.nombre} (${c.depto || "?"}): ${c.km2} km², ${c.nubes}% nubes, ${c.fecha}`).join("\n") : data);
