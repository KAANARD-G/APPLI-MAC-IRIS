/*
 * Iris — logique de la fenêtre.
 * Reçoit l'état de lecture et les paroles depuis le processus principal (window.iris),
 * estime la position à chaque frame et la transmet au composant d'affichage.
 */
(() => {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  // Deux affichages : « mots » (cinétique, un mot géant à la fois) et « lignes » (collage).
  const lineView = new IrisLyricsView($('#lyrics'));
  lineView.setMotion('collage'); // tailles de mots variées, lignes qui s'inclinent et se déplacent
  const wordView = new IrisKineticView($('#kinetic'));
  let view = wordView;
  let viewStyle = 'mots';
  IrisBackdrop.mountAll();
  for (const v of [lineView, wordView]) v.onActive = () => IrisBackdrop.pulse(0.45); // le fond « bat » à chaque ligne
  const els = {
    now: $('#now'), cover: $('#cover'), title: $('#title'), artist: $('#artist'), chip: $('#chip'),
    offset: $('#offset'), pin: $('#pin'), themeBtn: $('#theme-btn'), panel: $('#panel'), toast: $('#toast'),
    focus: $('#focus'), focusTime: $('#focus-time'), focusLabel: $('#focus-label'), focusBar: $('#focus-bar'), progress: $('#progress'),
    stageTitle: $('#stage-title'), stageText: $('#stage-text'), stageAction: $('#stage-action'),
    update: $('#update'), updateText: $('#update-text'), updateBar: $('#update-bar'), updateBtn: $('#update-btn'),
  };

  const APP_NAMES = { Spotify: 'Spotify', Music: 'Musique' };
  const OFFSET_STEP = 100; // ms
  const HIDE_UI_AFTER = 3200; // ms
  // Avance (s) : on affiche un peu AVANT l'horodatage, car l'animation d'entrée d'un mot ou d'une ligne met
  // 0,2–0,4 s à se voir, et que les lecteurs donnent leur position avec un peu de retard.
  const LEAD = { mots: 0.3, lignes: 0.22 };
  const clock = new IrisClock.PlaybackClock();

  const state = {
    platform: '',
    playing: false,
    track: null,
    cover: null,      // { key, color } : couleur dominante de la pochette du morceau en cours
    version: null,    // { version, versions } : version des paroles affichée
    lyrics: 'idle',   // idle | loading | synced | plain | none | instrumental | error | ad
    denied: [],
    settings: { offsetMs: 0, marker: 'off', focusWork: 25, focusBreak: 5, focusRounds: 4, focusDim: true, focusDnd: false, themeId: 'auto', customThemes: [], backdrop: 'auto', font: 'defaut', textScale: 1, trackOffsets: {} },
    pin: false,
    demo: null,       // { startedAt } pendant l'aperçu
    style: 'mots',    // 'mots' | 'lignes' (préférence)
    lines: null,      // paroles synchronisées du morceau en cours
    text: '',         // paroles non synchronisées
  };

  // ---- Position ---------------------------------------------------------

  function currentPosition(now = performance.now()) {
    if (state.demo) return ((now - state.demo.startedAt) / 1000) % IrisDemo.track.duration;
    return clock.position(now / 1000);
  }

  function acceptPosition(position, playing, trackChanged, latency) {
    clock.accept(position, playing, { now: performance.now() / 1000, rtt: latency, reset: trackChanged });
    state.playing = playing;
  }

  // Décalage appliqué aux paroles : latence audio globale + réglage fin de ce morceau + petite avance.
  const trackOffset = () => (state.track && state.settings.trackOffsets[state.track.key]) || 0;
  const learned = () => (state.settings.learn && !state.demo ? state.settings.learnedMs || 0 : 0);
  const shift = () => (state.settings.offsetMs + learned() + trackOffset()) / 1000 + (state.demo ? 0 : LEAD[viewStyle] || 0.25);

  let toastTimer = 0;
  function toast(text) {
    els.toast.textContent = text;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { els.toast.hidden = true; }, 2600);
  }
  const fmtSeconds = (ms) => `${ms > 0 ? '+' : ms < 0 ? '−' : ''}${(Math.abs(ms) / 1000).toFixed(2).replace('.', ',')} s`;

  // ---- Écrans d'information ----------------------------------------------

  function appList(names) {
    return names.map((n) => APP_NAMES[n] || n).join(' et ');
  }

  function stageContent() {
    const t = state.track;
    switch (state.lyrics) {
      case 'loading':
        return { title: 'Recherche des paroles…', text: t ? `${t.title} — ${t.artist}` : '' };
      case 'none':
        return {
          title: 'Pas de paroles pour ce titre',
          text: 'Iris les cherche sur LRCLIB, une base collaborative : elles n’y sont peut-être pas (encore).',
        };
      case 'instrumental':
        return { title: 'Instrumental', text: 'Pas de paroles ici : profite de la musique.' };
      case 'ad':
        return { title: 'Publicité en cours', text: 'Les paroles reviennent avec la musique.' };
      case 'error':
        return {
          title: 'Paroles indisponibles',
          text: 'Impossible de joindre le service de paroles. Vérifie ta connexion internet.',
          action: { label: 'Réessayer', run: () => { state.lyrics = 'loading'; render(); window.iris.retryLyrics(); } },
        };
      default:
        break;
    }
    if (state.denied.length) {
      const apps = appList(state.denied);
      return {
        title: 'Autorise Iris à lire ta musique',
        text: `macOS bloque l’accès à ${apps}. Ouvre Réglages Système › Confidentialité et sécurité › Automatisation, puis active ${apps} sous Iris.`,
        action: { label: 'Ouvrir les réglages', run: () => window.iris.openAutomationSettings() },
      };
    }
    if (state.platform && state.platform !== 'darwin') {
      return {
        title: 'Iris est conçue pour macOS',
        text: 'La lecture de Spotify et de Musique n’est disponible que sur Mac. Tu peux tout de même voir l’aperçu.',
        action: { label: 'Voir un aperçu', run: startDemo },
      };
    }
    return {
      title: 'En attente de musique',
      text: 'Lance un morceau dans Spotify ou Musique : ses paroles s’afficheront ici.',
      action: { label: 'Voir un aperçu', run: startDemo },
    };
  }

  // ---- Rendu --------------------------------------------------------------

  let stageAction = null;

  // N'écrit dans le DOM que si le texte change : render() est appelé à chaque relevé (~1 s) et
  // chaque écriture inutile force un recalcul de mise en page au milieu d'une animation.
  function setText(el, text) {
    if (el.textContent !== text) el.textContent = text;
  }
  function setHidden(el, hidden) {
    if (el.hidden !== hidden) el.hidden = hidden;
  }

  function render() {
    const showLyrics = !!state.demo || (!!state.track && (state.lyrics === 'synced' || state.lyrics === 'plain'));
    document.body.dataset.view = showLyrics ? 'lyrics' : 'stage';
    document.body.dataset.stage = state.lyrics;

    if (!showLyrics) {
      const s = stageContent();
      els.stageTitle.textContent = s.title;
      els.stageText.textContent = s.text || '';
      stageAction = s.action || null;
      els.stageAction.hidden = !stageAction;
      if (stageAction) els.stageAction.textContent = stageAction.label;
    }

    // En-tête
    const track = state.demo ? IrisDemo.track : state.track;
    els.now.hidden = !track;
    if (track) {
      setText(els.title, track.title);
      setText(els.artist, track.artist);
      const artwork = state.demo ? '' : track.artwork;
      if (els.cover.getAttribute('src') !== (artwork || null)) {
        if (artwork) els.cover.src = artwork;
        else els.cover.removeAttribute('src');
      }
      els.cover.hidden = !artwork;
    }

    let chip = '';
    if (state.demo) chip = 'Aperçu · Échap pour quitter';
    else if (state.track && !state.playing) chip = 'En pause';
    else if (state.lyrics === 'plain') chip = 'Texte seul';
    setText(els.chip, chip);
    setHidden(els.chip, !chip);

    // Réglages
    const adj = trackOffset();
    const seconds = (Math.abs(adj) / 1000).toFixed(1).replace('.', ',');
    setText(els.offset, `${adj > 0 ? '+' : adj < 0 ? '−' : ''}${seconds} s`);
    els.pin.setAttribute('aria-pressed', String(state.pin));

    ensureLoop();
  }

  // ---- Boucle d'animation -------------------------------------------------

  let rafId = 0;
  let lastFrame = 0;

  // Suivi de fluidité : fps et pire image sur ~1 s ; si l'écran peine, on bascule seul en mode économe.
  const perf = { n: 0, sum: 0, worst: 0, slow: 0, fps: 0, wst: 0, lite: false, hud: null };

  function setLite(on) {
    perf.lite = on;
    document.documentElement.dataset.perf = on ? 'lite' : 'full';
    IrisBackdrop.setQuality(on);
  }

  function trackPerf(dt) {
    if (dt > 250) return; // pause / onglet caché : on ignore
    perf.n++; perf.sum += dt; perf.worst = Math.max(perf.worst, dt);
    if (perf.sum < 1000) return;
    perf.fps = Math.round((perf.n * 1000) / perf.sum);
    perf.wst = Math.round(perf.worst);
    // moins de 45 fps pendant 3 secondes d'affilée → mode économe
    perf.slow = perf.fps < 45 ? perf.slow + 1 : 0;
    if (!perf.lite && perf.slow >= 3) setLite(true);
    if (perf.hud) perf.hud.textContent = `${perf.fps} fps · pire ${perf.wst} ms · ${perf.lite ? 'économe' : 'complet'}`;
    perf.n = 0; perf.sum = 0; perf.worst = 0;
  }

  function togglePerfHud() {
    if (perf.hud) { perf.hud.remove(); perf.hud = null; return; }
    const h = document.createElement('div');
    h.className = 'perf-hud';
    h.textContent = '…';
    document.body.appendChild(h);
    perf.hud = h;
  }

  function frame(ts) {
    rafId = 0;
    const now = performance.now();
    const dt = lastFrame ? now - lastFrame : 16;
    // écrans 120 Hz : on plafonne à ~60 images/s (même rendu, moitié moins de peinture)
    if (dt < 13 && lastFrame) {
      if (state.demo || state.playing) rafId = requestAnimationFrame(frame);
      return;
    }
    lastFrame = now;
    trackPerf(dt);
    const pos = currentPosition(now);
    view.update(pos + shift());

    const track = state.demo ? IrisDemo.track : state.track;
    const duration = track && track.duration ? track.duration : 0;
    els.progress.style.setProperty('--p', duration ? Math.min(1, pos / duration).toFixed(4) : '0');

    if (state.demo || state.playing) rafId = requestAnimationFrame(frame);
    else lastFrame = 0;
  }

  function ensureLoop() {
    if (!rafId) rafId = requestAnimationFrame(frame);
  }

  // ---- Événements du processus principal ---------------------------------

  function onPlayback(ev) {
    if (ev.state === 'idle') {
      const wasActive = !!state.track;
      state.track = null;
      state.playing = false;
      state.denied = ev.denied || [];
      state.lyrics = 'idle';
      if (wasActive) clearViews();
      render();
      return;
    }

    if (state.demo) stopDemo(); // la vraie musique reprend la main

    const changed = !state.track || state.track.key !== ev.track.key;
    state.denied = [];
    state.track = ev.track;
    acceptPosition(ev.position, ev.state === 'playing', changed, ev.latency);

    if (changed) {
      state.cover = null;
      state.version = null;
      // Nouvelle ambiance à chaque morceau. En mode « Pochette », c'est la couleur de l'album qui la donne
      // (si le morceau n'a pas de pochette, par exemple dans Musique, on retombe sur le mode auto).
      if (state.settings.themeId !== 'pochette') IrisTheme.forTrack(ev.track.key);
      else if (!ev.track.artwork) IrisTheme.forTrack(ev.track.key, true);
      clearViews();
      state.lines = null;
      state.text = '';
      state.lyrics = ev.track.isAd ? 'ad' : 'loading';
    }
    render();
  }

  function onCover(ev) {
    if (!state.track || ev.key !== state.track.key) return;
    state.cover = ev;
    if (state.settings.themeId === 'pochette') IrisTheme.selectColors(IrisTheme.fromColor(ev.color), true);
    panel.refresh();
  }

  function onLyrics(ev) {
    if (!state.track || ev.key !== state.track.key) return;
    state.lyrics = ev.status;
    const prevVersion = state.version;
    state.version = ev.versions ? { version: ev.version, versions: ev.versions } : null;
    if (state.version && (!prevVersion || prevVersion.version !== state.version.version)) {
      toast(state.version.versions > 1 ? `Paroles : version ${state.version.version} sur ${state.version.versions}` : 'Pas d’autre version des paroles pour ce titre');
    }
    state.lines = ev.status === 'synced' ? ev.lines : null;
    state.text = ev.status === 'plain' ? ev.text : '';
    applyLyrics();
    render();
  }

  // ---- Choix de l'affichage ---------------------------------------------------

  function clearViews() {
    lineView.clear();
    wordView.clear();
  }

  /** Le texte non synchronisé ne se prête pas au mot par mot : on affiche alors des lignes. */
  function effectiveStyle() {
    return state.lyrics === 'plain' && !state.demo ? 'lignes' : state.style;
  }

  function switchView(style) {
    if (style === viewStyle) return false;
    viewStyle = style;
    (style === 'lignes' ? wordView : lineView).clear();
    view = style === 'lignes' ? lineView : wordView;
    document.body.dataset.style = style;
    applyBackdrop(); // « auto » : soie nacrée pour les lignes, halos pour les mots
    return true;
  }

  /** Remet les paroles courantes dans l'affichage actif (changement de style, nouvelles paroles). */
  function applyLyrics() {
    switchView(effectiveStyle());
    const t = currentPosition() + shift();
    if (state.demo) view.setSynced(IrisLrc.parseLrc(IrisDemo.lrc), t);
    else if (state.lines) view.setSynced(state.lines, t);
    else if (state.text) lineView.setPlain(state.text);
    else clearViews();
  }

  function applyBackdrop() {
    const pick = state.settings.backdrop;
    IrisBackdrop.setKind(pick === 'auto' ? (viewStyle === 'lignes' ? 'silk' : 'aura') : pick);
  }

  const FONT_STACKS = {
    defaut: '',
    systeme: '-apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif',
    arrondie: 'ui-rounded, "SF Pro Rounded", system-ui, sans-serif',
    serif: 'ui-serif, "New York", Georgia, serif',
    mono: 'ui-monospace, "SF Mono", Menlo, monospace',
  };

  /** Applique les réglages reçus (ou modifiés ici) : thème, fond, police, taille, style, épingle. */
  function onSettings(s, { silent = false } = {}) {
    const prev = state.settings;
    state.settings = { ...prev, ...s, trackOffsets: s.trackOffsets || prev.trackOffsets || {} };
    if ('alwaysOnTop' in s) state.pin = !!s.alwaysOnTop;

    const root = document.documentElement.style;
    root.setProperty('--text-scale', String(state.settings.textScale * (document.body.dataset.concert ? 1.12 : 1)));
    if (FONT_STACKS[state.settings.font]) root.setProperty('--font-lyrics', FONT_STACKS[state.settings.font]);
    else root.removeProperty('--font-lyrics');

    IrisTheme.setCustom(state.settings.customThemes);
    if (state.settings.themeId !== prev.themeId || JSON.stringify(state.settings.customThemes) !== JSON.stringify(prev.customThemes) || !themeReady) {
      if (state.settings.themeId === 'pochette') {
        if (state.cover) IrisTheme.selectColors(IrisTheme.fromColor(state.cover.color), themeReady && !silent);
        else IrisTheme.hold();
      } else {
        IrisTheme.select(state.settings.themeId, themeReady && !silent);
      }
      themeReady = true;
    }
    wordView.setMarker(state.settings.marker);
    document.body.toggleAttribute('data-dim', !!state.settings.focusDim);
    applyBackdrop();

    if (s.style && s.style !== state.style) {
      state.style = s.style;
      applyLyrics();
    }
    panel.refresh();
    render();
  }
  let themeReady = false;

  /** Change un réglage : appliqué tout de suite ici, puis enregistré par le processus principal. */
  function updateSettings(partial) {
    onSettings(partial);
    window.iris.setSettings(partial);
  }

  // ---- Mise à jour de l'app ---------------------------------------------------

  let updateCanInstall = false;
  let updateErrorTimer = 0;

  function onUpdate(ev) {
    clearTimeout(updateErrorTimer);
    const { update, updateText, updateBar, updateBtn } = els;
    const show = (text, { button = '', progress = null } = {}) => {
      update.hidden = false;
      updateText.textContent = text;
      updateBtn.hidden = !button;
      updateBtn.textContent = button;
      updateBar.hidden = progress === null;
      if (progress !== null) updateBar.style.setProperty('--p', String(progress));
    };

    if (ev.state === 'available') {
      updateCanInstall = !!ev.canInstall;
      show(`Iris ${ev.version} est disponible`, { button: updateCanInstall ? 'Mettre à jour' : 'Télécharger' });
    } else if (ev.state === 'downloading') {
      const pct = Math.round((ev.progress || 0) * 100);
      show(`Téléchargement de la mise à jour… ${pct} %`, { progress: ev.progress || 0 });
    } else if (ev.state === 'installing') {
      show('Installation… Iris va se relancer.');
    } else if (ev.state === 'error') {
      show(ev.message || 'La mise à jour a échoué.', { button: 'Réessayer' });
      updateCanInstall = true;
      updateErrorTimer = setTimeout(() => { update.hidden = true; }, 12000);
    } else {
      update.hidden = true;
    }
  }

  els.updateBtn.addEventListener('click', () => {
    if (updateCanInstall) window.iris.installUpdate();
    else window.iris.openReleases();
  });

  // ---- Aperçu --------------------------------------------------------------

  function startDemo() {
    state.demo = { startedAt: performance.now() };
    applyLyrics();
    render();
  }

  function stopDemo() {
    state.demo = null;
    clearViews();
    render();
  }

  // ---- Interactions ---------------------------------------------------------

  function setTrackOffset(ms) {
    if (!state.track) return;
    const key = state.track.key;
    const next = { ...state.settings.trackOffsets };
    delete next[key]; // on le remet en dernier : les plus récents sont gardés si la liste est pleine
    if (ms) next[key] = Math.max(-5000, Math.min(5000, Math.round(ms)));
    updateSettings({ trackOffsets: next });
  }

  function changeOffset(deltaMs) {
    setTrackOffset(trackOffset() + deltaMs);
  }

  // ---- Mode étudiant : minuteur Pomodoro --------------------------------------------------------

  const timer = new IrisFocus.FocusTimer({});
  const focusNow = () => performance.now() / 1000;
  let focusState = timer.tick(0);
  let focusSig = '';
  let focusLoop = 0;

  async function setConcentration(on) {
    if (!state.settings.focusDnd) return;
    const ok = await window.iris.focusMode(on);
    if (!ok && on) toast('Raccourci « Iris Concentration On » introuvable : voir le panneau Étudiant (touche T)');
  }

  function renderFocus() {
    const f = focusState;
    const active = f.phase === 'work' || f.phase === 'break';
    els.focus.hidden = !active;
    document.body.dataset.focus = f.phase === 'work' ? 'work' : f.phase === 'break' ? 'break' : '';
    if (!active) return;
    setText(els.focusTime, IrisFocus.format(f.remaining));
    setText(els.focusLabel, f.phase === 'work' ? `Travail ${f.round}/${f.rounds}` : 'Pause');
    els.focus.dataset.phase = f.phase;
    els.focus.toggleAttribute('data-paused', !f.running);
    els.focusBar.style.setProperty('--p', f.progress.toFixed(4));
  }

  function focusTick() {
    focusState = timer.tick(focusNow());
    const ev = focusState.event;
    if (ev) {
      window.iris.focusNotify(ev);
      if (ev === 'work-end' || ev === 'done') setConcentration(false);
      else if (ev === 'break-end') setConcentration(true);
      if (ev === 'done') toast('Séance terminée : bravo !');
    }
    renderFocus();
    const sig = `${focusState.phase}|${focusState.running}`;
    if (sig !== focusSig) { focusSig = sig; panel.refresh(); } else panel.updateFocus(focusState);
    if (focusState.phase !== 'work' && focusState.phase !== 'break') { clearInterval(focusLoop); focusLoop = 0; }
  }

  function ensureFocusLoop() { if (!focusLoop) focusLoop = setInterval(focusTick, 500); }

  const focus = {
    state: () => focusState,
    start() {
      timer.configure({ work: state.settings.focusWork, brk: state.settings.focusBreak, rounds: state.settings.focusRounds });
      timer.start(focusNow());
      ensureFocusLoop();
      setConcentration(true);
      focusTick();
      toast(`Séance lancée : ${state.settings.focusWork} min de travail`);
    },
    pause() { timer.pause(focusNow()); focusTick(); },
    resume() { timer.resume(focusNow()); ensureFocusLoop(); focusTick(); },
    stop() { timer.stop(); setConcentration(false); focusTick(); },
    toggle() {
      const f = focusState;
      if (f.phase === 'work' || f.phase === 'break') (f.running ? focus.pause() : focus.resume());
      else focus.start();
    },
    openShortcuts: () => window.iris.openShortcuts(),
  };
  els.focus.addEventListener('click', () => focus.toggle());

  const REACTION = 0.15; // s — délai moyen entre ce qu'on entend et l'appui sur la touche

  /** « Caler » : l'utilisateur appuie quand il entend une ligne commencer ; on en déduit le décalage du morceau. */
  function tapSync() {
    if (!state.track || state.demo || !state.lines || !state.playing) {
      toast('Lance un morceau aux paroles synchronisées, puis appuie quand tu entends une ligne commencer');
      return;
    }
    const raw = currentPosition() - REACTION; // instant réel de la ligne entendue, en tenant compte du temps de réaction
    let best = null;
    for (const l of state.lines) {
      if (!l.text) continue;
      const d = l.time - raw;
      if (!best || Math.abs(d) < Math.abs(best.d)) best = { d, time: l.time };
    }
    if (!best || Math.abs(best.d) > 2.5) {
      toast('Appuie juste au moment où une ligne commence dans la musique');
      return;
    }
    const ms = Math.max(-5000, Math.min(5000, Math.round(best.d * 1000 - state.settings.offsetMs - learned())));
    setTrackOffset(ms);
    // Apprentissage : chaque calage rapproche un peu le réglage de base de tes corrections habituelles.
    if (state.settings.learn) {
      const next = Math.max(-1500, Math.min(1500, Math.round(learned() + ms * 0.25)));
      updateSettings({ learnedMs: next });
      toast(`Calé : ${fmtSeconds(ms)} · Iris apprend (base ${fmtSeconds(next)})`);
    } else toast(`Calé : ${fmtSeconds(ms)} pour ce morceau`);
  }

  const panel = IrisPanel.create(els.panel, {
    focus,
    tapSync,
    canCycle: () => !!state.track && !state.demo && state.lyrics === 'synced',
    cycleLyrics: () => { toast('Recherche d’une autre version…'); window.iris.cycleLyrics(); },
    lyricsVersion: () => state.version,
    coverColor: () => (state.cover ? state.cover.color : null),
    copyText: (t) => window.iris.copyText(t),
    toast,
    capture,
    concert: () => toggleConcert(),
    get: () => state.settings,
    set: updateSettings,
    hasTrack: () => !!state.track && !state.demo,
    trackOffset,
    setTrackOffset,
  });
  // Capture : on masque l'interface une fraction de seconde, puis la fenêtre est enregistrée dans Images et copiée.
  async function capture() {
    if (panel.isOpen()) togglePanel();
    document.body.classList.add('capturing');
    await new Promise((r) => setTimeout(r, 250));
    const name = await window.iris.capture();
    document.body.classList.remove('capturing');
    toast(name ? 'Capture enregistrée dans Images et copiée' : 'Capture impossible');
  }

  // Mode concert : plein écran, interface masquée, texte plus grand ; Échap pour quitter.
  function toggleConcert(force) {
    const on = typeof force === 'boolean' ? force : document.body.dataset.concert !== 'on';
    if (on && panel.isOpen()) togglePanel();
    if (on) document.body.dataset.concert = 'on'; else delete document.body.dataset.concert;
    document.documentElement.style.setProperty('--text-scale', String(state.settings.textScale * (on ? 1.12 : 1)));
    window.iris.fullscreen(on);
    if (on) toast('Mode concert : Échap pour quitter');
  }

  const togglePanel = () => {
    panel.toggle(els.themeBtn);
    els.themeBtn.setAttribute('aria-expanded', String(panel.isOpen()));
  };
  els.themeBtn.addEventListener('click', togglePanel);

  $('#offset-minus').addEventListener('click', () => changeOffset(-OFFSET_STEP));
  $('#offset-plus').addEventListener('click', () => changeOffset(OFFSET_STEP));
  els.pin.addEventListener('click', () => window.iris.setSettings({ alwaysOnTop: !state.pin }));
  els.stageAction.addEventListener('click', () => stageAction && stageAction.run());

  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return; // on tape dans un champ du panneau
    if (e.key === 'm' || e.key === 'M') window.iris.setSettings({ style: state.style === 'mots' ? 'lignes' : 'mots' });
    else if (e.key === '[') changeOffset(-OFFSET_STEP);
    else if (e.key === ']') changeOffset(OFFSET_STEP);
    else if (e.key === 't' || e.key === 'T') togglePanel();
    else if (e.key === 'c' || e.key === 'C') tapSync();
    else if (e.key === 'f' || e.key === 'F') focus.toggle();
    else if (e.key === 'p' || e.key === 'P') togglePerfHud();
    else if (e.key === 'z' || e.key === 'Z') toggleConcert();
    else if (e.key === 's' || e.key === 'S') capture();
    else if (e.key === 'Escape' && document.body.dataset.concert) toggleConcert(false);
    else if (e.key === 'Escape' && panel.isOpen()) togglePanel();
    else if (e.key === 'Escape' && state.demo) stopDemo();
  });

  // La barre d'outils s'efface quand la souris ne bouge plus.
  let hideTimer = 0;
  function pokeUi() {
    document.body.classList.remove('ui-hidden');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (document.body.dataset.view === 'lyrics') document.body.classList.add('ui-hidden');
    }, HIDE_UI_AFTER);
  }
  window.addEventListener('mousemove', pokeUi);
  window.addEventListener('keydown', pokeUi);

  // ---- Démarrage -------------------------------------------------------------

  window.iris.onEvent((ev) => {
    if (!ev) return;
    if (ev.type === 'playback') onPlayback(ev);
    else if (ev.type === 'lyrics') onLyrics(ev);
    else if (ev.type === 'cover') onCover(ev);
    else if (ev.type === 'settings') onSettings(ev.settings);
    else if (ev.type === 'update') onUpdate(ev);
  });

  window.iris.getInfo().then((info) => {
    if (!info) return;
    state.platform = info.platform;
    document.body.dataset.platform = info.platform === 'darwin' ? 'mac' : 'other';
    onSettings(info.settings, { silent: true });
    if (info.demo) startDemo();
    else render();
  });

  document.body.dataset.platform = 'mac';
  render();
  pokeUi();
})();
