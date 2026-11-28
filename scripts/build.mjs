import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'vite';

const ROOT = process.cwd();
const DIST = resolve(ROOT, 'dist');
const WATCH = process.argv.includes('--watch');

const sharedAlias = {
  '@shared': resolve(ROOT, 'src/shared'),
};

async function runBuilds() {
  if (!WATCH && existsSync(DIST)) {
    rmSync(DIST, { recursive: true, force: true });
  }
  mkdirSync(DIST, { recursive: true });

  // 1. UI HTML pages (popup.html and studio.html)
  await build({
    root: resolve(ROOT, 'src'),
    base: './',
    resolve: { alias: sharedAlias },
    publicDir: false,
    logLevel: 'info',
    build: {
      outDir: DIST,
      emptyOutDir: false,
      sourcemap: false,
      watch: WATCH ? {} : null,
      rollupOptions: {
        input: {
          popup: resolve(ROOT, 'src/popup.html'),
          studio: resolve(ROOT, 'src/studio.html'),
        },
        output: {
          entryFileNames: 'assets/[name].js',
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
      },
    },
  });

  // 2. Background Service Worker (self-contained ESM)
  await build({
    root: ROOT,
    resolve: { alias: sharedAlias },
    publicDir: false,
    logLevel: 'warn',
    build: {
      outDir: DIST,
      emptyOutDir: false,
      sourcemap: false,
      watch: WATCH ? {} : null,
      lib: {
        entry: resolve(ROOT, 'src/background/index.ts'),
        formats: ['es'],
        fileName: () => 'background.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  // 3. YouTube Content Script (self-contained IIFE in ISOLATED world)
  await build({
    root: ROOT,
    resolve: { alias: sharedAlias },
    publicDir: false,
    logLevel: 'warn',
    build: {
      outDir: DIST,
      emptyOutDir: false,
      sourcemap: false,
      watch: WATCH ? {} : null,
      lib: {
        entry: resolve(ROOT, 'src/content/youtubeCapture.ts'),
        name: 'VideoReactorContent',
        formats: ['iife'],
        fileName: () => 'content.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  // 4. YouTube Page Bridge Script (self-contained IIFE in MAIN world)
  await build({
    root: ROOT,
    resolve: { alias: sharedAlias },
    publicDir: false,
    logLevel: 'warn',
    build: {
      outDir: DIST,
      emptyOutDir: false,
      sourcemap: false,
      watch: WATCH ? {} : null,
      lib: {
        entry: resolve(ROOT, 'src/content/youtubePageBridge.ts'),
        name: 'VideoReactorPageBridge',
        formats: ['iife'],
        fileName: () => 'pageBridge.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  // 5. Copy public/ (manifest.json + icons)
  cpSync(resolve(ROOT, 'public'), DIST, { recursive: true });

  // 6. Emit standalone dist/receiver.html directly from src/shared/receiverTemplate.ts
  const receiverBundle = await build({
    root: ROOT,
    resolve: { alias: sharedAlias },
    publicDir: false,
    logLevel: 'silent',
    build: {
      write: false,
      lib: {
        entry: resolve(ROOT, 'src/shared/receiverTemplate.ts'),
        formats: ['es'],
        fileName: () => 'receiverTemplate.mjs',
      },
      rollupOptions: {
        output: { inlineDynamicImports: true },
      },
    },
  });
  const firstOutput = Array.isArray(receiverBundle) ? receiverBundle[0] : receiverBundle;
  const chunk = firstOutput?.output?.find((item) => item.type === 'chunk');
  if (chunk && chunk.type === 'chunk') {
    const modUrl = `data:text/javascript;base64,${Buffer.from(chunk.code, 'utf8').toString('base64')}`;
    const mod = await import(modUrl);
    const html = mod.buildReceiverHtml({
      wsUrl: 'ws://127.0.0.1:4455',
      password: '',
      channelId: 'vr-default',
      showIdleFrame: false,
    });
    writeFileSync(resolve(DIST, 'receiver.html'), html, 'utf8');
  }

  console.log('VideoReactor build complete -> dist/');
}

runBuilds().catch((err) => {
  console.error(err);
  process.exit(1);
});
