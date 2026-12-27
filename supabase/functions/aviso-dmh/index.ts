// Lee el aviso vigente de la DMH y lo guarda en la tabla public.aviso_dmh.
// La llama pg_cron cada 10 minutos (ver supabase/esquema.sql).
//
// Sólo responde a quien trae la llave (cabecera x-llave), que vive en el Vault
// de la base. Acá está nada más que su sha256: es aleatoria de 256 bits, así que
// el hash no sirve para deducirla. Además, aviso_turno() deja pasar una sola
// lectura cada 8 minutos. Si la DMH no responde o cambia la
// página, se conserva el último aviso leído: nunca se inventa uno.
import { leerAviso, URL_AVISOS } from "./leer.mjs";

const BASE = Deno.env.get("SUPABASE_URL")! + "/rest/v1/";
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!; // la pone Supabase; no está en el repositorio
const H = { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" };
const LLAVE_SHA256 = "ca2e5723d3b382d78a101dad0cc2136cbc5ecd5f4a72d557c6ab90127d3f811f";
const responder = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { "Content-Type": "application/json" } });

/** La primera conexión con la DMH a veces no contesta: se prueba hasta 3 veces. */
async function pagina(): Promise<string> {
  let falla = "";
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(URL_AVISOS, { headers: { "User-Agent": "raudales-alerta-py (lee el aviso publico cada 10 min)" }, signal: AbortSignal.timeout(10000) });
      if (r.ok) return await r.text();
      falla = "HTTP " + r.status;
    } catch (e) { falla = (e as Error).message; }
  }
  throw new Error("DMH: " + falla);
}

async function autorizado(req: Request): Promise<boolean> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(req.headers.get("x-llave") ?? ""));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("") === LLAVE_SHA256;
}

Deno.serve(async (req) => {
  if (!(await autorizado(req))) return responder({ ok: false }, 401);
  try {
    const turno = await fetch(BASE + "rpc/aviso_turno", { method: "POST", headers: H, body: "{}" });
    if (!turno.ok) throw new Error("turno " + turno.status);
    if ((await turno.json()) !== true) return responder({ ok: true, omitido: "ya se leyó hace poco" });

    const datos = { ...leerAviso(await pagina()), fuente: URL_AVISOS, leido: new Date().toISOString() };
    const g = await fetch(BASE + "aviso_dmh?id=eq.1", { method: "PATCH", headers: { ...H, Prefer: "return=minimal" }, body: JSON.stringify({ datos }) });
    if (!g.ok) throw new Error("guardar " + g.status);
    return responder({ ok: true, vigente: datos.vigente });
  } catch (e) {
    console.error("Aviso no leído:", (e as Error).message);
    return responder({ ok: false }, 502);
  }
});
