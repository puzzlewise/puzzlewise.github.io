# Alternative Image Proxy (dev-only) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A dev-deploy-only New Game dialog field naming an alternative Unsplash-shaped image proxy, used for picker and Surprise draws, with no Unsplash download report for its photos.

**Architecture:** A small `ImageProxy` value (`{ baseUrl, alternative }`) replaces the bare proxy URL string in the picker/Surprise fetch paths. Photos fetched through an alternative proxy are tagged `fromAlternativeProxy: true`; `startNewGame` reports downloads only for untagged photos, always to the regular proxy. The offline stash keeps the regular proxy. A Vite `transformIndexHtml` step widens `img-src` on dev builds only.

**Tech Stack:** TypeScript, Vite, Vitest (jsdom), localStorage preferences via `src/ui/preference-store.ts`.

**Spec:** `docs/superpowers/specs/2026-12-07-alt-image-proxy-design.md`

## Global Constraints

- Every dev-only behavior is gated on `isDevDeploy()` (`src/game/cut-styles.ts`); production neither shows the field nor reads/writes its preference.
- `triggerPhotoDownload` is never called for a photo carrying `fromAlternativeProxy: true`, and is never sent to the alternative proxy's URL.
- The offline stash (`downloadOfflineImagesForCategory`, `stashCandidates`, `pickStashImage`) and the backup pool keep using the regular proxy / Unsplash data unchanged.
- Production CSP stays exactly `img-src 'self' https://*.unsplash.com`; dev builds (`vite serve`, or `VITE_BASE_PATH` containing `/dev/`) get `img-src 'self' https:`.
- Proxy URLs are trimmed and trailing slashes stripped (`getImageProxyBaseUrl` semantics); empty after trimming means "no alternative".
- Run tests under Node 22 (`.nvmrc`): `/Users/bot/homebrew/bin/fnm exec npm test`.
- Follow `CLAUDE.md`'s comment policy: no new comments unless category 5/6 and definitely valuable.

## Review Focus

1. Photo picked while the field was filled, then the field cleared before Start → still no download report (tag travels with the photo). Test in Task 3.
2. Alternative proxy fails → stash/pool fallback photos (Unsplash) *do* get reported as today. Test in Task 2 (no tag on fallback results).
3. Page counts learned from the alternative proxy must not lower/raise Unsplash's cached counts for the same query. Test in Task 1.
4. Whitespace-only or trailing-slash URL in the field → treated as empty / normalized. Test in Task 1.
5. Production build (`BASE_URL` `/`, `DEV` false) with a stale saved preference → field hidden and the saved URL ignored at Start. Test in Task 4.

---

### Task 1: Proxy selection and per-proxy page-count cache

**Files:**
- Modify: `src/images/unsplash.ts` (`getImageProxyBaseUrl`, `fetchRandomPhotos`, `FetchRandomPhotosOptions`)
- Modify: `src/images/index.ts` (export the new names)
- Test: `src/images/unsplash.test.ts` (or the existing test file covering `fetchRandomPhotos` / `getImageProxyBaseUrl`)

**Interfaces:**
- Produces:
  - `export interface ImageProxy { baseUrl: string; alternative: boolean }`
  - `export function resolveImageProxy(altProxyUrl: string | undefined): ImageProxy | undefined` — normalized non-empty `altProxyUrl` → `{ baseUrl, alternative: true }`; else `getImageProxyBaseUrl()` → `{ baseUrl, alternative: false }`; else `undefined`.
  - `FetchRandomPhotosOptions.cacheNamespace?: string` — when set, the page-count key is `` `${cacheNamespace}|${pageCacheKey(source, orientation)}` ``.

- [ ] **Step 1: Write failing tests**
  - `resolveImageProxy('  https://alt.example/api/  ')` → `{ baseUrl: 'https://alt.example/api', alternative: true }`.
  - `resolveImageProxy('   ')` and `resolveImageProxy(undefined)` with `VITE_IMAGE_PROXY_URL` stubbed to `https://proxy.example/` → `{ baseUrl: 'https://proxy.example', alternative: false }`.
  - Same with `VITE_IMAGE_PROXY_URL` stubbed `''` → `undefined`.
  - `fetchRandomPhotos` with `cacheNamespace: 'https://alt.example'`: after a response reporting `total_pages: 5` for search `'cats'`, `getPageCount('search:cats|landscape')` is `undefined` and `getPageCount('https://alt.example|search:cats|landscape')` is `4`.
- [ ] **Step 2: Run, expect FAIL** — `/Users/bot/homebrew/bin/fnm exec npx vitest run src/images/unsplash.test.ts`
- [ ] **Step 3: Implement** — factor the trim/strip into a private `normalizeProxyUrl(raw: string | undefined): string | undefined` used by both `getImageProxyBaseUrl` and `resolveImageProxy`; apply `cacheNamespace` to `key` only.
- [ ] **Step 4: Run, expect PASS** (same command)
- [ ] **Step 5: Commit** — `feat(images): resolve an alternative image proxy and namespace its page counts`

