const UA = { "User-Agent": "raudales-alerta-geocoder/0.1 (one-off script)" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function nominatim(q) {
  await sleep(1200);
  const u = "https://nominatim.openstreetmap.org/search?" + new URLSearchParams({ q, format: "json", limit: "1", countrycodes: "py" });
  const r = await (await fetch(u, { headers: UA })).json();
  return r.length ? [+r[0].lat, +r[0].lon, r[0].display_name] : null;
}
async function overpass(q) {
  await sleep(3000);
  for (const ep of ["https://overpass.private.coffee/api/interpreter", "https://overpass-api.de/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter"]) {
    try {
      const res = await fetch(ep, { method: "POST", headers: { ...UA, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ data: q }) });
      if (res.ok) return await res.json();
      console.error("overpass", ep, res.status);
    } catch (e) { console.error("overpass", ep, e.message); }
  }
  return null;
}
function hav(a, b) {
  const R = 6371000, r = Math.PI / 180;
  const dp = (b[0] - a[0]) * r, dl = (b[1] - a[1]) * r;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
async function intersection([lat, lon], R, a, b, ka = "highway", kb = "highway") {
  const q = `[out:json][timeout:60];
way(around:${R},${lat},${lon})["${ka}"]["name"~"${a}",i]->.a;
way(around:${R},${lat},${lon})["${kb}"]["name"~"${b}",i]->.b;
node(w.a)->.na; node(w.b)->.nb;
node.na.nb;
out;
.a out geom; .b out geom;`;
  const r = await overpass(q);
  if (!r) return "OVERPASS FAIL";
  const nodes = r.elements.filter((e) => e.type === "node");
  const ways = r.elements.filter((e) => e.type === "way");
  const ra = new RegExp(a, "i"), rb = new RegExp(b, "i");
  const wa = ways.filter((w) => ra.test(w.tags?.name || "")), wb = ways.filter((w) => rb.test(w.tags?.name || ""));
  const names = [...new Set(wa.map((w) => w.tags.name))].join("|") + " X " + [...new Set(wb.map((w) => w.tags.name))].join("|");
  if (nodes.length) return { lat: nodes[0].lat.toFixed(5), lon: nodes[0].lon.toFixed(5), how: `shared node (${nodes.length})`, all: nodes.map((n) => n.lat.toFixed(4) + "," + n.lon.toFixed(4)).join(" "), names };
  let best = null;
  for (const x of wa) for (const y of wb) for (const p of x.geometry || []) for (const q2 of y.geometry || []) {
    const d = hav([p.lat, p.lon], [q2.lat, q2.lon]);
    if (!best || d < best[0]) best = [d, (p.lat + q2.lat) / 2, (p.lon + q2.lon) / 2];
  }
  if (best) return { lat: best[1].toFixed(5), lon: best[2].toFixed(5), how: `closest approach ${best[0].toFixed(0)} m`, names };
  return { none: true, wa: wa.length, wb: wb.length, names };
}

const cities = {};
for (const c of ["Lambaré", "Asunción", "San Lorenzo, Central", "Fernando de la Mora, Central"]) {
  cities[c] = await nominatim(c + ", Paraguay");
  console.log(c, JSON.stringify(cities[c]));
}
const L = cities["Lambaré"].slice(0, 2), A = cities["Asunción"].slice(0, 2), S = cities["San Lorenzo, Central"].slice(0, 2), F = cities["Fernando de la Mora, Central"].slice(0, 2);
const jobs = [
  ["lam1", L, 5000, "Roa Bastos", "Lambar", "highway", "waterway"],
  ["lam2", L, 6000, "Rep[uú]blica Argentina", "Amador de Montoya"],
  ["lam3", L, 5000, "Guggiari", "San Rafael"],
  ["asu1", A, 8000, "Mariscal L[oó]pez|Mcal\\\\.? L[oó]pez", "Rep[uú]blica Argentina"],
  ["asu2", A, 8000, "Fernando de la Mora", "Ponce de Le[oó]n"],
  ["asu3", A, 8000, "Bartolom[eé] de las Casas", "Fernando de la Mora"],
  ["asu4", A, 8000, "Lynch", "Aviadores del Chaco"],
  ["asu5", A, 8000, "Pastora C[eé]spedes", "Rep[uú]blica Argentina|Fernando de la Mora"],
  ["asu6", A, 8000, "Artigas", "Mburica[oó]"],
  ["asu7", A, 8000, "Per[uú]", "Artigas"],
  ["asu8", A, 8000, "(General|Gral\\\\.?) Santos", "San Antonio"],
  ["slo1", S, 5000, "Pastora C[eé]spedes", "Estigarribia"],
  ["fdm1", F, 5000, "del Carmen", "Estigarribia"],
];
const only = process.argv.slice(2); for (const j of jobs.filter(j => !only.length || only.includes(j[0]))) console.log(j[0], JSON.stringify(await intersection(j[1], j[2], j[3], j[4], j[5], j[6])));
const extra = [];
const E = [-25.27, -57.57];
const jobs2 = [
  ["asu4b", E, 4000, "Lynch", "Aviadores del Chaco"],
  ["asu6b", A, 9000, "Mburi", "Artigas"],
  ["asu8b", A, 9000, "Santos", "San Antonio"],
];
for (const j of jobs2.filter(j => !only.length || only.includes(j[0]))) console.log(j[0], JSON.stringify(await intersection(j[1], j[2], j[3], j[4], j[5], j[6])));
if (only.includes("mbu")) console.log("mbu", JSON.stringify(await intersection(A, 9000, "Artigas", "Mburica", "highway", "waterway")));
