'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSettings, sanitize, DEFAULTS } = require('../src/main/settings.js');

test('sanitize ne garde que les clés connues et valides', () => {
  assert.deepEqual(sanitize({ alwaysOnTop: true, offsetMs: 300, evil: 'x' }), { alwaysOnTop: true, offsetMs: 300 });
  assert.deepEqual(sanitize({ alwaysOnTop: 'oui', offsetMs: Infinity }), {});
  assert.deepEqual(sanitize({ style: 'lignes' }), { style: 'lignes' });
  assert.deepEqual(sanitize({ style: 'inconnu' }), {});
  assert.deepEqual(sanitize({ offsetMs: 99999 }), {});
  assert.deepEqual(sanitize(null), {});
  assert.deepEqual(sanitize('texte'), {});
});

test('les préférences sont conservées d’une exécution à l’autre', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-settings-'));
  try {
    const first = createSettings(dir);
    assert.deepEqual(first.get(), DEFAULTS);
    first.update({ alwaysOnTop: true, offsetMs: -200 });
    assert.deepEqual(createSettings(dir).get(), { ...DEFAULTS, alwaysOnTop: true, offsetMs: -200 });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('un fichier de préférences corrompu retombe sur les valeurs par défaut', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-settings-'));
  try {
    fs.writeFileSync(path.join(dir, 'settings.json'), '{pas du json');
    assert.deepEqual(createSettings(dir).get(), DEFAULTS);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('thèmes perso, police, taille et réglages par morceau sont validés', () => {
  const ok = { id: 'c-abc', name: ' Mon  thème ', colors: ['#112233', '#AABBCC', '#334455', '#445566', '#556677'] };
  const s = sanitize({ customThemes: [ok, { ...ok, id: 'c-abc' }, { ...ok, id: 'a b' }, { ...ok, id: 'c-2', colors: ['rouge', '#fff', '#fff', '#fff', '#fff'] }], themeId: 'c-abc', font: 'mono', textScale: 1.2, backdrop: 'silk' });
  assert.equal(s.customThemes.length, 1); // doublon, id invalide et couleur invalide écartés
  assert.equal(s.customThemes[0].colors[1], '#aabbcc');
  assert.equal(s.themeId, 'c-abc');
  assert.deepEqual(sanitize({ themeId: '../x', font: 'Comic', textScale: 5, backdrop: 'x', customThemes: 'oui' }), {});
  assert.equal(sanitize({ customThemes: Array.from({ length: 40 }, (_, i) => ({ ...ok, id: 'c-' + i })) }).customThemes.length, 24);
  const t = sanitize({ trackOffsets: { a: 120.4, b: 0, c: 1e9, '': 5, d: 'x' } }).trackOffsets;
  assert.deepEqual(t, { a: 120 });
  assert.equal(sanitize(JSON.parse('{"trackOffsets":{"__proto__":{"x":1},"k":50}}')).trackOffsets.k, 50);
  assert.equal(({}).x, undefined);
});

test('nouveaux réglages : apprentissage, raccourci global', () => {
  const { sanitize } = require('../src/main/settings.js');
  const ok = sanitize({ learn: false, shortcut: false, learnedMs: 320 });
  assert.equal(ok.learn, false);
  assert.equal(ok.shortcut, false);
  assert.equal(ok.learnedMs, 320);
  const bad = sanitize({ learn: 'oui', shortcut: 1, learnedMs: 99999 });
  assert.ok(!('learn' in bad) && !('shortcut' in bad) && !('learnedMs' in bad));
});
