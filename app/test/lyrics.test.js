'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLyricsClient, cleanTitle, cleanArtist, pickBest, toResult } = require('../src/main/lyrics.js');

const track = { key: 'spotify:1', title: 'Chanson (feat. Quelqu’un) - Remastered 2011', artist: 'Alice, Bob', album: 'Album', duration: 200.4 };

/** Faux fetch : répond selon le chemin et les paramètres, et enregistre les appels. */
function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, init) => {
    const u = new URL(url);
    calls.push({ path: u.pathname.replace('/api', ''), params: Object.fromEntries(u.searchParams), headers: init.headers });
    const route = routes(u.pathname.replace('/api', ''), Object.fromEntries(u.searchParams));
    if (route === 'error') return { ok: false, status: 503, json: async () => ({}) };
    if (route == null) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => route };
  };
  fn.calls = calls;
  return fn;
}

test('cleanTitle retire mentions « remaster », « feat. », « live »…', () => {
  assert.equal(cleanTitle('Chanson - Remastered 2011'), 'Chanson');
  assert.equal(cleanTitle('Chanson (feat. Quelqu’un)'), 'Chanson');
  assert.equal(cleanTitle('Chanson [Live at Wembley]'), 'Chanson');
  assert.equal(cleanTitle('Chanson (Radio Edit)'), 'Chanson');
  assert.equal(cleanTitle('Live and Let Die'), 'Live and Let Die');
  assert.equal(cleanTitle('Titre (Partie 2)'), 'Titre (Partie 2)');
});

test('cleanArtist garde l’artiste principal', () => {
  assert.equal(cleanArtist('Alice, Bob'), 'Alice');
  assert.equal(cleanArtist('Alice & Bob'), 'Alice');
  assert.equal(cleanArtist('Alice feat. Bob'), 'Alice');
  assert.equal(cleanArtist('Alice'), 'Alice');
});

test('pickBest préfère les paroles synchronisées proches en durée', () => {
  const best = pickBest(
    [
      { id: 1, duration: 200, plainLyrics: 'texte' },
      { id: 2, duration: 230, syncedLyrics: '[00:01.00]x' },
      { id: 3, duration: 201, syncedLyrics: '[00:01.00]x' },
    ],
    200,
  );
  assert.equal(best.id, 3);
  assert.equal(pickBest([{ id: 9, duration: 400, syncedLyrics: '[00:01.00]x' }], 200), null);
  assert.equal(pickBest([], 200), null);
  assert.equal(pickBest(null, 200), null);
});

test('toResult : synchronisées, texte seul, instrumental, rien', () => {
  const synced = toResult({ syncedLyrics: '[00:01.00]Un\n[00:02.00]Deux' });
  assert.equal(synced.status, 'synced');
  assert.equal(synced.lines.length, 2);
  assert.equal(toResult({ plainLyrics: 'Un\nDeux' }).status, 'plain');
  assert.equal(toResult({ instrumental: true }).status, 'instrumental');
  assert.equal(toResult(null).status, 'none');
  // une synchro quasi vide retombe sur le texte seul
  assert.equal(toResult({ syncedLyrics: '[00:01.00]Seul', plainLyrics: 'Texte' }).status, 'plain');
});

test('find : correspondance exacte, avec en-têtes d’identification', async () => {
  const fetch = fakeFetch((path) => (path === '/get' ? { syncedLyrics: '[00:01.00]A\n[00:02.00]B' } : null));
  const client = createLyricsClient({ fetch, userAgent: 'Iris/1.0.0' });
  const res = await client.find(track);
  assert.equal(res.status, 'synced');
  assert.equal(fetch.calls.length, 1);
  assert.equal(fetch.calls[0].params.track_name, track.title);
  assert.equal(fetch.calls[0].params.duration, '200');
  assert.equal(fetch.calls[0].headers['User-Agent'], 'Iris/1.0.0');
});

test('find : retombe sur titre nettoyé puis sur la recherche', async () => {
  const fetch = fakeFetch((path, params) => {
    if (path === '/get') return null;
    if (path === '/search' && params.track_name === 'Chanson') {
      return [{ id: 1, duration: 200, syncedLyrics: '[00:01.00]A\n[00:02.00]B' }];
    }
    return null;
  });
  const client = createLyricsClient({ fetch });
  const res = await client.find(track);
  assert.equal(res.status, 'synced');
  assert.deepEqual(fetch.calls.map((c) => c.path), ['/get', '/get', '/search']);
  assert.equal(fetch.calls[1].params.track_name, 'Chanson');
  assert.equal(fetch.calls[1].params.artist_name, 'Alice');
  assert.equal('album_name' in fetch.calls[1].params, false);
});

