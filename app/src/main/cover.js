'use strict';

/*
 * Couleur dominante d'une pochette d'album (thème « Pochette »).
 * La pochette est téléchargée par le processus principal (jamais par la page), réduite en 24×24 puis
 * analysée ici : on retient la teinte la plus présente parmi les pixels colorés (ni gris, ni noirs,
 * ni blancs), pour que le thème prenne la vraie couleur de l'album plutôt qu'un brun moyen.
 */

const SIZE = 24;
const MAX_BYTES = 2 * 1024 * 1024;
const COVER_HOST = 'i.scdn.co';

const hex = (n) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0');

/** bgra : pixels réduits (Buffer de w×h×4 octets, ordre B G R A, comme nativeImage.toBitmap). */
function dominantColor(bgra, w, h) {
  const BINS = 12;
  const bins = Array.from({ length: BINS }, () => ({ weight: 0, r: 0, g: 0, b: 0 }));
  let allR = 0;
  let allG = 0;
  let allB = 0;
  let n = 0;

  for (let i = 0; i < w * h; i++) {
    const b = bgra[i * 4];
    const g = bgra[i * 4 + 1];
    const r = bgra[i * 4 + 2];
    const a = bgra[i * 4 + 3];
    if (a < 200) continue;
    allR += r; allG += g; allB += b; n++;

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const v = max / 255;
    const s = max === 0 ? 0 : (max - min) / max;
    if (s < 0.22 || v < 0.18 || (v > 0.96 && s < 0.35)) continue; // gris, noir, blanc

    let hue;
    const d = max - min;
    if (max === r) hue = ((g - b) / d) % 6;
    else if (max === g) hue = (b - r) / d + 2;
    else hue = (r - g) / d + 4;
    hue = (hue * 60 + 360) % 360;

    const bin = bins[Math.floor(hue / (360 / BINS)) % BINS];
    const wgt = s * s * (0.4 + v); // les pixels vifs comptent davantage
    bin.weight += wgt;
    bin.r += r * wgt; bin.g += g * wgt; bin.b += b * wgt;
  }

  let best = null;
  for (const bin of bins) if (!best || bin.weight > best.weight) best = bin;
  if (best && best.weight > 0.5) {
    return '#' + hex(best.r / best.weight) + hex(best.g / best.weight) + hex(best.b / best.weight);
  }
  if (!n) return null;
  return '#' + hex(allR / n) + hex(allG / n) + hex(allB / n); // pochette en niveaux de gris : sa couleur moyenne
}

/** → '#rrggbb' ou null. deps : { fetch, toBitmap(buffer) → { data, width, height } | null } */
async function coverColor(url, { fetch, toBitmap }) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:' || u.hostname !== COVER_HOST) return null;
  const res = await fetch(u.href, { signal: AbortSignal.timeout(6000) });
  if (!res.ok) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length === 0 || buf.length > MAX_BYTES) return null;
  const bmp = toBitmap(buf);
  if (!bmp || !bmp.width || !bmp.height) return null;
  return dominantColor(bmp.data, bmp.width, bmp.height);
}

module.exports = { dominantColor, coverColor, SIZE };
