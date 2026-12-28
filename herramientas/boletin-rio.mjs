// Lee el «Boletín de Pronóstico Hidrológico Diario, Río Paraguay» de la DMH:
// un PDF con el nivel previsto a 7 días en 9 puertos. Lo usa rio-dmh.mjs.
//
// La primera página trae una tabla de texto. Cada fila, en este orden:
//   puerto, nivel actual, previsto a 7 días, rango (mínimo, máximo), cambio,
//   máximo previsto, fecha del máximo (dd/mm), categoría
// Una fila entra sólo si sus números cierran entre sí. Si el formato cambia,
// no sale ningún pronóstico: nunca se completa ni se estima un valor.
import zlib from "node:zlib";

const API = "https://www.meteorologia.gov.py/wp-json/wp/v2/media?search=Boletin_Pronostico&per_page=20&_fields=date,source_url";
const ARCHIVO = /^https:\/\/www\.meteorologia\.gov\.py\/wp-content\/uploads\/\d{4}\/\d{2}\/Boletin_Pronostico_RioParaguay_(\d{4})(\d{2})(\d{2})[-\w]*\.pdf$/;
const PUERTOS = { "bahia negra": "bahia-negra", "fuerte olimpo": "fuerte-olimpo", vallemi: "vallemi", concepcion: "concepcion", "puerto rosario": "rosario", rosario: "rosario", asuncion: "asuncion", villeta: "villeta", alberdi: "alberdi", pilar: "pilar" };
const MB = 1024 * 1024;

const norm = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const num = (s) => { const t = String(s).replace(/\u2212/g, "-").trim(); return /^[+-]?\d{1,2}\.\d{2}$/.test(t) ? parseFloat(t) : NaN; };
const mas = (iso, dias) => new Date(Date.parse(iso + "T12:00:00Z") + dias * 864e5).toISOString().slice(0, 10);

/** Textos de cada bloque del PDF que tenga texto, en el orden en que se dibujan. */
function textos(pdf) {
  const s = pdf.toString("latin1"), bloques = [];
  for (const m of s.matchAll(/stream\r?\n/g)) {
    const ini = m.index + m[0].length, fin = s.indexOf("endstream", ini);
    if (s.slice(m.index - 3, m.index) === "end" || fin < 0) continue;
    let t;
    try { t = zlib.inflateSync(pdf.subarray(ini, fin), { maxOutputLength: 20 * MB }).toString("latin1"); } catch (e) { continue; }
    const partes = [...t.matchAll(/\[((?:\s*(?:\((?:\\.|[^\\()])*\)|[-+.\d]+))*)\s*\]\s*TJ/g)]
      .map((x) => [...x[1].matchAll(/\(((?:\\.|[^\\()])*)\)/g)].map((y) => y[1].replace(/\\([\\()])/g, "$1")).join("").trim()).filter(Boolean);
    if (partes.length) bloques.push(partes);
  }
  return bloques;
}

export function leerBoletin(pdf) {
  for (const t of textos(pdf)) {
    const em = t.join(" ").match(/Emisi\S*n\s+(\d{2})\/(\d{2})\/(\d{4})/);
    if (!em) continue;
    const emitido = `${em[3]}-${em[2]}-${em[1]}`, hasta = mas(emitido, 7), estaciones = {};
    for (let i = 0; i + 8 < t.length; i++) {
      const id = PUERTOS[norm(t[i])];
      if (!id || estaciones[id]) continue;
      const [nivel, previsto, min, max, cambio, tope] = t.slice(i + 1, i + 7).map(num), f = t[i + 7].match(/^(\d{2})\/(\d{2})$/);
      if (![nivel, previsto, min, max, cambio, tope].every(Number.isFinite) || !f) continue;
      const dia = [0, 1, 2, 3, 4, 5, 6, 7].map((d) => mas(emitido, d)).find((d) => d.slice(5) === `${f[2]}-${f[1]}`);
      const cierra = dia && nivel > 0 && tope < 20 && min <= previsto && previsto <= max && Math.abs(previsto - nivel - cambio) < 0.025 && tope >= Math.max(nivel, previsto) - 0.025;
      if (cierra) estaciones[id] = { nivel, previsto, min, max, tope, topeFecha: dia };
      else console.error("Boletín: la fila de", t[i], "no cierra y se descarta");
    }
    if (Object.keys(estaciones).length) return { emitido, hasta, estaciones };
  }
  throw new Error("el PDF no trae la tabla esperada");
}

/** Baja y lee el boletín más nuevo. */
export async function boletin(headers) {
  const pedir = async (u) => {
    for (let k = 0; ; k++) {
      try {
        const r = await fetch(u, { headers, signal: AbortSignal.timeout(30000) });
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r;
      } catch (e) { if (k === 2) throw e; await new Promise((ok) => setTimeout(ok, 3000)); } // la DMH a veces da 502
    }
  };
  const lista = (await (await pedir(API)).json()).map((x) => ({ url: x.source_url, subido: x.date, m: String(x.source_url).match(ARCHIVO) })).filter((x) => x.m)
    .sort((a, b) => b.m.slice(1, 4).join("").localeCompare(a.m.slice(1, 4).join("")) || String(b.subido).localeCompare(String(a.subido)));
  if (!lista.length) throw new Error("no hay boletines publicados");
  const pdf = Buffer.from(await (await pedir(lista[0].url)).arrayBuffer());
  if (pdf.length > 15 * MB) throw new Error("PDF demasiado grande");
  return { ...leerBoletin(pdf), url: lista[0].url };
}

/**
 * Control cruzado: el mismo nivel, leído de dos publicaciones de la DMH (la tabla
 * diaria y el boletín), y la categoría publicada contra los umbrales.
 * Sólo compara datos del mismo día. Devuelve qué se revisó y qué no coincide.
 */
export function controlar(estaciones, bol, porUmbral) {
  const dif = []; let comparados = 0, categorias = 0;
  for (const e of estaciones) {
    const b = bol && bol.emitido === e.fecha && bol.estaciones[e.id];
    if (b) { comparados++; if (Math.abs(b.nivel - e.nivel) > 0.025) dif.push({ id: e.id, tipo: "nivel", tabla: e.nivel, boletin: b.nivel }); }
    if (e.categoriaOficial && e.umbrales) {
      categorias++;
      // Entre P90 y P99 la DMH usa «advertencia» o «crítico»: el límite no se publica en texto.
      const calc = porUmbral(e.umbrales, e.nivel), ofi = e.categoria === "critico" ? "advertencia" : e.categoria;
      if (calc !== ofi) dif.push({ id: e.id, tipo: "categoria", publicada: e.categoria, calculada: calc });
    }
  }
  return { fecha: bol ? bol.emitido : null, comparados, categorias, diferencias: dif };
}