test('find : « none » si rien n’est trouvé, et le résultat est mis en cache', async () => {
  const fetch = fakeFetch(() => null);
  const client = createLyricsClient({ fetch });
  assert.equal((await client.find(track)).status, 'none');
  const calls = fetch.calls.length;
  assert.equal((await client.find(track)).status, 'none');
  assert.equal(fetch.calls.length, calls, 'deuxième appel servi par le cache');
  client.forget(track.key);
  await client.find(track);
  assert.ok(fetch.calls.length > calls);
});

test('find : une erreur réseau remonte et n’est pas mise en cache', async () => {
  let fail = true;
  const fetch = async () => {
    if (fail) throw new Error('hors ligne');
    return { ok: true, status: 200, json: async () => ({ instrumental: true }) };
  };
  const client = createLyricsClient({ fetch });
  await assert.rejects(() => client.find(track), /hors ligne/);
  fail = false;
  assert.equal((await client.find(track)).status, 'instrumental');
});

test('find : une réponse 5xx lève une erreur', async () => {
  const client = createLyricsClient({ fetch: fakeFetch(() => 'error') });
  await assert.rejects(() => client.find(track), /503/);
});

test('pickBest écarte une version dont la durée diffère de plus de 8 s (horodatages décalés)', () => {
  assert.equal(pickBest([{ id: 1, duration: 212, syncedLyrics: '[00:01.00]x' }], 200), null);
  assert.equal(pickBest([{ id: 2, duration: 206, syncedLyrics: '[00:01.00]x' }], 200).id, 2);
});

test('similarity ignore accents, casse, ponctuation et parenthèses', () => {
  const { similarity, norm } = require('../src/main/lyrics.js');
  assert.equal(norm('Été (Remix) – Ça va !'), 'ete ca va');
  assert.equal(similarity('Alors On Danse', 'alors on danse (radio edit)'), 1);
  assert.ok(similarity('Alors On Danse', 'Papaoutai') < 0.2);
  assert.ok(similarity('Earth, Wind & Fire', 'Earth Wind and Fire') > 0.9);
});

test('pickBest écarte une autre chanson et préfère la version de même durée', () => {
  const who = { title: 'Alors on danse', artist: 'Stromae' };
  const best = pickBest([
    { id: 1, trackName: 'Papaoutai', artistName: 'Stromae', duration: 232, syncedLyrics: '[00:01.00]x' },
    { id: 2, trackName: 'Alors on danse (Radio Edit)', artistName: 'Stromae', duration: 206, syncedLyrics: '[00:01.00]x' },
    { id: 3, trackName: 'Alors on danse', artistName: 'Stromae', duration: 207.4, syncedLyrics: '[00:01.00]x' },
    { id: 4, trackName: 'Alors on danse', artistName: 'Stromae', duration: 215, syncedLyrics: '[00:01.00]x' },
  ], 207, who);
  assert.equal(best.id, 3);
});

test('find : compare plusieurs versions et garde celle dont la durée colle', async () => {
  const fetch = fakeFetch((path) => {
    if (path === '/get') return { id: 1, trackName: 'Chanson', artistName: 'Alice', duration: 230, syncedLyrics: '[00:01.00]A\n[00:02.00]B' }; // version trop longue
    if (path === '/search') return [{ id: 2, trackName: 'Chanson', artistName: 'Alice', duration: 200.5, syncedLyrics: '[00:03.00]C\n[00:04.00]D' }];
    return null;
  });
  const res = await createLyricsClient({ fetch }).find(track);
  assert.equal(res.status, 'synced');
  assert.equal(res.lines[0].text, 'C');
});

test('cycle : passe d’une version des paroles à l’autre, classées par durée', async () => {
  const entries = [
    { id: 1, trackName: 'Chanson', artistName: 'Alice', duration: 200.4, syncedLyrics: '[00:01.00]A\n[00:02.00]A2' },
    { id: 2, trackName: 'Chanson', artistName: 'Alice', duration: 203, syncedLyrics: '[00:01.00]B\n[00:02.00]B2' },
    { id: 3, trackName: 'Chanson', artistName: 'Alice', duration: 190, syncedLyrics: '[00:01.00]C\n[00:02.00]C2' }, // trop loin : écartée
  ];
  const fetch = fakeFetch((path) => (path === '/get' ? entries[0] : path === '/search' ? entries : null));
  const client = createLyricsClient({ fetch });
  assert.equal((await client.find(track)).lines[0].text, 'A');
  const second = await client.cycle(track);
  assert.equal(second.lines[0].text, 'B');
  assert.deepEqual([second.version, second.versions], [2, 2]);
  assert.equal((await client.cycle(track)).lines[0].text, 'A'); // on boucle
  assert.equal(await client.cycle({ ...track, key: 'inconnu' }), null);
});
