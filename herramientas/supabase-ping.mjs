// Consulta liviana a Supabase para que el proyecto gratuito no se pause
// (Supabase pausa los proyectos gratis tras 7 días sin actividad).
// Lo corre GitHub Actions cada ~30 min. Usa la URL y la clave PÚBLICA que
// ya están en index.html (CONFIG.SUPABASE_URL / CONFIG.SUPABASE_KEY).
//
// Uso: node herramientas/supabase-ping.mjs index.html
import fs from "node:fs";

const html = fs.readFileSync(process.argv[2] || "index.html", "utf8");
const url = (html.match(/SUPABASE_URL:\s*"([^"]*)"/) || [])[1];
const key = (html.match(/SUPABASE_KEY:\s*"([^"]*)"/) || [])[1];
if (!url || !key) { console.log("Supabase sin configurar: nada que hacer."); process.exit(0); }

const res = await fetch(`${url}/rest/v1/reports?select=id&limit=1`, {
  headers: { apikey: key, Authorization: `Bearer ${key}` },
  signal: AbortSignal.timeout(20000),
});
console.log("Supabase respondió", res.status);
if (!res.ok) process.exit(1);
