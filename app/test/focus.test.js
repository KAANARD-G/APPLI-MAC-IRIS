'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { FocusTimer, format } = require('../../shared/focus.js');

test('format affiche mm:ss, arrondi vers le haut', () => {
  assert.equal(format(1500), '25:00');
  assert.equal(format(59.2), '01:00');
  assert.equal(format(0), '00:00');
  assert.equal(format(-5), '00:00');
});

test('une série complète : travail, pause, travail… puis fin, avec un événement par changement', () => {
  const t = new FocusTimer({ work: 25, brk: 5, rounds: 2 });
  t.start(0);
  assert.equal(t.tick(10).phase, 'work');
  assert.equal(t.tick(10).remaining, 1490);
  assert.equal(t.tick(1499).event, null);
  let s = t.tick(1500);
  assert.deepEqual([s.phase, s.event, s.round], ['break', 'work-end', 1]);
  assert.equal(t.tick(1501).event, null, 'l’événement ne se répète pas');
  s = t.tick(1800);
  assert.deepEqual([s.phase, s.event, s.round], ['work', 'break-end', 2]);
  s = t.tick(1800 + 1500);
  assert.deepEqual([s.phase, s.event, s.running], ['done', 'done', false]);
});

test('pause et reprise conservent le temps restant', () => {
  const t = new FocusTimer({ work: 10, brk: 2, rounds: 1 });
  t.start(100);
  t.pause(160); // 60 s écoulées
  assert.equal(t.tick(5000).remaining, 540, 'le temps ne s’écoule pas en pause');
  assert.equal(t.tick(5000).running, false);
  t.resume(5000);
  assert.equal(t.tick(5100).remaining, 440);
  assert.equal(t.tick(5540).event, 'done');
});

test('stop remet à zéro ; les durées sont bornées', () => {
  const t = new FocusTimer({ work: 9999, brk: -3, rounds: 'x' });
  assert.deepEqual([t.work, t.brk, t.rounds], [120, 1, 4]);
  t.start(0); t.stop();
  const s = t.tick(10);
  assert.deepEqual([s.phase, s.remaining, s.progress], ['idle', 0, 0]);
});

test('après une longue mise en veille, on passe à la phase suivante sans rattraper les anciennes', () => {
  const t = new FocusTimer({ work: 25, brk: 5, rounds: 4 });
  t.start(0);
  const s = t.tick(20000); // le Mac a dormi plus de 5 heures
  assert.equal(s.phase, 'break');
  assert.equal(s.remaining, 300);
});
