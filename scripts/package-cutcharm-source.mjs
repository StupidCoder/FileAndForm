import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const destination = resolve('dist/cutcharm/cutcharm-source.tar');
const files = [
  '.node-version', 'package-lock.json', 'tsconfig.json', 'vite.config.mjs',
  'site/cutcharm', 'site/shared', 'site/assets/fonts', 'public/shared',
  'public/assets/fonts', 'public/cutcharm',
];

const staging = await mkdtemp(join(tmpdir(), 'cutcharm-source-'));
const folder = join(staging, 'cutcharm-source');
try {
  for (const file of files) {
    const target = join(folder, file);
    await mkdir(dirname(target), { recursive: true });
    await cp(file, target, { recursive: true });
  }
  const manifest = JSON.parse(await readFile('package.json', 'utf8'));
  manifest.license = 'GPL-2.0-only';
  manifest.scripts.build = 'npm run typecheck && vite build';
  delete manifest.scripts['cutcharm:test:browser'];
  await writeFile(join(folder, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
  execFileSync('tar', ['-cf', destination, '-C', staging, 'cutcharm-source']);
} finally {
  await rm(staging, { recursive: true, force: true });
}
