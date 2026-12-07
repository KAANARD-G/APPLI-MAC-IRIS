'use strict';

const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawn, execFile, execFileSync } = require('node:child_process');
const { app, BrowserWindow, globalShortcut, Menu, Notification, Tray, clipboard, dialog, ipcMain, nativeImage, net, session, shell } = require('electron');

const { NowPlayingPoller } = require('./nowplaying');
const { createLyricsClient } = require('./lyrics');
const { createSettings } = require('./settings');
const { createUpdater } = require('./updater');
const { coverColor, SIZE: COVER_SIZE } = require('./cover');

const IS_MAC = process.platform === 'darwin';
const INDEX_FILE = path.join(__dirname, '..', 'renderer', 'index.html');
const INDEX_URL = pathToFileURL(INDEX_FILE).href;
const AUTOMATION_PANE = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Automation';
const DEMO = process.env.IRIS_DEMO === '1' || process.argv.includes('--demo');
const REPO = 'kaanard-g/appli-mac-iris';
const RELEASES_URL = `https://github.com/${REPO}/releases/latest`;

let win = null;
let settings = null;
let lyricsClient = null;
let poller = null;
let updater = null;
let menu = null;
let tray = null;
let focusOn = false; // le mode Concentration a été activé par Iris (il faut le couper à la fin)

// Dernier état connu, renvoyé si la fenêtre se recharge.
const last = { playback: null, lyrics: null, update: null, cover: null };
const coverCache = new Map(); // clé du morceau → couleur dominante de la pochette
const current = { key: null, track: null, token: 0 };

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

// ---- Communication vers la fenêtre ------------------------------------

function send(payload) {
  if (win && !win.isDestroyed()) win.webContents.send('iris:event', payload);
}

function isTrusted(event) {
  return event.senderFrame && event.senderFrame.url === INDEX_URL;
}

// ---- Paroles -----------------------------------------------------------

async function loadLyrics(track) {
  const token = ++current.token;
  const emit = (payload) => {
    last.lyrics = { type: 'lyrics', key: track.key, ...payload };
    send(last.lyrics);
  };

  if (track.isAd) return emit({ status: 'ad' });
  emit({ status: 'loading' });
  try {
    const result = await lyricsClient.find(track);
    if (token === current.token) emit(result);
  } catch (err) {
    if (token === current.token) emit({ status: 'error' });
  }
}

let idleStreak = 0;

function onPlayback(ev) {
  if (ev.state === 'idle') {
    // Un raté ponctuel de lecture ne doit pas vider l'écran : on attend deux relevés vides d'affilée.
    if (++idleStreak < 2) return;
    // On oublie le morceau : s'il reprend plus tard, ses paroles seront renvoyées (depuis le cache).
    current.key = null;
    current.track = null;
    last.lyrics = null;
    last.playback = { type: 'playback', state: 'idle', denied: ev.denied || [] };
    send(last.playback);
    updateTray();
    return;
  }
  idleStreak = 0;
  last.playback ={ type: 'playback', state: ev.state, source: ev.source, position: ev.position, latency: ev.latency, track: ev.track };
  send(last.playback);

  if (ev.track.key !== current.key) {
    current.key = ev.track.key;
    current.track = ev.track;
    loadLyrics(ev.track);
    loadCover(ev.track);
    updateTray();
  }
}

// ---- Pochette (thème « Pochette ») ----------------------------------------

async function loadCover(track) {
  last.cover = null;
  if (!track.artwork) return;
  let color = coverCache.get(track.key);
  if (color === undefined) {
    try {
      color = await coverColor(track.artwork, {
        fetch: (url, init) => net.fetch(url, init),
        toBitmap: (buf) => {
          const img = nativeImage.createFromBuffer(buf);
          if (img.isEmpty()) return null;
          const small = img.resize({ width: COVER_SIZE, height: COVER_SIZE, quality: 'good' });
          return { data: small.toBitmap(), width: COVER_SIZE, height: COVER_SIZE };
        },
      });
    } catch {
      color = null;
    }
    coverCache.set(track.key, color);
    if (coverCache.size > 80) coverCache.delete(coverCache.keys().next().value);
  }
  if (!color || !current.track || current.track.key !== track.key) return;
  last.cover = { type: 'cover', key: track.key, color };
  send(last.cover);
}

// ---- Barre de menus (macOS) ---------------------------------------------------

function trayLabel() {
  const t = current.track;
  if (!t) return '';
  const text = `${t.title} — ${t.artist}`;
  return text.length > 38 ? `${text.slice(0, 37)}…` : text;
}

