// Endurece la CSP de la página publicada: reemplaza 'unsafe-inline' en
// script-src por el hash sha256 de cada <script> en línea del archivo.
// Uso: node herramientas/csp.mjs _site/index.html
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

const file = process.argv[2];
let html = readFileSync(file, "utf8");
const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  .map((m) => "'sha256-" + createHash("sha256").update(m[1].replace(/\r\n?/g, "\n"), "utf8").digest("base64") + "'");
if (!hashes.length) throw new Error("no hay scripts en línea");
const re = /(script-src [^;"]*?)'unsafe-inline'/;
if (!re.test(html)) throw new Error("no se encontró script-src con 'unsafe-inline'");
html = html.replace(re, "$1" + hashes.join(" "));
writeFileSync(file, html);
console.log("CSP: script-src con", hashes.length, "hash(es)");
