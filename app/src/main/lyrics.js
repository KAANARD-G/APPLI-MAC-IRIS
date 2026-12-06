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

/** « Été (Remix) – Ça va ! » → « ete ca va » : minuscules, sans accents, sans ponctuation ni parenthèses. */
function norm(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[([][^)\]]*[)\]]/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Part de mots en commun (0 à 1) entre deux titres ou deux noms d'artistes. */
function similarity(a, b) {
  const ta = new Set(norm(a).split(' ').filter(Boolean));
  const tb = new Set(norm(b).split(' ').filter(Boolean));
  if (!ta.size || !tb.size) return 0;
  let common = 0;
  for (const t of ta) if (tb.has(t)) common++;
  return common / Math.min(ta.size, tb.size);
}

/**
 * Choisit la meilleure entrée : la bonne chanson (titre et artiste proches), synchronisée, et surtout
 * de DURÉE la plus proche du morceau écouté. Deux versions d'une même chanson (originale, remasterisée,
 * live, édition radio) n'ont pas les mêmes horodatages : la durée est le meilleur indice pour choisir
 * celle qui est calée sur ce qu'on entend.
 * who (facultatif) : { title, artist } du morceau, pour écarter les résultats qui parlent d'autre chose.
 */
function rank(results, duration, who) {
  if (!Array.isArray(results)) return [];
  const scored = [];
  for (const r of results) {
    if (!r || (!r.syncedLyrics && !r.plainLyrics && !r.instrumental)) continue;
    let score = 0;
    if (r.syncedLyrics) score += 100;
    else if (r.plainLyrics) score += 40;
    if (who && r.trackName != null) {
      const t = similarity(who.title, r.trackName);
      if (t < 0.5) continue; // une autre chanson
      score += t * 40;
      if (r.artistName != null && who.artist) score += similarity(who.artist, r.artistName) * 30;
    }
    if (duration && Number.isFinite(r.duration)) {
      const diff = Math.abs(r.duration - duration);
      // Au-delà de quelques secondes, les horodatages sont décalés (intro rallongée, édition radio…) :
      // mieux vaut ignorer cette version que d'afficher des paroles en retard.
      if (diff > 8) continue;
      score += diff <= 4 ? 70 - diff * 10 : 5 - diff; // plus la durée colle, mieux c'est
    }
    scored.push({ r, score });
  }
  return scored.sort((a, b) => b.score - a.score).map((x) => x.r);
}

function pickBest(results, duration, who) {
  return rank(results, duration, who)[0] || null;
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
  const picked = new Map(); // clé du morceau → { entry, list, i } : sert à passer d'une version des paroles à l'autre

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
    const who = { title, artist: track.artist };
    const candidates = [];
    // Bon candidat : synchronisé et de la même durée (à 2 s près) que le morceau écouté.
    const good = (r) => r && r.syncedLyrics && (!duration || !Number.isFinite(r.duration) || Math.abs(r.duration - duration) <= 2);
    const take = (r) => { if (r) candidates.push(...(Array.isArray(r) ? r : [r])); };

    // 1. Correspondance exacte avec la « signature » du morceau
    let hit = await getJson('/get', {
      track_name: track.title,
      artist_name: track.artist,
      album_name: track.album,
      duration,
    });
    if (good(hit)) return hit;
    take(hit);

    // 2. Même chose avec titre/artiste nettoyés, sans l'album (souvent différent selon les éditions)
    if (title !== track.title || artist !== track.artist || track.album) {
      hit = await getJson('/get', { track_name: title, artist_name: artist, duration });
      if (good(hit)) return hit;
      take(hit);
    }

    // 3. Recherche : titre + artiste principal, puis texte libre avec l'artiste complet
    //    (« Earth, Wind & Fire » ne doit pas être réduit à « Earth »). On compare toutes les versions
    //    trouvées et on garde celle dont la durée colle le mieux.
    take(await getJson('/search', { track_name: title, artist_name: artist }));
    let best = pickBest(candidates, duration, who);
    if (good(best)) return best;
    take(await getJson('/search', { q: `${title} ${track.artist}`.trim() }));
    best = pickBest(candidates, duration, who);
    return best;
  }

  return {
    /** → { status: 'synced' | 'plain' | 'instrumental' | 'none', lines?, text? } ; lève en cas d'erreur réseau. */
    async find(track) {
      const hit = cache.get(track.key);
      if (hit) return hit;
      const entry = await lookup(track);
      const result = toResult(entry);
      cache.set(track.key, result);
      picked.set(track.key, { entry, list: null, i: 0 });
      if (picked.size > CACHE_SIZE) picked.delete(picked.keys().next().value);
      if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value);
      return result;
    },
    /**
     * Passe à la version suivante des paroles (autre enregistrement, édition radio, live…), classées par
     * proximité de durée avec le morceau. → résultat avec { version, versions }, ou null si inconnu.
     */
    async cycle(track) {
      const st = picked.get(track.key);
      if (!st) return null;
      const duration = track.duration ? Math.round(track.duration) : undefined;
      const title = cleanTitle(track.title) || track.title;
      const artist = cleanArtist(track.artist) || track.artist;
      if (!st.list) {
        const found = [];
        if (st.entry) found.push(st.entry);
        for (const hit of [
          await getJson('/search', { track_name: title, artist_name: artist }),
          await getJson('/search', { q: `${title} ${track.artist}`.trim() }),
        ]) if (Array.isArray(hit)) found.push(...hit);
        const seen = new Set();
        const unique = found.filter((e) => e && e.syncedLyrics && !(e.id != null && seen.has(e.id)) && (seen.add(e.id), true));
        st.list = rank(unique, duration, { title, artist: track.artist });
        const at = st.list.findIndex((e) => e === st.entry || (e.id != null && st.entry && e.id === st.entry.id));
        st.i = Math.max(0, at);
      }
      if (st.list.length < 2) return { ...toResult(st.entry), version: 1, versions: Math.max(1, st.list.length) };
      st.i = (st.i + 1) % st.list.length;
      const result = { ...toResult(st.list[st.i]), version: st.i + 1, versions: st.list.length };
      cache.set(track.key, result);
      return result;
    },
    forget(key) {
      cache.delete(key);
      picked.delete(key);
    },
  };
}

module.exports = { createLyricsClient, cleanTitle, cleanArtist, pickBest, rank, toResult, norm, similarity };