### Task 2: Thread `ImageProxy` through picker and Surprise fetches; tag photos

**Files:**
- Modify: `src/images/unsplash-display-image.ts` (`DisplayImage`)
- Modify: `src/app/fetch-candidate-images.ts` (`fetchCandidateImages`)
- Modify: `src/app/resolve-image.ts` (`resolveUnsplashImage`)
- Modify callers: `src/app/new-game-flow.ts`, `src/app/start-new-game.ts` (mechanical: wrap the regular URL as `{ baseUrl, alternative: false }` until Tasks 3–4)
- Test: `src/app/fetch-candidate-images.test.ts`, `src/app/resolve-image.test.ts`

**Interfaces:**
- Consumes: `ImageProxy`, `FetchRandomPhotosOptions.cacheNamespace` (Task 1).
- Produces:
  - `DisplayImage.fromAlternativeProxy?: true`
  - `fetchCandidateImages(proxy: ImageProxy, imageCategory, vibrant, orientation, queryOverride?, fetchFn?)` — first parameter changes from `proxyBaseUrl: string`.
  - `resolveUnsplashImage(proxy: ImageProxy, imageCategory, vibrant, orientation, signal?, queryOverride?)` — same change.
  - Both pass `cacheNamespace: proxy.alternative ? proxy.baseUrl : undefined` and set `fromAlternativeProxy: true` on network results only when `proxy.alternative`.

- [ ] **Step 1: Update existing tests to the new signature, then add failing tests**
  - `fetchCandidateImages({ baseUrl: 'https://alt.example', alternative: true }, …)` with a stubbed fetch returning a valid search page: every candidate has `fromAlternativeProxy: true`; the request URL starts with `https://alt.example/search?`.
  - Same with `alternative: false`: no candidate has the `fromAlternativeProxy` property.
  - Alternative proxy returning HTTP 500 with a non-empty stash (mock `stashCandidates`): returned candidates have no `fromAlternativeProxy` property.
  - `resolveUnsplashImage` with `alternative: true` and a valid page: result has `fromAlternativeProxy: true`; with HTTP 500 the pool image returned has none.
- [ ] **Step 2: Run, expect FAIL** — `… npx vitest run src/app/fetch-candidate-images.test.ts src/app/resolve-image.test.ts`
- [ ] **Step 3: Implement** the signature change and tagging; update callers so `npm run build` type-checks.
- [ ] **Step 4: Run, expect PASS**, plus `… npm run build` succeeds.
- [ ] **Step 5: Commit** — `feat(images): tag photos fetched through an alternative proxy`

### Task 3: `startNewGame` uses the alternative proxy and skips its download reports

**Files:**
- Modify: `src/app/start-new-game.ts`
- Test: `src/app/start-new-game.test.ts`

**Interfaces:**
- Consumes: `resolveImageProxy`, `ImageProxy` (Task 1); new `resolveUnsplashImage` signature and `fromAlternativeProxy` (Task 2).
- Produces: `StartNewGameOptions.altProxyUrl?: string`.

Behavior: for non-blank/non-first-run sources, `resolveUnsplashImage` gets `resolveImageProxy(altProxyUrl)`. The download report fires only when `getImageProxyBaseUrl()` is defined, `downloadLocation` is set, and the used image (picked or resolved) lacks `fromAlternativeProxy`; it always goes to `getImageProxyBaseUrl()`.

- [ ] **Step 1: Write failing tests** (mock `triggerPhotoDownload` as the existing tests do)
  - `altProxyUrl: 'https://alt.example'`, Surprise path, resolved image tagged → `triggerPhotoDownload` not called; `resolveUnsplashImage` called with `{ baseUrl: 'https://alt.example', alternative: true }`.
  - `pickedImage` with `fromAlternativeProxy: true` and **no** `altProxyUrl` → not called.
  - `pickedImage` without the tag and `altProxyUrl: 'https://alt.example'` (a stash photo picked as fallback) → called with `(downloadLocation, <regular proxy URL>)`.