function updateTray() {
  if (!tray) return;
  try {
    tray.setTitle(trayLabel() ? ` ${trayLabel()}` : '');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: current.track ? `♪ ${current.track.title}` : 'Aucun morceau', sublabel: current.track ? current.track.artist : undefined, enabled: false },
      { type: 'separator' },
      { label: 'Afficher Iris', click: () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } else createWindow(); } },
      { label: 'Style : mot par mot', type: 'radio', checked: settings.get().style === 'mots', click: () => setStyle('mots') },
      { label: 'Style : lignes', type: 'radio', checked: settings.get().style === 'lignes', click: () => setStyle('lignes') },
      { type: 'separator' },
      { label: 'Thème : auto (change à chaque morceau)', type: 'radio', checked: settings.get().themeId === 'auto', click: () => setTheme('auto') },
      { label: 'Thème : couleurs de la pochette', type: 'radio', checked: settings.get().themeId === 'pochette', click: () => setTheme('pochette') },
      { label: 'Toujours au premier plan', type: 'checkbox', checked: settings.get().alwaysOnTop, click: (item) => setPin(item.checked) },
      { type: 'separator' },
      { label: 'Quitter Iris', click: () => app.quit() },
    ]));
  } catch {
    // la barre de menus est un confort : jamais bloquant
  }
}

function buildTray() {
  if (!IS_MAC) return;
  try {
    tray = new Tray(nativeImage.createEmpty()); // texte seul : « ♪ titre — artiste »
    tray.setToolTip('Iris');
    updateTray();
  } catch {
    tray = null;
  }
}

function setTheme(id) {
  settings.update({ themeId: id });
  send({ type: 'settings', settings: settings.get() });
  updateTray();
}

// ---- Préférences -------------------------------------------------------

function setPin(value) {
  const on = !!value;
  if (win && !win.isDestroyed()) win.setAlwaysOnTop(on, 'floating');
  settings.update({ alwaysOnTop: on });
  const item = menu && menu.getMenuItemById('pin');
  if (item) item.checked = on;
  send({ type: 'settings', settings: settings.get() });
  updateTray();
}

function setStyle(value) {
  const style = value === 'lignes' ? 'lignes' : 'mots';
  settings.update({ style });
  if (menu) {
    const item = menu.getMenuItemById('style-' + style);
    if (item) item.checked = true;
  }
  send({ type: 'settings', settings: settings.get() });
  updateTray();
}

// ---- Mises à jour --------------------------------------------------------

// Reçoit les états du module updater : bandeau dans la fenêtre, et boîtes de dialogue pour une
// recherche lancée à la main (menu). La vérification automatique, elle, reste silencieuse.
function onUpdateState(s) {
  if (s.state === 'available' || s.state === 'downloading' || s.state === 'installing' || s.state === 'error') {
    last.update = { type: 'update', ...s };
    send(last.update);
  } else {
    last.update = null;
    send({ type: 'update', state: 'none' });
  }
  if (s.silent) return;

  const parent = win && !win.isDestroyed() ? win : undefined;
  if (s.state === 'none') {
    dialog.showMessageBox(parent, { type: 'info', message: 'Iris est à jour.', detail: `Tu utilises la dernière version (${app.getVersion()}).`, buttons: ['OK'] });
  } else if (s.state === 'error' && s.message) {
    dialog.showMessageBox(parent, { type: 'warning', message: s.message, buttons: ['OK'] });
  } else if (s.state === 'available') {
    dialog
      .showMessageBox(parent, {
        type: 'info',
        message: `Iris ${s.version} est disponible.`,
        detail: s.canInstall ? 'Iris va télécharger la mise à jour, se fermer, puis se relancer toute seule.' : 'Télécharge la nouvelle version depuis la page des versions.',
        buttons: [s.canInstall ? 'Mettre à jour' : 'Télécharger', 'Plus tard'],
        defaultId: 0,
        cancelId: 1,
      })
      .then(({ response }) => {
        if (response !== 0) return;
        if (s.canInstall) updater.install();
        else shell.openExternal(RELEASES_URL);
      });
  }
}

// ---- Fenêtre & menu ----------------------------------------------------

