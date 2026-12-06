'use strict';

/*
 * Mise à jour d'Iris depuis les Releases GitHub.
 *
 * Pourquoi pas electron-updater : sur macOS il repose sur Squirrel.Mac, qui refuse de remplacer une
 * app qui n'est pas signée avec un certificat Developer ID. Iris est signée « ad hoc » (voir README),
 * on remplace donc nous-mêmes le .app : on télécharge le .dmg de la dernière Release, on quitte, et un
 * petit script copie la nouvelle version à la place de l'ancienne puis relance Iris.
 * (Un fichier téléchargé par l'app elle-même n'a pas le marqueur de quarantaine : pas d'avertissement
 * Gatekeeper au relancement.)
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const ASSET_NAME = 'Iris-macOS.dmg';
const SIX_HOURS = 6 * 60 * 60 * 1000;

// ---- Fonctions pures (testées) ------------------------------------------------------------------

/** Compare deux versions « x.y.z » : -1, 0 ou 1. Renvoie null si l'une n'est pas valide. */
function compareVersions(a, b) {
  const parse = (v) => {
    const m = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(String(v).trim());
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  };
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

/**
 * Extrait de la réponse de l'API GitHub (releases/latest) ce dont on a besoin, ou null si la Release
 * n'est pas utilisable. On n'accepte qu'un fichier de ce dépôt, en https.
 */
function parseRelease(json, repo) {
  if (!json || typeof json !== 'object' || json.draft || json.prerelease) return null;
  const tag = String(json.tag_name || '');
  if (compareVersions(tag, '0.0.0') === null) return null;

  const asset = (Array.isArray(json.assets) ? json.assets : []).find((a) => a && a.name === ASSET_NAME);
  if (!asset) return null;

  let url;
  try {
    url = new URL(String(asset.browser_download_url));
  } catch {
    return null;
  }
  const expectedPrefix = `/${repo}/releases/download/`.toLowerCase();
  if (url.protocol !== 'https:' || url.hostname !== 'github.com' || !url.pathname.toLowerCase().startsWith(expectedPrefix)) {
    return null;
  }

  const size = Number(asset.size);
  if (!Number.isFinite(size) || size <= 0) return null;

  // L'empreinte sha256 fournie par GitHub est obligatoire : sans elle, rien ne prouve que le fichier est intact.
  const digest = /^sha256:([0-9a-f]{64})$/i.exec(String(asset.digest || ''));
  if (!digest) return null;
  return {
    version: tag.replace(/^v/, ''),
    url: url.href,
    size,
    sha256: digest[1].toLowerCase(),
    notes: typeof json.body === 'string' ? json.body.slice(0, 1500) : '',
  };
}

/** Script de remplacement lancé après la fermeture d'Iris. Reçoit ses arguments sans interpolation. */
const INSTALL_SCRIPT = `#!/bin/bash
# $1 = pid d'Iris, $2 = fichier .dmg, $3 = chemin du Iris.app à remplacer
PID="$1"; DMG="$2"; APP="$3"
for _ in $(seq 1 100); do kill -0 "$PID" 2>/dev/null || break; sleep 0.3; done

MNT="$(mktemp -d)"
OK=0
if hdiutil attach "$DMG" -nobrowse -readonly -quiet -mountpoint "$MNT"; then
  SRC="$MNT/Iris.app"
  NEW="$APP.maj.$$"
  OLD="$APP.ancienne.$$"
  # On ne remplace l'app que si la copie est bien un Iris.app dont la signature est intacte.
  if [ -d "$SRC" ] && ditto "$SRC" "$NEW" && xattr -cr "$NEW" \\
     && /usr/bin/codesign --verify --deep --strict "$NEW" \\
     && [ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$NEW/Contents/Info.plist" 2>/dev/null)" = "app.irislyrics.mac" ] \\
     && mv "$APP" "$OLD"; then
    if mv "$NEW" "$APP"; then OK=1; rm -rf "$OLD"; else mv "$OLD" "$APP"; fi
  fi
  rm -rf "$NEW"
  hdiutil detach "$MNT" -quiet -force 2>/dev/null
fi
rmdir "$MNT" 2>/dev/null

if [ "$OK" = 1 ]; then
  rm -f "$DMG"
  open "$APP"
else
  # Impossible d'écrire dans le dossier d'installation : on ouvre le .dmg pour une installation à la main.
  open "$DMG"
fi
`;

// ---- Mise à jour -------------------------------------------------------------------------------------

/**
 * deps : { fetch, repo, currentVersion, tmpDir?, canInstall, appBundlePath, spawn, quit, userAgent, now? }
 * Émet l'état via onState({ state, ... }) : checking | none | available | downloading | installing | error.
 */
function createUpdater(deps) {
  const { fetch, repo, currentVersion, onState } = deps;
  let release = null;
  let busy = false;
  let timer = null;

  const emit = (s) => { if (onState) onState(s); };

  async function check({ silent = false } = {}) {
    if (busy) return release ? { state: 'available', version: release.version } : { state: 'none' };
    try {
      // On lit les dernières releases (pas seulement « latest ») : pendant que GitHub compile le .dmg d'une
      // version qui vient d'être publiée, elle n'a pas encore son fichier. On propose alors la plus récente
      // qui est prête, au lieu de répondre à tort « Iris est à jour ».
      const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=10`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': deps.userAgent || 'Iris' },
      });
      if (res.status === 404) {
        emit({ state: 'none', silent });
        return { state: 'none' };
      }
      if (!res.ok) throw new Error(`GitHub ${res.status}`);
      const list = await res.json();
      let parsed = null;
      for (const item of Array.isArray(list) ? list : []) {
        const r = parseRelease(item, repo);
        if (r && (!parsed || compareVersions(r.version, parsed.version) === 1)) parsed = r;
      }
      if (!parsed || compareVersions(parsed.version, currentVersion) !== 1) {
        release = null;
        emit({ state: 'none', silent });
        return { state: 'none' };
      }
      release = parsed;
      const info = { state: 'available', version: parsed.version, notes: parsed.notes, silent, canInstall: !!deps.canInstall };
      emit(info);
      return info;
    } catch (err) {
      const info = { state: 'error', message: 'Impossible de vérifier les mises à jour.', silent };
      emit(info);
      return info;
    }
  }

  /** Télécharge le .dmg (vérifie taille et empreinte), prépare le script, puis demande à quitter. */
  async function install() {
    if (busy || !release) return;
    if (!deps.canInstall) {
      emit({ state: 'error', message: 'Mise à jour automatique indisponible : télécharge la nouvelle version depuis le site.' });
      return;
    }
    busy = true;
    const dir = fs.mkdtempSync(path.join(deps.tmpDir || os.tmpdir(), 'iris-maj-'));
    const dmg = path.join(dir, ASSET_NAME);
    try {
      emit({ state: 'downloading', version: release.version, progress: 0 });
      const res = await fetch(release.url, { headers: { 'User-Agent': deps.userAgent || 'Iris' } });
      if (!res.ok || !res.body) throw new Error(`téléchargement ${res.status}`);

      const hash = crypto.createHash('sha256');
      let received = 0;
      let lastEmit = 0;
      const source = Readable.fromWeb(res.body);
      source.on('data', (chunk) => {
        hash.update(chunk);
        received += chunk.length;
        const now = Date.now();
        if (now - lastEmit > 250) {
          lastEmit = now;
          emit({ state: 'downloading', version: release.version, progress: Math.min(1, received / release.size) });
        }
      });
      await pipeline(source, fs.createWriteStream(dmg, { mode: 0o600 }));

      if (received !== release.size) throw new Error('taille inattendue');
      if (hash.digest('hex') !== release.sha256) throw new Error('empreinte incorrecte');

      const script = path.join(dir, 'installer.sh');
      fs.writeFileSync(script, INSTALL_SCRIPT, { mode: 0o700 });
      emit({ state: 'installing', version: release.version });
      deps.spawn('/bin/bash', [script, String(process.pid), dmg, deps.appBundlePath]);
      deps.quit();
    } catch (err) {
      fs.rmSync(dir, { recursive: true, force: true });
      busy = false;
      emit({ state: 'error', message: 'La mise à jour a échoué. Réessaie, ou télécharge la version depuis le site.' });
    }
  }

  function startAutoCheck(firstDelayMs = 8000) {
    stop();
    const loop = () => {
      check({ silent: true }).finally(() => {
        timer = setTimeout(loop, SIX_HOURS);
        if (timer.unref) timer.unref();
      });
    };
    timer = setTimeout(loop, firstDelayMs);
    if (timer.unref) timer.unref();
  }

  function stop() {
    if (timer) clearTimeout(timer);
    timer = null;
  }

  return { check, install, startAutoCheck, stop };
}

module.exports = { ASSET_NAME, INSTALL_SCRIPT, compareVersions, parseRelease, createUpdater };
