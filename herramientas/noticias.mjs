// Junta los titulares recientes sobre inundaciones y raudales, y los asigna a
// una ciudad cuando el titular la nombra. Lo corre GitHub Actions.
//
// Uso: node herramientas/noticias.mjs <salida.json> [url-de-la-copia-publicada]
//
// Sólo guarda título, medio, fecha y enlace: la nota se lee en el sitio del
// medio. Es una búsqueda automática por palabras: nadie la verificó, y la app
// lo aclara. No cambia el estado de ninguna calle ni zona.
import fs from "node:fs";
import path from "node:path";

const [, , out = "noticias.json", previa] = process.argv;
const DIAS = 5, MAX = 120;
const UA = { "User-Agent": "raudales-alerta-py (GitHub Actions; lee titulares publicos)" };
const FUENTES = [
  ["ABC Color", "abc.com.py", "https://www.abc.com.py/arc/outboundfeeds/rss/nacionales/?outputType=xml"],
  ["La Nación", "lanacion.com.py", "https://www.lanacion.com.py/arc/outboundfeeds/rss/?outputType=xml"],
  ["ADN Digital", "adndigital.com.py", "https://www.adndigital.com.py/feed/"],
  ["Municipalidad de Asunción", "asuncion.gov.py", "https://www.asuncion.gov.py/feed"],
  ["MOPC", "mopc.gov.py", "https://www.mopc.gov.py/feed/"],
];
const TEMA = /inundaci|inundad|inundar|crecida|desbord|raudal|anegad|riada|r[ií]o (paraguay|paran[aá]|pilcomayo|tebicuary)|damnificad|evacua|arroyo/i;
const FUERA = /\/(policiales|mundo|deportes|espectaculos|negocios|lnpop|estilo-de-vida|gramo|foco|revista)[^/]*\//i;

const norm = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’']/g, "").toLowerCase();
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ntilde: "ñ", aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", laquo: "«", raquo: "»" };
const limpio = (s) => String(s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, " ")
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m).replace(/\s+/g, " ").trim();

// Lugares que se buscan en el titular. Los nombres que también son apellidos,
// calles o palabras comunes se dejan afuera para no asignar mal una noticia.
const AMBIGUOS = new Set(["union", "lima", "santiago", "toledo", "san miguel", "san pablo", "san antonio", "san carlos", "san francisco", "san roque", "loreto", "maciel", "belen", "borja", "altos", "yegros", "la patria", "buena vista", "bella vista", "boqueron", "santa elena", "general artigas", "primero de marzo", "25 de diciembre", "tres de febrero", "nueva esperanza", "nueva asuncion", "cerrito", "laureles", "simon bolivar", "carlos antonio lopez", "san agustin", "santa rosa de lima", "asuncion", "concepcion"]);
const { ciudades } = JSON.parse(fs.readFileSync(new URL("../datos/ciudades.json", import.meta.url)));
const crecida = JSON.parse(fs.readFileSync(new URL("../datos/crecida.json", import.meta.url)));
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const LUGARES = [
  ...crecida.lugares.filter((l) => l.zona === "Asunción").map((l) => [l.nombre.replace(/\s*\(.*\)/, ""), "Asunción"]),
  ["Tacumbú", "Asunción"], ["Costanera", "Asunción"],
  ...ciudades.filter((c) => !AMBIGUOS.has(norm(c.nombre))).map((c) => [c.nombre, c.nombre]),
  ["Asunción", "Asunción"], ["Concepción", "Concepción"],
].map(([busca, ciudad]) => [new RegExp(`(^|[^a-zñ])${esc(norm(busca))}([^a-zñ]|$)`), ciudad]);
const lugar = (t) => { const n = norm(t); const h = LUGARES.find(([re]) => re.test(n)); return h ? h[1] : null; };

async function leer([medio, host, url]) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const xml = await r.text(), items = [];
  for (const [, it] of xml.matchAll(/<item[^>]*>([\s\S]*?)<\/item>/g)) {
    const campo = (k) => limpio((it.match(new RegExp(`<${k}[^>]*>([\\s\\S]*?)</${k}>`)) || [])[1]);
    const titulo = campo("title"), t = Date.parse(campo("pubDate"));
    let u; try { u = new URL(campo("link").replace(/^http:/, "https:")); } catch { continue; }
    if (u.protocol !== "https:" || !(u.hostname === host || u.hostname.endsWith("." + host))) continue;
    if (!titulo || !Number.isFinite(t) || t > Date.now() + 36e5 || Date.now() - t > DIAS * 864e5) continue;
    if (!TEMA.test(titulo) || FUERA.test(u.pathname)) continue;
    items.push({ titulo: titulo.slice(0, 220), medio, fecha: new Date(t).toISOString(), url: u.origin + u.pathname, ciudad: lugar(titulo) || (host === "asuncion.gov.py" ? "Asunción" : null) });
  }
  return items;
}

const leidas = await Promise.allSettled(FUENTES.map(leer));
const fallas = FUENTES.filter((_, i) => leidas[i].status === "rejected").map((f) => f[0]);
leidas.forEach((r, i) => r.status === "rejected" && console.error("No leído:", FUENTES[i][0], r.reason.message));
let items = leidas.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
// Los canales sólo traen lo último: se suma lo que ya estaba publicado y sigue dentro del plazo.
if (previa) {
  try {
    const p = await (await fetch(previa, { headers: UA, signal: AbortSignal.timeout(20000) })).json();
    items.push(...(p.items || []).filter((x) => Date.now() - Date.parse(x.fecha) <= DIAS * 864e5));
  } catch (e) { console.error("Sin copia anterior:", e.message); }
}
const vistos = new Set();
items = items.sort((a, b) => (a.fecha < b.fecha ? 1 : -1)).filter((x) => { const k = [x.url, norm(x.titulo)]; if (k.some((v) => vistos.has(v))) return false; k.forEach((v) => vistos.add(v)); return true; }).slice(0, MAX);

const ok = fallas.length < FUENTES.length || items.length > 0;
const data = { ok, dias: DIAS, medios: FUENTES.map((f) => f[0]), fallas, items, leido: new Date().toISOString() };
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
fs.writeFileSync(out, JSON.stringify(data));
console.log(`${items.length} titulares` + (fallas.length ? `, sin respuesta: ${fallas.join(", ")}` : "") + "\n" + items.map((x) => `${x.fecha.slice(5, 16)} [${x.ciudad || "-"}] ${x.medio}: ${x.titulo}`).join("\n"));
