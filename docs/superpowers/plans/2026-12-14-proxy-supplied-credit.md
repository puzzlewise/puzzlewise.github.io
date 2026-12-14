# Proxy-supplied image credit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The image proxy, not the client, decides a photo's credit line, download-report target and (for Unsplash) referral; the client keeps today's Unsplash credit only as the fallback for photos without a proxy credit.

**Architecture:** A shared client module `src/images/credit.ts` owns the segment type, validation, the Unsplash fallback and plain-text join. The Worker adds `credit` to each photo it forwards. The client parses it, derives the stored photographer/photo URLs from it, renders it, and writes it into share links only when it differs from the fallback. Fetched photos remember (in memory) which proxy served them, and the download report goes there.

**Tech Stack:** TypeScript, Vite, Vitest (jsdom where DOM is needed), Cloudflare Worker (module format).

**Spec:** `docs/superpowers/specs/2026-12-14-proxy-supplied-credit-design.md`

## Global Constraints

- Run tools through fnm so `.nvmrc` (Node 22) applies: `/Users/bot/homebrew/bin/fnm exec npm test -- <path>`, `… npm run lint`, `… npm run build`. Never bare `npm`/`npx`.
- `node_modules` in this worktree is a symlink; never `git add -A`/`git add .` — add paths explicitly.
- Comment policy in `CLAUDE.md`: categories 5/6 only, and only when definitely valuable. Default to none.
- Credit text and hrefs never reach `innerHTML`: `textContent` only; `href` set only when `isSafeHttpUrl` passes.
- Caps: at most **8** segments, each `text` at most **200** characters; `role` ∈ `'photographer' | 'photo'`.
- Referral suffix is exactly `?utm_source=puzzle&utm_medium=referral` (same string as `withReferral` in `src/images/unsplash.ts`).
- The proxy base URL a photo was served by is never written to saves, the offline stash, share links or analytics.
- Analytics values `'unsplash'` (image source and candidate `source`) are not renamed.
- Worker: imports nothing outside `src/worker/`, touches no browser global (pinned by `image-proxy.test.ts`).
- Out of scope: help modal, `index.html` CSP, any other repo.

## Review Focus

1. A share link or save produced by a released build (no `c`, no `credit`) must render exactly "Photo by <n> on Unsplash" with today's links — pinned in Tasks 2 and 6.
2. A Worker-served Unsplash photo shared today and after this change must produce a byte-identical share payload (no `c`, same `u`/`p`) — pinned in Task 4/6.
3. A hostile `c`/`credit` (non-array, 1000 segments, `javascript:` href, non-string text, huge text) must neither throw nor render — falls back to the template; the link still opens — pinned in Tasks 1 and 6.
4. A Worker response whose body is not JSON, is an error status, or is the `/topics` list must pass through byte-for-byte — pinned in Task 3.
5. An alternative-proxy photo's download report goes to that proxy and never to the regular one, from both the picker and Surprise paths — pinned in Task 7.

---

### Task 1: Credit module

**Files:**
- Create: `src/images/credit.ts`
- Create: `src/images/credit.test.ts`
- Modify: `src/model/types.ts:103-108` (`ImageAttribution`)

**Interfaces:**
- Produces:
  - `export interface CreditSegment { text: string; href?: string; role?: 'photographer' | 'photo' }`
  - `ImageAttribution` gains `credit?: CreditSegment[]`
  - `export const MAX_CREDIT_SEGMENTS = 8; export const MAX_CREDIT_TEXT_LENGTH = 200;`
  - `export function normalizeCredit(value: unknown): CreditSegment[] | undefined`
  - `export function fallbackCredit(a: Pick<ImageAttribution, 'photographerName' | 'photographerUrl' | 'photoUrl'>): CreditSegment[]`
  - `export function creditFor(a: ImageAttribution): CreditSegment[]` — `normalizeCredit(a.credit) ?? fallbackCredit(a)`
  - `export function creditText(segments: readonly CreditSegment[]): string`
  - `export function creditsEqual(a: readonly CreditSegment[], b: readonly CreditSegment[]): boolean`

- [ ] **Step 1: Write the failing tests** in `src/images/credit.test.ts`:

