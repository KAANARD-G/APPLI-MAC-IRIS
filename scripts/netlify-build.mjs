#!/usr/bin/env node
/*
 * Étape de build Netlify : ajoute les balises qui exigent une URL absolue
 * (canonical, og:url, og:image, twitter:image) en utilisant l'adresse réelle du site.
 * Netlify fournit l'adresse principale dans la variable d'environnement URL.
 * Sans elle (build local), la page reste valide : on ne touche à rien.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const file = join(root, 'site', 'index.html');
const MARKER = /[ \t]*<!-- absolute-urls[^>]*-->/;

const base = (process.env.URL || '').replace(/\/+$/, '');
if (!/^https:\/\/[^\s"'<>]+$/.test(base)) {
  console.log('URL absente ou non https : balises absolues non ajoutées.');
  process.exit(0);
}

const alt = 'Iris affiche une ligne de paroles en couleur sur un fond irisé aux reflets indigo, violet et bleu acier.';
const block = [
  `  <link rel="canonical" href="${base}/">`,
  `  <meta property="og:url" content="${base}/">`,
  `  <meta property="og:image" content="${base}/assets/og.png">`,
  '  <meta property="og:image:width" content="1200">',
  '  <meta property="og:image:height" content="630">',
  `  <meta property="og:image:alt" content="${alt}">`,
  `  <meta name="twitter:image" content="${base}/assets/og.png">`,
].join('\n');

const html = readFileSync(file, 'utf8');
if (!MARKER.test(html)) {
  console.error('Marqueur <!-- absolute-urls --> introuvable dans site/index.html');
  process.exit(1);
}
writeFileSync(file, html.replace(MARKER, block));
console.log(`✓ Balises absolues ajoutées pour ${base}`);
