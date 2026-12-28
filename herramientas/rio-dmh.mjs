// Lee los niveles de los ríos (Paraguay, Paraná, Pilcomayo y Tebicuary) publicados por la DMH y los guarda como JSON.
// Lo corre GitHub Actions junto con aviso-dmh.mjs (la DMH no permite que otra
// web lea estas páginas desde el navegador).
//
// Uso: node herramientas/rio-dmh.mjs <salida.json> [url-de-la-copia-publicada]
//
// Fuentes:
//  - https://www.meteorologia.gov.py/nivel-rio/indexconvencional.php
//    (tabla: nivel del día, variación, mínimo y máximo histórico por estación)
//  - .../vermas_convencional.php?code=… (últimos 15 días, en php_vars)
//  - Publicaciones «NIVELES DEL RÍO PARAGUAY» (categoría oficial por estación)
//  - Boletín de pronóstico en PDF (boletin-rio.mjs): nivel previsto a 7 días, y
//    segunda lectura del nivel para controlar la tabla
// Si la DMH no responde, se conserva la última copia publicada, marcada con
// "copia": true. Nunca se inventa ni se estima un nivel.
import fs from "node:fs";
import path from "node:path";
import { boletin, controlar } from "./boletin-rio.mjs";

const BASE = "https://www.meteorologia.gov.py/";
const [, , out = "rio.json", previa] = process.argv;
const UA = { "User-Agent": "raudales-alerta-py (GitHub Actions; lee datos publicos)" };

// Coordenadas: OpenStreetMap (Nominatim, 26/12/2026), de la localidad, no de la regla.
// Umbrales: percentiles que publica la Subdirección de Hidrología de la DMH
// (gráfico del 28/12/2026): vigilancia ≥ P85, advertencia ≥ P90, desastre ≥ P99.
// «Crítico» queda entre P90 y P99; su límite exacto (P95) no se publica en texto.
const EST = {
  2000086033: { id: "bahia-negra", nombre: "Bahía Negra", lat: -20.23087, lng: -58.16907, u: [4.71, 4.95, 6.37] },
  2000086010: { id: "fuerte-olimpo", nombre: "Fuerte Olimpo", lat: -21.03854, lng: -57.87481, u: [6.20, 6.68, 8.70] },
  2000086009: { id: "isla-margarita", nombre: "Isla Margarita", lat: -21.68880, lng: -57.88839, u: [5.62, 6.11, 7.35] },
  2000086088: { id: "vallemi", nombre: "Vallemí", lat: -22.15653, lng: -57.95166, u: [4.83, 5.21, 7.26] },
  2000086134: { id: "concepcion", nombre: "Concepción", lat: -23.40682, lng: -57.44278, u: [4.82, 5.22, 7.18] },
  2000086184: { id: "antequera", nombre: "Puerto Antequera", lat: -24.08570, lng: -57.20026, u: null },
  2000086183: { id: "rosario", nombre: "Rosario", lat: -24.44316, lng: -57.14250, u: [4.70, 5.12, 6.94] },
  2000086218: { id: "asuncion", nombre: "Asunción", lat: -25.27402, lng: -57.64570, u: [4.88, 5.37, 7.34] },
  2000086219: { id: "ita-enramada", nombre: "Itá Enramada", lat: -25.35392, lng: -57.63943, u: null },
  2000086211: { id: "villeta", nombre: "Villeta", lat: -25.50452, lng: -57.56938, u: [4.87, 5.44, 7.33] },
  2000086254: { id: "alberdi", nombre: "Alberdi", lat: -26.18541, lng: -58.14249, u: [6.52, 7.05, 9.26] },
  2000086255: { id: "pilar", nombre: "Pilar", lat: -26.85826, lng: -58.30343, u: [5.82, 6.25, 8.25] },
  2000086252: { id: "humaita", nombre: "Humaitá", lat: -27.06931, lng: -58.50747, u: null },
  // Los demás ríos (26/12/2026). La DMH no publica en texto sus umbrales ni su
  // categoría: van sin categoría. Coordenadas de la localidad en OpenStreetMap.
  2000086210: { id: "salto-guaira", nombre: "Salto del Guairá", rio: "Paraná", lat: -24.06166, lng: -54.30564, u: null },
  2000086248: { id: "ciudad-del-este", nombre: "Ciudad del Este", rio: "Paraná", lat: -25.51690, lng: -54.61686, u: null },
  2000086209: { id: "puerto-tigre", nombre: "Puerto Tigre", rio: "Paraná", lat: -26.82096, lng: -55.07447, u: null },
  2000086297: { id: "encarnacion", nombre: "Encarnación", rio: "Paraná", lat: -27.33761, lng: -55.86695, u: null },
  2000086295: { id: "san-cosme", nombre: "San Cosme y Damián", rio: "Paraná", lat: -27.31595, lng: -56.33127, u: null },
  2000086261: { id: "ayolas", nombre: "Ayolas", rio: "Paraná", lat: -27.38987, lng: -56.84472, u: null },
  2000086264: { id: "coratei", nombre: "Corateí", rio: "Paraná", lat: -27.41863, lng: -56.96475, u: null },
  2000086263: { id: "panchito-lopez", nombre: "Panchito López", rio: "Paraná", lat: -27.38761, lng: -57.28709, u: null },
  2000086253: { id: "cerrito", nombre: "Cerrito", rio: "Paraná", lat: -27.33937, lng: -57.63977, u: null },
  2000086288: { id: "ita-cora", nombre: "Itá Corá", rio: "Paraná", lat: -27.23425, lng: -58.21309, u: null },
  2000086258: { id: "paso-de-patria", nombre: "Paso de Patria", rio: "Paraná", lat: -27.24275, lng: -58.54170, u: null },
  2000086067: { id: "pozo-hondo", nombre: "Pozo Hondo", rio: "Pilcomayo", lat: -22.37083, lng: -62.51630, u: null },
  2000086262: { id: "villa-florida", nombre: "Villa Florida", rio: "Tebicuary", lat: -26.40843, lng: -57.12521, u: null },
};

