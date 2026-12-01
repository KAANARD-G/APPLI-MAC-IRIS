#!/usr/bin/env node
/*
 * Recopie shared/ (source de vérité du moteur d'affichage) dans l'app et dans le site,
 * pour que chacun reste autonome (electron-builder et Netlify n'ont pas d'étape de build commune).
 *
 *   node scripts/sync-shared.mjs          copie
 *   node scripts/sync-shared.mjs --check  échoue si une copie n'est pas à jour
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'shared');
const targets = [join(root, 'app/src/renderer/shared'), join(root, 'site/shared')];
const NOTE = 'Copie générée par `npm run sync` depuis /shared à la racine du dépôt. Ne pas modifier ici.\n';
const check = process.argv.includes('--check');

function walk(dir, base = dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full, base) : [relative(base, full)];
  });
}

function expected() {
  const files = new Map();
  for (const rel of walk(source)) files.set(rel, readFileSync(join(source, rel)));
  files.set('GENERATED.txt', Buffer.from(NOTE));
  return files;
}

const want = expected();
let stale = false;

for (const target of targets) {
  if (check) {
    const have = existsSync(target) ? new Set(walk(target)) : new Set();
    for (const [rel, buf] of want) {
      const path = join(target, rel);
      if (!have.has(rel) || !readFileSync(path).equals(buf)) {
        console.error(`✗ ${relative(root, path)} n'est pas à jour`);
        stale = true;
      }
      have.delete(rel);
    }
    for (const extra of have) {
      console.error(`✗ ${relative(root, join(target, extra))} ne devrait pas exister`);
      stale = true;
    }
  } else {
    rmSync(target, { recursive: true, force: true });
    mkdirSync(target, { recursive: true });
    cpSync(source, target, { recursive: true });
    writeFileSync(join(target, 'GENERATED.txt'), NOTE);
    console.log(`✓ ${relative(root, target)}`);
  }
}

if (check) {
  if (stale) {
    console.error('\nLancez `npm run sync` puis ajoutez les fichiers au commit.');
    process.exit(1);
  }
  console.log('✓ Les copies de shared/ sont à jour');
}
