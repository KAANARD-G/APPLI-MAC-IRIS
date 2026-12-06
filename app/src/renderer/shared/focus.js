/*
 * Iris — minuteur d'étude (Pomodoro) : des séries « travail / pause ».
 * Fonctionne avec l'horloge monotone passée en paramètre (secondes) : aucun setTimeout ici, donc
 * rien à nettoyer et un comportement identique après une mise en veille du Mac.
 *
 *   const t = new IrisFocus.FocusTimer({ work: 25, brk: 5, rounds: 4 });   // minutes
 *   t.start(now);  …  const s = t.tick(now);  // { phase, running, remaining, round, rounds, progress, event }
 *   event : 'work-end' | 'break-end' | 'done' (une seule fois, au moment du changement de phase)
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.IrisFocus = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const clamp = (v, a, b, d) => (Number.isFinite(v) ? Math.min(b, Math.max(a, Math.round(v))) : d);

  class FocusTimer {
    constructor(cfg) {
      this.phase = 'idle'; // idle | work | break | done
      this.running = false;
      this.round = 0;
      this.endAt = 0;
      this.left = 0; // secondes restantes quand le minuteur est en pause
      this.configure(cfg || {});
    }

    configure({ work, brk, rounds } = {}) {
      this.work = clamp(work, 1, 120, this.work || 25);
      this.brk = clamp(brk, 1, 60, this.brk || 5);
      this.rounds = clamp(rounds, 1, 12, this.rounds || 4);
    }

    _begin(phase, now) {
      this.phase = phase;
      const len = (phase === 'work' ? this.work : this.brk) * 60;
      this.len = len;
      this.endAt = now + len;
      this.running = true;
    }

    start(now) {
      this.round = 1;
      this._begin('work', now);
    }

    pause(now) {
      if (!this.running) return;
      this.left = Math.max(0, this.endAt - now);
      this.running = false;
    }

    resume(now) {
      if (this.running || (this.phase !== 'work' && this.phase !== 'break')) return;
      this.endAt = now + this.left;
      this.running = true;
    }

    stop() {
      this.phase = 'idle';
      this.running = false;
      this.round = 0;
    }

    tick(now) {
      let event = null;
      if (this.running && now >= this.endAt) {
        if (this.phase === 'work') {
          if (this.round >= this.rounds) {
            this.phase = 'done';
            this.running = false;
            event = 'done';
          } else {
            this._begin('break', now);
            event = 'work-end';
          }
        } else if (this.phase === 'break') {
          this.round++;
          this._begin('work', now);
          event = 'break-end';
        }
      }
      const active = this.phase === 'work' || this.phase === 'break';
      const remaining = !active ? 0 : this.running ? Math.max(0, this.endAt - now) : this.left;
      const len = this.len || 1;
      return {
        phase: this.phase,
        running: this.running,
        remaining,
        round: this.round,
        rounds: this.rounds,
        progress: active ? Math.min(1, Math.max(0, 1 - remaining / len)) : 0,
        event,
      };
    }
  }

  /** 1500 → « 25:00 » */
  function format(seconds) {
    const s = Math.max(0, Math.ceil(seconds));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  return { FocusTimer, format };
});
