'use strict';

/* Préférences persistées dans <userData>/settings.json (petit fichier JSON, aucune donnée personnelle). */

const fs = require('node:fs');
const path = require('node:path');

const STYLES = ['mots', 'lignes'];
const DEFAULTS = { alwaysOnTop: false, offsetMs: 0, style: 'mots' };

const VALIDATORS = {
  alwaysOnTop: (v) => typeof v === 'boolean',
  offsetMs: (v) => Number.isFinite(v) && Math.abs(v) <= 10000,
  style: (v) => STYLES.includes(v),
};

/** Ne garde que les clés connues et valides (les valeurs viennent du processus de rendu). */
function sanitize(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  for (const key of Object.keys(VALIDATORS)) {
    if (key in input && VALIDATORS[key](input[key])) out[key] = input[key];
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

module.exports = { createSettings, sanitize, DEFAULTS, STYLES };
