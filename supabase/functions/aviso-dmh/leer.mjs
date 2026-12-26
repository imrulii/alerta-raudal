// Interpreta la página de avisos de la DMH. Lo usan la función de Supabase
// (cada 10 min) y herramientas/aviso-dmh.mjs (GitHub Actions, de respaldo).
export const URL_AVISOS = "https://www.meteorologia.gov.py/avisos/";

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s) => s
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
const clean = (html) => decode(String(html || "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

export function leerAviso(html) {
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
