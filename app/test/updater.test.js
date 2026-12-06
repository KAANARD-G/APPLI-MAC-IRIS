'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { compareVersions, parseRelease, createUpdater, INSTALL_SCRIPT, ASSET_NAME } = require('../src/main/updater.js');

const REPO = 'kaanard-g/appli-mac-iris';
const URL_OK = `https://github.com/KAANARD-G/APPLI-MAC-IRIS/releases/download/v1.2.0/${ASSET_NAME}`;

function release(over = {}, assetOver = {}) {
  return {
    tag_name: 'v1.2.0',
    draft: false,
    prerelease: false,
    body: 'Nouveautés',
    assets: [{ name: ASSET_NAME, size: 5, browser_download_url: URL_OK, digest: `sha256:${'b'.repeat(64)}`, ...assetOver }],
    ...over,
  };
}

test('compareVersions compare x.y.z et refuse le reste', () => {
  assert.equal(compareVersions('1.0.0', '1.0.1'), -1);
  assert.equal(compareVersions('v1.10.0', '1.9.9'), 1);
  assert.equal(compareVersions('2.0.0', '2.0.0'), 0);
  assert.equal(compareVersions('1.0', '1.0.0'), null);
  assert.equal(compareVersions('latest', '1.0.0'), null);
});

test('parseRelease accepte une Release valide de ce dépôt', () => {
  const r = parseRelease(release(), REPO);
  assert.equal(r.version, '1.2.0');
  assert.equal(r.size, 5);
  assert.equal(r.sha256, 'b'.repeat(64));
});

test('parseRelease lit l’empreinte sha256 fournie par GitHub', () => {
  const sha = 'a'.repeat(64);
  assert.equal(parseRelease(release({}, { digest: `sha256:${sha}` }), REPO).sha256, sha);
  assert.equal(parseRelease(release({}, { digest: 'md5:abc' }), REPO), null);
  assert.equal(parseRelease(release({}, { digest: null }), REPO), null);
});

test('parseRelease refuse brouillons, préversions, fichiers d’un autre dépôt ou hors https', () => {
  assert.equal(parseRelease(release({ draft: true }), REPO), null);
  assert.equal(parseRelease(release({ prerelease: true }), REPO), null);
  assert.equal(parseRelease(release({ tag_name: 'nightly' }), REPO), null);
  assert.equal(parseRelease(release({ assets: [] }), REPO), null);
  assert.equal(parseRelease(release({}, { browser_download_url: `https://github.com/pirate/autre/releases/download/v1.2.0/${ASSET_NAME}` }), REPO), null);
  assert.equal(parseRelease(release({}, { browser_download_url: `https://evil.example/KAANARD-G/APPLI-MAC-IRIS/releases/download/v1/${ASSET_NAME}` }), REPO), null);
  assert.equal(parseRelease(release({}, { browser_download_url: URL_OK.replace('https:', 'http:') }), REPO), null);
  assert.equal(parseRelease(null, REPO), null);
});