```ts
const attr = { photographerName: 'Ada', photographerUrl: 'https://unsplash.com/@ada?utm_source=puzzle&utm_medium=referral', photoUrl: 'https://unsplash.com/photos/x?utm_source=puzzle&utm_medium=referral' };

it('fallbackCredit reproduces the Unsplash line', () => {
    expect(fallbackCredit(attr)).toEqual([
        { text: 'Photo by ' },
        { text: 'Ada', href: attr.photographerUrl, role: 'photographer' },
        { text: ' on ' },
        { text: 'Unsplash', href: attr.photoUrl, role: 'photo' },
    ]);
    expect(creditText(fallbackCredit(attr))).toBe('Photo by Ada on Unsplash');
});

it('normalizeCredit keeps a valid credit and drops unknown keys', () => {
    expect(normalizeCredit([{ text: 'by ', x: 1 }, { text: 'Bo', href: 'https://e.org/bo', role: 'photographer' }]))
        .toEqual([{ text: 'by ' }, { text: 'Bo', href: 'https://e.org/bo', role: 'photographer' }]);
});

it.each([
    ['non-array', { text: 'a' }],
    ['empty array', []],
    ['too many segments', Array.from({ length: 9 }, () => ({ text: 'a' }))],
    ['text too long', [{ text: 'a'.repeat(201) }]],
    ['non-string text', [{ text: 1 }]],
    ['unsafe href', [{ text: 'a', href: 'javascript:alert(1)' }]],
    ['non-string href', [{ text: 'a', href: 5 }]],
    ['unknown role', [{ text: 'a', role: 'admin' }]],
    ['null segment', [null]],
])('normalizeCredit rejects %s as a whole', (_, value) => {
    expect(normalizeCredit(value)).toBeUndefined();
});

it('accepts exactly 8 segments of 200 characters', () => {
    expect(normalizeCredit(Array.from({ length: 8 }, () => ({ text: 'a'.repeat(200) })))).toHaveLength(8);
});

it('creditFor falls back when credit is absent or invalid', () => {
    expect(creditFor(attr)).toEqual(fallbackCredit(attr));
    expect(creditFor({ ...attr, credit: 'junk' as never })).toEqual(fallbackCredit(attr));
    const custom = [{ text: 'CC BY-SA 4.0', href: 'https://creativecommons.org/licenses/by-sa/4.0/' }];
    expect(creditFor({ ...attr, credit: custom })).toEqual(custom);
});

it('creditsEqual compares text, href and role per segment', () => {
    expect(creditsEqual(fallbackCredit(attr), fallbackCredit(attr))).toBe(true);
    expect(creditsEqual(fallbackCredit(attr), fallbackCredit({ ...attr, photoUrl: 'https://unsplash.com/photos/y' }))).toBe(false);
    expect(creditsEqual([{ text: 'a' }], [{ text: 'a', role: 'photo' }])).toBe(false);
});
```

- [ ] **Step 2: Run** `/Users/bot/homebrew/bin/fnm exec npm test -- src/images/credit.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `src/images/credit.ts` per the Interfaces block (use `isSafeHttpUrl` from `../sharing/safe-url.js`; `normalizeCredit` builds a fresh object per segment with only the three known keys). Add `credit?: CreditSegment[]` to `ImageAttribution` (import type from `../images/credit.js`).
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `feat(images): add a validated credit-segment model with an Unsplash fallback`.

---

### Task 2: Render the credit from segments

**Files:**
- Modify: `src/ui/attribution.ts`
- Test: `src/ui/attribution.test.ts`

**Interfaces:**
- Consumes: `creditFor`, `creditText` (Task 1).
- Produces: unchanged signatures of `createAttributionElement`, `formatAttributionText`, `removeAttribution`.

- [ ] **Step 1: Write the failing tests** (existing tests for the fallback must stay green unchanged):

```ts
it('renders a proxy-supplied credit verbatim', () => {
    const el = createAttributionElement({ ...attr, credit: [
        { text: 'Photo by ' },
        { text: 'Bo', href: 'https://commons.wikimedia.org/wiki/User:Bo', role: 'photographer' },
        { text: ', ' },
        { text: 'CC BY-SA 4.0', href: 'https://creativecommons.org/licenses/by-sa/4.0/' },
        { text: ', via Wikimedia Commons' },
    ] });
    expect(el.textContent).toBe('Photo by Bo, CC BY-SA 4.0, via Wikimedia Commons');
    const links = el.querySelectorAll('a');
    expect(links).toHaveLength(2);
    expect(links[1].getAttribute('href')).toBe('https://creativecommons.org/licenses/by-sa/4.0/');
    expect(links[1].target).toBe('_blank');
    expect(links[1].rel).toBe('noopener noreferrer');
});

