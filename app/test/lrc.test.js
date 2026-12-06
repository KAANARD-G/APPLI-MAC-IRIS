'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseLrc, findActiveIndex, sungDuration } = require('../src/renderer/shared/lrc.js');

test('parseLrc lit les horodatages et le texte', () => {
  const lines = parseLrc('[00:12.50]Bonjour\n[00:15.00] le  monde ');
  assert.deepEqual(lines, [
    { time: 12.5, text: 'Bonjour' },
    { time: 15, text: 'le monde' },
  ]);
});

test('parseLrc interprète correctement les fractions (centièmes et millisecondes)', () => {
  const [a, b, c] = parseLrc('[00:01.5]a\n[00:02.05]b\n[00:03.250]c');
  assert.equal(a.time, 1.5);
  assert.equal(b.time, 2.05);
  assert.equal(c.time, 3.25);
});

test('parseLrc gère plusieurs horodatages sur une ligne et trie le résultat', () => {
  const lines = parseLrc('[01:00.00][00:10.00]Refrain\n[00:30.00]Couplet');
  assert.deepEqual(lines.map((l) => [l.time, l.text]), [
    [10, 'Refrain'],
    [30, 'Couplet'],
    [60, 'Refrain'],
  ]);
});

test('parseLrc ignore les métadonnées et retire les balises mot à mot', () => {
  const lines = parseLrc('[ar:Artiste]\n[ti:Titre]\n[00:05.00]<00:05.00>Un <00:05.40>deux');
  assert.deepEqual(lines, [{ time: 5, text: 'Un deux' }]);
});

test('parseLrc applique [offset:] (positif = paroles plus tôt)', () => {
  const [l] = parseLrc('[offset:+500]\n[00:10.00]Salut');
  assert.equal(l.time, 9.5);
  const [m] = parseLrc('[offset:-250]\n[00:10.00]Salut');
  assert.equal(m.time, 10.25);
});

test('parseLrc fusionne les lignes vides consécutives et ignore celles en tête', () => {
  const lines = parseLrc('[00:00.00]\n[00:05.00]A\n[00:09.00]\n[00:09.50]\n[00:12.00]B');
  assert.deepEqual(lines.map((l) => l.text), ['A', '', 'B']);
});

test('parseLrc supporte les fins de ligne Windows et une entrée vide', () => {
  assert.equal(parseLrc('[00:01.00]A\r\n[00:02.00]B').length, 2);
  assert.deepEqual(parseLrc(''), []);
  assert.deepEqual(parseLrc(null), []);
});

test('findActiveIndex renvoie la dernière ligne dont le temps est passé', () => {
  const times = [2, 5, 9];
  assert.equal(findActiveIndex(times, 0), -1);
  assert.equal(findActiveIndex(times, 2), 0);
  assert.equal(findActiveIndex(times, 4.99), 0);
  assert.equal(findActiveIndex(times, 5), 1);
  assert.equal(findActiveIndex(times, 100), 2);
  assert.equal(findActiveIndex([], 3), -1);
});

test('sungDuration reste dans des bornes raisonnables', () => {
  assert.ok(sungDuration('Un texte moyen', 10) > 0.6);
  assert.ok(sungDuration('Un texte moyen', 10) < 10);
  // jamais plus que 85 % de l'écart avec la ligne suivante
  assert.ok(sungDuration('x'.repeat(200), 2) <= 1.7 + 1e-9);
  // dernière ligne : pas d'écart connu
  assert.ok(Number.isFinite(sungDuration('Fin', Infinity)));
});

test('songPace s’adapte au rythme du morceau (ballade lente / titre rapide)', () => {
  const { songPace } = require('../../shared/lrc.js');
  const build = (gap) => Array.from({ length: 10 }, (_, i) => ({ time: i * gap, text: 'Une ligne de vingt car.' })); // 23 caractères
  const slow = songPace(build(6));
  const fast = songPace(build(2.5));
  assert.ok(slow > fast * 2, 'une ballade chante plus lentement qu’un titre rapide');
  assert.ok(Math.abs(slow * 23 - 6 * 0.85) < 0.01);
  assert.equal(songPace([{ time: 0, text: 'trop court' }]), null);
  // avec ce rythme, la durée chantée suit l'écart réel, et jamais au-delà de 85 %
  assert.ok(Math.abs(sungDuration('Une ligne de vingt car.', 6, slow) - 5.1) < 0.02);
  assert.ok(sungDuration('x'.repeat(200), 2, slow) <= 1.7 + 1e-9);
});
