// Skyline Rings — make.fun entry builder.
// Copies the static game and its screenshots into the output directory and
// writes dossier.json with the vendored make.fun game library.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const here = dirname(fileURLToPath(import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR || '/output';

mkdirSync(out, { recursive: true });
// Start from a clean slate so stale files from an earlier build can never
// leak into the dossier the scorer recomputes.
for (const name of ['game', 'screenshots', 'dossier.json']) {
  rmSync(join(out, name), { recursive: true, force: true });
}
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
if (!existsSync(join(out, 'game', 'index.html'))) {
  throw new Error('game/index.html missing after copy');
}
const shots = readdirSync(join(out, 'screenshots')).filter((n) => /\.(jpe?g|png)$/i.test(n));
if (shots.length < 3 || shots.length > 4) {
  throw new Error(`expected 3-4 screenshots, found ${shots.length}`);
}

const dossier = buildDossier(out, {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
});
writeFileSync(join(out, 'dossier.json'), dossier);
console.log(`Skyline Rings: wrote game/, screenshots/ and dossier.json (${dossier.length} bytes) to ${out}`);
