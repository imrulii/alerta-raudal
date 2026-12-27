-- Raudales Alerta PY — esquema de reportes compartidos (Supabase / Postgres).
-- Aplicado en el proyecto el 19/12/2026. Copia de referencia: si se cambia la
-- base, actualizar este archivo.
--
-- Diseño:
-- * Sin cuentas. Cada dispositivo genera un secreto aleatorio; el servidor
--   sólo guarda su hash sha256 en tablas que el público NO puede leer.
-- * El público sólo LEE reportes vigentes. Toda escritura pasa por funciones
--   (add_report, remove_report, vote_report) que validan y limitan.
-- * Límites: 3 reportes por dispositivo cada 10 min; 60 en total por minuto;
--   sólo dentro de Paraguay (rectángulo que lo contiene); nota de hasta 140 caracteres.
-- * Vence a las 3 h. Cada «sigue el agua» de otro dispositivo lo extiende a
--   3 h desde ese momento (máximo 6 h desde el reporte). Con 2 «ya bajó» más
--   que «sigue», se da por terminado.
-- * pg_cron borra cada 15 min lo vencido hace más de 1 h.

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  lat double precision not null check (lat between -27.7 and -19.2),
  lng double precision not null check (lng between -62.75 and -54.15),
  note text not null default '' check (char_length(note) <= 140),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '3 hours',
  sigue int not null default 0,
  bajo int not null default 0
);
create index reports_expires_idx on public.reports (expires_at);

create table public.report_owners (
  report_id uuid primary key references public.reports(id) on delete cascade,
  token_hash text not null,
  created_at timestamptz not null default now()
);
create index report_owners_token_idx on public.report_owners (token_hash, created_at);

create table public.report_votes (
  report_id uuid not null references public.reports(id) on delete cascade,
  voter_hash text not null,
  kind text not null check (kind in ('sigue', 'bajo')),
  created_at timestamptz not null default now(),
  primary key (report_id, voter_hash)
);

alter table public.reports enable row level security;
alter table public.report_owners enable row level security;   -- sin políticas: nadie de afuera lee
alter table public.report_votes enable row level security;    -- sin políticas: nadie de afuera lee

create policy "leer reportes vigentes" on public.reports
  for select to anon, authenticated using (expires_at > now());
revoke insert, update, delete, truncate on public.reports from anon, authenticated;
grant select on public.reports to anon, authenticated;
revoke all on public.report_owners, public.report_votes from anon, authenticated;

create or replace function public._token_hash(token text)
returns text language sql immutable set search_path = '' as $$
  select encode(extensions.digest(token, 'sha256'), 'hex')
$$;
revoke all on function public._token_hash(text) from public, anon, authenticated;

create or replace function public.add_report(p_lat double precision, p_lng double precision, p_note text, p_token text)
returns public.reports language plpgsql security definer set search_path = '' as $$
declare h text; r public.reports;
begin
  if p_token is null or char_length(p_token) < 32 or char_length(p_token) > 128 then
    raise exception 'token inválido' using errcode = '22023';
  end if;
  if p_lat is null or p_lng is null or p_lat not between -27.7 and -19.2 or p_lng not between -62.75 and -54.15 then
    raise exception 'El punto está fuera de Paraguay.' using errcode = 'P0001';
  end if;
  h := public._token_hash(p_token);
  if (select count(*) from public.report_owners o where o.token_hash = h and o.created_at > now() - interval '10 minutes') >= 3 then
    raise exception 'Demasiados reportes seguidos. Esperá unos minutos.' using errcode = 'P0001';
  end if;
  if (select count(*) from public.reports x where x.created_at > now() - interval '1 minute') >= 60 then
    raise exception 'Hay muchos reportes en este momento. Probá en un minuto.' using errcode = 'P0001';
  end if;
  insert into public.reports (lat, lng, note)
    values (p_lat, p_lng, left(regexp_replace(coalesce(p_note, ''), '[[:cntrl:]]+', ' ', 'g'), 140))
    returning * into r;
  insert into public.report_owners (report_id, token_hash) values (r.id, h);
  return r;
