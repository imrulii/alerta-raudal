const UA = { "User-Agent": "raudales-alerta-geocoder/0.1 (one-off script)" };
for (const q of process.argv.slice(2)) {
  await new Promise(r => setTimeout(r, 1300));
  const u = "https://nominatim.openstreetmap.org/search?" + new URLSearchParams({ q, format: "json", limit: "3", countrycodes: "py" });
  const r = await (await fetch(u, { headers: UA })).json();
  console.log(q, "=>", r.map(x => `${(+x.lat).toFixed(5)},${(+x.lon).toFixed(5)} ${x.display_name.slice(0,90)}`).join(" || ") || "NONE");
}
