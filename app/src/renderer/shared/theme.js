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
 */
(function (root) {
  'use strict';

  const BASE = { violet: '#443d73', indigo: '#494991', slate: '#5c749f', steel: '#8299bb', frost: '#dae1ec' };
  const KEYS = ['violet', 'indigo', 'slate', 'steel', 'frost'];
  // Thèmes intégrés : rotation de teinte (degrés) de la palette d'origine + coefficient de chroma.
  const PRESETS = [
    { id: 'indigo', name: 'Indigo', angle: 0 },
    { id: 'orchidee', name: 'Orchidée', angle: 38 },
    { id: 'cerise', name: 'Cerise', angle: 74 },
    { id: 'cobalt', name: 'Cobalt', angle: -34 },
    { id: 'lagon', name: 'Lagon', angle: -70 },
    { id: 'jade', name: 'Jade', angle: -104 },
    { id: 'ambre', name: 'Ambre', angle: 128 },
    { id: 'menthe', name: 'Menthe', angle: -150 },
    { id: 'graphite', name: 'Graphite', angle: 0, mono: true },
  ];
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

  function accentFrom(indigoHex) {
    const ind = rgbToOklch(hexToRgb(indigoHex));
    return rgbToHex(oklchToRgb({ L: 0.78, C: clamp(ind.C * 1.1, 0.07, 0.13), h: ind.h }));
  }

  function buildPreset({ angle, mono }) {
    const shifted = angle === 0 ? 1 : 1.3; // un peu plus de chroma quand on s'éloigne de la palette d'origine
    const out = {};
    for (const [name, hex] of Object.entries(BASE)) {
      const lch = rgbToOklch(hexToRgb(hex));
      const tint = name === 'frost' && angle !== 0 ? 0.03 : 0; // le « givre » prend une légère teinte
      const C = mono ? 0.012 : Math.min(0.2, lch.C * shifted + tint);
      out[name] = rgbToHex(oklchToRgb({ L: lch.L, C, h: lch.h + angle }));
    }
    out.accent = mono ? rgbToHex(oklchToRgb({ L: 0.8, C: 0.012, h: 280 })) : accentFrom(out.indigo);
    return out;
  }

  /**
   * Thème perso : cinq couleurs libres. Seule la lisibilité est garantie : le « givre » (texte) reste clair
   * et le « brume » (mots déjà chantés) assez lumineux pour se détacher du fond sombre.
   */
  function buildCustom(colors) {
    const out = {};
    KEYS.forEach((k, i) => {
      let lch = rgbToOklch(hexToRgb(colors[i]));
      if (k === 'frost') lch = { ...lch, L: Math.max(lch.L, 0.84) };
      if (k === 'steel') lch = { ...lch, L: clamp(lch.L, 0.55, 0.86) };
      out[k] = rgbToHex(oklchToRgb(lch));
    });
    out.accent = accentFrom(out.indigo);
    return out;
  }

  /** Palette complète (5 couleurs) à partir d'une seule couleur : même teinte, luminosités étagées. */
  function fromColor(hex) {
    const { C, h } = rgbToOklch(hexToRgb(hex));
    const c = Math.max(C, 0.06);
    const step = (L, k, dh) => rgbToHex(oklchToRgb({ L, C: Math.min(0.2, c * k), h: h + dh }));
    return [step(0.33, 0.85, 0), step(0.46, 1, 0), step(0.6, 0.8, -10), step(0.74, 0.55, -18), step(0.91, 0.12, -18)];
  }

  function random() {
    const h = Math.random() * 360;
    const c = 0.1 + Math.random() * 0.08;
    const L = 0.46 + Math.random() * 0.06;
    return fromColor(rgbToHex(oklchToRgb({ L, C: c, h })));
  }

  const toList = (theme) => KEYS.map((k) => theme[k]);

  // ---- État et animation ----------------------------------------------------------------------

  let custom = []; // [{ id, name, colors }]
  let entries = []; // [{ id, name, theme, custom }]
  let index = 0;
  let auto = true; // true : une ambiance différente à chaque morceau
  let shown = null; // ce qui est affiché à l'écran (en cours de transition)
  let raf = 0;

  function rebuild() {
    const currentId = entries[index] && entries[index].id;
    entries = PRESETS.map((p) => ({ id: p.id, name: p.name, theme: buildPreset(p), custom: false }))
      .concat(custom.map((c) => ({ id: c.id, name: c.name, theme: buildCustom(c.colors), custom: true })));
    const at = entries.findIndex((e) => e.id === currentId);
    index = at >= 0 ? at : 0;
  }
  rebuild();
  shown = entries[0].theme;

  function mixHex(a, b, t) {
    const pa = hexToRgb(a);
    const pb = hexToRgb(b);
    return rgbToHex(pa.map((x, i) => x + (pb[i] - x) * t));
  }

  function paint(theme) {
    shown = theme;
    const style = document.documentElement.style;
    for (const k of KEYS) style.setProperty('--' + k, theme[k]);
    style.setProperty('--accent', theme.accent);
    style.setProperty('--peri', mixHex(theme.indigo, theme.frost, 0.45));
    // Fonds sombres dérivés du violet du thème
    const v = rgbToOklch(hexToRgb(theme.violet));
    const ink = (L, C) => rgbToHex(oklchToRgb({ L, C: Math.min(C, Math.max(v.C, 0.01)), h: v.h }));
    style.setProperty('--ink-0', ink(0.12, 0.03));
    style.setProperty('--ink-1', ink(0.17, 0.05));
    style.setProperty('--ink-2', ink(0.23, 0.075));
    if (root.IrisBackdrop) IrisBackdrop.setPalette(KEYS.map((k) => hexToRgb(theme[k])));
  }

  function tweenTo(target, animate) {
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

  function goTo(i, animate) {
    index = ((i % entries.length) + entries.length) % entries.length;
    tweenTo(entries[index].theme, animate);
  }

  function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return h >>> 0;
  }

  root.IrisTheme = {
    KEYS,
    get count() { return entries.length; },
    index: () => index,
    currentId: () => entries[index].id,
    isAuto: () => auto,
    /** [{ id, name, colors: [5 hex], custom }] : thèmes intégrés puis thèmes perso. */
    list: () => entries.map((e) => ({ id: e.id, name: e.name, colors: toList(e.theme), custom: e.custom })),
    /** Thèmes perso [{ id, name, colors }] (déjà validés par le processus principal). */
    setCustom(list) {
      custom = Array.isArray(list) ? list : [];
      rebuild();
    },
    /** 'auto' (change à chaque morceau) ou l'id d'un thème précis. Un id inconnu revient à 'auto'. */
    select(id, animate = true) {
      const at = entries.findIndex((e) => e.id === id);
      auto = at < 0;
      if (at >= 0) goTo(at, animate);
      else tweenTo(entries[index].theme, false);
    },
    /** Nouveau morceau : en mode auto, thème déterministe pour ce morceau, toujours différent de l'actuel. */
    forTrack(key, force) {
      if (!auto && !force) return;
      const offset = 1 + (hashStr(String(key || '')) % (entries.length - 1));
      goTo(index + offset, true);
    },
    /** Applique cinq couleurs sans les enregistrer (thème « Pochette ») ; le mode auto est suspendu. */
    selectColors(colors, animate = true) { auto = false; tweenTo(buildCustom(colors), animate); },
    /** Garde le thème affiché tel quel et suspend le mode auto. */
    hold() { auto = false; },
    /** Aperçu en direct de cinq couleurs en cours de création (rien n'est enregistré). */
    preview(colors) { tweenTo(buildCustom(colors), false); },
    fromColor,
    random,
    next() { goTo(index + 1, true); },
    set(i, animate) { goTo(i, !!animate); },
  };
})(typeof self !== 'undefined' ? self : globalThis);
