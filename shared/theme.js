/*
 * Iris — thèmes de couleur par morceau.
 *
 * La palette de base (shared/tokens.css) est « tournée » en teinte dans l'espace OKLCH : même
 * luminosité et même relation entre les cinq couleurs, donc le texte reste lisible, mais l'ambiance
 * change d'un morceau à l'autre. Le passage d'un thème à l'autre est animé (fond WebGL, boutons,
 * remplissage des paroles).
 *
 *   IrisTheme.forTrack('titre|artiste');   // choisit un thème pour ce morceau (≠ du précédent)
 *   IrisTheme.next();                      // thème suivant (aperçu du site)
 *   IrisTheme.fills();                     // couples de couleurs du remplissage karaoké
 */
(function (root) {
  'use strict';

  const BASE = { violet: '#443d73', indigo: '#494991', slate: '#5c749f', steel: '#8299bb', frost: '#dae1ec' };
  // Rotations de teinte (degrés). 0 = la palette d'origine.
  const ANGLES = [0, 52, 118, 176, 232, 296];
  const TWEEN_MS = 1500;

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const reduceMotion = () => !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);

  // ---- OKLab / OKLCH (Björn Ottosson) ---------------------------------------------------------

  const toLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const fromLin = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

  function hexToRgb(hex) {
    const v = parseInt(hex.slice(1), 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((x) => x / 255);
  }

  function rgbToHex(rgb) {
    return '#' + rgb.map((x) => Math.round(clamp(x, 0, 1) * 255).toString(16).padStart(2, '0')).join('');
  }

  function rgbToOklch(rgb) {
    const [r, g, b] = rgb.map(toLin);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
    const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    return { L, C: Math.hypot(a, bb), h: (Math.atan2(bb, a) * 180) / Math.PI };
  }

  function oklchToRgb({ L, C, h }) {
    const a = C * Math.cos((h * Math.PI) / 180);
    const b = C * Math.sin((h * Math.PI) / 180);
    const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
    const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
    const s = Math.pow(L - 0.0894841775 * a - 1.291485548 * b, 3);
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ].map((x) => fromLin(clamp(x, 0, 1)));
  }

  // ---- Construction d'un thème ----------------------------------------------------------------

  function buildTheme(angle) {
    const shifted = angle === 0 ? 1 : 1.3; // un peu plus de chroma quand on s'éloigne de la palette d'origine
    const out = {};
    for (const [name, hex] of Object.entries(BASE)) {
      const lch = rgbToOklch(hexToRgb(hex));
      const tint = name === 'frost' && angle !== 0 ? 0.03 : 0; // le « givre » prend une légère teinte
      out[name] = rgbToHex(oklchToRgb({ L: lch.L, C: Math.min(0.2, lch.C * shifted + tint), h: lch.h + angle }));
    }
    // Accent clair dérivé de l'indigo (pour le remplissage des paroles et les liens)
    const ind = rgbToOklch(hexToRgb(out.indigo));
    out.accent = rgbToHex(oklchToRgb({ L: 0.78, C: clamp(ind.C * 1.1, 0.07, 0.13), h: ind.h }));
    return out;
  }

  const THEMES = ANGLES.map(buildTheme);

  // ---- État et animation ----------------------------------------------------------------------

  let index = 0;
  let shown = THEMES[0]; // ce qui est affiché à l'écran (en cours de transition)
  let raf = 0;

  function mixHex(a, b, t) {
    const pa = hexToRgb(a);
    const pb = hexToRgb(b);
    return rgbToHex(pa.map((x, i) => x + (pb[i] - x) * t));
  }

  function paint(theme) {
    shown = theme;
    const style = document.documentElement.style;
    for (const k of ['violet', 'indigo', 'slate', 'steel', 'frost']) style.setProperty('--' + k, theme[k]);
    style.setProperty('--accent', theme.accent);
    style.setProperty('--peri', mixHex(theme.indigo, theme.frost, 0.45));
    // Fonds sombres dérivés du violet du thème
    const v = rgbToOklch(hexToRgb(theme.violet));
    const ink = (L, C) => rgbToHex(oklchToRgb({ L, C, h: v.h }));
    style.setProperty('--ink-0', ink(0.12, 0.03));
    style.setProperty('--ink-1', ink(0.17, 0.05));
    style.setProperty('--ink-2', ink(0.23, 0.075));
    if (root.IrisBackdrop) {
      IrisBackdrop.setPalette(['violet', 'indigo', 'slate', 'steel', 'frost'].map((k) => hexToRgb(theme[k])));
    }
  }

  function goTo(i, animate) {
    index = ((i % THEMES.length) + THEMES.length) % THEMES.length;
    const target = THEMES[index];
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (!animate || reduceMotion()) {
      paint(target);
      return;
    }
    const from = shown;
    const t0 = performance.now();
    const step = (now) => {
      const p = clamp((now - t0) / TWEEN_MS, 0, 1);
      const e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2; // easeInOutCubic
      const cur = {};
      for (const k of Object.keys(target)) cur[k] = mixHex(from[k], target[k], e);
      paint(p >= 1 ? target : cur);
      raf = p < 1 ? requestAnimationFrame(step) : 0;
    };
    raf = requestAnimationFrame(step);
  }

  function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return h >>> 0;
  }

  root.IrisTheme = {
    count: THEMES.length,
    index: () => index,
    /** Thème déterministe pour un morceau, toujours différent de l'actuel. */
    forTrack(key) {
      const offset = 1 + (hashStr(String(key || '')) % (THEMES.length - 1));
      goTo(index + offset, true);
    },
    next() { goTo(index + 1, true); },
    set(i, animate) { goTo(i, !!animate); },
    /** Couleurs de remplissage karaoké (cible du thème, pas la valeur en cours de transition). */
    fills() {
      const t = THEMES[index];
      return [[t.frost, t.steel], [t.steel, t.frost], [t.frost, t.accent], [t.accent, t.frost]];
    },
  };
})(typeof self !== 'undefined' ? self : globalThis);
