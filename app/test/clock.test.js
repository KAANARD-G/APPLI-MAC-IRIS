'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PlaybackClock } = require('../../shared/clock.js');

// Générateur pseudo-aléatoire reproductible
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

/** Ancienne méthode (avant filtrage) : on fait confiance à chaque relevé, écart estompé. */
class NaiveClock {
  constructor() { this.position0 = 0; this.at = 0; this.skew = 0; this.playing = false; }
  position(now) {
    if (!this.playing) return this.position0;
    const dt = now - this.at;
    return this.position0 + dt + this.skew * Math.exp(-dt / 0.8);
  }
  accept(position, playing, { now, reset }) {
    const est = this.position(now);
    this.skew = reset || !this.playing || !playing || Math.abs(position - est) > 0.45 ? 0 : est - position;
    this.position0 = position;
    this.at = now;
    this.playing = playing;
  }
}

/**
 * Simule 3 minutes de lecture : un relevé toutes les ~0,9 s dont la durée varie (osascript met de 80 à
 * 450 ms) ; la position est lue plus ou moins tôt pendant l'appel ; le poller la corrige de la moitié
 * du temps de réponse. On mesure l'écart entre la position affichée (60 images/s) et la vraie.
 */
function simulate(clock, seed, { bias = 0, stale = 0 } = {}) {
  const rand = rng(seed);
  const trueAt = (t) => 5 + t; // la musique démarre à 5 s et avance à vitesse normale
  const polls = [];
  for (let s = 0.2; s < 180; s += 0.9 + rand() * 0.2) {
    const latency = 0.08 + rand() * rand() * 0.37; // surtout court, parfois long
    const readAt = s + latency * (0.2 + rand() * 0.4); // la position est lue au début de l'appel
    const arrive = s + latency;
    polls.push({ arrive, latency, position: trueAt(readAt) + bias + latency / 2 - rand() * stale });
  }
  let sumSq = 0;
  let sum = 0;
  let n = 0;
  let max = 0;
  let p = 0;
  let first = true;
  for (let now = 0; now < 180; now += 1 / 60) {
    while (p < polls.length && polls[p].arrive <= now) {
      const q = polls[p++];
      clock.accept(q.position, true, { now: q.arrive, rtt: q.latency, reset: first });
      first = false;
    }
    if (now < 10) continue; // on laisse l'horloge se mettre en route
    const err = clock.position(now) - trueAt(now) - bias;
    sumSq += err * err;
    sum += err;
    n++;
    max = Math.max(max, Math.abs(err));
  }
  return { rms: Math.sqrt(sumSq / n), max, mean: sum / n };
}

test('l’horloge filtrée est plus précise que la méthode précédente', () => {
  let naive = 0;
  let filtered = 0;
  for (let seed = 1; seed <= 20; seed++) {
    naive += simulate(new NaiveClock(), seed).rms;
    filtered += simulate(new PlaybackClock(), seed).rms;
  }
  console.log(`  écart moyen (RMS) : avant ${(naive / 20 * 1000).toFixed(0)} ms → après ${(filtered / 20 * 1000).toFixed(0)} ms`);
  assert.ok(filtered < naive, 'le filtrage doit réduire l’écart');
  assert.ok(filtered / 20 < 0.06, 'écart moyen sous 60 ms');
});

test('l’écart maximal reste sous le seuil perceptible (150 ms)', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const r = simulate(new PlaybackClock(), seed);
    assert.ok(r.max < 0.15, `graine ${seed} : écart max ${(r.max * 1000).toFixed(0)} ms`);
  }
});

test('l’affichage ne saute jamais lors d’un relevé (continuité)', () => {
  const c = new PlaybackClock();
  c.accept(10, true, { now: 0, rtt: 0.1, reset: true });
  const rand = rng(7);
  let now = 0;
  for (let i = 0; i < 100; i++) {
    now += 0.9;
    const before = c.position(now);
    c.accept(10 + now + (rand() - 0.5) * 0.2, true, { now, rtt: 0.1 + rand() * 0.3 });
    assert.ok(Math.abs(c.position(now) - before) < 1e-9, 'pas de saut au moment du relevé');
  }
});

test('un saut dans le morceau, une pause ou un nouveau morceau recalent immédiatement', () => {
  const c = new PlaybackClock();
  c.accept(10, true, { now: 0, rtt: 0.1, reset: true });
  c.accept(70 + 1, true, { now: 1, rtt: 0.1 }); // l'utilisateur saute à 1:10
  assert.ok(Math.abs(c.position(1) - 71) < 1e-9);
  c.accept(72, false, { now: 2, rtt: 0.1 }); // pause
  assert.equal(c.position(5), 72);
  c.accept(3, true, { now: 6, rtt: 0.1, reset: true }); // nouveau morceau
  assert.ok(Math.abs(c.position(6) - 3) < 1e-9);
});

