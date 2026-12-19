// Lee el «Aviso meteorológico» vigente de la DMH y lo guarda como JSON.
// Lo corre GitHub Actions cada ~30 min (.github/workflows/publicar.yml) y el
// JSON se publica junto a la app en GitHub Pages (mismo origen, sin CORS).
//
// Uso: node herramientas/aviso-dmh.mjs <salida.json>
//
// La página https://www.meteorologia.gov.py/avisos/ es HTML generado por el
// servidor (no está en su API). Estructura vista el 19/12/2026:
//   <h3>Fenómeno esperado: …</h3>
//   <div class="row"> … <img src="…satélite…">
//     <p><strong>Fecha:</strong> 19/12/2026</p>
//     <p><strong>Hora de emisión:</strong> 14:20:55 H.O.P.</p>
//     <p> descripción </p>
//     <p><strong>Zona de cobertura:</strong> …</p>
//     <p><strong>Departamentos afectados:</strong> …</p>
// Si cambian el sitio, el JSON sale con "ok": false y la app vuelve a
// mostrar sólo el botón al sitio oficial. Nunca se inventa un aviso.
import fs from "node:fs";
import path from "node:path";

const URL_AVISOS = "https://www.meteorologia.gov.py/avisos/";
const out = process.argv[2] || "aviso.json";

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s) => s
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
const clean = (html) => decode(String(html || "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

function parse(html) {
  // Sólo el contenido del artículo, sin comentarios HTML (tienen una copia vieja).
  const start = html.indexOf('<div class="entry-content">');
  if (start < 0) throw new Error("no se encontró entry-content");
  const end = html.indexOf("<!-- entry-content end -->", start);
  const body = html.slice(start, end > 0 ? end : start + 20000).replace(/<!--[\s\S]*?-->/g, "");

  const h3 = body.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i);
  const titulo = h3 ? clean(h3[1]) : "";
  const fenomeno = titulo.replace(/^Fen[oó]meno esperado:\s*/i, "");
  const campo = (label) => {
    const m = body.match(new RegExp(`<p>\\s*<strong>\\s*${label}\\s*:?\\s*</strong>([\\s\\S]*?)</p>`, "i"));
    return m ? clean(m[1]).replace(/^:\s*/, "") : "";
  };
  const fecha = campo("Fecha");
  const hora = campo("Hora de emisi[oó]n");
  const zona = campo("Zona de cobertura");
  const departamentos = campo("Departamentos afectados");
  // Párrafo sin <strong>: la descripción.
  const descripcion = [...body.matchAll(/<p>([\s\S]*?)<\/p>/gi)]
    .map((m) => m[1]).filter((p) => !/<strong>/i.test(p)).map(clean).filter(Boolean).join(" ");
  const img = body.match(/<img[^>]+src="(https:\/\/www\.meteorologia\.gov\.py\/[^"]+\.(?:png|jpe?g|gif))"/i);

  const vigente = /fen[oó]meno esperado/i.test(titulo) && !!fecha;
  // Emisión → ISO con la hora de Paraguay (UTC-3 todo el año desde 2024).
  let emitido = null;
  const f = fecha.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/), h = hora.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (f) emitido = `${f[3]}-${f[2].padStart(2, "0")}-${f[1].padStart(2, "0")}T${h ? h[1].padStart(2, "0") + ":" + h[2] + ":" + (h[3] || "00") : "00:00:00"}-03:00`;

  return {
    ok: true,
    vigente,
    titulo: vigente ? fenomeno : titulo,
    fecha, hora, emitido,
    descripcion: vigente ? descripcion : "",
    zona, departamentos,
    afectaGranAsuncion: /central|asunci[oó]n/i.test(departamentos + " " + zona),
    imagen: img ? img[1] : null,
  };
}

let data;
try {
  const res = await fetch(URL_AVISOS, { headers: { "User-Agent": "raudales-alerta-py (GitHub Actions; lee el aviso publico 1 vez cada 30 min)" }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error("HTTP " + res.status);
  data = parse(await res.text());
} catch (e) {
  data = { ok: false, error: String(e.message || e) };
}
data.fuente = URL_AVISOS;
data.leido = new Date().toISOString();

fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
fs.writeFileSync(out, JSON.stringify(data, null, 2));
console.log(JSON.stringify(data, null, 2));
if (!data.ok) console.error("Aviso DMH no leído:", data.error);