- [ ] **Step 2: Run, expect FAIL** — `… npx vitest run src/app/start-new-game.test.ts`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(app): skip Unsplash download reports for alternative-proxy photos`

### Task 4: Dev-only dialog field, preference, and flow wiring

**Files:**
- Create: `src/images/alt-proxy-preference.ts`
- Modify: `src/ui/new-game-dialog.ts`, `src/app/new-game-flow.ts`
- Test: `src/ui/new-game-dialog.test.ts`, `src/app/new-game-flow.test.ts`, `src/images/alt-proxy-preference.test.ts`

**Interfaces:**
- Consumes: `resolveImageProxy` (Task 1), `fetchCandidateImages(proxy, …)` (Task 2), `StartNewGameOptions.altProxyUrl` (Task 3).
- Produces:
  - `ALT_PROXY_PREFERENCE_KEY = 'puzzle-alt-image-proxy'`; `loadAltProxyPreference(): string | undefined`, `saveAltProxyPreference(value: string): void` via `createStringPreference({ key })` (no default).
  - `NewGameDialogOptions.savedAltProxyUrl?: string`
  - `ImageOptionsValues.altProxyUrl?: string` and `NewGameSelection.altProxyUrl?: string` (trimmed, omitted when empty — same pattern as `queryOverride`).
  - `fetchImageCandidates(imageCategory, vibrant, queryOverride, trigger, altProxyUrl: string | undefined)` — new trailing parameter.

Dialog: when `isDevDeploy()`, a row labeled `Image proxy (dev)` directly after the `Query (dev)` row, `<input type="url">` with `data-testid="alt-image-proxy"`, placeholder `Alternative proxy URL`, pre-filled from `savedAltProxyUrl`; its `change` event calls `args.onChange()` (picker refresh). Flow: on dev-deploy, load the preference for `savedAltProxyUrl`, save the selection's value (empty string when absent) in `onSelect`, pass `altProxyUrl` to `deps.start`, and call `fetchCandidateImages(resolveImageProxy(altProxyUrl)!, …)` — `fetchImageCandidates` exists only when the regular proxy is configured, so the non-null holds. Off dev-deploy, neither load nor save, and pass `altProxyUrl: undefined`.

- [ ] **Step 1: Write failing tests**
  - Dialog, `BASE_URL '/dev/'`: field present, pre-filled from `savedAltProxyUrl`; typing `' https://alt.example/ '` and picking Surprise yields `selection.altProxyUrl === 'https://alt.example/'` (trimmed; normalization is Task 1's); a `change` event triggers a second `fetchImageCandidates` call whose 5th argument is the field value.
  - Dialog, `BASE_URL '/'`, `DEV false`: no `[data-testid="alt-image-proxy"]`; selection has no `altProxyUrl` even with `savedAltProxyUrl` passed.
  - Flow on production env with `localStorage['puzzle-alt-image-proxy'] = 'https://alt.example'`: `deps.start` receives `altProxyUrl: undefined`.
  - Flow on dev env: selection `altProxyUrl: 'https://alt.example'` → saved to the preference and passed to `deps.start`; a selection without it saves `''`.
- [ ] **Step 2: Run, expect FAIL** — `… npx vitest run src/ui/new-game-dialog.test.ts src/app/new-game-flow.test.ts src/images/alt-proxy-preference.test.ts`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(ui): add a dev-only alternative image proxy field to the New Game dialog`

### Task 5: Dev-build image CSP

**Files:**
- Create: `src/build/dev-image-csp.ts`, `src/build/dev-image-csp.test.ts`
- Modify: `vite.config.ts`

**Interfaces:**
- Produces: `export function relaxImageCspForDev(html: string): string` — replaces `img-src 'self' https://*.unsplash.com` inside the CSP meta tag with `img-src 'self' https:`; throws if the production directive is not found (so a future CSP edit can't silently leave dev builds on the strict policy or vice versa).

`vite.config.ts`: switch to the function form `defineConfig(({ command }) => …)` and add a plugin `{ name: 'dev-image-csp', transformIndexHtml: relaxImageCspForDev }` included only when `command === 'serve' || BASE_PATH.includes('/dev/')`.

- [ ] **Step 1: Write failing tests**
  - Applied to the real `index.html?raw`: result contains exactly one CSP meta tag whose content is `img-src 'self' https:`.
  - Applied to HTML without the directive: throws.
- [ ] **Step 2: Run, expect FAIL** — `… npx vitest run src/build/dev-image-csp.test.ts`
- [ ] **Step 3: Implement** the function and the config change.
- [ ] **Step 4: Verify**
  - Tests PASS; `src/index-html.test.ts` still PASSES unchanged.
  - `VITE_BASE_PATH=/dev/ … npm run build && grep -o "img-src[^\"]*" dist/index.html` → `img-src 'self' https:`
  - `… npm run build && grep -o "img-src[^\"]*" dist/index.html` → `img-src 'self' https://*.unsplash.com`
- [ ] **Step 5: Commit** — `build: allow images from any https host on dev builds`

### Final verification

- [ ] `… npm run lint`, `… npm test`, `… npm run build` all pass.
- [ ] Manual check on `npm run dev` with a proxy URL in the field: picker thumbnails load from the alternative proxy, and starting a puzzle issues no request to `<regular proxy>/download` (Network tab).