test('un décalage constant du lecteur est conservé tel quel (c’est le réglage de l’utilisateur qui le corrige)', () => {
  const r = simulate(new PlaybackClock(), 3, { bias: 0.3 });
  assert.ok(r.rms < 0.06);
});

test('les paroles changent de ligne à l’horodatage, à ±100 ms près (mesure de bout en bout)', () => {
  const { findActiveIndex } = require('../../shared/lrc.js');
  const LEAD = 0.3; // avance appliquée en mode « mots » dans app.js
  const times = Array.from({ length: 50 }, (_, i) => 8 + i * 3.1);
  const worst = { early: 0, late: 0 };
  let total = 0;
  let count = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const rand = rng(seed * 31);
    const clock = new PlaybackClock();
    const trueAt = (t) => 5 + t;
    const polls = [];
    for (let s = 0.2; s < 170; s += 0.9 + rand() * 0.2) {
      const latency = 0.08 + rand() * rand() * 0.37;
      polls.push({ arrive: s + latency, latency, position: trueAt(s + latency * (0.2 + rand() * 0.4)) + latency / 2 });
    }
    let p = 0;
    let last = -1;
    for (let now = 0; now < 170; now += 1 / 60) {
      while (p < polls.length && polls[p].arrive <= now) {
        const q = polls[p++];
        clock.accept(q.position, true, { now: q.arrive, rtt: q.latency, reset: p === 1 });
      }
      if (now < 5) continue;
      const idx = findActiveIndex(times, clock.position(now) + LEAD);
      if (idx !== last && idx >= 0 && last >= 0) {
        // instant réel (dans le morceau) où la ligne s'affiche, comparé à son horodatage
        const delta = trueAt(now) - times[idx]; // < 0 : affichée en avance ; > 0 : en retard
        total += delta; count++;
        worst.early = Math.min(worst.early, delta);
        worst.late = Math.max(worst.late, delta);
      }
      last = idx;
    }
  }
  console.log(`  ${count} changements de ligne : moyenne ${(total / count * 1000).toFixed(0)} ms, au plus tôt ${(worst.early * 1000).toFixed(0)} ms, au plus tard ${(worst.late * 1000).toFixed(0)} ms`);
  assert.ok(count > 300);
  assert.ok(Math.abs(total / count + LEAD) < 0.05, 'en moyenne, la ligne apparaît avec l’avance prévue');
  assert.ok(worst.late < 0.05, 'jamais de retard sensible');
  assert.ok(worst.early > -0.45, 'jamais plus de 450 ms d’avance');
});

test('un lecteur qui renvoie une position périmée (Spotify) ne met plus les paroles en retard', () => {
  // La position rapportée est en retard de 0 à 0,8 s, au hasard, à chaque relevé.
  let naive = 0;
  let filtered = 0;
  let worst = 0;
  for (let seed = 1; seed <= 20; seed++) {
    naive += simulate(new NaiveClock(), seed, { stale: 0.8 }).mean;
    const r = simulate(new PlaybackClock(), seed, { stale: 0.8 });
    filtered += r.mean;
    worst = Math.min(worst, r.mean);
  }
  console.log(`  position périmée (0–0,8 s) : retard moyen avant ${(naive / 20 * 1000).toFixed(0)} ms → après ${(filtered / 20 * 1000).toFixed(0)} ms`);
  assert.ok(naive / 20 < -0.3, 'sans correction, les paroles sont nettement en retard');
  assert.ok(filtered / 20 > -0.15, 'avec la correction, le retard est réduit des deux tiers');
});

test('un retour en arrière dans le morceau est suivi, même de moins d’une seconde et demie', () => {
  const c = new PlaybackClock();
  c.accept(50, true, { now: 0, rtt: 0.1, reset: true });
  let now = 0;
  for (let i = 0; i < 4; i++) { now += 0.9; c.accept(50 + now, true, { now, rtt: 0.1 }); }
  // l'utilisateur recule de 1 s : au bout de quelques relevés, l'horloge doit l'avoir suivi
  for (let i = 0; i < 14; i++) { now += 0.9; c.accept(50 + now - 1, true, { now, rtt: 0.1 }); }
  assert.ok(Math.abs(c.position(now) - (50 + now - 1)) < 0.15);
  // un grand retour en arrière recale tout de suite
  now += 0.9; c.accept(10, true, { now, rtt: 0.1 });
  assert.ok(Math.abs(c.position(now) - 10) < 1e-9);
});