function buildMenu() {
  const template = [
    ...(IS_MAC
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about', label: 'À propos d’Iris' },
              { label: 'Rechercher les mises à jour…', click: () => updater && updater.check() },
              { type: 'separator' },
              { role: 'hide', label: 'Masquer Iris' },
              { role: 'hideOthers', label: 'Masquer les autres' },
              { role: 'unhide', label: 'Tout afficher' },
              { type: 'separator' },
              { role: 'quit', label: 'Quitter Iris' },
            ],
          },
        ]
      : []),
    {
      label: 'Affichage',
      submenu: [
        {
          id: 'pin',
          label: 'Toujours au premier plan',
          type: 'checkbox',
          accelerator: 'Alt+CmdOrCtrl+P',
          checked: settings.get().alwaysOnTop,
          click: (item) => setPin(item.checked),
        },
        { type: 'separator' },
        { id: 'style-mots', label: 'Paroles mot par mot', type: 'radio', accelerator: 'CmdOrCtrl+1', checked: settings.get().style === 'mots', click: () => setStyle('mots') },
        { id: 'style-lignes', label: 'Paroles en lignes', type: 'radio', accelerator: 'CmdOrCtrl+2', checked: settings.get().style === 'lignes', click: () => setStyle('lignes') },
        { type: 'separator' },
        { role: 'zoomIn', label: 'Agrandir le texte' },
        { role: 'zoomOut', label: 'Réduire le texte' },
        { role: 'resetZoom', label: 'Taille réelle' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Plein écran' },
      ],
    },
    { role: 'windowMenu', label: 'Fenêtre' },
  ];
  menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1080,
    height: 720,
    minWidth: 420,
    minHeight: 360,
    show: false,
    backgroundColor: '#08111c',
    title: 'Iris',
    titleBarStyle: IS_MAC ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 18, y: 20 },
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  win.once('ready-to-show', () => win.show());
  win.setAlwaysOnTop(settings.get().alwaysOnTop, 'floating');

  // La fenêtre ne doit jamais naviguer ailleurs ni en ouvrir d'autres.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  win.webContents.on('did-finish-load', () => {
    if (last.playback) send(last.playback);
    if (last.lyrics) send(last.lyrics);
    if (last.update) send(last.update);
    if (last.cover) send(last.cover);
  });

  win.on('closed', () => {
    win = null;
  });

  win.loadFile(INDEX_FILE);
}

// ---- IPC ---------------------------------------------------------------

function registerIpc() {
  ipcMain.handle('iris:getInfo', (event) => {
    if (!isTrusted(event)) return null;
    return { version: app.getVersion(), platform: process.platform, demo: DEMO, settings: settings.get() };
  });

  ipcMain.handle('iris:setSettings', (event, partial) => {
    if (!isTrusted(event)) return null;
    if (partial && typeof partial === 'object' && typeof partial.alwaysOnTop === 'boolean') setPin(partial.alwaysOnTop);
    if (partial && typeof partial === 'object' && ['mots', 'lignes'].includes(partial.style)) setStyle(partial.style);
    const result = settings.update(partial);
    if (partial && typeof partial === 'object' && 'shortcut' in partial) syncShortcut();
    return result;
  });

  ipcMain.on('iris:retryLyrics', (event) => {
    if (!isTrusted(event) || !current.track) return;
    lyricsClient.forget(current.track.key);
    loadLyrics(current.track);
  });

  // Autre version des paroles (autre enregistrement, édition radio…)
  ipcMain.on('iris:cycleLyrics', async (event) => {
    if (!isTrusted(event) || !current.track) return;
    const track = current.track;
    try {
      const result = await lyricsClient.cycle(track);
      if (result && current.track && current.track.key === track.key) {
        last.lyrics = { type: 'lyrics', key: track.key, ...result };
        send(last.lyrics);
      }
    } catch {
      // réseau indisponible : on garde les paroles actuelles
    }
  });

  // Copie d'un code de thème dans le presse-papiers (la page n'y a pas accès directement)
  ipcMain.on('iris:copyText', (event, text) => {
    if (isTrusted(event) && typeof text === 'string' && text.length <= 600) clipboard.writeText(text);
  });

  // ---- Capture d'écran de la fenêtre + plein écran « concert » ----
  ipcMain.handle('iris:capture', async (event) => {
    if (!isTrusted(event) || !win) return null;
    try {
      const img = await win.webContents.capturePage();
      if (img.isEmpty()) return null;
      const d = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const name = `Iris ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}.png`;
      const dir = app.getPath('pictures');
      require('node:fs').writeFileSync(path.join(dir, name), img.toPNG());
      clipboard.writeImage(img);
      return name;
    } catch {
      return null;
    }
  });
  ipcMain.on('iris:fullscreen', (event, on) => {
    if (isTrusted(event) && win && typeof on === 'boolean') win.setFullScreen(on);
  });

  // ---- Mode étudiant ----
  const FOCUS_TEXTS = {
    'work-end': ['Pause !', 'Bien joué : prends quelques minutes pour souffler.'],
    'break-end': ['On reprend', 'La pause est finie : c’est reparti pour une série.'],
    done: ['Séance terminée', 'Toutes les séries sont faites. Bravo !'],
  };
  ipcMain.on('iris:focusNotify', (event, kind) => {
    if (!isTrusted(event) || !Object.prototype.hasOwnProperty.call(FOCUS_TEXTS, kind) || !Notification.isSupported()) return;
    const [title, body] = FOCUS_TEXTS[kind];
    new Notification({ title, body, silent: false }).show();
  });

  // Mode Concentration : macOS ne permet pas à une app de l'activer elle-même. On lance donc deux Raccourcis
  // que l'utilisateur crée une fois (« Iris Concentration On » / « Iris Concentration Off »). Noms fixes.
  ipcMain.handle('iris:focusMode', (event, on) => new Promise((resolve) => {
    if (!isTrusted(event) || !IS_MAC) return resolve(false);
    if (on && !settings.get().focusDnd) return resolve(true); // réglage coupé : rien à faire
    if (!on && !focusOn) return resolve(true);
    execFile('/usr/bin/shortcuts', ['run', on ? 'Iris Concentration On' : 'Iris Concentration Off'], { timeout: 8000 }, (err) => {
      if (!err) focusOn = !!on;
      resolve(!err);
    });
  }));

  ipcMain.on('iris:openShortcuts', (event) => {
    if (isTrusted(event) && IS_MAC) shell.openExternal('shortcuts://');
  });

  ipcMain.on('iris:installUpdate', (event) => {
    if (isTrusted(event) && updater) updater.install();
  });

  ipcMain.on('iris:openReleases', (event) => {
    if (isTrusted(event)) shell.openExternal(RELEASES_URL);
  });

  ipcMain.on('iris:openAutomationSettings', (event) => {
    if (!isTrusted(event) || !IS_MAC) return;
    shell.openExternal(AUTOMATION_PANE);
  });
}

