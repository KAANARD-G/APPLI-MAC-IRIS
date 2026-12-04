/*
 * Iris — composant d'affichage des paroles (DOM).
 * Dépend de lrc.js (window.IrisLrc). Expose window.IrisLyricsView.
 *
 *   const view = new IrisLyricsView(document.querySelector('#lyrics'));
 *   view.setSynced([{ time: 12.3, text: 'Une ligne' }, …], position);
 *   // puis, à chaque frame :
 *   view.update(positionEnSecondes);
 */
(function (root) {
  'use strict';

  const { findActiveIndex, sungDuration } = root.IrisLrc;

  // Couples de couleurs (tirés de la palette) qui alternent d'une ligne à l'autre.
  // Avec IrisTheme, ils suivent le thème du morceau en cours.
  const DEFAULT_FILLS = [
    ['#dae1ec', '#8299bb'], // Frost → Steel
    ['#8299bb', '#dae1ec'], // Steel → Frost
    ['#dae1ec', '#a9a9e0'], // Frost → Indigo éclairci
    ['#a9a9e0', '#dae1ec'], // Indigo éclairci → Frost
  ];
  const fillsNow = () => (root.IrisTheme ? root.IrisTheme.fills() : DEFAULT_FILLS);

  // Modes de mise en page animée : 'classic' (sobre), 'respire', 'derive', 'collage'.
  const MOTIONS = ['classic', 'respire', 'derive', 'collage'];

  function hash32(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    h ^= h >>> 15;
    h = Math.imul(h, 2246822507);
    h ^= h >>> 13;
    return h >>> 0;
  }
  // Valeur pseudo-aléatoire stable dans [-1, 1] : une même chanson donne toujours la même mise en page.
  const rnd = (seed, salt) => ((hash32(seed + '#' + salt) % 2001) / 1000) - 1;
  const MIN_INTERLUDE = 2.6; // s — en dessous, une ligne vide n'affiche pas de points
  const FAR = 6;             // distance (en lignes) au-delà de laquelle l'effet est constant
  const ANCHOR = 0.4;        // la ligne active se place à 40 % de la hauteur

  // Défilement « à ressort » : plus naturel qu'une courbe fixe, et il se rattrape sans à-coup si
  // plusieurs lignes s'enchaînent vite. ζ ≈ 0,8 → un très léger dépassement.
  const SPRING_K = 150;
  const SPRING_C = 2 * Math.sqrt(SPRING_K) * 0.8;

  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const reduceMotion = () =>
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function mix(a, b, t) {
    const pa = parseInt(a.slice(1), 16);
    const pb = parseInt(b.slice(1), 16);
    const ch = (s) => Math.round(((pa >> s) & 255) * (1 - t) + ((pb >> s) & 255) * t);
    return 'rgb(' + ch(16) + ', ' + ch(8) + ', ' + ch(0) + ')';
  }

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  class LyricsView {
    constructor(container) {
      this.root = container;
      container.classList.add('lv');
      this.track = el('div', 'lv-track');
      container.appendChild(this.track);

      this.mode = 'empty'; // 'empty' | 'synced' | 'plain'
      this.lines = [];
      this.times = [];
      this.active = -2;
      this.viewportH = 0;
      this.onActive = null; // (index) => void, appelé à chaque changement de ligne chantée

      // état du ressort de défilement
      this.y = 0;
      this.vy = 0;
      this.ty = 0;
      this.springRaf = 0;
      this.snap = true;

      if (typeof ResizeObserver === 'function') {
        this._ro = new ResizeObserver(() => this._measure(true));
        this._ro.observe(container);
      }
      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(() => this._measure(true));
      }
    }

    /** Change le style de mouvement du texte (voir MOTIONS) ; remesure les lignes. */
    setMotion(mode) {
      if (!MOTIONS.includes(mode)) mode = 'classic';
      for (const m of MOTIONS) this.root.classList.toggle('lv--' + m, m === mode);
      this.motion = mode;
      this._measure(true);
    }

    clear() {
      this._stopSpring();
      this.y = this.vy = this.ty = 0;
      this.snap = true;
      this.track.textContent = '';
      this.track.style.removeProperty('transform');
      this.root.classList.remove('lv--plain');
      this.root.scrollTop = 0;
      this.lines = [];
      this.times = [];
      this.active = -2;
      this.mode = 'empty';
    }

    /** entries : [{ time, text }] (texte vide = interlude). t : position courante en secondes. */
    setSynced(entries, t) {
      this.clear();

      const list = [];
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        const next = entries[i + 1];
        const gapLen = next ? next.time - e.time : Infinity;
        if (!e.text && (!next || gapLen < MIN_INTERLUDE)) continue; // pas d'interlude court ni final
        list.push({ time: e.time, text: e.text, gapLen });
      }
      if (!list.length) return;

      let colorIdx = 0;
      let lineNo = 0;
      const fills = fillsNow();
      for (const e of list) {
        lineNo++;
        const p = el('p', 'lv-line is-next');
        const line = { el: p, time: e.time, text: e.text, words: [], dots: null, dur: 0, last: -1, top: 0, h: 0 };

        if (!e.text) {
          p.classList.add('lv-gap');
          p.setAttribute('aria-label', 'Interlude');
          line.dur = e.gapLen;
          line.dots = [el('i'), el('i'), el('i')];
          line.dots.forEach((d) => p.appendChild(d));
        } else {
          const words = e.text.split(' ');
          const seed = e.text + '|' + lineNo;
          p.style.setProperty('--r', rnd(seed, 'r').toFixed(3));  // inclinaison de la ligne (−1…1)
          p.style.setProperty('--x', rnd(seed, 'x').toFixed(3));  // décalage horizontal (−1…1)
          const pair = fills[colorIdx++ % fills.length];
          const weights = words.map((w) => w.length + 0.5);
          const total = weights.reduce((s, w) => s + w, 0);
          let acc = 0;
          words.forEach((w, k) => {
            const span = el('span', 'lv-w', w);
            // « poids » du mot (0…1) : les mots longs et le dernier mot de la ligne ressortent
            const weight = clamp01(0.55 * clamp01((w.length - 3) / 7) + 0.3 * (rnd(seed, 'k' + k) * 0.5 + 0.5) + (k === words.length - 1 ? 0.25 : 0));
            span.style.setProperty('--k', weight.toFixed(3));
            span.style.setProperty('--wr', rnd(seed, 'wr' + k).toFixed(3));
            span.style.setProperty('--wy', rnd(seed, 'wy' + k).toFixed(3));
            span.style.setProperty('--c', mix(pair[0], pair[1], words.length > 1 ? k / (words.length - 1) : 0));
            const from = acc / total;
            acc += weights[k];
            line.words.push({ el: span, from, to: acc / total, v: -1 });
            p.appendChild(span);
            if (k < words.length - 1) p.appendChild(document.createTextNode(' '));
          });
          line.dur = sungDuration(e.text, e.gapLen);
        }

        this.track.appendChild(p);
        this.lines.push(line);
      }

      this.times = this.lines.map((l) => l.time);
      this.mode = 'synced';
      this._flash();
      this._measure(false);
      this.update(typeof t === 'number' ? t : 0);
    }

    /** Paroles non synchronisées : texte brut qui défile à la main. */
    setPlain(text) {
      this.clear();
      this.mode = 'plain';
      this.root.classList.add('lv--plain');
      let lastBlank = true;
      for (const raw of String(text || '').split(/\r?\n/)) {
        const s = raw.trim();
        if (!s && lastBlank) continue;
        this.track.appendChild(el('p', s ? 'lv-line' : 'lv-line lv-blank', s));
        lastBlank = !s;
      }
    }

    update(t) {
      if (this.mode !== 'synced') return;
      const idx = findActiveIndex(this.times, t);
      if (idx !== this.active) this._setActive(idx);
      const line = this.lines[idx];
      if (!line) return;

      const p = clamp01((t - line.time) / line.dur);
      if (p === line.last || (line.last >= 0 && p > 0 && p < 1 && Math.abs(p - line.last) < 0.003)) return;
      line.last = p;

      if (line.dots) {
        line.dots.forEach((d, k) => d.classList.toggle('on', p > k / 3));
        return;
      }
      for (const w of line.words) {
        const v = clamp01((p - w.from) / (w.to - w.from));
        if (v !== w.v) {
          w.v = v;
          w.el.style.setProperty('--wp', v.toFixed(3));
        }
      }
    }

    destroy() {
      this._stopSpring();
      if (this._ro) this._ro.disconnect();
      this.clear();
    }

    // ---- interne -------------------------------------------------------

    _setActive(idx) {
      this.active = idx;
      for (let i = 0; i < this.lines.length; i++) {
        const l = this.lines[i];
        const cls = i === idx ? 'is-active' : i < idx ? 'is-past' : 'is-next';
        if (l.cls !== cls) {
          l.el.classList.remove('is-active', 'is-past', 'is-next');
          l.el.classList.add(cls);
          l.cls = cls;
        }
        const d = Math.min(Math.abs(i - idx), FAR);
        if (l.d !== d) {
          l.d = d;
          l.el.style.setProperty('--d', String(d));
        }
        // petite cascade : les lignes à venir suivent l'active avec un léger retard
        const delay = i > idx ? Math.min(i - idx, 6) * 38 : 0;
        if (l.delay !== delay) {
          l.delay = delay;
          l.el.style.setProperty('--delay', delay + 'ms');
        }
      }
      const cur = this.lines[idx];
      if (cur) cur.last = -1; // force le repeint du remplissage
      this._translate();
      if (this.onActive && idx >= 0) this.onActive(idx);
    }

    _measure(instant) {
      if (this.mode !== 'synced') return;
      for (const l of this.lines) {
        l.top = l.el.offsetTop;
        l.h = l.el.offsetHeight;
      }
      this.viewportH = this.root.clientHeight;
      if (instant) this._flash();
      this._translate();
    }

    _translate() {
      const l = this.lines[Math.max(0, this.active)];
      if (!l) return;
      this.ty = this.viewportH * ANCHOR - (l.top + l.h / 2);
      if (this.snap || reduceMotion()) {
        this._stopSpring();
        this.y = this.ty;
        this.vy = 0;
        this._paint();
      } else if (!this.springRaf) {
        this._lastTick = 0;
        this.springRaf = requestAnimationFrame((now) => this._tick(now));
      }
    }

    _tick(now) {
      this.springRaf = 0;
      const dt = Math.min(0.034, this._lastTick ? (now - this._lastTick) / 1000 : 1 / 60);
      this._lastTick = now;
      // sous-pas fixes : stable même si une frame est longue
      const steps = Math.max(1, Math.ceil(dt / 0.008));
      const h = dt / steps;
      for (let i = 0; i < steps; i++) {
        const a = SPRING_K * (this.ty - this.y) - SPRING_C * this.vy;
        this.vy += a * h;
        this.y += this.vy * h;
      }
      if (Math.abs(this.ty - this.y) < 0.05 && Math.abs(this.vy) < 0.05) {
        this.y = this.ty;
        this.vy = 0;
        this._paint();
        return;
      }
      this._paint();
      this.springRaf = requestAnimationFrame((n) => this._tick(n));
    }

    _stopSpring() {
      if (this.springRaf) cancelAnimationFrame(this.springRaf);
      this.springRaf = 0;
    }

    _paint() {
      this.track.style.setProperty('transform', 'translate3d(0, ' + this.y.toFixed(2) + 'px, 0)');
    }

    /** Désactive les transitions le temps d'une frame (pose immédiate). */
    _flash() {
      this.snap = true;
      this.root.classList.add('lv-instant');
      requestAnimationFrame(() => requestAnimationFrame(() => {
        this.root.classList.remove('lv-instant');
        this.snap = false;
      }));
    }
  }

  root.IrisLyricsView = LyricsView;
})(typeof self !== 'undefined' ? self : globalThis);