it('reports clicks only for segments with a role', () => {
    const onLinkOpen = vi.fn();
    const el = createAttributionElement({ ...attr, credit: [
        { text: 'Bo', href: 'https://e.org/bo', role: 'photographer' },
        { text: 'license', href: 'https://e.org/l' },
    ] }, onLinkOpen);
    const [a, b] = el.querySelectorAll('a');
    a.click(); b.click();
    expect(onLinkOpen.mock.calls).toEqual([['photographer']]);
});

it('renders markup in credit text as text', () => {
    const el = createAttributionElement({ ...attr, credit: [{ text: '<img src=x onerror=alert(1)>' }] });
    expect(el.querySelector('img')).toBeNull();
});

it('formatAttributionText joins the credit text', () => {
    expect(formatAttributionText({ ...attr, credit: [{ text: 'Photo: Bo / Pexels' }] })).toBe('Photo: Bo / Pexels');
});
```

- [ ] **Step 2: Run** `… npm test -- src/ui/attribution.test.ts` — Expected: new tests FAIL.
- [ ] **Step 3: Implement**: `createAttributionElement` iterates `creditFor(attribution)`; a segment with `href` (or with `role`, so the fallback's anchors still render as plain-text anchors when unsafe, as today) becomes an `<a target="_blank" rel="noopener noreferrer">` whose `href` is set only if `isSafeHttpUrl`; other segments are text nodes; `role` wires `onLinkOpen(role)`. `formatAttributionText` returns `creditText(creditFor(attribution))`. Update the file's header comment only if it becomes false (it says Unsplash requires credit — still true; leave it).
- [ ] **Step 4: Run** the same command — Expected: PASS (old and new).
- [ ] **Step 5: Commit** `feat(ui): render the image credit from its segments`.

---

### Task 3: Worker adds `credit` to forwarded photos

**Files:**
- Modify: `src/worker/image-proxy.ts`
- Test: `src/worker/image-proxy.test.ts`

**Interfaces:**
- Produces: `export function addCredits(pathname: string, body: string): string` — returns `body` unchanged unless `pathname` is `/random`, `/search`, `/photos` or matches `TOPIC_PHOTOS_PATH` and `body` parses as JSON. Photos are: the value itself or its array items (`/random`), `results` items (`/search`), array items (others). A photo gets `credit` only when `user.name`, `user.links.html` and `links.html` are strings; otherwise left as is. Segments (Worker-local type, no import from `src/images`):

```ts
[
  { text: 'Photo by ' },
  { text: user.name, href: `${user.links.html}${REFERRAL}`, role: 'photographer' },
  { text: ' on ' },
  { text: 'Unsplash', href: `${links.html}${REFERRAL}`, role: 'photo' },
]
// REFERRAL = '?utm_source=puzzle&utm_medium=referral'
```

  `user.links.html` / `links.html` themselves are **not** modified (older clients append the referral to them).
- `handleRequest` calls `addCredits(new URL(request.url).pathname, body)` only when `upstream.ok`; non-2xx bodies and `NULL_BODY_STATUSES` are untouched.

- [ ] **Step 1: Write the failing tests**:

```ts
const photo = { urls: {}, user: { name: 'Ada', links: { html: 'https://unsplash.com/@ada' } }, links: { html: 'https://unsplash.com/photos/x', download_location: 'https://api.unsplash.com/photos/x/download' } };
const expected = [
    { text: 'Photo by ' },
    { text: 'Ada', href: 'https://unsplash.com/@ada?utm_source=puzzle&utm_medium=referral', role: 'photographer' },
    { text: ' on ' },
    { text: 'Unsplash', href: 'https://unsplash.com/photos/x?utm_source=puzzle&utm_medium=referral', role: 'photo' },
];