// ---- Démarrage ---------------------------------------------------------

app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

// Raccourci global ⌥⌘I : afficher / masquer Iris depuis n'importe quelle app.
function syncShortcut() {
  globalShortcut.unregisterAll();
  if (!settings || !settings.get().shortcut) return;
  try {
    globalShortcut.register('CommandOrControl+Alt+I', () => {
      if (win && win.isVisible() && win.isFocused()) win.hide();
      else if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } else createWindow();
    });
  } catch { /* raccourci déjà pris : sans conséquence */ }
}

app.whenReady().then(() => {
  app.setAboutPanelOptions({
    applicationName: 'Iris',
    applicationVersion: app.getVersion(),
    copyright: 'Paroles fournies par LRCLIB (lrclib.net). Iris n’est affilié ni à Spotify ni à Apple.',
  });

  // Aucune permission web (caméra, micro, géoloc…) n'est jamais nécessaire.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);

  settings = createSettings(app.getPath('userData'));
  syncShortcut();
  lyricsClient = createLyricsClient({
    fetch: (url, init) => net.fetch(url, init),
    userAgent: `Iris/${app.getVersion()}`,
  });

  // Le .app en cours d'exécution : …/Iris.app/Contents/MacOS/Iris → …/Iris.app
  const bundle = path.resolve(app.getPath('exe'), '..', '..', '..');
  updater = createUpdater({
    fetch: (url, init) => net.fetch(url, init),
    repo: REPO,
    currentVersion: app.getVersion(),
    userAgent: `Iris/${app.getVersion()}`,
    // Le remplacement automatique n'a de sens que pour l'app installée (pas en développement).
    canInstall: IS_MAC && app.isPackaged && bundle.endsWith('.app'),
    appBundlePath: bundle,
    spawn: (cmd, args) => spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref(),
    quit: () => app.quit(),
    onState: onUpdateState,
  });
  if (IS_MAC && !DEMO && app.isPackaged) updater.startAutoCheck();

  registerIpc();
  buildMenu();
  buildTray();
  createWindow();

  // La lecture du morceau en cours passe par osascript : elle n'existe que sur macOS.
  if (IS_MAC && !DEMO) {
    poller = new NowPlayingPoller();
    poller.on('update', onPlayback);
    poller.start();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('will-quit', () => globalShortcut.unregisterAll());

app.on('before-quit', () => {
  // On ne laisse pas le mode Concentration allumé après avoir quitté Iris.
  if (focusOn && IS_MAC) {
    try { execFileSync('/usr/bin/shortcuts', ['run', 'Iris Concentration Off'], { timeout: 4000 }); } catch { /* tant pis */ }
    focusOn = false;
  }
});

app.on('window-all-closed', () => {
  if (poller) poller.stop();
  if (updater) updater.stop();
  app.quit();
});
