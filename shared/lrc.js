/*
 * Iris — parseur LRC et utilitaires de synchronisation.
 * Script "classique" (pas de module ES) : fonctionne dans le navigateur
 * (window.IrisLrc) comme dans Node (require).
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.IrisLrc = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const LEADING_TAGS = /^(?:\s*\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\])+/;
  const ONE_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  const WORD_TAG = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;
  const OFFSET_TAG = /^\s*\[offset:\s*([+-]?\d+)\s*\]/i;

  function toSeconds(min, sec, frac) {
    const f = frac ? parseInt(frac, 10) / Math.pow(10, frac.length) : 0;
    return parseInt(min, 10) * 60 + parseInt(sec, 10) + f;
  }

  /**
   * Transforme un texte LRC en [{ time, text }] trié par temps.
   * - gère plusieurs horodatages par ligne : [00:12.00][01:30.50]Refrain
   * - ignore les métadonnées ([ar:], [ti:], [al:]…) et les balises mot-à-mot <00:12.50>
   * - applique [offset:+/-ms]
   * - une ligne vide = respiration instrumentale (les vides consécutifs sont fusionnés)
   */
  function parseLrc(source) {
    const entries = [];
    let offset = 0;

    for (const raw of String(source == null ? '' : source).split(/\r?\n/)) {
      const off = OFFSET_TAG.exec(raw);
      if (off) {
        offset = parseInt(off[1], 10) / 1000;
        continue;
      }
      const lead = LEADING_TAGS.exec(raw);
      if (!lead) continue;
      const text = raw
        .slice(lead[0].length)
        .replace(WORD_TAG, '')
        .replace(/\s+/g, ' ')
        .trim();
      for (const tag of lead[0].matchAll(ONE_TAG)) {
        entries.push({ time: toSeconds(tag[1], tag[2], tag[3]), text });
      }
    }

    entries.forEach((e) => {
      e.time = Math.max(0, e.time - offset);
    });
    entries.sort((a, b) => a.time - b.time);

    const lines = [];
    for (const e of entries) {
      const prev = lines[lines.length - 1];
      if (!e.text && (!prev || !prev.text)) continue; // vide en tête ou doublon de vide
      lines.push(e);
    }
    return lines;
  }

  /** Index de la dernière ligne dont le temps est <= t (recherche dichotomique), -1 si aucune. */
  function findActiveIndex(times, t) {
    let lo = 0;
    let hi = times.length - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] <= t) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return ans;
  }

  /**
   * Durée estimée pendant laquelle une ligne est "chantée" (sert à animer le
   * remplissage mot à mot, le format LRC n'ayant qu'un horodatage par ligne).
   */
  function sungDuration(text, gap, pace) {
    const len = String(text || '').length;
    const want = pace > 0 ? len * pace : 0.45 + len * 0.085;
    const cap = Number.isFinite(gap) ? gap * 0.85 : want;
    return Math.max(0.6, Math.min(want, cap));
  }

  /**
   * Rythme de chant du morceau (secondes par caractère), déduit de ses propres paroles : sur les vers
   * qui s'enchaînent, une ligne occupe environ 85 % de l'écart avec la suivante. Une ballade lente et un
   * rap rapide donnent ainsi des vitesses de mot à mot différentes. null si on manque de données.
   */
  function songPace(entries) {
    const samples = [];
    for (let i = 0; i < entries.length - 1; i++) {
      const e = entries[i];
      const gap = entries[i + 1].time - e.time;
      const len = e.text ? e.text.length : 0;
      if (len >= 8 && gap > 0.5 && gap <= 8) samples.push((gap * 0.85) / len);
    }
    if (samples.length < 4) return null;
    samples.sort((a, b) => a - b);
    const median = samples[samples.length >> 1];
    return Math.min(0.35, Math.max(0.04, median));
  }

  return { parseLrc, findActiveIndex, sungDuration, songPace };
});
