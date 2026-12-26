// Lee el aviso vigente de la DMH y lo guarda en la tabla public.aviso_dmh.
// La llama pg_cron cada 10 minutos (ver supabase/esquema.sql).
//
// No recibe datos ni devuelve nada privado. Cualquiera podría llamarla, por eso
// aviso_turno() deja pasar una sola lectura cada 8 minutos: llamarla de más no
// carga a la DMH ni cambia el resultado. Si la DMH no responde o cambia la
// página, se conserva el último aviso leído: nunca se inventa uno.
import { leerAviso, URL_AVISOS } from "./leer.mjs";

const BASE = Deno.env.get("SUPABASE_URL")! + "/rest/v1/";
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!; // la pone Supabase; no está en el repositorio
const H = { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" };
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

Deno.serve(async () => {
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