it.each([
    ['/random single', '/random', photo, (o: any) => o.credit],
    ['/random array', '/random', [photo], (o: any) => o[0].credit],
    ['/search', '/search', { total: 1, total_pages: 1, results: [photo] }, (o: any) => o.results[0].credit],
    ['/photos', '/photos', [photo], (o: any) => o[0].credit],
    ['/topics/<slug>/photos', '/topics/nature/photos', [photo], (o: any) => o[0].credit],
])('adds credit on %s', (_, path, body, pick) => {
    const out = JSON.parse(addCredits(path, JSON.stringify(body)));
    expect(pick(out)).toEqual(expected);
});

it('leaves the raw profile and photo links untouched', () => {
    const out = JSON.parse(addCredits('/photos', JSON.stringify([photo])));
    expect(out[0].user.links.html).toBe('https://unsplash.com/@ada');
    expect(out[0].links.html).toBe('https://unsplash.com/photos/x');
});

it.each([
    ['topic list', '/topics', JSON.stringify([{ slug: 'nature' }])],
    ['download', '/download', JSON.stringify({ url: 'x' })],
    ['non-JSON', '/photos', '<html>oops</html>'],
    ['photo missing user', '/photos', JSON.stringify([{ links: { html: 'h' } }])],
])('passes %s through unchanged', (_, path, body) => {
    const out = addCredits(path, body);
    if (path === '/photos' && body.startsWith('[')) expect(JSON.parse(out)[0].credit).toBeUndefined();
    else expect(out).toBe(body);
});

it('handleRequest does not touch an error body', async () => {
    const body = JSON.stringify({ errors: ['Rate Limit Exceeded'] });
    const res = await handleRequest(new Request('https://proxy.example/photos'), { UNSPLASH_ACCESS_KEY: 'k' },
        async () => new Response(body, { status: 403 }));
    expect(await res.text()).toBe(body);
});

it('handleRequest adds credits to a 200 photo response', async () => {
    const res = await handleRequest(new Request('https://proxy.example/photos'), { UNSPLASH_ACCESS_KEY: 'k' },
        async () => new Response(JSON.stringify([photo]), { status: 200 }));
    expect((await res.json())[0].credit).toEqual(expected);
});
```

- [ ] **Step 2: Run** `… npm test -- src/worker/image-proxy.test.ts` — Expected: new tests FAIL, existing pass.
- [ ] **Step 3: Implement** `addCredits` and the `handleRequest` call per the Interfaces block. Update the module header's "forwards the Unsplash calls" description only if it becomes false.
- [ ] **Step 4: Run** the same command — Expected: PASS, including the existing "imports nothing" and "no browser global" tests.
- [ ] **Step 5: Commit** `feat(worker): add a credit line to every forwarded photo`.

---

### Task 4: Client parses `credit` and derives its URLs from it

**Files:**
- Modify: `src/images/unsplash.ts` (`UnsplashPhoto`, `UnsplashImageResult`, `parseUnsplashResponse`, `fetchRandomPhotos`)
- Modify: `src/images/unsplash-display-image.ts` (`DisplayImage`, `toDisplayImage`)
- Test: `src/images/unsplash.test.ts`, `src/images/unsplash-display-image.test.ts`

**Interfaces:**
- Consumes: `normalizeCredit`, `fallbackCredit`, `creditsEqual`, `CreditSegment` (Task 1); `addCredits` (Task 3, tests only).
- Produces:
  - `UnsplashPhoto.credit?: unknown`
  - `UnsplashImageResult.credit?: CreditSegment[]`
  - `UnsplashImageResult.servedBy?: string` and `DisplayImage.servedBy?: string` — set by `fetchRandomPhotos` to `proxy.baseUrl` on every photo it returns (consumed by Task 7).
  - `DisplayImage.attribution: ImageAttribution` (now may carry `credit`); `toDisplayImage` copies `credit` (when present) and `servedBy`.
- Rule in `parseUnsplashResponse`: `const credit = normalizeCredit(data.credit)`. If `credit` is defined: `photographerUrl = credit.find(s => s.role === 'photographer' && s.href)?.href ?? data.user.links.html`, likewise `photoUrl` with `role === 'photo'`; no `withReferral`. If undefined: today's behavior (`referralParams` option decides).

- [ ] **Step 1: Write the failing tests**:

```ts
it('takes the photographer and photo URLs from the credit', () => {
    const r = parseUnsplashResponse({ ...validPhoto, credit: [
        { text: 'X', href: 'https://e.org/p', role: 'photographer' },
        { text: 'Y', href: 'https://e.org/ph', role: 'photo' },
    ] });
    expect(r.photographerUrl).toBe('https://e.org/p');
    expect(r.photoUrl).toBe('https://e.org/ph');
    expect(r.credit).toHaveLength(2);
});

