'use strict';

/* Préférences persistées dans <userData>/settings.json (petit fichier JSON, aucune donnée personnelle). */

const fs = require('node:fs');
const path = require('node:path');

const STYLES = ['mots', 'lignes'];
const BACKDROPS = ['auto', 'silk', 'aura'];
const FONTS = ['defaut', 'systeme', 'arrondie', 'serif', 'mono'];
const MARKERS = ['off', 'jaune', 'accent']; // surligneur derrière le mot chanté
const MAX_CUSTOM_THEMES = 24;
const MAX_TRACK_OFFSETS = 300;

const DEFAULTS = {
  alwaysOnTop: false,
  offsetMs: 0, // décalage global (latence audio : Bluetooth, enceintes…)
  style: 'mots',
  themeId: 'auto', // 'auto' = une ambiance différente à chaque morceau
  customThemes: [],
  backdrop: 'auto', // 'auto' = halos pour « mots », soie pour « lignes »
  font: 'defaut',
  marker: 'off',
  textScale: 1,
  focusWork: 25, // mode étudiant : minutes de travail, de pause, nombre de séries
  focusBreak: 5,
  focusRounds: 4,
  focusDim: true, // paroles discrètes pendant le travail
  focusDnd: false, // active le mode Concentration (via un Raccourci) pendant le travail
  learn: true, // apprend de tes corrections « Caler » pour avancer / retarder tous les morceaux
  learnedMs: 0,
  shortcut: true, // raccourci global ⌥⌘I pour afficher / masquer Iris
  trackOffsets: {}, // réglage fin mémorisé par morceau : { clé du morceau: ms }
};

const HEX = /^#[0-9a-f]{6}$/i;
const THEME_ID = /^[a-z0-9_-]{1,40}$/;
const NONE = Symbol('invalide');

const isNum = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

/** Chaque entrée renvoie la valeur nettoyée, ou NONE si elle est inutilisable. */
const NORMALIZERS = {
  alwaysOnTop: (v) => (typeof v === 'boolean' ? v : NONE),
  offsetMs: (v) => (isNum(v, -10000, 10000) ? v : NONE),
  style: (v) => (STYLES.includes(v) ? v : NONE),
  backdrop: (v) => (BACKDROPS.includes(v) ? v : NONE),
  font: (v) => (FONTS.includes(v) ? v : NONE),
  marker: (v) => (MARKERS.includes(v) ? v : NONE),
  focusWork: (v) => (Number.isInteger(v) && v >= 1 && v <= 120 ? v : NONE),
  focusBreak: (v) => (Number.isInteger(v) && v >= 1 && v <= 60 ? v : NONE),
  focusRounds: (v) => (Number.isInteger(v) && v >= 1 && v <= 12 ? v : NONE),
  focusDim: (v) => (typeof v === 'boolean' ? v : NONE),
  focusDnd: (v) => (typeof v === 'boolean' ? v : NONE),
  learn: (v) => (typeof v === 'boolean' ? v : NONE),
  shortcut: (v) => (typeof v === 'boolean' ? v : NONE),
  learnedMs: (v) => (isNum(v, -1500, 1500) ? Math.round(v) : NONE),
  textScale: (v) => (isNum(v, 0.7, 1.4) ? Math.round(v * 100) / 100 : NONE),
  themeId: (v) => (typeof v === 'string' && THEME_ID.test(v) ? v : NONE),
  customThemes(v) {
    if (!Array.isArray(v)) return NONE;
    const seen = new Set();
    const out = [];
    for (const t of v) {
      if (out.length >= MAX_CUSTOM_THEMES) break;
      if (!t || typeof t !== 'object' || typeof t.id !== 'string' || !THEME_ID.test(t.id) || seen.has(t.id)) continue;
      if (!Array.isArray(t.colors) || t.colors.length !== 5 || !t.colors.every((c) => typeof c === 'string' && HEX.test(c))) continue;
      const name = typeof t.name === 'string' ? t.name.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 24) : '';
      seen.add(t.id);
      out.push({ id: t.id, name: name || 'Mon thème', colors: t.colors.map((c) => c.toLowerCase()) });
    }
    return out;
  },
  trackOffsets(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return NONE;
    const entries = Object.entries(v)
      .filter(([k, ms]) => k.length > 0 && k.length <= 200 && isNum(ms, -10000, 10000) && ms !== 0)
      .slice(-MAX_TRACK_OFFSETS);
    return Object.fromEntries(entries.map(([k, ms]) => [k, Math.round(ms)]));
  },
};

/** Ne garde que les clés connues et valides (les valeurs viennent du processus de rendu). */
function sanitize(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  for (const key of Object.keys(NORMALIZERS)) {
    if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
    const value = NORMALIZERS[key](input[key]);
    if (value !== NONE) out[key] = value;
  }
  return out;
}

function createSettings(dir) {
  const file = path.join(dir, 'settings.json');
  let values = { ...DEFAULTS };

  try {
    values = { ...DEFAULTS, ...sanitize(JSON.parse(fs.readFileSync(file, 'utf8'))) };
  } catch {
    // première exécution ou fichier illisible : valeurs par défaut
  }

  return {
    get: () => ({ ...values }),
    update(partial) {
      values = { ...values, ...sanitize(partial) };
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(file, JSON.stringify(values, null, 2));
      } catch {
        // pas grave : les préférences ne seront simplement pas conservées
      }
      return { ...values };
    },
  };
}

module.exports = { createSettings, sanitize, DEFAULTS, STYLES, BACKDROPS, FONTS, MARKERS, MAX_CUSTOM_THEMES, MAX_TRACK_OFFSETS };
