/*
 * Iris — horloge de lecture.
 *
 * Spotify / Musique ne donnent la position qu'environ une fois par seconde, avec une précision qui
 * dépend du temps de réponse d'osascript. Entre deux relevés on avance avec l'horloge de la fenêtre ;
 * à chaque relevé on corrige l'horloge SANS à-coup visible :
 *
 *   - le relevé est converti en « décalage d'horloge » (position − temps local) ; ce décalage est lissé
 *     (filtre passe-bas) en faisant plus confiance aux relevés rapides, donc moins bruités ;
 *   - l'écart avec ce qui est affiché s'estompe en douceur (constante TAU) ;
 *   - un vrai saut (> SEEK s), un changement de morceau ou une pause recalent tout d'un coup.
 *
 * Script « classique » : window.IrisClock dans le navigateur, require() dans Node (tests).
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.IrisClock = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const TAU = 0.8; // s — durée de résorption d'un écart d'affichage
  const SEEK = 0.45; // s — au-delà, c'est un saut dans le morceau : on recale d'un coup

  /** Confiance accordée à un relevé selon son temps de réponse (s) : rapide = fiable. */
  function weight(rtt) {
    if (!Number.isFinite(rtt) || rtt <= 0.15) return 0.5;
    return Math.max(0.08, (0.5 * 0.15) / rtt);
  }

  class PlaybackClock {
    constructor() {
      this.anchor = 0; // position − temps local, lissé
      this.skew = 0; // écart d'affichage encore à résorber
      this.skewAt = 0;
      this.playing = false;
      this.frozen = 0; // position affichée à l'arrêt
      this.ready = false;
    }

    /** Position (s) à l'instant local `now` (s, horloge monotone). */
    position(now) {
      if (!this.playing) return this.frozen;
      const k = this.skew ? this.skew * Math.exp(-(now - this.skewAt) / TAU) : 0;
      return this.anchor + now + k;
    }

    /**
     * position : position du lecteur (s) à l'instant `now`, déjà corrigée du temps de réponse.
     * rtt : durée de la requête (s), si connue. reset : nouveau morceau → on recale d'un coup.
     */
    accept(position, playing, { now, rtt, reset = false }) {
      const shown = this.position(now);
      const sample = position - now;
      const hard = reset || !this.ready || !this.playing || !playing || Math.abs(position - shown) > SEEK;
      if (hard) {
        this.anchor = sample;
        this.skew = 0;
      } else {
        const next = this.anchor + weight(rtt) * (sample - this.anchor);
        this.skew = shown - (next + now); // l'affichage reste continu
        this.anchor = next;
      }
      this.skewAt = now;
      this.playing = playing;
      this.frozen = position;
      this.ready = true;
    }
  }

  return { PlaybackClock, weight, TAU, SEEK };
});