const get = async (u) => {
  const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(25000) });
  if (!r.ok) throw new Error("HTTP " + r.status + " " + u);
  return r.text();
};
const iso = (d) => { const m = String(d).match(/(\d{2})-(\d{2})-(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };
const num = (s) => { const n = parseFloat(String(s).replace(",", ".")); return Number.isFinite(n) ? n : null; };
const norm = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const text = (h) => h.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&#8211;/g, "–").replace(/\s+/g, " ").trim();

function tabla(html) {
  const filas = [];
  for (const m of html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
    const code = (m[1].match(/code=(\d+)/) || [])[1];
    const c = [...m[1].matchAll(/<span>([\s\S]*?)<\/span>/g)].map((x) => text(x[1]).replace(/--&gt;/g, "-->"));
    if (!code || !EST[code] || c.length < 6) continue;
    const ext = (s) => { const [v, d] = s.split("-->"); return { m: num(v), fecha: iso(d || "") }; };
    filas.push({ code, fecha: iso(c[1]), nivel: num(c[2]), cambioCm: num(c[3]), min: ext(c[4]), max: ext(c[5]) });
  }
  return filas;
}

/** Categoría oficial: la publicación con la «Actualización» más nueva. */
async function categorias() {
  const posts = JSON.parse(await get(BASE + "wp-json/wp/v2/posts?per_page=10&_fields=link,title,content"));
  let best = null;
  for (const p of posts) {
    const t = text(p.content.rendered) + " ", titulo = text(p.title.rendered);
    if (!/niveles del r[ií]o paraguay/i.test(titulo)) continue;
    const f = (titulo + " " + t).match(/(\d{2})\/(\d{2})\/(\d{4})/);
    if (!f) continue;
    const fecha = `${f[3]}-${f[2]}-${f[1]}`;
    if (best && best.fecha >= fecha) continue;
    const cat = {};
    const re = /(?:Nivel\s+(?:de\s+)?|⚠️\s*|🔴\s*)(normal|vigilancia|advertencia|cr[ií]tico|desastre)\s*:\s*/gi;
    const marks = [...t.matchAll(re)];
    marks.forEach((m, i) => {
      const trozo = norm(t.slice(m.index + m[0].length, i + 1 < marks.length ? marks[i + 1].index : t.indexOf("Se mantiene") > 0 ? t.indexOf("Se mantiene") : undefined));
      for (const e of Object.values(EST)) if (trozo.includes(norm(e.nombre))) cat[e.id] = norm(m[1]);
    });
    if (Object.keys(cat).length) best = { fecha, cat, url: p.link };
  }
  return best;
}

function porUmbral(u, n) {
  if (!u || n === null) return null;
  return n >= u[2] ? "desastre" : n >= u[1] ? "advertencia" : n >= u[0] ? "vigilancia" : "normal";
}

let data;
try {
  // Las reglas sin leer hace más de 15 días quedan afuera.
  const filas = tabla(await get(BASE + "nivel-rio/indexconvencional.php")).filter((f) => f.nivel !== null && f.fecha && Date.now() - Date.parse(f.fecha) < 15 * 864e5);
  if (!filas.some((f) => EST[f.code].id === "asuncion")) throw new Error("la tabla no trae Asunción");
  let ofi = null;
  try { ofi = await categorias(); } catch (e) { console.error("Categorías oficiales no leídas:", e.message); }
  let bol = null;
  try { bol = await boletin(UA); } catch (e) { console.error("Boletín de pronóstico no leído:", e.message); }
  const estaciones = await Promise.all(filas.map(async (f) => {
    const e = EST[f.code];
    let serie = [];
    try {
      const h = await get(BASE + "nivel-rio/vermas_convencional.php?code=" + f.code);
      const v = JSON.parse(h.match(/var php_vars = (\{.*?\});/)[1]);
      serie = v.categories.map((d, i) => [iso(d), num(v.data[i])]).filter((x) => x[0] && x[1] !== null);
    } catch (err) { console.error("Serie no leída:", e.nombre, err.message); }
    const oficial = ofi && ofi.fecha === f.fecha ? ofi.cat[e.id] : null;
    return { id: e.id, nombre: e.nombre, rio: e.rio || "Paraguay", lat: e.lat, lng: e.lng, fecha: f.fecha, nivel: f.nivel, cambioCm: f.cambioCm,
      min: f.min, max: f.max, umbrales: e.u, categoria: oficial || porUmbral(e.u, f.nivel), categoriaOficial: !!oficial, serie };
  }));
  // Río por río, aguas abajo: el Paraguay corre de norte a sur y el Paraná, de este a oeste.
  const RIOS = ["Paraguay", "Paraná", "Tebicuary", "Pilcomayo"];
  estaciones.sort((a, b) => RIOS.indexOf(a.rio) - RIOS.indexOf(b.rio) || (a.rio === "Paraná" ? b.lng - a.lng : b.lat - a.lat));
  const control = controlar(estaciones, bol, porUmbral);
  // «::warning::» deja el aviso a la vista en la página de GitHub Actions.
  for (const d of control.diferencias) console.log("::warning::Dato de la DMH que no coincide: " + JSON.stringify(d));
  data = { ok: true, estaciones, publicacion: ofi && ofi.url, pronostico: bol, control };
} catch (e) {
  console.error("Río no leído:", e.message);
  data = { ok: false, error: String(e.message) };
  if (previa) {
    try {
      const p = JSON.parse(await get(previa));
      if (p.ok) data = { ...p, copia: true };
    } catch (e2) { console.error("Tampoco hay copia publicada:", e2.message); }
  }
}
data.fuente = BASE + "nivel-rio/indexconvencional.php";
if (!data.copia) data.leido = new Date().toISOString();
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
fs.writeFileSync(out, JSON.stringify(data));
console.log(data.ok ? data.estaciones.map((e) => `${e.nombre}: ${e.nivel} m (${e.cambioCm} cm) ${e.categoria}${e.categoriaOficial ? "" : " *"} · ${e.serie.length} días`).join("\n") : data);
if (data.pronostico) console.log("Pronóstico emitido", data.pronostico.emitido, JSON.stringify(data.pronostico.estaciones));
if (data.control) console.log("Control:", JSON.stringify(data.control));