end $$;

create or replace function public.remove_report(p_id uuid, p_token text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare h text := public._token_hash(coalesce(p_token, ''));
begin
  if not exists (select 1 from public.report_owners o where o.report_id = p_id and o.token_hash = h) then
    raise exception 'Sólo podés quitar tus propios reportes.' using errcode = '42501';
  end if;
  delete from public.reports where id = p_id;
  return true;
end $$;

create or replace function public.vote_report(p_id uuid, p_kind text, p_token text)
returns public.reports language plpgsql security definer set search_path = '' as $$
declare h text; r public.reports;
begin
  if p_kind not in ('sigue', 'bajo') then raise exception 'voto inválido' using errcode = '22023'; end if;
  if p_token is null or char_length(p_token) < 32 or char_length(p_token) > 128 then
    raise exception 'token inválido' using errcode = '22023';
  end if;
  h := public._token_hash(p_token);
  if exists (select 1 from public.report_owners o where o.report_id = p_id and o.token_hash = h) then
    raise exception 'No podés votar tu propio reporte.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.reports x where x.id = p_id and x.expires_at > now()) then
    raise exception 'El reporte ya venció.' using errcode = 'P0002';
  end if;
  insert into public.report_votes (report_id, voter_hash, kind) values (p_id, h, p_kind)
    on conflict (report_id, voter_hash) do update set kind = excluded.kind, created_at = now();
  update public.reports x set
      sigue = (select count(*) from public.report_votes v where v.report_id = p_id and v.kind = 'sigue'),
      bajo  = (select count(*) from public.report_votes v where v.report_id = p_id and v.kind = 'bajo')
    where x.id = p_id returning * into r;
  if r.bajo - r.sigue >= 2 then
    update public.reports set expires_at = now() where id = p_id returning * into r;
  elsif p_kind = 'sigue' then
    update public.reports set expires_at = least(now() + interval '3 hours', created_at + interval '6 hours')
      where id = p_id and expires_at < now() + interval '3 hours' returning * into r;
    if r is null then select * into r from public.reports where id = p_id; end if;
  end if;
  return r;
end $$;

-- Las tres funciones son SECURITY DEFINER y públicas a propósito: son la única
-- puerta de escritura y validan todo adentro (el aviso del linter es esperado).
revoke all on function public.add_report(double precision, double precision, text, text) from public;
revoke all on function public.remove_report(uuid, text) from public;
revoke all on function public.vote_report(uuid, text, text) from public;
grant execute on function public.add_report(double precision, double precision, text, text) to anon, authenticated;
grant execute on function public.remove_report(uuid, text) to anon, authenticated;
grant execute on function public.vote_report(uuid, text, text) to anon, authenticated;

alter publication supabase_realtime add table public.reports;
alter table public.reports replica identity full;

create extension if not exists pg_cron;
select cron.schedule('borrar-reportes-vencidos', '*/15 * * * *',
  $$delete from public.reports where expires_at < now() - interval '1 hour'$$);

-- ---------------------------------------------------------------------------
-- 20/12/2026 — Seguridad (migración filtro_notas_y_permisos)
-- * Se quitan permisos sobrantes: el público sólo tiene SELECT en reports.
-- * Moderación de notas en add_report: sin enlaces, sin teléfonos y sin las
--   palabras de public.blocked_words (tabla privada, se edita desde el panel).
-- ---------------------------------------------------------------------------
revoke references, trigger on public.reports from anon, authenticated;

create table public.blocked_words (word text primary key check (word = lower(word)));
alter table public.blocked_words enable row level security;
revoke all on public.blocked_words from anon, authenticated;
-- (la lista inicial de palabras está en la migración; no se repite acá)

create or replace function public._note_problem(p_note text)
returns text language plpgsql stable set search_path = '' as $$
declare n text := lower(translate(coalesce(p_note, ''), 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'));
begin
  if n ~* '(https?://|www\.|[a-z0-9-]+\.(com|net|org|py|ar|br|ly|me|io|co|xyz|info|link|app)(\M|/))' then
    return 'No se permiten enlaces en la nota.';
  end if;
  if n ~ '\d[\d\s().+-]{6,}\d' then
    return 'No se permiten números de teléfono en la nota.';
  end if;
  if exists (select 1 from public.blocked_words b where n ~ ('(^|[^a-z0-9])' || b.word || '([^a-z0-9]|$)')) then
    return 'La nota tiene palabras no permitidas.';
  end if;
  return null;
end $$;
revoke all on function public._note_problem(text) from public, anon, authenticated;
-- add_report ahora llama a _note_problem(clean) antes de insertar
-- (ver la versión completa en la migración filtro_notas_y_permisos).

-- ---------------------------------------------------------------------------
-- 26/12/2026 — Reportes en todo el país (migración reportes_todo_paraguay)
-- * La zona aceptada pasa de Gran Asunción al rectángulo que contiene a
--   Paraguay (add_report y los check de lat/lng, ya actualizados arriba).
-- * El filtro de notas y los límites por dispositivo no cambian.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 26/12/2026 — Aviso de la DMH cada 10 min (migraciones aviso_dmh_rapido, aviso_dmh_cron y pg_net_en_extensions)
-- * pg_cron llama a la función supabase/functions/aviso-dmh, que lee la página
--   de avisos y guarda el resultado en aviso_dmh (una sola fila).
-- * El público sólo puede leer (id, datos). Escribe únicamente la función.
-- * aviso_turno() deja pasar una lectura cada 8 min, la llame quien la llame.
-- * x-region: desde us-west-1 la DMH respondió en todas las pruebas.
create extension if not exists pg_net schema extensions;

create table public.aviso_dmh (
  id smallint primary key default 1 check (id = 1),
  datos jsonb,
  ultimo_intento timestamptz not null default 'epoch'
);
insert into public.aviso_dmh (id) values (1);
alter table public.aviso_dmh enable row level security;
revoke all on public.aviso_dmh from anon, authenticated;
grant select (id, datos) on public.aviso_dmh to anon, authenticated;
create policy "aviso: lectura publica" on public.aviso_dmh for select to anon, authenticated using (true);

create function public.aviso_turno() returns boolean
language sql security invoker set search_path = '' as $$
  with t as (
    update public.aviso_dmh set ultimo_intento = now()
    where id = 1 and ultimo_intento < now() - interval '8 minutes'
    returning 1)
  select exists (select 1 from t);
$$;
revoke all on function public.aviso_turno() from public, anon, authenticated;
grant execute on function public.aviso_turno() to service_role;
grant select, update on public.aviso_dmh to service_role;

select cron.schedule('leer-aviso-dmh', '*/10 * * * *',
  $$select net.http_post('https://vimjjnkrsvthpkkvcxze.supabase.co/functions/v1/aviso-dmh',
      headers := '{"Content-Type":"application/json","x-region":"us-west-1"}'::jsonb, timeout_milliseconds := 45000)$$);
select cron.schedule('borrar-historial-cron', '15 4 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '3 days'$$);

-- ---------------------------------------------------------------------------
-- 26/12/2026 — Contador anónimo de uso (migración trafico_anonimo)
-- * Sólo totales por hora: sin identificador, IP ni ubicación.
-- * El público no lee nada; suma únicamente con contar_uso(), que acepta una
--   lista cerrada de palabras y hasta 600 llamadas por minuto entre todos.
-- * Los reportes se cuentan con un trigger que nunca frena un reporte.
-- * Para verlo: select * from trafico_diario;
create table public.trafico (
  dia date not null,
  hora smallint not null check (hora between 0 and 23),
  clave text not null check (clave in ('visita','equipo','iphone','android','computadora','otro','clima','rio','zonas','alertas','reporte')),
  n integer not null default 0,
  primary key (dia, hora, clave)
);
create table public.trafico_tope (
  id smallint primary key default 1 check (id = 1),
  minuto timestamptz not null default 'epoch',
  n integer not null default 0
);
insert into public.trafico_tope (id) values (1);
alter table public.trafico enable row level security;
alter table public.trafico_tope enable row level security;
revoke all on public.trafico, public.trafico_tope from anon, authenticated;

create function public._sumar_trafico(p_clave text) returns void
language sql set search_path = '' as $$
  insert into public.trafico as t (dia, hora, clave, n)
  values ((now() at time zone 'America/Asuncion')::date, extract(hour from now() at time zone 'America/Asuncion')::smallint, p_clave, 1)
  on conflict (dia, hora, clave) do update set n = t.n + 1;
$$;
revoke all on function public._sumar_trafico(text) from public, anon, authenticated;

create function public.contar_uso(p_que text, p_equipo text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v_n integer;
begin
  if p_que is null or p_que not in ('visita','clima','rio','zonas','alertas') then return; end if;
  update public.trafico_tope set
      n = case when minuto = date_trunc('minute', now()) then n + 1 else 1 end,
      minuto = date_trunc('minute', now())
    where id = 1 and (minuto <> date_trunc('minute', now()) or n < 600)
    returning n into v_n;
  if v_n is null then return; end if;
  perform public._sumar_trafico(p_que);
  if p_que = 'visita' and p_equipo in ('iphone','android','computadora','otro') then
    perform public._sumar_trafico('equipo');
    perform public._sumar_trafico(p_equipo);
  end if;
end $$;
revoke all on function public.contar_uso(text, text) from public;
grant execute on function public.contar_uso(text, text) to anon, authenticated;

create function public._contar_reporte() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  begin perform public._sumar_trafico('reporte'); exception when others then null; end;
  return new;
end $$;
revoke all on function public._contar_reporte() from public, anon, authenticated;
create trigger contar_reporte after insert on public.reports for each row execute function public._contar_reporte();

create view public.trafico_diario with (security_invoker = true) as
select dia,
  coalesce(sum(n) filter (where clave='visita'),0) as visitas,
  coalesce(sum(n) filter (where clave='equipo'),0) as equipos_distintos,
  coalesce(sum(n) filter (where clave='iphone'),0) as iphone,
  coalesce(sum(n) filter (where clave='android'),0) as android,
  coalesce(sum(n) filter (where clave='computadora'),0) as computadora,
  coalesce(sum(n) filter (where clave='otro'),0) as otro,
  coalesce(sum(n) filter (where clave='clima'),0) as abrieron_clima,
  coalesce(sum(n) filter (where clave='rio'),0) as abrieron_rio,
  coalesce(sum(n) filter (where clave='zonas'),0) as abrieron_zonas,
  coalesce(sum(n) filter (where clave='alertas'),0) as abrieron_alertas,
  coalesce(sum(n) filter (where clave='reporte'),0) as reportes
from public.trafico group by dia order by dia desc;
revoke all on public.trafico_diario from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 26/12/2026 — Contra el sabotaje (migraciones endurecer_reportes, canal_privado
-- y llave_aviso_dmh). Reemplaza las versiones anteriores de add_report,
-- remove_report, vote_report y _note_problem.
-- * EMERGENCIA: pausar reportes y votos
--     update ajustes set reportes_activos = false;   (true para reactivar)
--     delete from reports;                           (borra los que haya)
-- * Límites por conexión además de por dispositivo: el secreto del dispositivo
--   se puede inventar; la IP, no. Son amplios porque muchos celulares comparten
--   una IP. 12 reportes y 40 votos cada 10 min por conexión.
-- * La IP nunca se guarda: sólo sha256(sal secreta + IP). La sal cambia cada
--   día. Los límites se borran a las 1-2 h y las huellas, junto con el reporte.
-- * Se usa cf-connecting-ip porque la pone Cloudflare. x-forwarded-for NO sirve:
--   probado el 26/12/2026, el cliente puede anteponer cualquier IP.
-- * Borrar un reporte ya no devuelve cupo.
-- * Para cerrar un reporte hacen falta 3 «ya bajó» más que «sigue», desde
--   conexiones distintas. La conexión del autor no cuenta.
-- * El punto se guarda con 4 decimales (~11 m).
-- ---------------------------------------------------------------------------
create table public.ajustes (
  id smallint primary key default 1 check (id = 1),
  reportes_activos boolean not null default true
);
insert into public.ajustes (id) values (1);
alter table public.ajustes enable row level security;
revoke all on public.ajustes from anon, authenticated;

create table public.limites (
  quien text not null,
  accion text not null,
  ventana timestamptz not null,
  n integer not null default 1,
  primary key (quien, accion, ventana)
);
create index limites_ventana_idx on public.limites (ventana);
create table public.limites_sal (
  id smallint primary key default 1 check (id = 1),
  dia date not null default current_date,
  sal text not null default encode(extensions.gen_random_bytes(32), 'hex')
);
insert into public.limites_sal (id) values (1);
alter table public.limites enable row level security;
alter table public.limites_sal enable row level security;
revoke all on public.limites, public.limites_sal from anon, authenticated;

create function public._huella() returns text
language plpgsql set search_path = '' as $$
declare ip text; s text;
begin
  ip := nullif(current_setting('request.headers', true), '')::json ->> 'cf-connecting-ip';
  if ip is null then return 'sin-ip'; end if;
  begin
    if family(ip::inet) = 6 then ip := host(network(set_masklen(ip::inet, 64))); end if;
  exception when others then return 'sin-ip'; end;
  update public.limites_sal set dia = current_date, sal = encode(extensions.gen_random_bytes(32), 'hex')
    where id = 1 and dia <> current_date;
  select x.sal into s from public.limites_sal x where x.id = 1;
  return encode(extensions.digest(s || ip, 'sha256'), 'hex');
end $$;

-- Suma 1 si hay cupo. Es atómica: pedidos simultáneos no la saltean.
create function public._gastar(p_quien text, p_accion text, p_tope integer, p_segundos integer) returns boolean
language plpgsql set search_path = '' as $$
declare v integer;
begin
  insert into public.limites as l (quien, accion, ventana)
    values (p_quien, p_accion, to_timestamp(floor(extract(epoch from now()) / p_segundos) * p_segundos))
    on conflict (quien, accion, ventana) do update set n = l.n + 1 where l.n < p_tope
    returning n into v;
  return v is not null;
end $$;

alter table public.report_owners add column huella text not null default 'sin-ip';
alter table public.report_votes add column huella text not null default 'sin-ip';

-- Notas: sólo letras latinas (con la tilde del guaraní), números y signos comunes.
create function public._limpiar_nota(p_note text) returns text
language plpgsql immutable set search_path = '' as $$
declare t text := normalize(left(coalesce(p_note, ''), 500), NFKC);
begin
  t := regexp_replace(t, '[\u0001-\u001F\u007F-\u009F]+', ' ', 'g');
  t := regexp_replace(t, '[^\u0020-\u007E\u00A1-\u00AC\u00AE-\u024F\u0303\u1E00-\u1EFF\u2010-\u2027\u20AC\u20B2]+', '', 'g');
  t := regexp_replace(t, '\u0303+', U&'\0303', 'g');
  return btrim(left(btrim(regexp_replace(t, ' +', ' ', 'g')), 140));
end $$;

create or replace function public._note_problem(p_note text) returns text
language plpgsql stable set search_path = '' as $$
declare n text; junto text; cifra text; num text;
begin
  -- Sin tildes ni mayúsculas
  n := lower(regexp_replace(normalize(coalesce(p_note, ''), NFKD), '[\u0300-\u036F]', '', 'g'));
  if n ~ '(h[tx]{2}ps?\s*:|://|www\s*\.|\m(wa|t|bit)\s*\.\s*(me|ly)\M|\mpunto\s+(com|net|org|py)\M)'
     or n ~ '[a-z0-9-]+(\s+\.\s*|\.)(com|net|org|py|ar|br|ly|me|io|co|xyz|info|link|app|shop|store|site|online|top|ru|cn|tk|gg|cc|tv|cl|uy|biz|vip|club|click|live|page|dev|web|bio)(\M|/)'
     or n ~ '[a-z0-9-]+\.[a-z]{2,}/' then
    return 'No se permiten enlaces en la nota.';
  end if;
  -- Teléfonos: 8 cifras o más, aunque las separen signos. Antes se quitan fechas y horas.
  num := regexp_replace(n, '\m(0?[1-9]|[12]\d|3[01])[/-](0?[1-9]|1[0-2])([/-](20)?\d\d)?\M|\m([01]?\d|2[0-3]):[0-5]\d\M', ' x ', 'g');
  if num ~ '\d([^a-z0-9]{0,3}\d){7,}' then
    return 'No se permiten números de teléfono en la nota.';
  end if;
  -- Palabras: tal cual, con letras separadas («a b c») y con números por letras
  junto := regexp_replace(n, '(?<=\m[a-z0-9])[^a-z0-9]+(?=[a-z0-9]\M)', '', 'g');
  cifra := translate(n, '013457$@', 'oieastsa');
  if exists (select 1 from public.blocked_words b
             where n ~ ('(^|[^a-z0-9])' || b.word || '([^a-z0-9]|$)')
                or junto ~ ('(^|[^a-z0-9])' || b.word || '([^a-z0-9]|$)')
                or cifra ~ ('(^|[^a-z0-9])' || b.word || '([^a-z0-9]|$)')) then
    return 'La nota tiene palabras no permitidas.';
  end if;
  return null;
end $$;

create or replace function public.add_report(p_lat double precision, p_lng double precision, p_note text, p_token text)
returns public.reports language plpgsql security definer set search_path = '' as $$
declare h text; o text; r public.reports; clean text; problem text;
begin
  if not (select a.reportes_activos from public.ajustes a where a.id = 1) then
    raise exception 'Los reportes están en pausa por ahora.' using errcode = 'P0001';
  end if;
  if p_token is null or char_length(p_token) < 32 or char_length(p_token) > 128 then
    raise exception 'token inválido' using errcode = '22023';
  end if;
  if p_lat is null or p_lng is null or p_lat not between -27.7 and -19.2 or p_lng not between -62.75 and -54.15 then
    raise exception 'El punto está fuera de Paraguay.' using errcode = 'P0001';
  end if;
  clean := public._limpiar_nota(p_note);
  problem := public._note_problem(clean);
  if problem is not null then raise exception '%', problem using errcode = 'P0001'; end if;
  h := public._token_hash(p_token);
  o := public._huella();
  if not public._gastar(h, 'reportar', 3, 600) or not public._gastar(o, 'reportar-ip', 12, 600) then
    raise exception 'Demasiados reportes seguidos. Esperá unos minutos.' using errcode = 'P0001';
  end if;
  if not public._gastar('todos', 'reportar', 60, 60) then
    raise exception 'Hay muchos reportes en este momento. Probá en un minuto.' using errcode = 'P0001';
  end if;
  insert into public.reports (lat, lng, note)
    values (round(p_lat::numeric, 4), round(p_lng::numeric, 4), clean) returning * into r;
  insert into public.report_owners (report_id, token_hash, huella) values (r.id, h, o);
  return r;
end $$;

create or replace function public.remove_report(p_id uuid, p_token text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_token is null or char_length(p_token) not between 32 and 128
     or not exists (select 1 from public.report_owners o where o.report_id = p_id and o.token_hash = public._token_hash(p_token)) then
    raise exception 'Sólo podés quitar tus propios reportes.' using errcode = '42501';
  end if;
  delete from public.reports where id = p_id;
  return true;
end $$;

create or replace function public.vote_report(p_id uuid, p_kind text, p_token text)
returns public.reports language plpgsql security definer set search_path = '' as $$
declare h text; o text; autor public.report_owners; r public.reports;
begin
  if not (select a.reportes_activos from public.ajustes a where a.id = 1) then
    raise exception 'Los reportes están en pausa por ahora.' using errcode = 'P0001';
  end if;
  if p_kind is null or p_kind not in ('sigue', 'bajo') then raise exception 'voto inválido' using errcode = '22023'; end if;
  if p_token is null or char_length(p_token) < 32 or char_length(p_token) > 128 then
    raise exception 'token inválido' using errcode = '22023';
  end if;
  h := public._token_hash(p_token);
  -- Se bloquea la fila: los votos de un mismo reporte van de a uno.
  select * into r from public.reports x where x.id = p_id and x.expires_at > now() for update;
  if not found then raise exception 'El reporte ya venció.' using errcode = 'P0002'; end if;
  select * into autor from public.report_owners w where w.report_id = p_id;
  if autor.token_hash = h then raise exception 'No podés votar tu propio reporte.' using errcode = 'P0001'; end if;
  o := public._huella();
  if not public._gastar(o, 'votar-ip', 40, 600) then
    raise exception 'Demasiados votos seguidos. Esperá unos minutos.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.report_votes v where v.report_id = p_id and v.voter_hash = h)
     and (select count(*) from public.report_votes v where v.report_id = p_id) >= 200 then
    return r;
  end if;
  insert into public.report_votes (report_id, voter_hash, kind, huella) values (p_id, h, p_kind, o)
    on conflict (report_id, voter_hash) do update set kind = excluded.kind, created_at = now(), huella = excluded.huella;
  -- Cada conexión vale un voto (el último). La conexión del autor no cuenta.
  with u as (
    select distinct on (v.huella) v.kind from public.report_votes v
    where v.report_id = p_id and v.huella is distinct from autor.huella
    order by v.huella, v.created_at desc, v.voter_hash)
  update public.reports x set
      sigue = (select count(*) from u where kind = 'sigue'),
      bajo  = (select count(*) from u where kind = 'bajo')
    where x.id = p_id returning * into r;
  if r.bajo - r.sigue >= 3 then
    update public.reports set expires_at = now() where id = p_id returning * into r;
  elsif p_kind = 'sigue' and o is distinct from autor.huella then
    update public.reports set expires_at = greatest(expires_at, least(now() + interval '3 hours', created_at + interval '6 hours'))
      where id = p_id returning * into r;
  end if;
  return r;
end $$;

revoke all on function public._huella(), public._gastar(text, text, integer, integer), public._limpiar_nota(text), public._note_problem(text) from public, anon, authenticated;

select cron.schedule('borrar-limites-viejos', '5 * * * *',
  $$delete from public.limites where ventana < now() - interval '1 hour'$$);

-- Canal en vivo: el público sólo escucha «reports-live»; no puede mandar mensajes.
-- (Rige del todo al apagar «Allow public access» en Realtime → Settings.)
create policy "escuchar reportes en vivo" on realtime.messages
  for select to anon, authenticated
  using ((select realtime.topic()) = 'reports-live' and extension = 'broadcast');

-- Llave del lector de la DMH: la genera la base, vive en Vault y nadie la ve.
-- La función sólo conoce su sha256 (supabase/functions/aviso-dmh/index.ts).
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'aviso_dmh_llave');
select cron.schedule('leer-aviso-dmh', '*/10 * * * *',
  $$select net.http_post('https://vimjjnkrsvthpkkvcxze.supabase.co/functions/v1/aviso-dmh',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-region', 'us-west-1',
        'x-llave', (select decrypted_secret from vault.decrypted_secrets where name = 'aviso_dmh_llave')),
      timeout_milliseconds := 45000)$$);
