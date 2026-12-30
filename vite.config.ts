/// <reference types="vitest" />
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { createManifestConfig } from './src/pwa/manifest.js';
import { BUNDLED_IMAGE_URL, BUNDLED_PORTRAIT_IMAGE_URL } from './src/images/bundled-image-urls.js';
import { relaxImageCspForDev } from './src/build/dev-image-csp.js';

const BASE_PATH = process.env.VITE_BASE_PATH ?? '/';

export default defineConfig(({ command }) => ({
  base: BASE_PATH,
  plugins: [
    // Mirrors `isDevDeploy()`: the dev-only alternative image proxy serves
    // images from hosts the production CSP cannot name in advance.
    ...(command === 'serve' || BASE_PATH.includes('/dev/')
      ? [{ name: 'dev-image-csp', transformIndexHtml: relaxImageCspForDev }]
      : []),
    // We use the `injectManifest` strategy (custom worker at src/pwa/sw.ts)
    // rather than `generateSW` so the worker can register its own `error` /
    // `unhandledrejection` listeners (#430). The navigation fallback — which
    // `generateSW`'s `workbox` options used to configure — now lives in the
    // worker source; this config only injects the precache manifest.
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src/pwa',
      filename: 'sw.ts',
      registerType: 'prompt',
      manifest: createManifestConfig(BASE_PATH),
      includeManifestIcons: false,
      // The bundled images are the floor of the offline story: a start whose
      // every other source fails (offline with an empty stash) degrades to
      // them, and vite-plugin-pwa's default globs skip .jpg — so without this
      // the last-resort fallback itself 404s on an offline load. The legacy
      // puzzle-image.jpg stays uncached: only old saves reference it, and
      // they never go through the fallback path.
      includeAssets: [BUNDLED_IMAGE_URL, BUNDLED_PORTRAIT_IMAGE_URL],
      // The backup-image-pool chunk is a rate-limit-only fallback: it loads via
      // a lazy import() only when the API is refusing (an online state), and its
      // images are CDN-hotlinked, so it has no offline value. Precaching would
      // push the whole fallback-only chunk to every user's SW cache for a path
      // most never hit; exclude it so the on-demand import fetches it only when
      // a rate-limit actually occurs. The room chunk is the same case: a room
      // needs the network.
      injectManifest: {
        globIgnores: ['**/backup-pool-*.js', '**/open-room-*.js'],
      },
    }),
  ],
  test: {
    // Skip any sibling git worktrees a contributor may have checked out
    // under `.worktrees/`. Without this, vitest's default discovery walks
    // into them and runs tests from *other* branches alongside this one,
    // which drifts local test counts away from CI and can mask failures.
    exclude: ['**/node_modules/**', '**/dist/**', '**/.worktrees/**', '**/spike/**'],
    // Allow palette.css / style.css to be imported as ?raw in their tests.
    css: { include: [/palette\.css/, /style\.css/] },
    setupFiles: ['src/test-helpers/vitest-setup.ts'],
  },
}));
