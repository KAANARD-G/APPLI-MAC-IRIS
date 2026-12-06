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
  const SEEK = 0.45; // s — saut en avant au-delà duquel on recale d'un coup
  const MAX_STALE = 1.5; // s — un relevé en retard de plus que ça n'est plus un simple retard : c'est un saut en arrière
  const WINDOW = 7; // nombre de relevés récents gardés pour estimer l'horloge

  /** Confiance accordée à un relevé selon son temps de réponse (s) : rapide = fiable. */
  function weight(rtt) {
    if (!Number.isFinite(rtt) || rtt <= 0.15) return 0.5;
    return Math.max(0.08, (0.5 * 0.15) / rtt);
  }

  /**
   * Estimation du « décalage d'horloge » (position − temps local) à partir des derniers relevés.
   * Un lecteur qui renvoie une position périmée (Spotify met à jour la sienne par à-coups) ne peut que
   * donner une position EN RETARD, jamais en avance : le meilleur relevé est donc le plus grand. On prend
   * le maximum des relevés récents ; les relevés lents (temps de réponse long, donc date de lecture
   * incertaine) ne comptent que s'il n'y en a pas assez de rapides.
   */
  function envelope(samples) {
    const fast = samples.filter((q) => !(q.rtt > 0.22));
    const pool = fast.length >= 2 ? fast : samples;
    let best = -Infinity;
    for (const q of pool) if (q.v > best) best = q.v;
    return best;
  }

  class PlaybackClock {
    constructor() {
      this.anchor = 0; // position − temps local, lissé
      this.skew = 0; // écart d'affichage encore à résorber
      this.skewAt = 0;
      this.playing = false;
      this.frozen = 0; // position affichée à l'arrêt
      this.ready = false;
      this.samples = [];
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
      const d = position - shown;
      const hard = reset || !this.ready || !this.playing || !playing || d > SEEK || d < -MAX_STALE;
      if (hard) {
        this.samples = [{ v: sample, rtt }];
        this.anchor = sample;
        this.skew = 0;
      } else {
        this.samples.push({ v: sample, rtt });
        if (this.samples.length > WINDOW) this.samples.shift();
        const target = envelope(this.samples);
        // Vers le haut on suit vite (un relevé périmé ne peut pas être en avance) ; vers le bas, doucement.
        const next = this.anchor + (target > this.anchor ? 0.75 : weight(rtt)) * (target - this.anchor);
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
