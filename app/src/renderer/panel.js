/*
 * Iris — panneau « Personnaliser » : thèmes (intégrés et perso), fond, police, taille du texte, synchro.
 * Tout est construit avec le DOM (pas d'innerHTML) ; les couleurs passent par des variables CSS.
 *
 *   const panel = IrisPanel.create(rootElement, api);
 *   api : { get() → réglages, set(partial), hasTrack() → bool, trackOffset() → ms, setTrackOffset(ms) }
 */
(function (root) {
  'use strict';

  const COLOR_LABELS = [
    ['Fond', 'ombres du fond'],
    ['Profondeur', 'couleur principale'],
    ['Milieu', 'reflets'],
    ['Brume', 'mots déjà chantés'],
    ['Lumière', 'texte'],
  ];
  const FONTS = [
    ['defaut', 'Bricolage (par défaut)'],
    ['systeme', 'Système (SF Pro)'],
    ['arrondie', 'Arrondie'],
    ['serif', 'Serif (New York)'],
    ['mono', 'Mono (SF Mono)'],
  ];
  const BACKDROPS = [['auto', 'Auto'], ['aura', 'Halos'], ['silk', 'Soie']];
  const MAX_CUSTOM = 24;
  const MARKERS = [['off', 'Aucun'], ['jaune', 'Jaune'], ['accent', 'Thème']];
  const HEXC = /^#[0-9a-f]{6}$/i;

  // Code de partage d'un thème : « iris1: » + JSON (nom, 5 couleurs) en base64. Court, collable partout.
  function encodeTheme(name, colors) {
    const bytes = new TextEncoder().encode(JSON.stringify({ n: name, c: colors }));
    return 'iris1:' + btoa(String.fromCharCode(...bytes));
  }
  function decodeTheme(text) {
    const m = /^iris1:([A-Za-z0-9+/=]{8,400})$/.exec(String(text || '').trim());
    if (!m) return null;
    try {
      const data = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0))));
      if (!data || !Array.isArray(data.c) || data.c.length !== 5 || !data.c.every((c) => typeof c === 'string' && HEXC.test(c))) return null;
      return { name: String(data.n || 'Thème importé').replace(/[<>\u0000-\u001f]/g, '').slice(0, 24) || 'Thème importé', colors: data.c.map((c) => c.toLowerCase()) };
    } catch {
      return null;
    }
  }

  function h(tag, props, ...kids) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : String(v));
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) node.append(kid);
    return node;
  }

  const gradient = (colors) => 'linear-gradient(100deg,' + colors.map((c, i) => `${c} ${(i * 25).toFixed(0)}%`).join(',') + ')';

  function swatchBar(colors) {
    const bar = h('i', { class: 'sw-bar', 'aria-hidden': 'true' });
    bar.style.setProperty('--g', gradient(colors));
    return bar;
  }

  const fmtMs = (ms) => `${ms > 0 ? '+' : ms < 0 ? '−' : ''}${(Math.abs(ms) / 1000).toFixed(2).replace('.', ',')} s`;

  function create(container, api) {
    let editing = null; // { id, name, colors } pendant la création / modification d'un thème
    let openState = false;
    let shareOpen = false; // le bloc « Partager » reste ouvert quand le panneau se redessine
    let opener = null;

    const body = h('div', { class: 'pn-body' });
    const closeBtn = h('button', { class: 'icon', type: 'button', 'aria-label': 'Fermer', title: 'Fermer ( Échap )', onclick: () => close() },
      (() => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', 'M6 6l12 12M18 6L6 18'); s.append(p); return s; })());
    const tabs = h('div', { class: 'pn-tabwrap' });
    container.append(h('header', { class: 'pn-head' }, h('h2', { id: 'pn-title', text: 'Personnaliser' }), closeBtn), tabs, body);
    container.setAttribute('aria-labelledby', 'pn-title');

    // ---- Sections ---------------------------------------------------------------

    function section(title, ...kids) {
      return h('section', { class: 'pn-sec' }, h('h3', { text: title }), ...kids);
    }

    let tab = 'theme';
    const TABS = [
      ['theme', 'Thème', 'Ambiance', 'Les couleurs et le fond animé des paroles.'],
      ['texte', 'Texte', 'Typographie', 'La police, la taille et le surligneur.'],
      ['synchro', 'Synchro', 'Synchronisation', 'Si les paroles sont en avance ou en retard.'],
      ['etudiant', 'Étudiant', 'Mode étudiant', 'Un minuteur pour réviser sans être distrait.'],
      ['outils', 'Outils', 'Outils', 'Concert, capture et raccourcis.'],
    ];

    function tabBar() {
      const bar = h('div', { class: 'pn-tabs', role: 'tablist', 'aria-label': 'Catégories' });
      const idx = Math.max(0, TABS.findIndex((t) => t[0] === tab));
      bar.style.setProperty('--i', String(idx));
      bar.append(h('i', { class: 'pn-tab-glass', 'aria-hidden': 'true' }));
      for (const [id, label] of TABS) {
        bar.append(h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === tab), onclick: () => { tab = id; render(); body.scrollTop = 0; }, text: label }));
      }
      bar.addEventListener('keydown', (e) => {
        const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!d) return;
        const i = (TABS.findIndex((t) => t[0] === tab) + d + TABS.length) % TABS.length;
        tab = TABS[i][0]; render();
        const b = tabs.querySelectorAll('[role=tab]')[i]; if (b) b.focus();
      });
      return bar;
    }

    function card(...kids) { return h('div', { class: 'pn-card' }, ...kids); }

    function themeGrid(s) {
      const IT = root.IrisTheme;
      const list = IT.list();
      const grid = h('div', { class: 'pn-grid', role: 'group', 'aria-label': 'Thèmes' });

      const auto = h('button', { class: 'sw sw-auto', type: 'button', 'aria-pressed': String(s.themeId === 'auto' || (s.themeId !== 'pochette' && !list.some((t) => t.id === s.themeId))),
        title: 'Une ambiance différente à chaque morceau', onclick: () => { api.set({ themeId: 'auto' }); } },
        swatchBar(list.slice(0, 6).map((t) => t.colors[1])), h('span', { text: 'Auto' }));
      grid.append(auto);
      const cover = api.coverColor();
      const pochette = h('button', { class: 'sw sw-cover', type: 'button', 'aria-pressed': String(s.themeId === 'pochette'),
        title: 'Les couleurs de la pochette de l’album en cours (Spotify)', onclick: () => api.set({ themeId: 'pochette' }) },
        swatchBar(cover ? IT.fromColor(cover) : ['#bb0044', '#ee8800', '#33aa77', '#3377cc', '#dde6f5']), h('span', { text: 'Pochette' }));
      grid.append(pochette);

      for (const t of list) {
        const on = s.themeId === t.id;
        grid.append(h('button', { class: 'sw' + (t.custom ? ' is-custom' : ''), type: 'button', 'aria-pressed': String(on), title: t.name,
          onclick: () => api.set({ themeId: t.id }) }, swatchBar(t.colors), h('span', { text: t.name })));
      }
      return grid;
    }

    function themeActions(s) {
      const cur = (s.customThemes || []).find((t) => t.id === s.themeId);
      const full = (s.customThemes || []).length >= MAX_CUSTOM;
      return h('div', { class: 'pn-row' },
        h('button', { class: 'pn-btn', type: 'button', disabled: full, onclick: () => startEdit(null), text: full ? 'Limite atteinte' : '+ Créer un thème' }),
        cur && h('button', { class: 'pn-btn', type: 'button', onclick: () => startEdit(cur), text: 'Modifier' }),
        cur && h('button', { class: 'pn-btn danger', type: 'button', onclick: () => removeTheme(cur.id), text: 'Supprimer' }));
    }

    function shareBox(s) {
      const IT = root.IrisTheme;
      const current = IT.list().find((t) => t.id === s.themeId);
      const code = h('input', { class: 'pn-code', type: 'text', placeholder: 'Colle ici un code iris1:…', 'aria-label': 'Code de thème', spellcheck: 'false' });
      const copy = h('button', { class: 'pn-btn small', type: 'button', disabled: !current, text: 'Copier le code du thème',
        onclick: () => { const c = encodeTheme(current.name, current.colors); code.value = c; api.copyText(c); api.toast('Code copié : colle-le à un ami'); } });
      const imp = h('button', { class: 'pn-btn small', type: 'button', text: 'Importer',
        onclick: () => {
          const t = decodeTheme(code.value);
          if (!t) { api.toast('Code invalide'); return; }
          if ((s.customThemes || []).length >= MAX_CUSTOM) { api.toast('Limite de thèmes atteinte'); return; }
          const id = newId();
          api.set({ customThemes: (s.customThemes || []).concat({ id, name: t.name, colors: t.colors }), themeId: id });
          api.toast(`Thème « ${t.name} » importé`);
        } });
      const box = h('details', { class: 'pn-details', open: shareOpen }, h('summary', { text: 'Partager / importer un thème' }), h('div', { class: 'pn-row' }, copy, imp), code);
      box.addEventListener('toggle', () => { shareOpen = box.open; });
      return box;
    }

    // ---- Mode étudiant ----------------------------------------------------------------------------

    let focusEls = null; // éléments mis à jour chaque seconde sans redessiner le panneau

    function toggle(label, key, s, hint) {
      const on = !!s[key];
      const b = h('button', { class: 'pn-toggle', type: 'button', role: 'switch', 'aria-checked': String(on), onclick: () => api.set({ [key]: !on }) },
        h('span', {}, label, hint && h('small', { text: hint })), h('i', { 'aria-hidden': 'true' }));
      return b;
    }

    function numStepper(label, key, s, min, max, step, unit) {
      const out = h('output', { class: 'pn-val' });
      const sync = () => { out.textContent = `${api.get()[key]} ${unit}`; };
      const bump = (d) => { api.set({ [key]: Math.max(min, Math.min(max, api.get()[key] + d)) }); sync(); };
      sync();
      return h('div', { class: 'pn-field' },
        h('div', { class: 'pn-lab' }, h('span', { text: label })),
        h('div', { class: 'pn-step' },
          h('button', { class: 'pn-sq', type: 'button', 'aria-label': `${label} : moins`, onclick: () => bump(-step), text: '−' }), out,
          h('button', { class: 'pn-sq', type: 'button', 'aria-label': `${label} : plus`, onclick: () => bump(step), text: '+' })));
    }

    function studySection(s) {
      const f = api.focus.state();
      const active = f.phase === 'work' || f.phase === 'break';
      const status = h('p', { class: 'pn-status' });
      const label = h('small');
      status.append(label);
      focusEls = { status, label };
      updateFocus(f);
      const IFOC = root.IrisFocus;
      const buttons = active
        ? [h('button', { class: 'pn-btn primary', type: 'button', onclick: () => (f.running ? api.focus.pause() : api.focus.resume()), text: f.running ? 'Pause' : 'Reprendre' }),
           h('button', { class: 'pn-btn', type: 'button', onclick: () => api.focus.stop(), text: 'Arrêter' })]
        : [h('button', { class: 'pn-btn primary', type: 'button', onclick: () => api.focus.start(), text: f.phase === 'done' ? 'Nouvelle séance (F)' : 'Démarrer une séance (F)' })];
      return h('div', { class: 'pn-stack' },
        section('Séance', card(active || f.phase === 'done' ? status : null, h('div', { class: 'pn-row first' }, ...buttons))),
        section('Durées', card(
          numStepper('Travail', 'focusWork', s, 1, 120, 5, 'min'),
          numStepper('Pause', 'focusBreak', s, 1, 60, 1, 'min'),
          numStepper('Séries', 'focusRounds', s, 1, 12, 1, ''))),
        section('Options', card(
          toggle('Paroles discrètes pendant le travail', 'focusDim', s),
          toggle('Bloquer les notifications (Concentration)', 'focusDnd', s))),
        s.focusDnd && h('details', { class: 'pn-details', open: true },
          h('summary', { text: 'Comment bloquer les notifications' }),
          h('p', { class: 'pn-help' }, 'macOS ne laisse pas une app activer Concentration seule. Crée une fois deux Raccourcis dans l’app ',
            h('b', { text: 'Raccourcis' }), ' : ', h('b', { text: 'Iris Concentration On' }), ' (action « Activer Concentration », ex. Ne pas déranger) et ',
            h('b', { text: 'Iris Concentration Off' }), ' (« Désactiver Concentration »). Iris les lance au début du travail et à chaque pause.'),
          h('div', { class: 'pn-row' }, h('button', { class: 'pn-btn small', type: 'button', onclick: () => api.focus.openShortcuts(), text: 'Ouvrir Raccourcis' }))));
    }

    function updateFocus(f) {
      if (!focusEls || !root.IrisFocus) return;
      focusEls.status.firstChild.nodeType === 3 ? (focusEls.status.firstChild.nodeValue = root.IrisFocus.format(f.remaining)) : focusEls.status.prepend(root.IrisFocus.format(f.remaining));
      focusEls.label.textContent = f.phase === 'work' ? `Travail ${f.round}/${f.rounds}` : f.phase === 'break' ? 'Pause' : f.phase === 'done' ? 'Séance terminée' : '';
    }

    function stepper(label, hint, getMs, setMs, step, min, max, extra) {
      const out = h('output', { class: 'pn-val', 'aria-live': 'polite' });
      const sync = () => { out.textContent = fmtMs(getMs()); };
      const bump = (d) => { setMs(Math.max(min, Math.min(max, getMs() + d))); sync(); };
      sync();
      return h('div', { class: 'pn-field' },
        h('div', { class: 'pn-lab' }, h('span', { text: label }), hint && h('small', { text: hint })),
        h('div', { class: 'pn-step' },
          h('button', { class: 'pn-sq', type: 'button', 'aria-label': `${label} : plus tard`, onclick: () => bump(-step), text: '−' }),
          out,
          h('button', { class: 'pn-sq', type: 'button', 'aria-label': `${label} : plus tôt`, onclick: () => bump(step), text: '+' }),
          extra));
    }

    function render() {
      if (editing) { tabs.hidden = true; renderEditor(); return; }
      tabs.hidden = false;
      tabs.replaceChildren(tabBar());
      const s = api.get();
      const info = TABS.find((t) => t[0] === tab);
      const intro = h('div', { class: 'pn-intro' }, h('h3', { text: info[2] }), h('p', { text: info[3] }));
      let content;
      if (tab === 'theme') {
        content = [
          section('Choisis une ambiance', card(themeGrid(s)), themeActions(s), shareBox(s)),
          section('Fond animé', card(h('div', { class: 'pn-seg', role: 'group', 'aria-label': 'Fond animé' },
            BACKDROPS.map(([id, name]) => h('button', { type: 'button', 'aria-pressed': String(s.backdrop === id), onclick: () => api.set({ backdrop: id }), text: name })))))];
      } else if (tab === 'texte') {
        content = [
          section('Police et taille', card(
            h('label', { class: 'pn-field' }, h('div', { class: 'pn-lab' }, h('span', { text: 'Police' })),
              (() => {
                const sel = h('select', { class: 'pn-select' }, FONTS.map(([id, name]) => h('option', { value: id, selected: s.font === id, text: name })));
                sel.addEventListener('change', () => api.set({ font: sel.value }));
                return sel;
              })()),
            h('label', { class: 'pn-field' }, h('div', { class: 'pn-lab' }, h('span', { text: 'Taille' }), h('small', { text: `${Math.round(s.textScale * 100)} %` })),
              (() => {
                const r = h('input', { class: 'pn-range', type: 'range', min: '70', max: '140', step: '5', value: String(Math.round(s.textScale * 100)) });
                r.addEventListener('input', () => { r.previousSibling.lastChild.textContent = `${r.value} %`; });
                r.addEventListener('change', () => api.set({ textScale: Number(r.value) / 100 }));
                return r;
              })()))),
          section('Surligneur', card(
            h('p', { class: 'pn-note first', text: 'Une bande de couleur qui suit le mot chanté.' }),
            h('div', { class: 'pn-seg', role: 'group', 'aria-label': 'Surligneur derrière le mot chanté' },
              MARKERS.map(([id, name]) => h('button', { type: 'button', 'aria-pressed': String(s.marker === id), onclick: () => api.set({ marker: id }), text: name })))))];
      } else if (tab === 'synchro') {
        content = [
          section('Décalage', card(
            stepper('Tous les morceaux', 'en retard : +  ·  en avance : −', () => api.get().offsetMs, (ms) => api.set({ offsetMs: ms }), 50, -2000, 2000),
            api.hasTrack() && stepper('Ce morceau', 'mémorisé pour ce titre', () => api.trackOffset(), (ms) => api.setTrackOffset(ms), 50, -5000, 5000,
              h('button', { class: 'pn-btn small', type: 'button', onclick: () => { api.setTrackOffset(0); render(); }, text: 'Remettre à 0' })))),
          api.hasTrack() && section('Caler automatiquement', card(
            h('p', { class: 'pn-note first', text: 'Appuie quand tu entends une ligne commencer : Iris règle le décalage tout seul.' }),
            h('div', { class: 'pn-row first' },
              h('button', { class: 'pn-btn primary', type: 'button', onclick: () => api.tapSync(), text: 'Caler en un geste (C)' }),
              api.canCycle() && h('button', { class: 'pn-btn', type: 'button', title: 'Essaie une autre version des paroles si celle-ci est décalée',
                onclick: () => api.cycleLyrics(), text: (() => { const v = api.lyricsVersion(); return v && v.versions > 1 ? `Autre version (${v.version}/${v.versions})` : 'Autre version des paroles'; })() }))))];
      } else if (tab === 'outils') {
        content = [
          section('Mode concert', card(
            h('p', { class: 'pn-note first', text: 'Plein écran, interface masquée et texte plus grand : parfait en soirée ou sur un second écran.' }),
            h('div', { class: 'pn-row first' }, h('button', { class: 'pn-btn primary', type: 'button', onclick: () => api.concert(), text: 'Lancer le mode concert (Z)' })))),
          section('Capture', card(
            h('p', { class: 'pn-note first', text: 'Enregistre l’écran des paroles en image (dossier Images) et la copie, prête à coller.' }),
            h('div', { class: 'pn-row first' }, h('button', { class: 'pn-btn', type: 'button', onclick: () => api.capture(), text: 'Prendre une capture (S)' })))),
          section('Réglages', card(
            toggle('Raccourci global ⌥⌘I', 'shortcut', s, 'Affiche ou masque Iris depuis n’importe quelle app'),
            toggle('Apprendre de mes corrections', 'learn', s, 'Chaque « Caler » (C) affine le réglage de base')))];
      } else {
        content = [studySection(s)];
      }
      body.replaceChildren(intro, ...content.filter(Boolean),
        h('p', { class: 'pn-foot', text: 'Raccourcis : T panneau · M style · C caler · F minuteur · Z concert · S capture · [ et ] décalage' }));
    }

    // ---- Éditeur de thème ----------------------------------------------------------

    function startEdit(theme) {
      const IT = root.IrisTheme;
      editing = theme
        ? { id: theme.id, name: theme.name, colors: theme.colors.slice() }
        : { id: null, name: 'Mon thème', colors: IT.random() };
      render();
      IT.preview(editing.colors);
    }

    function stopEdit(restore) {
      editing = null;
      if (restore) root.IrisTheme.select(api.get().themeId, false);
      render();
    }

    function newId() {
      return 'c-' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
    }

    function saveTheme() {
      const s = api.get();
      const id = editing.id || newId();
      const entry = { id, name: (editing.name || '').trim() || 'Mon thème', colors: editing.colors.slice() };
      const others = (s.customThemes || []).filter((t) => t.id !== id);
      editing = null;
      api.set({ customThemes: others.concat(entry), themeId: id });
    }

    function removeTheme(id) {
      const s = api.get();
      api.set({ customThemes: (s.customThemes || []).filter((t) => t.id !== id), themeId: s.themeId === id ? 'auto' : s.themeId });
    }

    function renderEditor() {
      const IT = root.IrisTheme;
      const inputs = [];
      const sync = () => { IT.preview(editing.colors); preview.style.setProperty('--g', gradient(editing.colors)); };
      const preview = h('i', { class: 'pn-preview', 'aria-hidden': 'true' });

      const rows = COLOR_LABELS.map(([name, role], i) => {
        const input = h('input', { type: 'color', value: editing.colors[i], 'aria-label': `${name} (${role})` });
        input.addEventListener('input', () => { editing.colors[i] = input.value; sync(); });
        inputs.push(input);
        return h('label', { class: 'pn-color' }, input, h('span', {}, h('b', { text: name }), h('small', { text: role })));
      });

      const seed = h('input', { type: 'color', value: editing.colors[1], 'aria-label': 'Couleur de départ' });
      seed.addEventListener('input', () => { editing.colors = IT.fromColor(seed.value); inputs.forEach((el, i) => { el.value = editing.colors[i]; }); sync(); });

      const nameInput = h('input', { class: 'pn-text', type: 'text', maxlength: '24', value: editing.name, 'aria-label': 'Nom du thème' });
      nameInput.addEventListener('input', () => { editing.name = nameInput.value; });

      body.replaceChildren(
        section(editing.id ? 'Modifier le thème' : 'Nouveau thème',
          preview,
          h('label', { class: 'pn-field' }, h('div', { class: 'pn-lab' }, h('span', { text: 'Nom' })), nameInput),
          h('div', { class: 'pn-row' },
            h('label', { class: 'pn-color seed' }, seed, h('span', {}, h('b', { text: 'À partir d’une couleur' }), h('small', { text: 'génère les cinq teintes' }))),
            h('button', { class: 'pn-btn', type: 'button', text: 'Au hasard', onclick: () => { editing.colors = IT.random(); inputs.forEach((el, i) => { el.value = editing.colors[i]; }); seed.value = editing.colors[1]; sync(); } })),
          h('div', { class: 'pn-colors' }, rows),
          h('p', { class: 'pn-note', text: 'Le texte (Lumière) et les mots chantés (Brume) sont éclaircis automatiquement si besoin pour rester lisibles.' }),
          h('div', { class: 'pn-row' },
            h('button', { class: 'pn-btn primary', type: 'button', text: 'Enregistrer', onclick: saveTheme }),
            h('button', { class: 'pn-btn', type: 'button', text: 'Annuler', onclick: () => stopEdit(true) }))));
      preview.style.setProperty('--g', gradient(editing.colors));
    }

    // ---- Ouverture / fermeture ---------------------------------------------------------

    function open(from) {
      if (openState) return;
      openState = true;
      opener = from || null;
      container.hidden = false;
      document.body.classList.add('panel-open');
      render();
      closeBtn.focus({ preventScroll: true });
    }

    function close() {
      if (!openState) return;
      if (editing) stopEdit(true);
      openState = false;
      container.hidden = true;
      document.body.classList.remove('panel-open');
      if (opener) opener.focus({ preventScroll: true });
    }

    container.hidden = true;
    return {
      open, close,
      toggle(from) { if (openState) close(); else open(from); },
      isOpen: () => openState,
      /** Réglages modifiés ailleurs (autre raccourci, autre fenêtre) : on redessine, sauf en pleine édition. */
      refresh() { if (openState && !editing) render(); },
      /** Met à jour seulement le compte à rebours affiché dans le panneau (appelé chaque demi-seconde). */
      updateFocus(f) { if (openState && !editing) updateFocus(f); },
    };
  }

  root.IrisPanel = { create };
})(typeof self !== 'undefined' ? self : globalThis);
