// Lee el «Aviso meteorológico» vigente de la DMH y lo guarda como JSON.
// Lo corre GitHub Actions cada ~30 min (.github/workflows/publicar.yml) y el
// JSON se publica junto a la app en GitHub Pages (mismo origen, sin CORS).
// Es el respaldo: la lectura rápida (cada 10 min) la hace la función de
// Supabase supabase/functions/aviso-dmh, con el mismo intérprete.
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
import { leerAviso, URL_AVISOS } from "../supabase/functions/aviso-dmh/leer.mjs";

const out = process.argv[2] || "aviso.json";

let data;
try {
  const res = await fetch(URL_AVISOS, { headers: { "User-Agent": "raudales-alerta-py (GitHub Actions; lee el aviso publico 1 vez cada 30 min)" }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error("HTTP " + res.status);
  data = leerAviso(await res.text());
} catch (e) {
  data = { ok: false, error: String(e.message || e) };
}
data.fuente = URL_AVISOS;
data.leido = new Date().toISOString();

fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
fs.writeFileSync(out, JSON.stringify(data, null, 2));
console.log(JSON.stringify(data, null, 2));
if (!data.ok) console.error("Aviso DMH no leído:", data.error);
