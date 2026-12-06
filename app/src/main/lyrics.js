'use strict';

/*
 * Récupération des paroles via LRCLIB (https://lrclib.net) :
 * base collaborative et gratuite, sans compte ni clé d'API.
 *
 * Seuls le titre, l'artiste, l'album et la durée du morceau en cours sont envoyés.
 */

const { parseLrc } = require('../renderer/shared/lrc.js');

const BASE_URL = 'https://lrclib.net/api';
const TIMEOUT_MS = 8000;
const CACHE_SIZE = 60;

/** « Titre (feat. X) - Remastered 2011 » → « Titre » */
function cleanTitle(title) {
  return String(title || '')
    .replace(/\s*[([][^)\]]*\b(remaster(ed)?|remix|live|version|edit|mono|stereo|deluxe|bonus|feat\.?|ft\.?|with)\b[^)\]]*[)\]]/gi, '')
    .replace(/\s+-\s+[^-]*\b(remaster(ed)?|remix|live|version|edit|mono|stereo|deluxe|bonus)\b.*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** « A, B & C » → « A » (LRCLIB indexe plutôt l'artiste principal) */
function cleanArtist(artist) {
  return String(artist || '')
    .split(/\s*(?:,|&|\bfeat\.?\b|\bft\.?\b|\bx\b|;)\s*/i)[0]
    .trim();
}

/** Choisit la meilleure entrée de recherche : synchronisée d'abord, durée proche ensuite. */
function pickBest(results, duration) {
  if (!Array.isArray(results)) return null;
  let best = null;
  let bestScore = -Infinity;
  for (const r of results) {
    if (!r || (!r.syncedLyrics && !r.plainLyrics && !r.instrumental)) continue;
    let score = 0;
    if (r.syncedLyrics) score += 100;
    else if (r.plainLyrics) score += 40;
    if (duration && Number.isFinite(r.duration)) {
      const diff = Math.abs(r.duration - duration);
      // Une version qui dure plus de quelques secondes d'écart (intro rallongée, édition radio…) a ses
      // horodatages décalés : mieux vaut l'ignorer que d'afficher des paroles en retard.
      if (diff > 8) continue;
      score += diff <= 2 ? 40 : diff <= 6 ? 15 : -diff;
    }
    if (score > bestScore) {
      best = r;
      bestScore = score;
    }
  }
  return best;
}

/** Entrée LRCLIB → résultat envoyé à l'interface. */
function toResult(entry) {
  if (!entry) return { status: 'none' };
  if (entry.instrumental) return { status: 'instrumental' };
  if (entry.syncedLyrics) {
    const lines = parseLrc(entry.syncedLyrics);
    if (lines.filter((l) => l.text).length >= 2) return { status: 'synced', lines };
  }
  if (entry.plainLyrics && entry.plainLyrics.trim()) return { status: 'plain', text: entry.plainLyrics };
  return { status: 'none' };
}

function createLyricsClient({ fetch, userAgent = 'Iris', timeoutMs = TIMEOUT_MS } = {}) {
  const cache = new Map();

  async function getJson(path, params) {
    const url = new URL(BASE_URL + path);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }
    const res = await fetch(url.href, {
      headers: { 'User-Agent': userAgent, 'Lrclib-Client': userAgent },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`LRCLIB a répondu ${res.status}`);
    return res.json();
  }

  async function lookup(track) {
    const duration = track.duration ? Math.round(track.duration) : undefined;
    const title = cleanTitle(track.title) || track.title;
    const artist = cleanArtist(track.artist) || track.artist;

    // 1. Correspondance exacte avec la « signature » du morceau
    let hit = await getJson('/get', {
      track_name: track.title,
      artist_name: track.artist,
      album_name: track.album,
      duration,
    });
    if (hit) return hit;

    // 2. Même chose avec titre/artiste nettoyés, sans l'album (souvent différent selon les éditions)
    if (title !== track.title || artist !== track.artist || track.album) {
      hit = await getJson('/get', { track_name: title, artist_name: artist, duration });
      if (hit) return hit;
    }

    // 3. Recherche : titre + artiste principal, puis texte libre avec l'artiste complet
    //    (« Earth, Wind & Fire » ne doit pas être réduit à « Earth »)
    hit = pickBest(await getJson('/search', { track_name: title, artist_name: artist }), duration);
    if (hit) return hit;
    return pickBest(await getJson('/search', { q: `${title} ${track.artist}`.trim() }), duration);
  }

  return {
    /** → { status: 'synced' | 'plain' | 'instrumental' | 'none', lines?, text? } ; lève en cas d'erreur réseau. */
    async find(track) {
      const hit = cache.get(track.key);
      if (hit) return hit;
      const result = toResult(await lookup(track));
      cache.set(track.key, result);
      if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value);
      return result;
    },
    forget(key) {
      cache.delete(key);
    },
  };
}

module.exports = { createLyricsClient, cleanTitle, cleanArtist, pickBest, toResult };
