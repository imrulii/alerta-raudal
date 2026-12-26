// Lector mínimo de PNG (sin dependencias): devuelve los píxeles en RGBA.
// Alcanza para los mosaicos de NASA GIBS: 8 bits (o menos con paleta), sin entrelazado.
import { inflateSync } from "node:zlib";

export function leerPng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error("no es un PNG");
  let w, h, bits, tipo, pal = null, trns = null;
  const idat = [];
  for (let p = 8; p < buf.length;) {
    const n = buf.readUInt32BE(p), t = buf.toString("latin1", p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + n);
    if (t === "IHDR") {
      w = d.readUInt32BE(0); h = d.readUInt32BE(4); bits = d[8]; tipo = d[9];
      if (d[12]) throw new Error("PNG entrelazado");
    } else if (t === "PLTE") pal = d; else if (t === "tRNS") trns = d; else if (t === "IDAT") idat.push(d); else if (t === "IEND") break;
    p += 12 + n;
  }
  const canales = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[tipo];
  if (!canales || (bits !== 8 && tipo !== 3) || bits > 8) throw new Error(`PNG no admitido (tipo ${tipo}, ${bits} bits)`);
  const raw = inflateSync(Buffer.concat(idat)), fila = Math.ceil((w * canales * bits) / 8), bpp = Math.max(1, (canales * bits) >> 3);
  const out = new Uint8Array(w * h * 4);
  let prev = new Uint8Array(fila);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (fila + 1)], cur = Uint8Array.from(raw.subarray(y * (fila + 1) + 1, (y + 1) * (fila + 1)));
    for (let i = 0; i < fila; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      if (f === 1) cur[i] += a; else if (f === 2) cur[i] += b; else if (f === 3) cur[i] += (a + b) >> 1;
      else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); cur[i] += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
    }
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (tipo === 3) {
        const k = bits === 8 ? cur[x] : (cur[(x * bits) >> 3] >> (8 - bits - ((x * bits) & 7))) & ((1 << bits) - 1);
        out[o] = pal[k * 3]; out[o + 1] = pal[k * 3 + 1]; out[o + 2] = pal[k * 3 + 2]; out[o + 3] = trns && k < trns.length ? trns[k] : 255;
      } else {
        const i = x * canales, gris = canales < 3;
        out[o] = cur[i]; out[o + 1] = cur[gris ? i : i + 1]; out[o + 2] = cur[gris ? i : i + 2];
        out[o + 3] = canales === 4 ? cur[i + 3] : canales === 2 ? cur[i + 1] : 255;
      }
    }
    prev = cur;
  }
  return { w, h, data: out };
}
