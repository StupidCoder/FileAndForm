import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const home = resolve('site/index.html');
const cutcharm = resolve('site/cutcharm/index.html');

export default {
  root: resolve('site'),
  publicDir: resolve('public'),
  appType: 'mpa',
  build: {
    outDir: resolve('dist'),
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: { input: existsSync(home) ? [home, cutcharm] : [cutcharm] },
  },
};
