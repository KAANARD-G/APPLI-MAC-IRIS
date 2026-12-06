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