test('le script d’installation reçoit ses valeurs en arguments, jamais interpolées', () => {
  assert.match(INSTALL_SCRIPT, /PID="\$1"; DMG="\$2"; APP="\$3"/);
  assert.doesNotMatch(INSTALL_SCRIPT, /\$\{/);
});

function harness({ current = '1.0.0', rel = release(), body = Buffer.from('hello') } = {}) {
  const states = [];
  const calls = { spawn: null, quit: 0, urls: [] };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-up-test-'));
  const updater = createUpdater({
    repo: REPO,
    currentVersion: current,
    tmpDir: tmp,
    canInstall: true,
    appBundlePath: '/Applications/Iris.app',
    userAgent: 'Iris/test',
    fetch: async (url) => {
      calls.urls.push(url);
      if (url.startsWith('https://api.github.com/')) return new Response(JSON.stringify(Array.isArray(rel) ? rel : [rel]), { status: 200 });
      return new Response(body, { status: 200 });
    },
    spawn: (cmd, args) => { calls.spawn = { cmd, args }; },
    quit: () => { calls.quit++; },
    onState: (s) => states.push(s),
  });
  return { updater, states, calls, tmp };
}

test('check signale une version plus récente, et rien si on est à jour', async () => {
  const a = harness();
  assert.equal((await a.updater.check()).state, 'available');
  assert.equal(a.states.at(-1).version, '1.2.0');

  const b = harness({ current: '1.2.0' });
  assert.equal((await b.updater.check()).state, 'none');
  const c = harness({ current: '2.0.0' });
  assert.equal((await c.updater.check()).state, 'none');
});

test('install télécharge, vérifie l’empreinte, lance le script puis quitte', async () => {
  const body = Buffer.from('hello');
  const sha = crypto.createHash('sha256').update(body).digest('hex');
  const h = harness({ rel: release({}, { size: body.length, digest: `sha256:${sha}` }), body });
  try {
    await h.updater.check();
    await h.updater.install();
    assert.equal(h.calls.quit, 1);
    assert.equal(h.calls.spawn.cmd, '/bin/bash');
    const [script, pid, dmg, app] = h.calls.spawn.args;
    assert.equal(pid, String(process.pid));
    assert.equal(app, '/Applications/Iris.app');
    assert.equal(fs.readFileSync(dmg, 'utf8'), 'hello');
    assert.equal(fs.readFileSync(script, 'utf8'), INSTALL_SCRIPT);
    assert.equal(h.states.at(-1).state, 'installing');
  } finally {
    fs.rmSync(h.tmp, { recursive: true, force: true });
  }
});

test('install refuse un fichier dont l’empreinte ou la taille ne correspond pas', async () => {
  const bad = harness({ rel: release({}, { size: 5, digest: `sha256:${'0'.repeat(64)}` }) });
  const wrongSize = harness({ rel: release({}, { size: 999 }) });
  try {
    for (const h of [bad, wrongSize]) {
      await h.updater.check();
      await h.updater.install();
      assert.equal(h.calls.quit, 0);
      assert.equal(h.calls.spawn, null);
      assert.equal(h.states.at(-1).state, 'error');
      assert.deepEqual(fs.readdirSync(h.tmp), []); // le téléchargement partiel est supprimé
    }
  } finally {
    fs.rmSync(bad.tmp, { recursive: true, force: true });
    fs.rmSync(wrongSize.tmp, { recursive: true, force: true });
  }
});

test('sans installation possible (app non installée), install n’écrit rien', async () => {
  const states = [];
  const u = createUpdater({
    repo: REPO, currentVersion: '1.0.0', canInstall: false,
    fetch: async () => new Response(JSON.stringify([release()]), { status: 200 }),
    spawn: () => assert.fail('ne doit pas lancer de script'),
    quit: () => assert.fail('ne doit pas quitter'),
    onState: (s) => states.push(s),
  });
  await u.check();
  await u.install();
  assert.equal(states.at(-1).state, 'error');
});

test('check propose la plus récente release prête quand la dernière n’a pas encore son .dmg', async () => {
  const building = release({ tag_name: 'v1.3.0', assets: [] });
  const ready = release({ tag_name: 'v1.2.0' });
  const h = harness({ current: '1.0.0', rel: [building, ready] });
  const r = await h.updater.check();
  assert.equal(r.state, 'available');
  assert.equal(r.version, '1.2.0');
  // dès que le .dmg de la 1.3.0 est là, c'est elle qui est proposée
  const both = harness({ current: '1.0.0', rel: [release({ tag_name: 'v1.3.0' }), ready] });
  assert.equal((await both.updater.check()).version, '1.3.0');
  // rien de prêt et plus récent : « à jour », sans erreur
  assert.equal((await harness({ current: '1.2.0', rel: [building, ready] }).updater.check()).state, 'none');
});