it('uses raw URLs without referral when a credit lacks role links', () => {
    const r = parseUnsplashResponse({ ...validPhoto, credit: [{ text: 'Photo: Bo' }] });
    expect(r.photographerUrl).toBe(validPhoto.user.links.html);
    expect(r.photoUrl).toBe(validPhoto.links.html);
});

it('ignores an invalid credit and keeps the referral rule', () => {
    const r = parseUnsplashResponse({ ...validPhoto, credit: [{ text: 'a', href: 'javascript:x' }] });
    expect(r.credit).toBeUndefined();
    expect(r.photographerUrl).toBe(`${validPhoto.user.links.html}?utm_source=puzzle&utm_medium=referral`);
});

it('a Worker-credited photo parses to the same URLs as before and an equal fallback', () => {
    const [withCredit] = JSON.parse(addCredits('/photos', JSON.stringify([validPhoto])));
    const before = parseUnsplashResponse(validPhoto);
    const after = parseUnsplashResponse(withCredit);
    expect(after.photographerUrl).toBe(before.photographerUrl);
    expect(after.photoUrl).toBe(before.photoUrl);
    expect(creditsEqual(after.credit!, fallbackCredit(after))).toBe(true);
});

it('fetchRandomPhotos tags every photo with the proxy that served it', async () => { /* use the file's existing fetch stub; assert every result's servedBy === proxy.baseUrl for both a regular and an alternative proxy */ });
```

  In `unsplash-display-image.test.ts`: `toDisplayImage` copies `credit` into `attribution.credit` and copies `servedBy`; with neither present, `attribution` has no `credit` key and there is no `servedBy` key.

- [ ] **Step 2: Run** `… npm test -- src/images/unsplash.test.ts src/images/unsplash-display-image.test.ts` — Expected: new tests FAIL.
- [ ] **Step 3: Implement** per the Interfaces block.
- [ ] **Step 4: Run** the same command, then `… npm test -- src/images src/app` — Expected: PASS (offline-stash and app tests may need fixture updates only where they assert exact object equality on results; never weaken an assertion about URLs).
- [ ] **Step 5: Commit** `feat(images): take a photo's credit and links from the proxy`.

---

### Task 5: `auto=format` only for Unsplash's image host

**Files:**
- Modify: `src/images/unsplash-auto-format.ts`
- Test: `src/images/unsplash-auto-format.test.ts`

**Interfaces:**
- Produces: `withAutoFormat(url: string): string` — unchanged signature; appends `auto=format` only when `new URL(url).host === 'images.unsplash.com'`; returns `url` unchanged otherwise, including when it fails to parse.

- [ ] **Step 1: Write the failing tests**:

```ts
it('leaves other hosts alone', () => {
    expect(withAutoFormat('https://upload.wikimedia.org/a.jpg')).toBe('https://upload.wikimedia.org/a.jpg');
    expect(withAutoFormat('https://cdn.example/a.jpg?sig=abc')).toBe('https://cdn.example/a.jpg?sig=abc');
});
it('leaves an unparseable URL alone', () => {
    expect(withAutoFormat('not a url')).toBe('not a url');
});
```
  Existing Unsplash cases stay green.
