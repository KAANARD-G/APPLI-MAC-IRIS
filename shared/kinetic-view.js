/*
 * Iris — paroles « cinétiques », mot par mot.
 *
 * Le mot chanté apparaît en très grand au centre ; ceux qui viennent d'être chantés rapetissent et
 * s'empilent au-dessus, un peu de travers, puis s'effacent à la ligne suivante. Chaque mot entre avec
 * un petit effet de traînée floue. Les positions, inclinaisons et couleurs sont tirées d'un hasard
 * stable : une même chanson donne toujours la même mise en scène.
 *
 * Même interface que IrisLyricsView (setSynced / update / clear / onActive), pour pouvoir passer de
 * l'un à l'autre. Dépend de lrc.js (window.IrisLrc). Expose window.IrisKineticView.
 */
(function (root) {
  'use strict';

  const { findActiveIndex, sungDuration, songPace } = root.IrisLrc;

  const MIN_INTERLUDE = 2.6; // s — en dessous, une ligne vide n'affiche pas de points
  const GONE_MS = 900;

  // Place des mots déjà chantés, du plus récent au plus ancien (unités : cqw / cqh du conteneur).
  const SLOTS = [
    { dy: -22, s: 0.36, o: 0.96, dx: 9 },
    { dy: -33, s: 0.25, o: 0.78, dx: 16 },
    { dy: -41, s: 0.17, o: 0.52, dx: 7 },
  ];

  // Couples de couleurs (variables CSS de la palette, donc elles suivent le thème du morceau).
  const COLORS = [
    ['--frost', '--accent'],
    ['--accent', '--frost'],
    ['--frost', '--steel'],
    ['--peri', '--frost'],
    ['--accent', '--steel'],
  ];

  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

  function hash32(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    h ^= h >>> 15;
    h = Math.imul(h, 2246822507);
    h ^= h >>> 13;
    return h >>> 0;
  }
  const rnd = (seed, salt) => ((hash32(seed + '#' + salt) % 2001) / 1000) - 1; // [-1, 1]

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function setVar(node, name, value) {
    if (node._v === undefined) node._v = {};
    if (node._v[name] !== value) {
      node._v[name] = value;
      node.style.setProperty(name, value);
    }
  }

  class KineticView {
    constructor(container) {
      this.root = container;
      container.classList.add('kv');
      this.stage = el('div', 'kv-stage');
      container.appendChild(this.stage);

      this.mode = 'empty'; // 'empty' | 'synced'
      this.lines = [];
      this.times = [];
      this.active = -2;
      this.group = null;
      this.timers = new Set();
      this.onActive = null; // (index) => void, à chaque nouvelle ligne chantée
    }

    clear() {
      for (const t of this.timers) clearTimeout(t);
      this.timers.clear();
      this.stage.textContent = '';
      this.group = null;
      this.lines = [];
      this.times = [];
      this.active = -2;
      this.mode = 'empty';
    }

    /** Pas de texte non synchronisé en mode cinétique : l'app bascule sur l'affichage en lignes. */
    setPlain() { this.clear(); }

    destroy() { this.clear(); }

    /** Surligneur derrière le mot chanté : 'off' | 'jaune' | 'accent'. */
    setMarker(m) {
      if (m && m !== 'off') this.root.setAttribute('data-marker', m);
      else this.root.removeAttribute('data-marker');
    }

    /** entries : [{ time, text }] (texte vide = interlude). t : position courante en secondes. */
    setSynced(entries, t) {
      this.clear();
      const pace = songPace(entries);
      const list = [];
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        const next = entries[i + 1];
        const gapLen = next ? next.time - e.time : Infinity;
        if (!e.text && (!next || gapLen < MIN_INTERLUDE)) continue;
        const line = { time: e.time, text: e.text, gapLen, dur: 0, words: [] };
        if (e.text) {
          const words = e.text.split(' ').filter(Boolean);
          const weights = words.map((w) => w.length + 0.5);
          const total = weights.reduce((s, w) => s + w, 0);
          let acc = 0;
          line.words = words.map((w, k) => {
            const from = acc / total;
            acc += weights[k];
            return { text: w, from, to: acc / total };
          });
          line.dur = sungDuration(e.text, gapLen, pace);
        } else {
          line.dur = gapLen;
        }
        list.push(line);
      }
      if (!list.length) return;
      this.lines = list;
      this.times = list.map((l) => l.time);
      this.mode = 'synced';
      this.update(typeof t === 'number' ? t : 0);
    }

    update(t) {
      if (this.mode !== 'synced') return;
      const idx = findActiveIndex(this.times, t);
      if (idx !== this.active) this._enter(idx);
      const g = this.group;
      if (!g) return;
      const line = this.lines[this.active];
      const p = clamp01((t - line.time) / line.dur);

      if (g.gap) {
        g.dots.forEach((d, k) => d.classList.toggle('on', p > k / 3));
        return;
      }

      // mot en cours : le dernier dont le début est atteint
      let hero = 0;
      for (let i = 0; i < line.words.length; i++) if (p >= line.words[i].from) hero = i;
      if (hero !== g.hero) {
        g.hero = hero;
        g.fill = -1; // force l'écriture du remplissage du nouveau mot
        this._layout(g);
      }
      const w = line.words[hero];
      const f = clamp01((p - w.from) / (w.to - w.from));
      const q = Math.round(f * 200) / 200;
      if (q !== g.fill) {
        g.fill = q;
        g.words[hero].el.style.setProperty('--wp', q.toFixed(3));
      }
    }

    // ---- interne -------------------------------------------------------

    _enter(idx) {
      if (this.group) this._retire(this.group);
      this.group = null;
      this.active = idx;
      const line = this.lines[idx];
      if (!line) return;

      const g = line.text ? this._build(line, idx) : this._buildGap();
      this.stage.appendChild(g.el);
      void g.el.offsetWidth; // fixe l'état de départ pour que la transition parte de là
      this.group = g;
      if (!g.gap) {
        g.hero = -1;
        g.fill = -1;
      }
      if (this.onActive && idx >= 0) this.onActive(idx);
    }

    _retire(g) {
      g.el.classList.add('is-gone');
      const timer = setTimeout(() => {
        this.timers.delete(timer);
        g.el.remove();
      }, GONE_MS);
      this.timers.add(timer);
    }

    _build(line, idx) {
      const seed = line.text + '|' + idx;
      const g = { el: el('div', 'kl'), gap: false, words: [], hero: -1, fill: -1 };
      // le « centre de gravité » de la ligne bouge un peu d'une ligne à l'autre
      g.cx = rnd(seed, 'cx') * 5;
      g.cy = 7 + rnd(seed, 'cy') * 3;

      line.words.forEach((w, i) => {
        const span = el('span', 'kw is-wait', w.text);
        span.setAttribute('data-t', w.text);
        const len = Math.max(1, w.text.replace(/[^\p{L}\p{N}]/gu, '').length || w.text.length);
        const pair = COLORS[hash32(seed + '|c' + i) % COLORS.length];
        span.style.setProperty('--h', String(len <= 2 ? 26 : 24));                    // taille max (cqmin)
        span.style.setProperty('--w', (86 / (Math.max(len, 2) * 0.6)).toFixed(2));    // pour tenir en largeur (cqw)
        span.style.setProperty('--c1', 'var(' + pair[0] + ')');
        span.style.setProperty('--c2', 'var(' + pair[1] + ')');
        span.style.setProperty('--wp', '0');
        g.words.push({
          el: span,
          hx: rnd(seed, 'hx' + i) * 5,
          hy: rnd(seed, 'hy' + i) * 3,
          r: rnd(seed, 'r' + i) * 3.2,
          side: hash32(seed + '|s' + i) % 2 ? 1 : -1,
          jit: rnd(seed, 'j' + i),
        });
        g.el.appendChild(span);
      });
      this._layout(g);
      return g;
    }

    _buildGap() {
      const g = { el: el('div', 'kl kd'), gap: true, dots: [el('i'), el('i'), el('i')], words: [] };
      g.dots.forEach((d) => g.el.appendChild(d));
      return g;
    }

    /** Décide de la place de chaque mot selon le mot en cours (g.hero). */
    _layout(g) {
      const hero = g.hero;
      g.words.forEach((w, i) => {
        const n = w.el;
        let x; let y; let s; let r; let o; let state; let blur;
        if (i > hero) {
          state = 'is-wait';
          x = g.cx + w.hx; y = g.cy + w.hy; s = 0.55; r = w.r * 2.2; o = 0; blur = 14;
        } else if (i === hero) {
          state = 'is-hero';
          x = g.cx + w.hx; y = g.cy + w.hy; s = 1; r = w.r; o = 1; blur = 0;
        } else {
          const depth = hero - i;
          if (depth <= SLOTS.length) {
            const sl = SLOTS[depth - 1];
            state = 'is-past';
            x = g.cx + w.side * (sl.dx + w.jit * 4); y = g.cy + sl.dy + w.hy; s = sl.s; r = w.r * 1.8; o = sl.o; blur = 0;
          } else {
            state = 'is-far';
            x = g.cx + w.side * 8; y = g.cy - 52; s = 0.1; r = w.r * 2; o = 0; blur = 6;
          }
        }
        if (n._state !== state) {
          if (n._state) n.classList.remove(n._state);
          n.classList.add(state);
          n._state = state;
        }
        setVar(n, '--x', x.toFixed(2) + 'cqw');
        setVar(n, '--y', y.toFixed(2) + 'cqh');
        setVar(n, '--s', s.toFixed(3));
        setVar(n, '--r', r.toFixed(2) + 'deg');
        setVar(n, '--o', String(o));
        setVar(n, '--b', blur + 'px');
        if (i < hero) setVar(n, '--wp', '1');
      });
    }
  }

  root.IrisKineticView = KineticView;
})(typeof self !== 'undefined' ? self : globalThis);
