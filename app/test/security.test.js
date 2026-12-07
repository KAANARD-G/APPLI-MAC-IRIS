'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', 'src');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('CSP de la fenêtre : stricte, sans « unsafe-* » ni hôte distant', () => {
  const html = read('renderer/index.html');
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.ok(!/unsafe-/.test(csp), 'pas de unsafe-inline / unsafe-eval');
  assert.ok(!/https?:/.test(csp), 'aucun hôte distant autorisé (les pochettes passent par le processus principal)');
  assert.doesNotMatch(csp, /connect-src/);
});

test('fenêtre : isolation, bac à sable, navigation et pop-ups refusés', () => {
  const main = read('main/main.js');
  assert.match(main, /contextIsolation: true/);
  assert.match(main, /sandbox: true/);
  assert.match(main, /nodeIntegration: false/);
  assert.match(main, /setWindowOpenHandler\(\(\) => \(\{ action: 'deny' \}\)\)/);
  assert.match(main, /will-navigate/);
});

test('le moteur de rendu n’utilise ni innerHTML ni eval', () => {
  for (const f of ['renderer/app.js', 'renderer/panel.js', 'renderer/shared/lyrics-view.js', 'renderer/shared/kinetic-view.js', 'renderer/shared/theme.js']) {
    const src = read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.ok(!/\binnerHTML\b|\bouterHTML\b|insertAdjacentHTML|document\.write|\beval\(|new Function/.test(src), `${f} contient un puits dangereux`);
  }
});

test('tous les gestionnaires IPC vérifient l’expéditeur', () => {
  const main = read('main/main.js');
  const handlers = main.match(/ipcMain\.(?:handle|on)\('iris:[^']+', \(event[^{]*\{[\s\S]*?\n  \}\)/g) || [];
  assert.ok(handlers.length >= 10);
  for (const h of handlers) assert.match(h, /isTrusted\(event\)/, h.split('\n')[0]);
});
