'use strict';

/*
 * Lecture du morceau en cours dans Spotify ou Musique (Apple Music) via JXA
 * (JavaScript for Automation, lancé avec /usr/bin/osascript).
 *
 * - On n'interroge une app que si elle est déjà lancée : jamais de lancement involontaire.
 * - Si macOS refuse l'accès (erreur -1743, permission « Automatisation »), on le signale
 *   pour que l'interface puisse guider l'utilisateur.
 */

const { execFile } = require('node:child_process');
const { EventEmitter } = require('node:events');

const PROBE_SCRIPT = `
(() => {
  const out = { players: [], denied: [] };
  const targets = [
    { name: 'Spotify', ms: true },
    { name: 'Music', ms: false },
  ];
  for (const t of targets) {
    let app;
    try {
      app = Application(t.name);
      if (!app.running()) continue;
    } catch (e) {
      if (/-1743|not authori/i.test(String(e))) out.denied.push(t.name);
      continue;
    }
    try {
      const state = String(app.playerState());
      const entry = { app: t.name, state, position: 0, track: null };
      if (!/stop/i.test(state)) {
        entry.position = Number(app.playerPosition()) || 0;
        const tr = app.currentTrack;
        const duration = Number(tr.duration());
        entry.track = {
          id: '',
          name: String(tr.name() || ''),
          artist: String(tr.artist() || ''),
          album: String(tr.album() || ''),
          duration: t.ms ? duration / 1000 : duration,
          artwork: '',
        };
        try { entry.track.id = String(t.ms ? tr.id() : tr.persistentID()); } catch (e) {}
        if (t.ms) { try { entry.track.artwork = String(tr.artworkUrl() || ''); } catch (e) {} }
      }
      out.players.push(entry);
    } catch (e) {
      if (/-1743|not authori/i.test(String(e))) out.denied.push(t.name);
    }
  }
  return JSON.stringify(out);
})()
`;

function normalizeState(raw) {
  const s = String(raw);
  // Spotify renvoie des codes ('kPSP' = lecture, 'kPSp' = pause) ; Musique renvoie des mots.
  if (s === 'playing' || s === 'kPSP') return 'playing';
  if (s === 'paused' || s === 'kPSp') return 'paused';
  return 'stopped';
}

/** Transforme la sortie JSON du script en { players, denied }. */
function parseProbe(stdout) {
  const text = String(stdout || '').trim();
  if (!text) return { players: [], denied: [] };
  const data = JSON.parse(text);
  return {
    players: Array.isArray(data.players) ? data.players : [],
    denied: Array.isArray(data.denied) ? data.denied : [],
  };
}

const ARTWORK_HOST = 'i.scdn.co';

function safeArtwork(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === ARTWORK_HOST ? u.href : '';
  } catch {
    return '';
  }
}

function toPlayback(player) {
  const state = normalizeState(player.state);
  const tr = player.track;
  if (state === 'stopped' || !tr || !tr.name) return null;

  const source = player.app === 'Spotify' ? 'spotify' : 'music';
  const isAd = source === 'spotify' && /^spotify:ad:/.test(tr.id);
  const duration = Number.isFinite(tr.duration) && tr.duration > 0 ? tr.duration : 0;
  return {
    state,
    source,
    position: Math.max(0, Number(player.position) || 0),
    track: {
      key: `${source}:${tr.id || [tr.name, tr.artist, tr.album].join('|')}`,
      title: tr.name,
      artist: tr.artist,
      album: tr.album,
      duration,
      artwork: safeArtwork(tr.artwork),
      isAd,
    },
  };
}

/** Choisit le lecteur à afficher : en lecture d'abord, puis en pause. */
function pickPlayback(players) {
  const all = players.map(toPlayback).filter(Boolean);
  return all.find((p) => p.state === 'playing') || all.find((p) => p.state === 'paused') || null;
}

class NowPlayingPoller extends EventEmitter {
  constructor({ intervalMs = 900, run = runOsascript } = {}) {
    super();
    this.intervalMs = intervalMs;
    this.run = run;
    this.timer = null;
    this.stopped = true;
    this.emptyStreak = 0;
  }

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this._tick();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  async _tick() {
    const startedAt = Date.now();
    let event;
    try {
      const probe = parseProbe(await this.run());
      const playback = pickPlayback(probe.players);
      if (playback) {
        // La position a été lue au milieu de l'appel : on rattrape le temps écoulé depuis.
        const latency = (Date.now() - startedAt) / 2000;
        if (playback.state === 'playing') playback.position += latency;
        playback.latency = (Date.now() - startedAt) / 1000; // sert à pondérer le relevé (rapide = fiable)
        event = playback;
        this.emptyStreak = 0;
      } else {
        event = { state: 'idle', denied: probe.denied };
        this.emptyStreak++;
      }
    } catch (err) {
      event = { state: 'idle', denied: [], error: String(err && err.message ? err.message : err) };
      this.emptyStreak++;
    }
    if (this.stopped) return;
    this.emit('update', event);
    // Rien à lire : on se calme un peu pour économiser la batterie.
    const wait = this.emptyStreak > 3 ? this.intervalMs * 2.5 : this.intervalMs;
    this.timer = setTimeout(() => this._tick(), wait);
  }
}

function runOsascript() {
  return new Promise((resolve, reject) => {
    execFile(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', PROBE_SCRIPT],
      { timeout: 4000, maxBuffer: 1024 * 1024 },
      (err, stdout) => (err ? reject(err) : resolve(stdout)),
    );
  });
}

module.exports = { NowPlayingPoller, parseProbe, pickPlayback, toPlayback, normalizeState, safeArtwork, PROBE_SCRIPT };