- [ ] **Step 2: Run** `… npm test -- src/images/unsplash-auto-format.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `fix(images): append auto=format only to Unsplash image URLs`.

---

### Task 6: Share links carry a non-default credit

**Files:**
- Modify: `src/sharing/share-link.ts` (`SharePayload.a`, encoder at ~`:618`, `isValidAttribution` at ~`:395` stays as is)
- Modify: `src/app/load-shared-puzzle.ts:~112`
- Test: `src/sharing/share-link.test.ts`, `src/app/load-shared-puzzle.test.ts`

**Interfaces:**
- Consumes: `normalizeCredit`, `fallbackCredit`, `creditsEqual` (Task 1).
- Produces: `SharePayload.a?: { n: string; u: string; p: string; c?: Array<{ t: string; h?: string; r?: 'g' | 'o' }> }` — `t` text, `h` href, `r` role (`'g'` photographer, `'o'` photo). Export `export function encodeShareCredit(c: readonly CreditSegment[]): NonNullable<SharePayload['a']>['c']` and `export function decodeShareCredit(c: unknown): CreditSegment[] | undefined` (maps keys back, then `normalizeCredit`; anything malformed → `undefined`).
- Encoder: writes `a.c` only when `state.attribution.credit` normalizes to a credit **not** `creditsEqual` to `fallbackCredit(state.attribution)`.
- Decoder: `isValidAttribution` is unchanged (an invalid `c` never refuses the link). `load-shared-puzzle.ts` sets `state.attribution.credit = decodeShareCredit(payload.a.c)` only when defined.

- [ ] **Step 1: Write the failing tests**:

```ts
const attr = { photographerName: 'Ada', photographerUrl: 'https://unsplash.com/@ada?utm_source=puzzle&utm_medium=referral', photoUrl: 'https://unsplash.com/photos/x?utm_source=puzzle&utm_medium=referral' };

it('omits c when the credit equals the Unsplash fallback (byte-identical link)', () => {
    const plain = buildPayloadFromState(stateWith({ ...attr }));          // use the file's existing builder/helpers
    const credited = buildPayloadFromState(stateWith({ ...attr, credit: fallbackCredit(attr) }));
    expect(credited.a).toEqual(plain.a);
    expect(encodePayload(credited)).toBe(encodePayload(plain));
});

it('round-trips a non-default credit', () => {
    const credit = [{ text: 'Photo by ' }, { text: 'Bo', href: 'https://e.org/bo', role: 'photographer' as const }, { text: ' on Pexels' }];
    const payload = buildPayloadFromState(stateWith({ ...attr, credit }));
    expect(decodeShareCredit(decodePayload(encodePayload(payload))!.a!.c)).toEqual(credit);
});

