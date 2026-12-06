'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { dominantColor, coverColor } = require('../src/main/cover.js');

function bitmap(w, h, pixel) {
  const buf = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const [r, g, b, a = 255] = pixel(i % w, Math.floor(i / w));
    buf[i * 4] = b; buf[i * 4 + 1] = g; buf[i * 4 + 2] = r; buf[i * 4 + 3] = a;
  }
  return buf;
}

test('la teinte vive dominante l’emporte sur un fond gris ou noir', () => {
  // 70 % noir/gris, 25 % rouge vif, 5 % bleu
  const data = bitmap(20, 20, (x, y) => (y < 14 ? (x % 2 ? [20, 20, 20] : [130, 130, 130]) : x < 15 ? [220, 30, 40] : [30, 60, 220]));
  const c = dominantColor(data, 20, 20);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  assert.ok(r > 180 && g < 80 && b < 90, `rouge attendu, obtenu ${c}`);
});

test('une pochette en niveaux de gris donne sa couleur moyenne ; une image vide, null', () => {
  const grey = dominantColor(bitmap(8, 8, () => [100, 100, 100]), 8, 8);
  assert.equal(grey, '#646464');
  assert.equal(dominantColor(bitmap(4, 4, () => [255, 0, 0, 0]), 4, 4), null);
});

test('coverColor n’accepte que https://i.scdn.co et borne la taille', async () => {
  const ok = async () => ({ ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer });
  const toBitmap = () => ({ data: bitmap(2, 2, () => [200, 40, 40]), width: 2, height: 2 });
  assert.match(await coverColor('https://i.scdn.co/image/abc', { fetch: ok, toBitmap }), /^#[0-9a-f]{6}$/);
  assert.equal(await coverColor('http://i.scdn.co/image/abc', { fetch: ok, toBitmap }), null);
  assert.equal(await coverColor('https://evil.example/image', { fetch: ok, toBitmap }), null);
  assert.equal(await coverColor('pas une url', { fetch: ok, toBitmap }), null);
  const big = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(3 * 1024 * 1024) });
  assert.equal(await coverColor('https://i.scdn.co/x', { fetch: big, toBitmap }), null);
});
