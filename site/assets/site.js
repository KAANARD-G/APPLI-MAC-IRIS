/* Iris — site de téléchargement : démo animée, infos de version, bouton « Copier ». */
(() => {
  'use strict';

  // ---- Démo animée (même moteur que l'app) -----------------------------------

  const demoEl = document.getElementById('demo-lyrics');
  const progressEl = document.getElementById('demo-progress');

  if (demoEl && window.IrisKineticView) {
    // Même rendu « mot par mot » que l'app : un mot géant à la fois, les précédents s'empilent au-dessus.
    const view = new IrisKineticView(demoEl);
    if (window.IrisBackdrop) {
      IrisBackdrop.mountAll();
      view.onActive = () => IrisBackdrop.pulse(0.45);
    }
    const lines = IrisLrc.parseLrc(IrisDemo.lrc);
    const total = IrisDemo.track.duration;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let t0 = performance.now() - 2000; // on démarre un peu avant la première ligne
    let raf = 0;
    let visible = true;
    let pausedAt = 0;

    const paint = (pos) => {
      view.update(pos);
      progressEl.style.setProperty('--p', Math.min(1, pos / total).toFixed(4));
    };

    let prevPos = 0;
    const frame = (now) => {
      raf = 0;
      const pos = ((now - t0) / 1000) % total;
      // À chaque tour de la démo, comme pour un nouveau morceau : nouvelles couleurs.
      if (pos < prevPos && window.IrisTheme && IrisTheme.isAuto()) IrisTheme.next();
      prevPos = pos;
      paint(pos);
      if (visible) raf = requestAnimationFrame(frame);
    };

    view.setSynced(lines, 0);

    // Sélecteur de thème : mêmes thèmes intégrés que l'app.
    const bar = document.getElementById('demo-themes');
    if (bar && window.IrisTheme) {
      const mk = (id, label, colors) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'dt';
        b.title = label;
        b.setAttribute('aria-label', label);
        const g = colors.map((c, i) => `${c} ${i * 25}%`).join(',');
        b.style.setProperty('--g', `linear-gradient(100deg,${g})`);
        b.addEventListener('click', () => {
          IrisTheme.select(id, true);
          for (const o of bar.children) o.setAttribute('aria-pressed', String(o === b));
        });
        return b;
      };
      const all = IrisTheme.list();
      bar.append(mk('auto', 'Auto : change à chaque tour', all.slice(0, 6).map((t) => t.colors[1])));
      for (const t of all) bar.append(mk(t.id, t.name, t.colors));
      bar.firstChild.setAttribute('aria-pressed', 'true');
      bar.hidden = false;
      document.getElementById('demo-hint').hidden = false;
    }

    if (reduceMotion) {
      // Pas d'animation : une image fixe bien choisie (ligne du refrain à moitié chantée).
      paint(44);
    } else {
      raf = requestAnimationFrame(frame);
      // On ne dépense rien quand la démo n'est pas à l'écran.
      if ('IntersectionObserver' in window) {
        new IntersectionObserver(([entry]) => {
          const wasVisible = visible;
          visible = entry.isIntersecting;
          if (visible && !wasVisible) {
            t0 += performance.now() - pausedAt; // reprend là où on s'était arrêté
            if (!raf) raf = requestAnimationFrame(frame);
          } else if (!visible) {
            pausedAt = performance.now();
          }
        }).observe(demoEl);
      }
    }
  }

  // ---- Infos de la dernière version (GitHub) ---------------------------------

  const body = document.body;
  const repo = body.dataset.repo;
  const asset = body.dataset.asset;
  const meta = document.getElementById('release-meta');
  const pending = document.getElementById('release-pending');

  async function loadRelease() {
    if (!repo || !asset || !window.fetch) return;
    try {
      const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (res.status === 404) {
        // Dépôt privé ou aucune version publiée : on prévient plutôt que de laisser un lien cassé.
        pending.hidden = false;
        return;
      }
      if (!res.ok) return;
      const release = await res.json();
      const file = (release.assets || []).find((a) => a.name === asset);
      if (!file) {
        pending.hidden = false;
        return;
      }
      const version = String(release.tag_name || '').replace(/^v/, '');
      const size = Math.round(file.size / (1024 * 1024));
      const parts = [];
      if (version) parts.push(`Version ${version}`);
      if (size) parts.push(`${size} Mo`);
      parts.push('macOS 13 ou plus récent', 'Apple Silicon et Intel', 'Gratuit');
      meta.textContent = parts.join(' · ');
    } catch {
      // Hors ligne ou bloqué : on garde le texte par défaut.
    }
  }
  loadRelease();

  // ---- Bouton « Copier » -------------------------------------------------------

  document.querySelectorAll('.copy').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const target = document.querySelector(btn.dataset.copy);
      if (!target) return;
      const original = btn.textContent;
      try {
        await navigator.clipboard.writeText(target.textContent.trim());
        btn.textContent = 'Copié ✓';
      } catch {
        // Presse-papiers indisponible : on sélectionne le texte pour un ⌘C manuel.
        const range = document.createRange();
        range.selectNodeContents(target);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        btn.textContent = 'Sélectionné';
      }
      setTimeout(() => { btn.textContent = original; }, 1800);
    });
  });
})();
