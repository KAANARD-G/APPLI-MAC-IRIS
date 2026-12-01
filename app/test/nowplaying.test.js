'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { NowPlayingPoller, parseProbe, pickPlayback, normalizeState, safeArtwork } = require('../src/main/nowplaying.js');

const spotify = (over = {}) => ({
  app: 'Spotify',
  state: 'kPSP',
  position: 42.5,
  track: { id: 'spotify:track:abc', name: 'Titre', artist: 'Artiste', album: 'Album', duration: 215.3, artwork: 'https://i.scdn.co/image/xyz' },
  ...over,
});
const music = (over = {}) => ({
  app: 'Music',
  state: 'playing',
  position: 10,
  track: { id: 'ABCD1234', name: 'Morceau', artist: 'Quelqu’un', album: 'Disque', duration: 180, artwork: '' },
  ...over,
});

test('normalizeState comprend les codes Spotify et les mots de Musique', () => {
  assert.equal(normalizeState('kPSP'), 'playing');
  assert.equal(normalizeState('kPSp'), 'paused');
  assert.equal(normalizeState('kPSS'), 'stopped');
  assert.equal(normalizeState('playing'), 'playing');
  assert.equal(normalizeState('paused'), 'paused');
  assert.equal(normalizeState('stopped'), 'stopped');
  assert.equal(normalizeState(undefined), 'stopped');
});

test('parseProbe lit le JSON du script et tolère une sortie vide', () => {
  assert.deepEqual(parseProbe(''), { players: [], denied: [] });
  assert.deepEqual(parseProbe('{"players":[],"denied":["Spotify"]}\n'), { players: [], denied: ['Spotify'] });
  assert.throws(() => parseProbe('pas du json'));
});

test('pickPlayback normalise le morceau Spotify', () => {
  const p = pickPlayback([spotify()]);
  assert.equal(p.state, 'playing');
  assert.equal(p.source, 'spotify');
  assert.equal(p.position, 42.5);
  assert.equal(p.track.key, 'spotify:spotify:track:abc');
  assert.equal(p.track.title, 'Titre');
  assert.equal(p.track.duration, 215.3);
  assert.equal(p.track.artwork, 'https://i.scdn.co/image/xyz');
  assert.equal(p.track.isAd, false);
});

test('pickPlayback préfère la lecture à la pause, et ignore les lecteurs arrêtés', () => {
  const paused = spotify({ state: 'kPSp' });
  assert.equal(pickPlayback([paused, music()]).source, 'music');
  assert.equal(pickPlayback([paused]).state, 'paused');
  assert.equal(pickPlayback([spotify({ state: 'kPSS', track: null })]), null);
  assert.equal(pickPlayback([]), null);
});

test('pickPlayback détecte les publicités Spotify', () => {
  const ad = spotify({ track: { ...spotify().track, id: 'spotify:ad:123' } });
  assert.equal(pickPlayback([ad]).track.isAd, true);
});

test('pickPlayback fabrique une clé stable pour un morceau sans identifiant', () => {
  const p = pickPlayback([music({ track: { ...music().track, id: '' } })]);
  assert.equal(p.track.key, 'music:Morceau|Quelqu’un|Disque');
});

test('safeArtwork n’accepte que les pochettes https de Spotify', () => {
  assert.equal(safeArtwork('https://i.scdn.co/image/a'), 'https://i.scdn.co/image/a');
  assert.equal(safeArtwork('http://i.scdn.co/image/a'), '');
  assert.equal(safeArtwork('https://evil.example/a.png'), '');
  assert.equal(safeArtwork('javascript:alert(1)'), '');
  assert.equal(safeArtwork(''), '');
});

test('le poller émet l’état de lecture puis « idle » quand plus rien ne joue', async () => {
  const outputs = [
    JSON.stringify({ players: [spotify()], denied: [] }),
    JSON.stringify({ players: [], denied: ['Music'] }),
  ];
  const events = [];
  const poller = new NowPlayingPoller({ intervalMs: 5, run: async () => outputs.shift() ?? outputs[0] ?? '{"players":[],"denied":[]}' });
  poller.on('update', (e) => {
    events.push(e);
    if (events.length === 2) poller.stop();
  });
  poller.start();
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(events[0].state, 'playing');
  assert.equal(events[0].track.title, 'Titre');
  assert.equal(events[1].state, 'idle');
  assert.deepEqual(events[1].denied, ['Music']);
});

test('le poller reste vivant quand le script échoue', async () => {
  const events = [];
  const poller = new NowPlayingPoller({ intervalMs: 5, run: async () => { throw new Error('osascript introuvable'); } });
  poller.on('update', (e) => {
    events.push(e);
    if (events.length === 2) poller.stop();
  });
  poller.start();
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(events.length, 2);
  assert.equal(events[0].state, 'idle');
  assert.match(events[0].error, /osascript/);
});
