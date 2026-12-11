import { resolve } from 'node:path';

const home = resolve('site/index.html');
const cutcharm = resolve('site/cutcharm/index.html');
const chromacarve = resolve('site/chromacarve/index.html');
const slicestack = resolve('site/slicestack/index.html');
const inlayfit = resolve('site/inlayfit/index.html');
const meshtinker = resolve('site/meshtinker/index.html');
const panelcraft = resolve('site/panelcraft/index.html');
const panelcraftGuide = resolve('site/panelcraft/guide/index.html');
const pocketCabinet = resolve('site/pocket-cabinet/index.html');

export default {
  root: resolve('site'),
  publicDir: resolve('public'),
  appType: 'mpa',
  optimizeDeps: {
    include: ['react/jsx-dev-runtime', 'three/addons/loaders/OBJLoader.js', 'three/addons/loaders/STLLoader.js', 'manifold-3d', 'meshoptimizer', 'three-mesh-bvh'],
  },
  define: {
    'import.meta.env.VITE_SOURCE_REVISION': JSON.stringify(process.env.CF_PAGES_COMMIT_SHA ?? ''),
  },
  build: {
    outDir: resolve('dist'),
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: { input: [home, cutcharm, chromacarve, slicestack, inlayfit, meshtinker, panelcraft, panelcraftGuide, pocketCabinet] },
  },
};