it.each([
    ['not an array', 'x'],
    ['unsafe href', [{ t: 'a', h: 'javascript:alert(1)' }]],
    ['too many', Array.from({ length: 50 }, () => ({ t: 'a' }))],
    ['bad role', [{ t: 'a', r: 'z' }]],
])('a link with a bad c (%s) still decodes, without a credit', (_, c) => {
    const decoded = decodePayload(encodePayload({ ...base, a: { n: 'x', u: 'https://u.example', p: 'https://p.example', c } as any }));
    expect(decoded).not.toBeNull();
    expect(decodeShareCredit(decoded!.a!.c)).toBeUndefined();
});
```

  In `load-shared-puzzle.test.ts`: a payload with a valid `a.c` yields `state.attribution.credit` equal to the decoded segments; a payload without `c` yields an attribution with no `credit` key (old links render the fallback).
- [ ] **Step 2: Run** `… npm test -- src/sharing/share-link.test.ts src/app/load-shared-puzzle.test.ts` — Expected: new tests FAIL.
- [ ] **Step 3: Implement** per the Interfaces block (put `encodeShareCredit`/`decodeShareCredit` in `share-link.ts`; use the names of the file's real payload-builder function in place of `buildPayloadFromState` in the tests).
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `feat(sharing): carry a non-default image credit in share links`.

---

### Task 7: Report downloads to the proxy that served the photo

**Files:**
- Modify: `src/app/start-new-game.ts:~150-216`
- Modify: `src/images/offline-stash.ts:~259` (stash entry construction)
- Test: the existing start-new-game test file (find with `grep -ln "triggerPhotoDownload" src/app/*.test.ts`), `src/images/offline-stash.test.ts`

**Interfaces:**
- Consumes: `DisplayImage.servedBy` (Task 4).
- Produces: in `startNewGame`, `const reportTo = servedBy ?? proxyBaseUrl` (where `servedBy` comes from `pickedImage.servedBy` or `resolved.servedBy`); report when `reportTo && downloadLocation`. The `!fromAlternativeProxy` condition is removed from this gate; `fromAlternativeProxy` stays for analytics. Pool and stash images (no `servedBy`) report via `proxyBaseUrl` as today.
- Offline stash entries are built without `servedBy` (it would otherwise be persisted to localStorage).

- [ ] **Step 1: Write the failing tests** (follow the start-new-game test file's existing mocks for `triggerPhotoDownload`, `resolveImageProxy` and `getImageProxyBaseUrl`):
  - picked candidate with `servedBy: 'https://alt.example'`, `fromAlternativeProxy: true` → `triggerPhotoDownload` called once with `(downloadLocation, 'https://alt.example')`; never with the regular proxy URL.
  - Surprise draw (no `pickedImage`) whose resolved image has `servedBy: 'https://alt.example'` → same assertion.
  - picked candidate from the regular proxy (`servedBy` = regular URL) → reported to the regular URL (unchanged behavior).
  - pool image (no `servedBy`) → reported via `getImageProxyBaseUrl()` (unchanged).
  - generation fails / is canceled → no report (existing test should already cover; keep it).
  - `offline-stash.test.ts`: after a stash fill from results carrying `servedBy`, `JSON.parse(localStorage.getItem(OFFLINE_STASH_KEY)!)` contains no `servedBy` anywhere (`expect(raw).not.toContain('servedBy')`).
  - Grep-level guard in the start-new-game test or `new-game-payload.test.ts`: the analytics payload built for a picked image with `servedBy` has no value equal to the proxy URL (`expect(JSON.stringify(data)).not.toContain('alt.example')`).
- [ ] **Step 2: Run** `… npm test -- <those files>` — Expected: the alt-proxy cases FAIL (currently skipped), stash case FAILS.
- [ ] **Step 3: Implement** per the Interfaces block. Rewrite the comment above the gate only if it becomes false; the "Unsplash guidelines" rationale stays true for Unsplash photos.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(app): send download reports to the proxy that served the photo`.

---

### Task 8: Classify non-Unsplash remote photos

**Files:**
- Modify: `src/app/classify-image-source.ts`
- Modify: `src/analytics/umami.ts` (the `imageSource` doc comment near `:160-184`)
- Test: `src/app/classify-image-source.test.ts`

**Interfaces:**
- Produces: `classifyImageSource(imageUrl): 'unsplash' | 'remote' | 'blank' | 'bundled' | 'fallback'` — `'remote'` for an `http:`/`https:` URL (resolved against `window.location.href`) whose host is not `images.unsplash.com` and not `window.location.host`. Same-origin URLs that aren't the bundled images (e.g. legacy `puzzle-image.jpg`) stay `'fallback'`.

- [ ] **Step 1: Write the failing tests**:

```ts
it('classifies another https host as remote', () => {
    expect(classifyImageSource('https://upload.wikimedia.org/a.jpg')).toBe('remote');
});
it('keeps same-origin unknown images as fallback', () => {
    expect(classifyImageSource('/puzzle-image.jpg')).toBe('fallback');
});
it('keeps non-http schemes as fallback', () => {
    expect(classifyImageSource('data:image/png;base64,AAAA')).toBe('fallback');
});
```
  Existing `'unsplash'`, `'bundled'`, `'blank'` cases stay green.
- [ ] **Step 2: Run** `… npm test -- src/app/classify-image-source.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement**. In `umami.ts`, add to the `imageSource` spec one sentence: `remote` = a photo from an image host other than Unsplash (rows before this change reported those as `fallback`). Shed any claim there that this makes false; add nothing else.
- [ ] **Step 4: Run** `… npm test -- src/app src/analytics` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(analytics): report non-Unsplash photos as a remote image source`.

---

### Task 9: Full verification

- [ ] **Step 1:** `/Users/bot/homebrew/bin/fnm exec npm run lint` — Expected: 0 errors, 0 warnings.
- [ ] **Step 2:** `/Users/bot/homebrew/bin/fnm exec npm run build` — Expected: success.
- [ ] **Step 3:** `/Users/bot/homebrew/bin/fnm exec npm test` — Expected: all pass, including both geometry digests.
- [ ] **Step 4:** Browser check against the dev server with a stubbed proxy (Playwright `page.route` on the proxy URL returning one photo with a non-Unsplash credit): the credit line under the puzzle shows the custom text and links; a share link from it reloads with the same credit. Then the same with a credit-less photo: "Photo by … on Unsplash". Close the browser and stop the dev server afterwards.
