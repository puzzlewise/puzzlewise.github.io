# Comment rules triage, 2026-12-20

Input to `2026-12-20-comment-rules-design.md`. A record of the triage as it was run; progress is recorded in the module PRs, not here.

Every comment block the `comment-strip` commit removed from source (1,724 blocks, `umami.ts` and test files excluded) was classified by a model. This file lists only the blocks that were not dropped: **A** items state a rule nothing may enforce yet (unverified), and **B** items are code that may be hard to follow without its comment. An id is `<path>#<n>`, the n-th block removed from that file; "line" is the line in `git show comment-strip:<path>` where the code it sat on begins. The removed text itself is in `git show comment-strip -- <path>`.

Totals: 531 A items, 28 B items.

| Module | A items | B items |
|---|---|---|
| src/sharing | 22 | 0 |
| src/persistence | 25 | 0 |
| src/worker | 15 | 0 |
| markup-and-css | 14 | 0 |
| src/images | 20 | 0 |
| src/model | 26 | 0 |
| src/puzzle/topology | 94 | 7 |
| src/puzzle/composable | 18 | 1 |
| src/puzzle/fractal | 15 | 3 |
| src/puzzle (generators) | 6 | 0 |
| src/game | 59 | 1 |
| src/renderer | 73 | 15 |
| src/app | 77 | 1 |
| src/ui | 49 | 0 |
| src/pwa | 8 | 0 |
| src/interaction | 4 | 0 |
| src/analytics | 2 | 0 |
| src (root files) | 2 | 0 |
| src/move | 1 | 0 |
| src/test-helpers | 1 | 0 |

## src/sharing

### `src/sharing/repro-params.ts`

- **A sync** `src/sharing/repro-params.ts#1` (line 1): The settings modal's reproduction block and the __reproPuzzle console helper share the ReproParams contract; imageSize is required because generators inscribe into the image rect, so seed/grid/style cut differently at other dimensions.  
  Proposed: Round-trip test: reproParamsToPayload(buildReproParams(state)) yields the same cut geometry; test that missing imageSize throws.
- **A contract** `src/sharing/repro-params.ts#4` (line 30): buildReproParams must include classicConfig when present, because its presence selects the sine Classic generator over the legacy one; omitting it describes a different puzzle.  
  Proposed: Test that buildReproParams of a state with classicConfig round-trips to a payload with clf.

### `src/sharing/safe-url.ts`

- **A decision** `src/sharing/safe-url.ts#1` (line 1): Attribution hrefs accept only absolute http(s) URLs, so a crafted share link cannot place a javascript:/data: URL in an anchor.  
  Proposed: Test isSafeHttpUrl rejects javascript:, data: and relative URLs, and a decode test rejects attribution with such URLs.
- **A decision** `src/sharing/safe-url.ts#3` (line 13): isSafeImageUrl accepts 'blank', data:image/*, http(s) of any host, and same-origin relative URLs; it rejects blob:, javascript:, file: and protocol-relative //host URLs. Host restriction belongs to the CSP, not here.  
  Proposed: Test that //evil.example/x.png, blob:, javascript: and data:text/html are rejected and that a different-host https URL is accepted.
- **A decision** `src/sharing/safe-url.ts#4` (line 24): The data: MIME check lowercases the pathname prefix (not the whole href), so data:IMAGE/png is accepted.  
  Proposed: Test that data:IMAGE/png,x is accepted and data:text/html is rejected.
- **A decision** `src/sharing/safe-url.ts#5` (line 28): isDataUrl must parse with new URL, not prefix-match, so every spelling (uppercase, whitespace) the parser accepts is detected as the legacy blank image.  
  Proposed: Test isDataUrl with 'DATA:image/png', leading space and inner whitespace spellings.
- **A decision** `src/sharing/safe-url.ts#6` (line 36): Relative URLs are detected by resolving against a sentinel base and requiring the same origin, never by a new URL() throw, because //evil.example/x.png throws yet resolves cross-origin.  
  Proposed: Test isSafeImageUrl('//evil.example/x.png') is false.

### `src/sharing/share-link.ts`

- **A contract** `src/sharing/share-link.ts#18` (line 34): wf.tv present means traced wavy tabs; absent means classic tabs. Old links rely on absence.  
  Proposed: Test that decoding a wf without tv yields classic tabs and with tv yields traced.
- **A contract** `src/sharing/share-link.ts#19` (line 35): tf.tv absence does not mean classic tabs: every triangles puzzle is traced, and a missing or invalid tf falls back to the current trace set.  
  Proposed: Test that a triangles payload without tf, and with invalid tv, generates with the current trace set.
- **A contract** `src/sharing/share-link.ts#20` (line 36): clf presence selects the sine Classic generator; absence (pre-upgrade links) selects the legacy generator; an invalid tv drops the block, giving the legacy generator.  
  Proposed: Test decode of clf with invalid tv drops clf, and that absent clf maps to the legacy generator.
- **A decision** `src/sharing/share-link.ts#22` (line 44): Cut-style and rotation-mode membership uses hasOwnProperty, not `in`, because 'toString' is an inherited truthy member.  
  Proposed: Test isCutStyle('toString') and isRotationMode('constructor') are false.
- **A bound** `src/sharing/share-link.ts#24` (line 103): Decoded image dimensions are capped at MAX_IMAGE_DIM (8192 px), so a crafted is:[1e9,1e9] cannot create gigapixel geometry that hangs the tab.  
  Proposed: Test that decodePayload clamps is to 8192 and that it never exceeds it.
- **A bound** `src/sharing/share-link.ts#25` (line 105): Decoded sine hf/vf are capped at 10, the new-game dialog's maximum, so a crafted frequency cannot allocate unbounded segments feeding an O(n^2) intersection path.  
  Proposed: Import the dialog's maximum frequency instead of repeating 10; test that a link with hf above it is clamped.
- **A bound** `src/sharing/share-link.ts#27` (line 109): Decoded sine ha/va are capped at 0.5, the UI ceiling, because large amplitudes defeat the Curve.intersect bbox pre-filter and re-inflate the O(n^2) cost.  
  Proposed: Derive the cap from the UI amplitude maximum; test that a huge ha is clamped.
- **A decision** `src/sharing/share-link.ts#28` (line 116): Sine hf/vf/ha/va that are not finite numbers (null, quoted numbers) are deleted rather than coerced, so they cannot slip past the caps through arithmetic coercion; only bg === 'sine' configs are touched.  
  Proposed: Test that a quoted '1e9' hf and null hf are dropped and a non-sine bgc is untouched.
- **A decision** `src/sharing/share-link.ts#33` (line 164): tf and clf are normalized whatever the cut style c says, so a foreign block cannot decode to a tf that contradicts { tv: number }.  
  Proposed: Test that { c: 'classic', tf: { tv: 'x' } } decodes without tf.
- **A contract** `src/sharing/share-link.ts#39` (line 246): ff/wf blocks require a boolean bl, and encoders must always emit bl; this is part of the wire contract with shipped clients. Validation runs for every cut style.  
  Proposed: Test that an encoded fractal/wavy payload always contains bl and that non-boolean bl is rejected.
- **A bound** `src/sharing/share-link.ts#43` (line 292): Venn base-cut coordinates and radii are limited to 1e6 in magnitude, because generation never returns once a radius swamps its center in floating point (seen from 1e18).  
  Proposed: Test a venn config with 1e18 radius is rejected by decodePayload.
- **A contract** `src/sharing/share-link.ts#49` (line 376): applyStyleConfigs reads payload.c, so payload.c must already hold its final value; calling it before c is assigned silently does nothing.  
  Proposed: Change the signature to take the cut style as an argument instead of reading payload.c, or test both callers' payloads contain their style block.
- **A sync** `src/sharing/share-link.ts#50` (line 378): Composable defaults (sine base cut, classic tab generator) must match the defaults in src/puzzle/topology/generator.ts, so recipients reproduce the same cuts when sub-fields are omitted.  
  Proposed: Import the default ids from generator.ts instead of repeating 'sine'/'classic'.
- **A contract** `src/sharing/share-link.ts#52` (line 392): bl on ff/wf/cf is always written and uses === true (not ?? false), so the encoder never emits a link its own decoder rejects and encode matches what generators reproduce.  
  Proposed: Test that a state with borderless 'yes' encodes bl: false and that bl is present when false.
- **A unit** `src/sharing/share-link.ts#56` (line 498): Wire v:1 stores quarter-turn rotations as integers 0..3 while the internal representation is degrees (divide by 90).  
  Proposed: Test encoding a 270-degree group yields mr 3, and round-trips through decode.

## src/persistence

### `src/persistence/compression.ts`

- **A contract** `src/persistence/compression.ts#2` (line 3): COMPRESSED_MARKER (U+0001 prefix) is the stored-format discriminator and must never be the start of an uncompressed JSON blob.  
  Proposed: Test that COMPRESSED_MARKER is exactly '\x01LZ', that compress/decompress round-trips, and that JSON.stringify output never starts with it.

### `src/persistence/serialization.ts`

- **A contract** `src/persistence/serialization.ts#2` (line 22): STATE_VERSION must be bumped whenever the serialized shape changes and must stay in SUPPORTED_VERSIONS.  
  Proposed: Derive SUPPORTED_VERSIONS from STATE_VERSION; add a golden test of the current serialized shape that fails when the shape changes without a version bump.
- **A contract** `src/persistence/serialization.ts#3` (line 24): All migrations for v1 onward must stay, because users still hold old saves.  
  Proposed: Keep one fixture save per version and test each loads through deserializeState/recombine.
- **A contract** `src/persistence/serialization.ts#3` (line 24): From v14, omitted mate paths are rebuilt by deriveMatePath, so model/edge-path.ts output is part of the save format and must stay byte-identical.  
  Proposed: Test that a v14 fixture with omitted mate paths deserializes to the exact original path strings.
- **A decision** `src/persistence/serialization.ts#14` (line 61): selection is optional and deliberately not behind a STATE_VERSION bump, so old builds ignore it instead of rejecting the save.  
  Proposed: Test that serializeState with a selection still writes version STATE_VERSION and that deserializing with and without selection works.
- **A decision** `src/persistence/serialization.ts#18` (line 88): viewport is optional and deliberately not behind a STATE_VERSION bump, so old builds ignore it.  
  Proposed: Test that saving a viewport leaves the progress version at STATE_VERSION and that progress without viewport loads.
- **A sync** `src/persistence/serialization.ts#19` (line 96): SerializedViewport and runtime ViewportState must stay structurally identical, since save/restore assign between them without conversion.  
  Proposed: The declare function is never called, so nothing checks it; replace with a type alias evaluated at compile time or an expectTypeOf mutual-assignability test.
- **A decision** `src/persistence/serialization.ts#23` (line 271): Only v12+ bounds go through isUsableBounds; v<=11 bounds are computed locally and must not be rejected, or saves other builds load become unreadable.  
  Proposed: Test that a v11 fixture with a degenerate computed box still loads and that a v12 inverted or NaN box throws.
- **A contract** `src/persistence/serialization.ts#23` (line 271): The v<=13 geometry blob is never rewritten on load; alignment of mates and group offsets happens in memory only.  
  Proposed: Test that loadSavedGame does not call setItem on the geometry key for a v13 fixture.
- **A decision** `src/persistence/serialization.ts#24` (line 312): For v<=11 blobs any stored bounds is discarded and recomputed from curve samples, since no v<=11 writer produced one.  
  Proposed: Test that a v11 blob carrying a bogus bounds loads with bounds computed from its endpoints and samples.
- **A contract** `src/persistence/serialization.ts#28` (line 338): Saves without gridSize (v1/v2) get the original 8x6 grid; DEFAULT_COLS/DEFAULT_ROWS must stay 8 and 6.  
  Proposed: Test that a v1 fixture without gridSize loads with cols 8 and rows 6 using literals.
- **A contract** `src/persistence/serialization.ts#29` (line 391): Progress blobs are always written at the current STATE_VERSION in degrees; recombine applies no quarter-turn migration.  
  Proposed: Test that the progress serializer emits version === STATE_VERSION and that recombine on a legacy fixture uses deserializeState.
- **A decision** `src/persistence/serialization.ts#36` (line 546): readImageUrl collapses any data: URL to null at every version; it is the only guard against a hand-edited data: URL reaching the <image> href.  
  Proposed: Test that saves of each version with a data: imageUrl (including mixed case) deserialize with imageUrl null.
- **A contract** `src/persistence/serialization.ts#38` (line 568): readViewport never throws on missing, non-object, non-finite or malformed viewport data and returns undefined.  
  Proposed: Test readViewport with null, strings, NaN scale, missing offset and non-finite offset values and assert it returns undefined without throwing.

### `src/persistence/storage.ts`

- **A contract** `src/persistence/storage.ts#3` (line 21): GEOMETRY_SEED_KEY may exist only while it matches the geometry at STORAGE_KEY; any code with evidence otherwise must delete it.  
  Proposed: Test that saveGeometry records the new seed, that a failed write keeps the previous token, and that a foreign STORAGE_KEY write removes it.
- **A decision** `src/persistence/storage.ts#8` (line 39): On a failed write the previous value at the key must stay intact; never clear the key before writing.  
  Proposed: Test that when setItem throws for both the plain and compressed write, the old stored value is unchanged and 'failed' is returned.
- **A contract** `src/persistence/storage.ts#11` (line 93): The storage and pageshow listeners must stay installed to drop the seed token whenever a foreign build may have written the geometry key (other builds share the origin's localStorage; bfcache misses events).  
  Proposed: Test that a storage event for STORAGE_KEY and a persisted pageshow each remove the token.
- **A contract** `src/persistence/storage.ts#12` (line 94): Listeners are module-scope function references so a second install call is a no-op.  
  Proposed: Test that calling installGeometryTokenInvalidation twice registers each listener once.
- **A decision** `src/persistence/storage.ts#14` (line 99): Foreign-write detection excludes sessionStorage events instead of requiring storageArea === localStorage, so it fails safe.  
  Proposed: Test that a storage event with a non-session storageArea (including null) for STORAGE_KEY clears the token and a sessionStorage event does not.
- **A workaround** `src/persistence/storage.ts#15` (line 100): A storage event with key === null means another tab called localStorage.clear(); it must clear the token.  
  Proposed: Test that a storage event with key null removes the token.
- **A contract** `src/persistence/storage.ts#17` (line 109): currentGeometrySeed never throws (absent, undecodable or seedless geometry yields undefined), because saveProgress calls it on every flush.  
  Proposed: Test that corrupt and seedless STORAGE_KEY blobs make it return undefined without throwing.
- **A decision** `src/persistence/storage.ts#18` (line 113): A seed token is trusted only if String(Number(token)) === token and finite; '' and whitespace would otherwise read as seed 0 and skip every save.  
  Proposed: Test that tokens '', '   ', 'NaN' and 'Infinity' are ignored and '12345' is trusted.
- **A decision** `src/persistence/storage.ts#20` (line 131): A seedless or unreadable geometry blob records no token; no sentinel value is stored, which would blind the takeover check.  
  Proposed: Test that loading a seedless geometry blob leaves GEOMETRY_SEED_KEY absent after currentGeometrySeed runs.
- **A contract** `src/persistence/storage.ts#27` (line 187): loadSavedGame must drop the seed token first and re-record it only after the geometry decodes, so a stale token from a non-maintaining build never survives a load.  
  Proposed: Test that a stale token pointing at another seed is corrected after loadSavedGame, and removed when the geometry is undecodable.
- **A contract** `src/persistence/storage.ts#30` (line 201): The token is recorded as soon as the geometry is readable, before the seed-mismatch and torn-write branches, since it describes the geometry blob alone.  
  Proposed: Test that after a seed-mismatch outcome and after a torn-write outcome the token equals the geometry's seed.

## src/worker

### `src/worker/download-location-samples.ts`

- **A contract** `src/worker/download-location-samples.ts#1` (line 1): This test-only sample file must import nothing, because the Worker island tests pin that the worker side has no dependencies, and it is shared by the proxy tests and the client photo-id agreement test.  
  Proposed: Make sure the Worker island test (image-proxy.test.ts or similar) asserts this file has no import statements.

### `src/worker/image-proxy.ts`

- **A contract** `src/worker/image-proxy.ts#1` (line 1): Worker routes are additive: precached older clients keep calling existing routes (/random, /search, /photos, /topics, topic photos, /download), so none may be renamed or removed.  
  Proposed: Test that resolveUpstream still resolves each released route path to its upstream path.
- **A decision** `src/worker/image-proxy.ts#1` (line 1): image-proxy.ts must import nothing and nothing may import it, because it is type-checked against the app's lib set and deploy-worker.yml redeploys only on src/worker/** changes.  
  Proposed: Test that scans src/worker/image-proxy.ts for imports and the rest of src for imports of it.
- **A decision** `src/worker/image-proxy.ts#1` (line 1): The proxy exposes only fixed routes, each with its own parameter allowlist, never a passthrough /* relay under our key.  
  Proposed: Test that an unknown path returns 404 and that unlisted query parameters are dropped.
- **A sync** `src/worker/image-proxy.ts#3` (line 9): ALLOWED_ORIGINS must include every origin the app is deployed on, or the picker works on localhost and fails once deployed.  
  Proposed: Test that ALLOWED_ORIGINS contains the origin of the current Pages deployment and the legacy one, derived from the deploy config.
- **A decision** `src/worker/image-proxy.ts#4` (line 14): RANDOM_PARAMS is an allowlist, not a copy: forwarding other params such as collections, topics or username would let a caller reshape the search under our key.  
  Proposed: Test that resolveUpstream for /random drops collections, topics and username.
- **A sync** `src/worker/image-proxy.ts#4` (line 14): The query parameters the client sends to /random must be exactly RANDOM_PARAMS.  
  Proposed: Keep the unsplash.test.ts assertion that the client emits exactly RANDOM_PARAMS.
- **A workaround** `src/worker/image-proxy.ts#7` (line 53): Responses for statuses 101, 204, 205 and 304 must be built without a body (not even an empty string), because the Response constructor throws otherwise.  
  Proposed: Test handleRequest with an upstream 204 and 304 and assert it returns that status without throwing.
- **A decision** `src/worker/image-proxy.ts#8` (line 55): Vary: Origin and cache-control: no-store apply to every response, including ones without an allow-origin header, because those are the ones that would poison a shared cache.  
  Proposed: Test that success, error, OPTIONS and disallowed-origin responses all carry vary: Origin and no-store.
- **A decision** `src/worker/image-proxy.ts#11` (line 115): The access key must never be put in the upstream URL; it travels only in the Authorization header, so no URL resolveUpstream returns is secret.  
  Proposed: Test that resolveUpstream URLs never contain the key or client_id, and that handleRequest sends the key in an Authorization header.
- **A sync** `src/worker/image-proxy.ts#14` (line 169): The Worker's REFERRAL suffix must equal the client's withReferral suffix, because the client derives stored photographer/photo URLs from these hrefs and share links omit credits only on an exact match.  
  Proposed: Test that the Worker's REFERRAL equals the suffix the client's withReferral appends (export REFERRAL and compare).
- **A contract** `src/worker/image-proxy.ts#15` (line 206): addCredits only adds a field and leaves existing fields (including raw user.links.html and links.html) untouched, because precached older clients append the referral themselves.  
  Proposed: Test that addCredits output equals the input plus the added credit field, with links.html unchanged.
- **A contract** `src/worker/image-proxy.ts#16` (line 232): Upstream status codes pass through unchanged (a 403 stays a 403), because the client's rate-limit telemetry depends on it.  
  Proposed: Test that upstream 403 and 429 responses reach the client with the same status.
- **A decision** `src/worker/image-proxy.ts#18` (line 272): The Worker must send Accept-Version: v1 upstream; the client cannot, since an extra header would make its GET preflighted, and without it a v2 response shape fails isUnsplashPhoto.  
  Proposed: Test that the upstream fetch carries Accept-Version: v1.
- **A decision** `src/worker/image-proxy.ts#20` (line 282): The response content-type is always stated as application/json and never copied from upstream, so an upstream HTML error page cannot be re-served as HTML from our origin.  
  Proposed: Test that an upstream text/html response is returned with content-type application/json.

## markup-and-css

### `index.html`

- **A decision** `index.html#1` (line 5): The CSP is `img-src` only; adding a `default-src` would start constraining fetches, so the image-proxy Worker URL (connect-src) would then have to be allowlisted.  
  Proposed: Test that parses the CSP meta in index.html: if `default-src` is present, `connect-src` must include the origin of VITE_IMAGE_PROXY_URL.
- **A sync** `index.html#1` (line 5): `img-src` must allow every host puzzle images load from (Unsplash CDN subdomains, bundled/same-origin images) or every puzzle goes blank, while arbitrary hosts stay blocked.  
  Proposed: Test in an index.html/CSP test that the policy permits https://images.unsplash.com and 'self' and rejects https://evil.example, and that the backup-pool image URLs all match it.
- **A sync** `index.html#2` (line 18): The loading overlay markup in index.html must match what src/ui/loading-overlay.ts builds, with role="status" on the text element only, so a Cancel button never sits inside the live region.  
  Proposed: Test that builds the overlay via showLoadingOverlay and compares its structure and role placement to the overlay markup parsed from index.html.

### `src/palette.css`

- **A decision** `src/palette.css#1` (line 170): gray-darker-2, gray-darker-3 and magenta-darker intentionally have the same value in the dark block as in the light block.  
  Proposed: Test parsing palette.css that those three custom properties are equal in both blocks.

### `src/style.css`

- **A sync** `src/style.css#1` (line 2): The first-paint --puzzle-bg-color fallback in :root must equal the default preset (DEFAULT_COLOR_ID), or the page flashes a different color before JS applies the preference.  
  Proposed: Test that parses style.css and asserts the :root --puzzle-bg-color is var(--color-<DEFAULT_COLOR_ID>) using the exported DEFAULT_COLOR_ID.
- **A decision** `src/style.css#9` (line 75): The .right-toolbar rule must not set a z-index, so the buttons and the background panel keep their places in the root stacking order.  
  Proposed: Stylesheet test asserting the .right-toolbar rule declares no z-index.
- **A sync** `src/style.css#9` (line 75): The extra 20px bottom inset of .right-toolbar must clear the height of .app-version.  
  Proposed: Derive both from one shared CSS custom property (e.g. --app-version-height) used by .app-version and the toolbar inset.
- **A decision** `src/style.css#12` (line 218): The quick fade-out class must have pointer-events: none (user dismissed, must not absorb a stray click) and the slow fade-out class must keep pointer-events enabled (idle timeout, user can rescue the pair by tapping).  
  Proposed: Stylesheet test asserting .rotate-button--fade-out-quick has pointer-events none and .rotate-button--fade-out-slow does not.
- **A decision** `src/style.css#14` (line 414): Modal panels (.size-picker-dialog, .info-modal, .swatch-grid) must define the full dark-scheme --ui-* variable set regardless of the page UI scheme, because their backgrounds are always dark; a variable missing there becomes unreadable under the light scheme.  
  Proposed: Stylesheet test that every --ui-* variable defined in the light-scheme override is also defined with the dark value on the modal selector block.
- **A workaround** `src/style.css#16` (line 511): The image picker grid columns must be minmax(0, 1fr), not bare 1fr, because the tiles' aspect-ratio/height:100% feedback inflates the auto minimum and pushes the grid's right edge out of line.  
  Proposed: Stylesheet test asserting the image picker grid's grid-template-columns uses minmax(0, 1fr) for both tracks.
- **A contract** `src/style.css#17` (line 613): The photographer credit must be shown wherever an Unsplash photo thumbnail is displayed (Unsplash guidelines), and its colors stay theme-independent because it always sits on the photo scrim.  
  Proposed: Image-picker test asserting every visible photo tile has a visible credit element with the photographer name; stylesheet test that the credit color does not use theme variables.
- **A sync** `src/style.css#29` (line 1353): The corrupt-save/move/renderer-failure overlay z-index (10004) must stay above the loading overlay's z-index (10003) so the dialog is visible during boot.  
  Proposed: Stylesheet test comparing the two z-index values; better, define the layer z-indexes as shared CSS custom properties.
- **A sync** `src/style.css#30` (line 1397): The renderer-failure overlay z-index (10001) must stay below the update-available indicator's (10002) so a locked-out player can still take an update.  
  Proposed: Stylesheet test asserting renderer-failure overlay z-index < update indicator z-index; or shared layer custom properties.
- **A decision** `src/style.css#31` (line 1525): The loading overlay cancel button must use --color-gray-lighter (not --color-gray-light, which darkens to #adadad and fails AA contrast on the always-dark backdrop).  
  Proposed: Stylesheet test asserting .loading-overlay__cancel color references --color-gray-lighter.

## src/images

### `src/images/blocked-photographers.ts`

- **A contract** `src/images/blocked-photographers.ts#1` (line 1): This module is imported by scripts/harvest-backup-pool.ts under tsx, so it must not import anything that touches import.meta.env.  
  Proposed: Test that the module has no imports (or none transitively using import.meta.env), e.g. by importing it under plain node in a test.
- **A decision** `src/images/blocked-photographers.ts#1` (line 1): Blocked photographers are matched via the profile URL because both the raw user.links.html and the UTM-tagged photographerUrl carry it.  
  Proposed: Test that isBlockedPhotographerUrl matches both forms of the URL.

### `src/images/credit.ts`

- **A decision** `src/images/credit.ts#1` (line 29): normalizeCredit is all-or-nothing: any defective segment drops the whole credit so a partly valid credit cannot misattribute.  
  Proposed: Test that one invalid segment among valid ones returns undefined.

### `src/images/offline-stash.ts`

- **A sync** `src/images/offline-stash.ts#1` (line 1): Blobs are cached under their real images.unsplash.com URLs and served by the cache-first service-worker route; cache name and URL form must match what sw.ts looks up.  
  Proposed: Test that stashed blobs are retrievable via cache.match(image.imageUrl) through the stash-image-handler.
- **A decision** `src/images/offline-stash.ts#1` (line 1): Metadata keeps the previous generation alongside the current one; pruning it on refresh evicts the image of a puzzle created from the last stash.  
  Proposed: Test that after two stash refreshes the first generation's blobs are still cached.
- **A decision** `src/images/offline-stash.ts#2` (line 106): pickStashImage must confirm each entry's blob is present in the cache before offering it, since the cache can be evicted while metadata survives.  
  Proposed: Test that an entry whose blob is missing is skipped and the next present one is returned.
- **A decision** `src/images/offline-stash.ts#4` (line 160): Each saved photo is reported to Unsplash as a download at fetch time in downloadOfflineImages, because the puzzle started later is offline and cannot report.  
  Proposed: Test that downloadOfflineImages calls triggerPhotoDownload once per saved photo.
- **A decision** `src/images/offline-stash.ts#5` (line 252): After a failed record write, prune against the record still on disk (loadRecord()), not the new record, to avoid evicting the previous generation.  
  Proposed: Test: with the write failing, previous-generation blobs remain and only the orphaned new blobs are removed.
- **A contract** `src/images/offline-stash.ts#6` (line 262): pruneCache must not throw; a prune failure after a successful save must not turn into a reported failure.  
  Proposed: Test that cache.keys rejecting still yields saved > 0 with reason 'saved'.

### `src/images/photo-source.ts`

- **A bound** `src/images/photo-source.ts#2` (line 20): SEARCH_PAGE_CAP (166) comes from the Unsplash search probe: pages past about 5,000 results (page 167+ at 30 per page) return empty.  
  Proposed: Derive it from named constants, e.g. SEARCH_RESULT_DEPTH_LIMIT = 5000 and Math.floor(limit / PER_PAGE), and test usablePages for a search source caps at that value.

### `src/images/unsplash-display-image.ts`

- **A contract** `src/images/unsplash-display-image.ts#3` (line 9): pageDraw is set only on fresh page draws, never on stash or pool images.  
  Proposed: Test that stash and backup-pool images lack pageDraw.
- **A unit** `src/images/unsplash-display-image.ts#9` (line 30): DISPLAY_WIDTH is in pixels and must equal the width Unsplash's 'regular' URL scales images to (1080), since height is computed from it.  
  Proposed: Rename to UNSPLASH_REGULAR_WIDTH_PX.

### `src/images/unsplash.ts`

- **A decision** `src/images/unsplash.ts#1` (line 1): Photo requests go through the proxy Worker, never api.unsplash.com directly, so no API key is inlined in the static bundle (#534).  
  Proposed: Test that no src file reads an Unsplash key from import.meta.env and none fetches api.unsplash.com directly.
- **A contract** `src/images/unsplash.ts#9` (line 64): servedBy is in memory only: never persisted to saves or share links and never sent to analytics.  
  Proposed: Test that serialized saves, share links and track() payloads contain no servedBy.
- **A contract** `src/images/unsplash.ts#12` (line 199): onDraw's last call is the page behind the outcome, including error and empty-page outcomes.  
  Proposed: Test in unsplash.test.ts that the last onDraw call matches the requested page for success, error status and empty page.
- **A decision** `src/images/unsplash.ts#13` (line 202): A page's count is cached only when unknown or when lowering it, and error statuses never touch it, so a rate-limit period cannot collapse sources to page 1.  
  Proposed: Tests: a larger later count does not overwrite a lowered one; an error status writes nothing to the page-count cache.
- **A contract** `src/images/unsplash.ts#13` (line 202): fetchRandomPhotos resolves undefined on error status, 'blocked' when all photos were blocked, [] on an empty page, and throws on a malformed body or rejected fetch.  
  Proposed: Tests for each outcome.
- **A decision** `src/images/unsplash.ts#14` (line 286): Blocking uses the raw user.links.html, not photographerUrl, because with a credit present photographerUrl is whatever link the proxy chose.  
  Proposed: Test that a blocked photographer is filtered even when the credit's href differs from the profile URL.
- **A contract** `src/images/unsplash.ts#15` (line 299): triggerPhotoDownload is fire-and-forget: failures are logged, never thrown (the current body awaits fetchFn without a catch).  
  Proposed: Test that a rejected fetchFn does not make triggerPhotoDownload reject; fix with try/catch if it fails.
- **A contract** `src/images/unsplash.ts#16` (line 304): The proxy Worker's /download route must validate that the url is an Unsplash download location before attaching the key, so it cannot be used as an open relay.  
  Proposed: Test in the worker's tests that /download rejects non-Unsplash URLs without attaching the key.

## src/model

### `src/model/align-mates.ts`

- **A contract** `src/model/align-mates.ts#1` (line 22): With keepEndedPaths true, paths already ending at their vertex keep their bytes; with false (new games) they are reformatted, and new-game path bytes depend on that.  
  Proposed: Golden test in align-mates.test.ts that alignMatePaths output for a fixed generated puzzle matches stored bytes, and alignLegacyMates leaves ended paths untouched.
- **A contract** `src/model/align-mates.ts#2` (line 60): alignMatePaths must run after quantizePieceGeometry, since derivation needs the rounded imageOffsets and the start/end the pieces keep.  
  Proposed: Test in game/init.test.ts that generated mate edges are exact derivations of their canonical edge, which fails if quantization is reordered after alignment.
- **A contract** `src/model/align-mates.ts#3` (line 73): vertexSnapper requires imageOffset already rounded to 2 decimals and the first occurrence of a vertex wins.  
  Proposed: Test in align-mates.test.ts that pre-v14 vertices 0.01 apart snap to the first occurrence and result is exact on the 2-decimal grid.
- **A bound** `src/model/align-mates.ts#3` (line 73): VERTEX_SNAP (0.05) must stay far below generated vertex spacing (VERTEX_MERGE_TOLERANCE, 3 px).  
  Proposed: Test asserting VERTEX_SNAP is below a small fraction of VERTEX_MERGE_TOLERANCE, importing both.

### `src/model/edge-path.ts`

- **A contract** `src/model/edge-path.ts#1` (line 79): deriveMatePath output is persisted by the v14 save format (mate path rebuilt on load), so it must be deterministic: every coordinate goes through quantize after translation.  
  Proposed: Golden test in edge-path.test.ts that deriveMatePath on offsets with float noise gives fixed exact strings, identical to those from a v14 fixture.
- **A decision** `src/model/edge-path.ts#2` (line 91): The inner quantize in deriveMateSegments makes unformatted segments derive exactly as their formatted string would; it must not be removed.  
  Proposed: Test that deriveMateSegments on unrounded segments equals deriveMatePath on the formatted string of the same segments.

### `src/model/helpers.ts`

- **A sync** `src/model/helpers.ts#8` (line 60): All growth of state.groups must go through addGroup so groupsById and pieceToGroup stay in sync.  
  Proposed: Test in model/helpers.test.ts that scans src for direct state.groups.push calls outside helpers.ts, or make state.groups readonly outside helpers.

### `src/model/path-format.ts`

- **A sync** `src/model/path-format.ts#1` (line 3): fmt's 2-decimal cap is the anchor for GEOMETRY_PRECISION_DECIMALS; raising one without the other makes storage limit rendered precision.  
  Proposed: Derive the toFixed argument from GEOMETRY_PRECISION_DECIMALS (import), or assert equality in a test.

### `src/model/quantize-geometry.ts`

- **A contract** `src/model/quantize-geometry.ts#1` (line 1): Geometry is quantized before sealing so bounds computed from curve samples inherit the precision; sealing first would put full-precision numbers back.  
  Proposed: Test in game/init.test.ts that every piece bounds value of a generated puzzle is on the 2-decimal grid.
- **A bound** `src/model/quantize-geometry.ts#2` (line 3): GEOMETRY_PRECISION_DECIMALS must match fmt's 2 decimals and its rounding error (<=0.005 px) must stay far below the strictest merge tolerance.  
  Proposed: Test asserting 0.5 * 10^-GEOMETRY_PRECISION_DECIMALS is well below the smallest value in ui/merge-tolerance.ts, importing both.
- **A decision** `src/model/quantize-geometry.ts#3` (line 7): quantize folds -0 to 0 and returns the input unchanged when the rounded result is non-finite (overflow above ~1.798e306, NaN, Infinity), so in-memory geometry matches its JSON round trip.  
  Proposed: Tests in quantize-geometry.test.ts: Object.is(quantize(-0.001), 0); quantize(1.7e308) returns the input; NaN and Infinity pass through.
- **A decision** `src/model/quantize-geometry.ts#4` (line 17): Vertices are rounded in image space, not the local frame, so both mates share one 2-decimal image point and endpoints agree exactly across frames.  
  Proposed: Test that mate edges' endpoints in image space (local + imageOffset) are exactly equal after quantizePieceGeometry for offsets with fractional noise.

### `src/model/seal-geometry.ts`

- **A contract** `src/model/seal-geometry.ts#1` (line 1): Sealing must preserve stored bounds (piece.bounds ?? computePieceBounds) because loaded v12+ edges carry no curve samples; generators must never emit bounds; sealing is pure and never touches edge.path.  
  Proposed: Tests in seal-geometry.test.ts: a piece with stored bounds and curved edges keeps them, a piece without recomputes from samples, and input is unmutated.

### `src/model/types.ts`

- **A contract** `src/model/types.ts#2` (line 11): Border edges carry mateEdgeId -1 and matePieceId -1; interior edges never use -1.  
  Proposed: Test in the generator/seal tests that every edge on the puzzle border has both mate fields -1 and every other edge has valid mate ids, for each cut style.
- **A contract** `src/model/types.ts#3` (line 12): Edge ids are unique across all pieces of a puzzle, not just within a piece.  
  Proposed: Test that, for each generator, the set of edge ids over all pieces has no duplicates.
- **A unit** `src/model/types.ts#6` (line 15): Edge path, start and end are in piece-local coordinates, not world or image coordinates.  
  Proposed: Test that every sealed edge's start/end lie within the piece's bounds (piece-local space) for each generator.
- **A contract** `src/model/types.ts#9` (line 20): Piece bounds are frozen at sealing and, on load, taken verbatim from v12+ blobs; recomputed only when migrating older saves.  
  Proposed: Test that serialize then deserialize returns bounds identical to the sealed bounds, and that a v12 blob's bounds are not recomputed.
- **A contract** `src/model/types.ts#10` (line 27): Sealed edges never carry curvePoints; only generator output and v<=11 saves do.  
  Proposed: Test that sealPieceGeometry output edges have no curvePoints property.
- **A contract** `src/model/types.ts#13` (line 39): A piece's edges form one or more loops chained end-to-start, with holes as extra loops after the outer boundary; a loop ends where an edge's start differs from the previous end.  
  Proposed: Test that for each generator every piece's edge list splits into closed loops by that rule, with the outer loop first.
- **A contract** `src/model/types.ts#16` (line 44): Every piece is in exactly one group at all times; a solo piece is a single-piece group.  
  Proposed: Test after generation, merge, split and deserialize that each piece id appears in exactly one group's pieces map.
- **A unit** `src/model/types.ts#19` (line 48): Group rotation is float degrees normalized to [0, 360); quarter-turn mode only stores 0/90/180/270 and rotationMode 'none' always 0.  
  Proposed: Test that rotate/merge/restore keep rotation in [0, 360) and that quarter-turn and none modes never produce other values.
- **A sync** `src/model/types.ts#24` (line 73): piecesById, groupsById and pieceToGroup are derived indexes that must match pieces/groups; groups may be mutated only through the model/helpers.ts functions, and the indexes are not serialized.  
  Proposed: Test that after each helper mutation and after deserializeState the three indexes equal ones rebuilt from pieces/groups.
- **A sync** `src/model/types.ts#35` (line 87): The inline composableConfig type must mirror ComposableConfig in puzzle/composable-generator.ts (minus tabDebug), since model/ may not import the puzzle layer.  
  Proposed: Add a type-level test (expectTypeOf) that the two types are mutually assignable apart from tabDebug.
- **A contract** `src/model/types.ts#39` (line 100): wavyConfig.traceSetVersion is set on new Wavy games and absent on legacy ones, which must keep reproducing with classic tabs.  
  Proposed: Test that a wavy puzzle generated with no traceSetVersion matches its stored legacy digest and one with the version matches the traced digest.
- **A contract** `src/model/types.ts#41` (line 103): trianglesConfig.traceSetVersion pins the hand-traced tab library snapshot so later releases do not change existing puzzles.  
  Proposed: Test that each released trace-set version regenerates a fixed digest for a fixed seed.
- **A contract** `src/model/types.ts#42` (line 105): classicConfig's presence selects the generator: with traceSetVersion the composable sine pipeline, without it the legacy generateProceduralPuzzle.  
  Proposed: Test that the same seed with classicConfig absent, {} and {traceSetVersion} each reproduces its recorded digest via the matching generator.

## src/puzzle/topology

### `src/puzzle/topology/apply-tabs.ts`

- **A contract** `src/puzzle/topology/apply-tabs.ts#1` (line 1): applyTabs only changes each half-edge's curve (and its twin's reversed curve); faces, vertices and connectivity are untouched.  
  Proposed: Test that vertex, half-edge and face counts and connectivity are identical before and after applyTabs, and twins stay reversed.
- **A unit** `src/puzzle/topology/apply-tabs.ts#2` (line 6): ENDPOINT_TOLERANCE, CROSSING_ENDPOINT_TOLERANCE and CROSSING_BBOX_MARGIN are in pixels.  
  Proposed: Rename with a Px suffix (renames only; file is digest-pinned).
- **A unit** `src/puzzle/topology/apply-tabs.ts#3` (line 10): BUMP_OVERLAP_THRESHOLD and BUMP_SPLICE_TOLERANCE are in pixels.  
  Proposed: Rename with a Px suffix (renames only; file is digest-pinned).
- **A decision** `src/puzzle/topology/apply-tabs.ts#8` (line 110): Crossing detection against the original must not use a naive candidate.intersect(parent): the embedded before/after parent slices flood it with phantom crossings; self-crossings belong to foldsBackThroughSelf.  
  Proposed: Test that a valid tab candidate embedding parent slices is not rejected by introducesNewCrossing.
- **A decision** `src/puzzle/topology/apply-tabs.ts#9` (line 141): Fold-back detection intersects only the bump with the parent via bezier-js subdivision, not candidate.intersect(parent) or signed-perpendicular sampling, which respectively report phantom overlaps and miss shallow fold-backs.  
  Proposed: Tests: a shallow fold-back candidate is detected, and a plain tab with before/after slices is not.
- **A decision** `src/puzzle/topology/apply-tabs.ts#12` (line 169): tLeft and tRight are inset by half a sample step so the extracted bump's endpoints land on the parent, not inside the bump.  
  Proposed: Test that the extracted bump's start and end lie within BUMP_OVERLAP_THRESHOLD of the parent for a typical candidate.

### `src/puzzle/topology/auto-group.ts`

- **A contract** `src/puzzle/topology/auto-group.ts#1` (line 1): autoGroupSmallPieces is deterministic: pieces are processed in (area asc, id asc) order, the largest neighbor group wins with ties going to the lowest root id, and piece ids within a group are sorted ascending.  
  Proposed: Test with tied areas and tied neighbor groups asserting the lowest root id and ascending pieceIds regardless of input order.
- **A unit** `src/puzzle/topology/auto-group.ts#3` (line 3): areas values are polygon areas in px², compared against minArea in the same unit.  
  Proposed: Rename to areasPx2 and minAreaPx2.

### `src/puzzle/topology/bezier-js-port.ts`

- **A contract** `src/puzzle/topology/bezier-js-port.ts#1` (line 1): Every float operation in the bezier-js port mirrors bezier-js 6.1.4 in value and order, so reduce() and curveIntersects() return bit-identical results to the originals; generated geometry is a reproducibility contract for share links and saves.  
  Proposed: Add a test in bezier-js-port.test.ts that runs the port's reduce() and curveIntersects() against bezier-js's own curve.reduce() and Bezier.curveintersects() over a set of cubic curves and asserts exact (toEqual on every t and point) equality. Tests only; the file is pinned.
- **A decision** `src/puzzle/topology/bezier-js-port.ts#2` (line 7): The port keeps the original's `return []` inside the per-segment loop, which drops a range; completeReduction repairs that downstream, and fixing it in the port would move generated geometry.  
  Proposed: Add a test in bezier-js-port.test.ts using a curve with an extremum within one 0.01 step of a segment boundary, asserting reduce() returns exactly the same (gappy) parts as bezier-js's curve.reduce(). Tests only; the file is pinned.
- **A contract** `src/puzzle/topology/bezier-js-port.ts#3` (line 53): The per-part bbox cache assumes the points of the cached Bezier parts are never mutated after the box is computed; mutating them would return stale boxes and silently drop or invent intersections.  
  Proposed: Rename the cache to make the immutability assumption visible (for example `immutablePartBoxes`) and add a test that curveIntersects equals Bezier.curveintersects on the same parts across repeated calls, including after building fresh Beziers from the same points.

### `src/puzzle/topology/classic-tab-generator.ts`

- **A decision** `src/puzzle/topology/classic-tab-generator.ts#1` (line 1): The classic tab generator uses the standard (no-smoothing) splicer; switching to a smoothing splicer changes Classic/Wavy splice geometry and the seeded PRNG stream, breaking existing share links and saves.  
  Proposed: Add a test in classic-tab-generator.test.ts that generates tabs for a fixed seed and asserts the resulting curve points (or a digest) equal a recorded snapshot.

### `src/puzzle/topology/complete-reduction.ts`

- **A contract** `src/puzzle/topology/complete-reduction.ts#3` (line 6): When reduce() already covers [0, 1], completeReduction must return reduce()'s own array unchanged so intersection stays bit-identical to the original; the result is unsorted and callers must not rely on t order.  
  Proposed: Add a test in complete-reduction.test.ts asserting that for a curve with no gap, completeReduction(curve, parts) returns the identical array (toBe) and that its parts cover [0, 1] with _t1/_t2 set; and that a gapped input is filled to cover [0, 1].

### `src/puzzle/topology/curve.ts`

- **A contract** `src/puzzle/topology/curve.ts#6` (line 65): The caches for beziers, segment boxes and reduced segments assume a Curve's segments (and their points) are never mutated after construction; `readonly` does not stop point edits, which would silently stale all three caches.  
  Proposed: Make BezierSegment and Point fields `readonly` (Readonly<Point>) so in-place edits fail the typecheck, or freeze segments in the Curve constructor; add a test that mutating a point on a frozen segment throws.
- **A contract** `src/puzzle/topology/curve.ts#9` (line 97): Curve.circle starts at the rightmost point (center.x + radius, center.y) and traverses its four quadrants in a fixed order; the start point and direction determine where splitClosedCurves cuts and thus released Venn geometry.  
  Proposed: Add a test in curve.test.ts asserting circle(c, r).start equals (c.x + r, c.y), that the first segment ends at (c.x, c.y + r), and that the curve is closed.
- **A unit** `src/puzzle/topology/curve.ts#11` (line 123): The curve parameter t in [0, 1] is distributed uniformly across segments, not by arc length; arcLengthToT is the separate conversion. Treating t as arc length misplaces tabs and splits.  
  Proposed: Add a test in curve.test.ts that on a two-segment curve with very unequal segment lengths pointAt(0.5) equals the join point, and that arcLengthToT(0.5) differs from 0.5.
- **A decision** `src/puzzle/topology/curve.ts#19` (line 288): Curve-curve intersection must pair the repaired reductions (reducedSegment/completeReduction), not bezier-js's raw reduce() or Bezier.intersects, or a crossing in a range reduce() dropped is missed and the DCEL fuses faces (#498).  
  Proposed: Add a regression test in curve.test.ts with two curves whose crossing lies in a range reduce() drops (the #498 sliver) asserting Curve.intersect finds the crossing.

### `src/puzzle/topology/dcel.ts`

- **A contract** `src/puzzle/topology/dcel.ts#8` (line 43): Curves listed together in a nonIntersectingGroups group must truly not intersect each other, because the builder skips intersection checks within a group; a wrong group silently loses crossings.  
  Proposed: Add a test (dcel.test.ts or per-generator tests) that for each registered base-cut generator, every pair of curves within its declared nonIntersectingGroups yields no intersections from Curve.intersect.
- **A sync** `src/puzzle/topology/dcel.ts#15` (line 150): BROAD_PHASE_MARGIN must be at least the largest distance at which a pair can still produce a result: the 0.5px segment-box tolerance used by Curve.intersect and ENDPOINT_ON_CURVE_TOLERANCE. A smaller margin skips pairs that would have produced crossings or T-junctions.  
  Proposed: Export the segment-box overlap tolerance from curve.ts, define the margin as Math.max of it and ENDPOINT_ON_CURVE_TOLERANCE, and add a test in dcel.test.ts asserting the margin is >= both.
- **A contract** `src/puzzle/topology/dcel.ts#17` (line 154): curveBroadPhasePairs returns every pair (i < j) whose boxes lie within the margin, in ascending (i, j) order, so the results array and its order-dependent T-junction dedup are byte-identical to the old all-pairs loop; share links depend on that.  
  Proposed: Add a property test in dcel.test.ts comparing curveBroadPhasePairs against brute force: the output must be a superset of all pairs within margin, sorted ascending, with i < j and no duplicates, over random box sets including degenerate point boxes.
- **B** `src/puzzle/topology/dcel.ts#25` (line 340): The split loop walks splits from the end of each curve backwards and remaps each later split's localT into the shrunken segment, using lastSplitSeg/lastSplitLocalT. Extract it into a named helper (for example splitCurveAtSegmentLocalSplits) and rename lastSplitLocalT to something like remainingSegmentUpperT, with adjustedLocalT named as the remapped local t. Rename only; the file is pinned.
- **B** `src/puzzle/topology/dcel.ts#35` (line 459): The twin/next/prev wiring depends on the Y-down screen-coordinate angle ordering (ascending atan2 = clockwise visually) and on picking the rightmost turn so faces are traversed clockwise. Without it the sort direction and the i-1 indexing look arbitrary. Extract the linking into a helper named for the rule (for example linkClockwiseFaceTraversal) and name the ordering function (sortOutgoingClockwiseOnScreen). Renames only; the file is pinned.
- **A contract** `src/puzzle/topology/dcel.ts#36` (line 511): The outer face is the face with the most negative signed area, which holds only because the traversal in linkHalfEdges produces clockwise winding for the outer face in Y-down screen coordinates; changing the winding or the area sign flips inner and outer faces.  
  Proposed: Add a test in dcel.test.ts that on a simple rectangle with one internal cut, graph.outerFace has negative signed area and every other face positive, and that outerFace.isOuter is set on exactly one face.
- **A unit** `src/puzzle/topology/dcel.ts#37` (line 526): computeSignedArea is in Y-down screen coordinates: inner faces are positive and the outer face negative; other code (outer-face selection, sampledSignedArea in holes.ts) relies on the same sign convention.  
  Proposed: Add a test in dcel.test.ts asserting the sign of the signed area for an inner and for the outer face of a small known DCEL, and rename to make the convention visible (for example computeScreenSignedArea).

### `src/puzzle/topology/faces-to-pieces.ts`

- **A contract** `src/puzzle/topology/faces-to-pieces.ts#3` (line 34): A piece's flat edge list encodes its loops implicitly: each loop's edges are contiguous and chained (end matches next start), and a chain break marks the start of the next loop; all loops share the piece-local frame. The renderer and computeOuterLoopArea both rely on this.  
  Proposed: Add a test in faces-to-pieces.test.ts using a frame with a circular hole: within each loop consecutive edges chain (end equals next start), the boundary between the outer loop and the hole loop is a chain break, and all coordinates are relative to the same bbox origin.
- **A decision** `src/puzzle/topology/faces-to-pieces.ts#7` (line 135): The first and last curvePoints of an edge are overwritten with the shared vertex positions, because vertex merging leaves curve ends up to about 1px off; removing the overwrite opens gaps that break loop chain detection and edge matching.  
  Proposed: Add a test in faces-to-pieces.test.ts over a generated puzzle asserting that for every edge with curvePoints, the first equals start and the last equals end exactly, and that consecutive edges in a loop chain exactly.

### `src/puzzle/topology/generator.ts`

- **A unit** `src/puzzle/topology/generator.ts#7` (line 22): minPieceArea is in square pixels of image/screen coordinates, the same space computeOuterLoopArea measures in; a value in another unit would glue the wrong pieces or none.  
  Proposed: Rename the field to carry the unit (for example minPieceAreaPx2) across its callers.
- **A decision** `src/puzzle/topology/generator.ts#19` (line 53): cols, rows and borderless must be applied after spreading the opaque baseCutConfig, and cols/rows clamped, so a crafted link's `cf.bgc.rows`/`cols` cannot override the real grid or request an absurd grid that hangs the tab.  
  Proposed: Add a test in generator.test.ts calling generateTopologyPuzzle with baseCutConfig containing huge rows/cols (and borderless) and asserting the base-cut generator receives the clamped requested dims, not the crafted ones.
- **A contract** `src/puzzle/topology/generator.ts#21` (line 73): deepResolve is set only for the triangular base cut and is derived from baseCutId inside the generator; other cuts must keep the existing ladder so their share-link output is unchanged.  
  Proposed: Add a test in generator.test.ts using a spy tab generator that records the tabConfig it receives: deepResolve is true for baseCutId 'triangular' and absent for every other registered base cut.
- **A contract** `src/puzzle/topology/generator.ts#27` (line 140): composePuzzle with disableTabs: true must not consume any random() calls, so stripping the border ring after composition cannot perturb the seeded stream that share links and saves depend on.  
  Proposed: Add a test in compose.test.ts that calls composePuzzle(defs, null, countingRandom, { disableTabs: true }) and asserts the counter is zero.
- **A decision** `src/puzzle/topology/generator.ts#28` (line 157): Outer-loop area must be computed from each edge's curvePoints polyline when present, not endpoints alone; endpoint-only shoelace collapses curve-bounded faces (Venn crescents) to near-zero area and trips the auto-group threshold.  
  Proposed: Add a test in generator.test.ts that computeOuterLoopArea on a crescent-shaped piece (two arc edges with curvePoints) returns an area well above a typical minPieceArea, and that an inner hole loop does not change the result.
- **A sync** `src/puzzle/topology/generator.ts#29` (line 164): The outer loop ends at the first chain break (end differs from next start by more than 0.5 in x or y); this threshold must match how the renderer and faces-to-pieces detect loop boundaries, or hole loops are mistaken for part of the outer loop (or the outer loop is cut short).  
  Proposed: Define one shared chain-break tolerance constant, import it in generator.ts and in the renderer's loop detection, and add a test that an edge list with a hole loop yields the outer area only.

### `src/puzzle/topology/grid-dim.ts`

- **A bound** `src/puzzle/topology/grid-dim.ts#1` (line 1): MAX_GRID_DIM must stay at least the new-game dialog's maximum grid (16 columns by 12 rows) so clamping is a no-op for legitimate puzzles and cannot alter geometry or PRNG order for existing links and saves, while staying low enough to bound the O(E^2) crossing check against a crafted link.  
  Proposed: Import the dialog's maximum cols and rows in grid-dim.test.ts and assert MAX_GRID_DIM >= each; assert clampGridDim returns its input unchanged for every value up to the dialog maximum.
- **A contract** `src/puzzle/topology/grid-dim.ts#1` (line 1): Both the share-link decoder and the generator must clamp the grid through clampGridDim; a base-cut generator that reads its grid size under a field name other than cols/rows is not covered by the generator backstop.  
  Proposed: Add tests in share-link.test.ts (a link with an absurd g is clamped before generation) and in the generator test (crafted baseCutConfig rows/cols are overridden); add a test over all registered base-cut generators that an oversized config key cannot yield more than MAX_GRID_DIM squared faces.

### `src/puzzle/topology/holes.ts`

- **A contract** `src/puzzle/topology/holes.ts#3` (line 21): After a hole's local outer face is attached to its containing face, every half-edge of that loop must point at the containing face (and no half-edge may reference a face removed from graph.faces); otherwise faces-to-pieces yields matePieceId = -1 for inner-boundary edges and interactive merge breaks.  
  Proposed: Add a test in holes.test.ts (frame plus circle, and two-circle Venn) asserting every half-edge's face and twin face is in graph.faces, and that faces-to-pieces gives every inner-boundary edge a matePieceId >= 0.
- **A decision** `src/puzzle/topology/holes.ts#5` (line 94): Signed area for hole detection must use sampled curve points, not vertices only: a vertex-only shoelace collapses to zero for few-vertex curved faces such as a two-vertex circle, so the wrong local outer face would be chosen (essential for Venn).  
  Proposed: Add a test in holes.test.ts for a free-floating circle and a two-circle Venn asserting the correct local outer face is chosen and the sampled signed area is non-zero and has the outer-face sign.

### `src/puzzle/topology/plugin-types.ts`

- **A contract** `src/puzzle/topology/plugin-types.ts#2` (line 5): Every BaseCutGenerator must emit the four border curves first, in order top, right, bottom, left; the framework uses their position to exclude border edges from tabs.  
  Proposed: Add a test that runs every registered BaseCutGenerator and asserts curves[0..3] are the frame's top, right, bottom and left lines in that order.
- **A contract** `src/puzzle/topology/plugin-types.ts#4` (line 7): A generator with supportsBorderless true must produce a hole-free convex rectangular grid when oversized, because the strip pass removes every piece with a border edge.  
  Proposed: Test that for each generator with supportsBorderless, the oversized grid has exactly (cols+2)*(rows+2) pieces and stripping leaves exactly cols*rows; and that the set of generators with supportsBorderless is only sine.
- **A sync** `src/puzzle/topology/plugin-types.ts#5` (line 8): expectedPieceCount must read config through the same helper generate uses, so the two cannot apply different defaults or sizing.  
  Proposed: Test per generator that implements expectedPieceCount: for default, partial and borderless configs, the value equals the extracted face count before composition and strip.
- **A contract** `src/puzzle/topology/plugin-types.ts#6` (line 9): The number and order of random() calls in generate must depend only on (id, config), so share links round-trip.  
  Proposed: Test for each generator that two runs with the same seeded counter-wrapped random consume the same number of calls, and that the count is pinned for a known config.
- **A contract** `src/puzzle/topology/plugin-types.ts#9` (line 15): generateVariants must make all PRNG draws before its first yield, so randomness consumption does not depend on how many candidates the framework tries; null slots still occupy a position.  
  Proposed: Test per TabGenerator with generateVariants: the draw count after pulling only the first variant equals the draw count after exhausting the iterator.

### `src/puzzle/topology/ripples-bands.ts`

- **B** `src/puzzle/topology/ripples-bands.ts#4` (line 110): Face counting via union-find over chains and cuts (Euler-style: each chain closes a face, a cut closes one unless it first joins two components) is not derivable from the code. Extract named steps (chainFaces, cutFaces) or name the union-find 'connectedParts'.
- **A unit** `src/puzzle/topology/ripples-bands.ts#6` (line 153): FRAME_CUT_MIN and FRAME_CUT_MAX is measured in band widths, not pixels or radians; code comparing it to another quantity must convert first.  
  Proposed: Rename with the unit (e.g. FRAME_CUT_MIN_BANDS / _PIECE_LENGTHS / _NORMAL_PIECES); no value change.
- **A unit** `src/puzzle/topology/ripples-bands.ts#7` (line 155): CUT_CLEARANCE is measured in piece lengths along the ring, not pixels or radians; code comparing it to another quantity must convert first.  
  Proposed: Rename with the unit (e.g. CUT_CLEARANCE_BANDS / _PIECE_LENGTHS / _NORMAL_PIECES); no value change.
- **A unit** `src/puzzle/topology/ripples-bands.ts#9` (line 157): KNOB_CLEARANCE_MAX is measured in piece lengths, not pixels or radians; code comparing it to another quantity must convert first.  
  Proposed: Rename with the unit (e.g. KNOB_CLEARANCE_MAX_BANDS / _PIECE_LENGTHS / _NORMAL_PIECES); no value change.
- **A unit** `src/puzzle/topology/ripples-bands.ts#10` (line 158): SNAP_REACH is measured in normal pieces (area), not pixels or radians; code comparing it to another quantity must convert first.  
  Proposed: Rename with the unit (e.g. SNAP_REACH_BANDS / _PIECE_LENGTHS / _NORMAL_PIECES); no value change.
- **A unit** `src/puzzle/topology/ripples-bands.ts#11` (line 159): MIN_PIECE is measured in normal pieces for area cuts and piece lengths for angle cuts, not pixels or radians; code comparing it to another quantity must convert first.  
  Proposed: Rename with the unit (e.g. MIN_PIECE_BANDS / _PIECE_LENGTHS / _NORMAL_PIECES); no value change.
- **A unit** `src/puzzle/topology/ripples-bands.ts#12` (line 161): SPLIT_RESERVE is measured in a share of the seam piece's half, not pixels or radians; code comparing it to another quantity must convert first.  
  Proposed: Rename with the unit (e.g. SPLIT_RESERVE_BANDS / _PIECE_LENGTHS / _NORMAL_PIECES); no value change.

### `src/puzzle/topology/ripples-config.ts`

- **A contract** `src/puzzle/topology/ripples-config.ts#1` (line 7): Ripples spacing is an odd integer (in band widths) between the limits, so the midpoint between centers falls inside a band; chooseLayout steps spacing by 2 and requires odd.  
  Proposed: Test that resolveRipplesConfig returns an odd integer spacing for any input (even, fractional, out of range) and that RIPPLES_DEFAULTS/LIMITS min and max are odd.

### `src/puzzle/topology/ripples-cut-generator.ts`

- **A contract** `src/puzzle/topology/ripples-cut-generator.ts#1` (line 1): generateRipples must emit the four border curves first, in order top, right, bottom, left; the framework uses their position to exclude border edges from tabs.  
  Proposed: Add a test that runs every registered BaseCutGenerator and asserts curves[0..3] are the frame's top, right, bottom and left lines in that order.
- **A bound** `src/puzzle/topology/ripples-cut-generator.ts#2` (line 10): MAX_TARGET_PIECES bounds crafted links and saves but must stay above the largest real puzzle (192) and the largest decoded share-link grid (16x16) so no real puzzle changes.  
  Proposed: Derive the check from the sources: test that MAX_TARGET_PIECES exceeds the dialog's maximum piece count and 16*16, and that a crafted huge target completes quickly.
- **A bound** `src/puzzle/topology/ripples-cut-generator.ts#3` (line 12): MAX_RINGS_PER_CENTER caps ring count on crafted extreme-aspect frames (hang risk) but must stay above what a real 192-piece 20:1 panorama needs (about 90).  
  Proposed: Test that a 192-piece 20:1 frame is not clamped by the cap, and that an extreme-aspect crafted frame finishes within a time budget.
- **A decision** `src/puzzle/topology/ripples-cut-generator.ts#5` (line 74): Ring arcs are split at every cut end so arc and cut share an endpoint; leaving T-junctions makes the DCEL find them and can cost the puzzle pieces.  
  Proposed: Test over several seeds that every radial cut endpoint coincides exactly with an endpoint of an arc curve, and that the face count equals pieceCount.

### `src/puzzle/topology/ripples-geometry.ts`

- **A contract** `src/puzzle/topology/ripples-geometry.ts#1` (line 10): A Cell is a convex polygon whose edges chain: each edge's b equals the next edge's a; layout and band code index the previous edge cyclically on that basis.  
  Proposed: Test buildCells across layouts: every cell is convex and cell[e].b equals cell[(e+1)%n].a.
- **A unit** `src/puzzle/topology/ripples-geometry.ts#2` (line 12): Interval is in radians with a0 in [0, 2π) and a1 > a0 (a1 may exceed 2π); angleInInterval relies on this.  
  Proposed: Test that every interval produced by buildRings satisfies 0 <= a0 < 2π and a1 > a0.

### `src/puzzle/topology/ripples-layout.ts`

- **A contract** `src/puzzle/topology/ripples-layout.ts#1` (line 7): Layout.sides lists center distances in band widths: [] for one center, [m] for two, [a, b, c] with a largest for three.  
  Proposed: Test chooseLayout returns sides of length count-1 and, for three centers, sorted descending.
- **A bound** `src/puzzle/topology/ripples-layout.ts#4` (line 16): HAZARD_ALLOWED_PX must leave a ring crossing farther from a corner than buildDCEL's border-split accuracy (about 2 px on 3000 px) plus its 3 px merge tolerance.  
  Proposed: Test that VERTEX_MARGIN_PX - HAZARD_ALLOWED_PX exceeds ENDPOINT_ON_CURVE_TOLERANCE plus the split error, and that a layout at the allowed hazard on a 3000 px frame keeps its piece count.
- **A contract** `src/puzzle/topology/ripples-layout.ts#5` (line 18): chooseLayout requires frame.width > w and frame.height > w, count in 1..3, and spacing an odd integer >= 3; callers must clamp crafted input first.  
  Proposed: Test generateRipples with frames smaller than the band width and out-of-range config does not throw or hang.
- **A unit** `src/puzzle/topology/ripples-layout.ts#7` (line 50): layoutHazard returns pixels, unlike layoutPenalty (fractions), and is compared to HAZARD_ALLOWED_PX.  
  Proposed: Rename layoutHazard to layoutHazardPx.

### `src/puzzle/topology/sine-cut-generator.ts`

- **A contract** `src/puzzle/topology/sine-cut-generator.ts#1` (line 1): Sine generate emits four border curves first (top, right, bottom, left), then horizontal internal cuts, then vertical ones.  
  Proposed: Test that the curve order is 4 borders, rows-1 horizontal cuts spanning the width, then cols-1 vertical cuts spanning the height.
- **A sync** `src/puzzle/topology/sine-cut-generator.ts#2` (line 5): SineCutConfig field names (ha, hf, va, vf) mirror the share-link's compact bgc keys so no translation is needed at that boundary.  
  Proposed: Add a type-level or test check that the share-link bgc sine type's keys equal SineCutConfig's keys minus borderless.
- **A unit** `src/puzzle/topology/sine-cut-generator.ts#3` (line 8): ha is amplitude as a fraction of piece height in 0–0.5.  
  Proposed: Test that ha is converted with piece height (peak deviation equals ha*pieceHeight/2) and that decode clamps ha to 0.5.
- **A unit** `src/puzzle/topology/sine-cut-generator.ts#4` (line 9): hf is waves over the whole puzzle width, not per piece.  
  Proposed: Test that hf=2 gives two full periods across frame.width.
- **A unit** `src/puzzle/topology/sine-cut-generator.ts#5` (line 10): va is amplitude as a fraction of piece width in 0–0.5.  
  Proposed: Test that va is converted with piece width and that decode clamps va to 0.5.
- **A unit** `src/puzzle/topology/sine-cut-generator.ts#6` (line 11): vf is waves over the whole puzzle height, not per piece.  
  Proposed: Test that vf=2 gives two full periods across frame.height.
- **A contract** `src/puzzle/topology/sine-cut-generator.ts#7` (line 12): borderless is not part of the share-link bgc shape; it rides as cf.bl and is injected by the topology generator, and defaults to false so a plain bgc is unaffected.  
  Proposed: Test that a decoded bgc never contains borderless, and that a plain bgc config yields the non-oversized grid.
- **A contract** `src/puzzle/topology/sine-cut-generator.ts#10` (line 32): Borderless oversizing applies only when borderless, so the bordered PRNG and cut sequence is unchanged.  
  Proposed: Test that a bordered config reproduces pinned curves (or a pinned random-call count) identical to before borderless existed.
- **A contract** `src/puzzle/topology/sine-cut-generator.ts#11` (line 50): Row phases (rows+1 draws) are drawn before column phases (cols+1 draws), before any curve, in this fixed order; this is the reproducibility contract for share links.  
  Proposed: Test with a counting random that generate consumes exactly rows+1+cols+1 calls, and pin a digest of the generated curves for a seed.

### `src/puzzle/topology/strip-border-ring.ts`

- **A contract** `src/puzzle/topology/strip-border-ring.ts#1` (line 1): stripBorderRing consumes no randomness and leaves survivors' edge paths untouched, so exposed edges keep the inward tab shared with a removed piece.  
  Proposed: Test that surviving pieces' edge objects are identical before and after stripping.

### `src/puzzle/topology/tab-debug.ts`

- **A sync** `src/puzzle/topology/tab-debug.ts#1` (line 1): The traced-choice recorder and onCandidate must fire 1:1 per eligible edge, so zipping them assigns each template to the right half-edge.  
  Proposed: Test with a traced generation that the number of recorded choices equals the number of onCandidate calls.
- **A sync** `src/puzzle/topology/tab-debug.ts#2` (line 8): TabDebugEntry.edgeIndex matches PieceDefinition.edges ordering so entries correlate with on-screen edges.  
  Proposed: Test on a built topology puzzle that for every entry, piece.edges[edgeIndex] has the same matePieceId.
- **A contract** `src/puzzle/topology/tab-debug.ts#8` (line 25): Only one TabDebugSession may be active; a second silently overwrites the traced-tab recorder.  
  Proposed: Make the TabDebugSession constructor throw when a session is already active; test it.
- **A sync** `src/puzzle/topology/tab-debug.ts#10` (line 42): finish's face-to-piece-id mapping mirrors facesToPieceDefinitions (inner faces in DCEL order, indexed from 0) and needs the same graph given to applyTabs.  
  Proposed: Test that piece ids in the report match the ids facesToPieceDefinitions assigns for the same graph.
- **A sync** `src/puzzle/topology/tab-debug.ts#11` (line 47): edgeIndex is reconstructed by replaying the face walk (outer loop then inner boundaries) in the same order as PieceDefinition.edges, and each shared edge is reported under both pieces.  
  Proposed: Same test as for edgeIndex: compare report entries against built pieces' edges for both sides of shared edges.

### `src/puzzle/topology/tab-generator-helpers.ts`

- **A decision** `src/puzzle/topology/tab-generator-helpers.ts#8` (line 49): Tab placement is in arc-length fraction and converted to t; using uniform t directly is wrong because it distributes by segment index, not length, on multi-segment curves.  
  Proposed: Test that on a two-segment curve with unequal segment lengths the tab center lands at the requested arc-length fraction.
- **A decision** `src/puzzle/topology/tab-generator-helpers.ts#15` (line 82): Splitting is done in segment-local coordinates to avoid precision loss from global-t remapping.  
  Proposed: Keep the geometry-digest tests as the guard; add a test that splits a multi-segment curve at a late t and checks the tab endpoints equal the split points exactly.
- **B** `src/puzzle/topology/tab-generator-helpers.ts#17` (line 99): The index arithmetic after the left split (rest's segment 0 is the tail of the split segment, so the right point sits in segment right-left, same localT) is not obvious. Extract a named helper (e.g. locateAfterLeftSplit) returning the segment index and local t for both same-segment and different-segment cases.
- **A contract** `src/puzzle/topology/tab-generator-helpers.ts#19` (line 117): computeTabPlacement consumes exactly two random() calls, tCenter then isTab, when it returns non-null, and none when it returns null; the count is part of the share-link reproducibility contract.  
  Proposed: Test with a counting random that a long edge uses exactly 2 calls in that order and a short edge uses 0.
- **A decision** `src/puzzle/topology/tab-generator-helpers.ts#22` (line 173): The tab protrudes to the left of the travel direction; flipping the perpendicular's sign inverts every tab and blank.  
  Proposed: Test that transformTabToEdge on a horizontal left-to-right edge places the bump on the expected side.
- **A unit** `src/puzzle/topology/tab-generator-helpers.ts#26` (line 226): The first column of SPLICE_SMOOTHING_RAMP is degrees and the second a fraction of the splice chord; the values are empirical (issue #371) and tuned against one puzzle.  
  Proposed: Rename to SPLICE_SMOOTHING_RAMP_DEG_TO_CHORD_FRACTION; rely on the existing digest tests for the values.
- **B** `src/puzzle/topology/tab-generator-helpers.ts#32` (line 318): Survivor indices (firstSurvL>=1, lastSurvR<=m-1, equal to 1 and m-1 meaning no removal) and the no-removal sentinel are hard to read from the code. Return named fields such as removesLeft/removesRight, or a discriminated result, instead of encoding it in index equality.
- **A sync** `src/puzzle/topology/tab-generator-helpers.ts#34` (line 375): Bridge control magnitudes are chord/3, matching smooth-clusters.py and buildRightBridge.  
  Proposed: Extract one shared BRIDGE_CONTROL_DIVISOR = 3 (same division, so floating-point results are unchanged) used by both bridges.
- **A sync** `src/puzzle/topology/tab-generator-helpers.ts#36` (line 396): buildLeftBridge, buildRightBridge and smooth-clusters.py use the same chord/3 control magnitude and must be kept in step.  
  Proposed: Extract one shared BRIDGE_CONTROL_DIVISOR = 3 used by both bridges, keeping the division so floating-point results are unchanged.

### `src/puzzle/topology/traced-tab-generator.ts`

- **A contract** `src/puzzle/topology/traced-tab-generator.ts#1` (line 1): Per edge the traced generator consumes exactly 3 outer PRNG calls (2 placement + 1 template subSeed) regardless of version, retry rungs or deepResolve.  
  Proposed: Test with a counting random that generate and generateVariants (shallow and deep, fully iterated) consume exactly 3 calls per edge.
- **B** `src/puzzle/topology/traced-tab-generator.ts#5` (line 20): Rung is a positional tuple [tCenter, isTab, path], so the rung tables are hard to read. Make it an object with named fields (center, isTab, path).
- **A contract** `src/puzzle/topology/traced-tab-generator.ts#8` (line 41): Deep ladder order is fixed: each scale upright then inverted, largest first, then the center-pull tier; the first surviving rung is committed, so reordering changes released puzzles.  
  Proposed: Keep the 'triangles r6 traced' digest test as guard and add a test that the rung list order for deepRungs matches scale-descending, upright-before-inverted.
- **A contract** `src/puzzle/topology/traced-tab-generator.ts#12` (line 74): All PRNG draws (placement and the template path) happen before the first yield of tracedTabVariants.  
  Proposed: Test that the draw count after pulling the first variant equals the count after exhausting the iterator.

### `src/puzzle/topology/traced-tab-loader.ts`

- **A sync** `src/puzzle/topology/traced-tab-loader.ts#5` (line 46): The substring `traced-tab-generator` that detectCacheState() matches must equal the chunk file name Vite emits for the dynamic import('./traced-tab-generator.js'); a rename (manualChunks/chunkFileNames) silently turns every cacheState into 'unknown'.  
  Proposed: Export one TRACED_CHUNK_NAME constant used by detectCacheState and tested against the import specifier's basename; add a build-output test asserting a dist chunk matching that name exists.
- **A decision** `src/puzzle/topology/traced-tab-loader.ts#7` (line 79): The stub must forward generateVariants (falling back to a single generate candidate), otherwise applyTabs sees a non-variant generator and the retry ladder silently never runs.  
  Proposed: Test in traced-tab-loader.test.ts that the stub exposes generateVariants and that applyTabs via the registry runs the ladder with an installed variant-capable generator.
- **A sync** `src/puzzle/topology/traced-tab-loader.ts#10` (line 98): The substring `traced-tab-generator` that detectCacheState() matches must equal the chunk file name Vite emits for the dynamic import('./traced-tab-generator.js'); a rename (manualChunks/chunkFileNames) silently turns every cacheState into 'unknown'.  
  Proposed: Export one TRACED_CHUNK_NAME constant used by detectCacheState and tested against the import specifier's basename; add a build-output test asserting a dist chunk matching that name exists.

### `src/puzzle/topology/triangular-cut-generator.ts`

- **A contract** `src/puzzle/topology/triangular-cut-generator.ts#4` (line 10): The smooth option consumes no randomness: the random() call sequence (one outer draw, then the local sub-PRNG draws) is identical for smooth true and false.  
  Proposed: Test in triangular-cut-generator.test.ts that the node positions and outer random() call count are the same with smooth true and false for the same seed.
- **A bound** `src/puzzle/topology/triangular-cut-generator.ts#6` (line 17): TARGET_MAX_CURVES (7500) bounds total lattice curves against crafted aspect ratios, must not bind for real landscapes up to ~20:1 at 192 pieces, and is frozen because it feeds column derivation and row selection for released share links.  
  Proposed: Test deriveTriangleColumns against pinned values for a real 20:1 frame (unclamped) and an extreme aspect (clamped); test that a crafted is:[8192,1] frame generates within a bounded curve count.
- **A bound** `src/puzzle/topology/triangular-cut-generator.ts#7` (line 19): MAX_ROWS is 16: it bounds the allocation loop and lattice fineness against crafted cf.bgc.rows, stays below the share-link MAX_GRID_DIM, and is frozen because selectTriangleRows re-derives rows from it on every decode.  
  Proposed: Test that MAX_ROWS equals 16, is below MAX_GRID_DIM, and that generating with rows 64 yields the same lattice as rows 16; pin selectTriangleRows output for an extreme-portrait 192-piece case.
- **A contract** `src/puzzle/topology/triangular-cut-generator.ts#9` (line 28): estimateTriangleFaceCount's formula (r*(2*cols+1) with clamped rows) is part of the share-link contract because selectTriangleRows re-derives rows from it on decode.  
  Proposed: Pin estimateTriangleFaceCount values for several rows/frames in the test file.
- **A sync** `src/puzzle/topology/triangular-cut-generator.ts#9` (line 28): At jitter 0 and smooth false the estimate must equal the number of faces the generated lattice produces.  
  Proposed: Test building the DCEL from generate() output at jitter 0 and comparing its inner face count to the estimate.
- **A decision** `src/puzzle/topology/triangular-cut-generator.ts#13` (line 80): The triangular generator must not declare supportsBorderless: its jittered, partial-edge tiling has no clean 1-deep rectangular ring for strip-border-ring.ts.  
  Proposed: Test that the triangles cut generator reports borderless as unsupported.
- **A contract** `src/puzzle/topology/triangular-cut-generator.ts#15` (line 89): generate() draws exactly one value from the outer random(); all jitter draws come from the local sub-PRNG, regardless of rows or jitter.  
  Proposed: Test that a counting random() is called exactly once for varied rows, jitter and smooth settings.
- **A contract** `src/puzzle/topology/triangular-cut-generator.ts#19` (line 99): Node positions are computed in fixed (j,k) order so the local PRNG jitter draw order is deterministic and reproduces released links; edge emission must not draw.  
  Proposed: Golden test pinning a digest of the generated curve endpoints for a seeded frame with jitter and smooth on.
- **A decision** `src/puzzle/topology/triangular-cut-generator.ts#21` (line 115): Jittered node positions are clamped to the midpoint between the node's unjittered position and each frame edge, to avoid sliver faces next to the border at jitter near 0.5.  
  Proposed: Property test across seeds at jitter 0.5 that every jittered node stays within the midpoints toward the frame edges; the golden test above also pins the geometry.
- **B** `src/puzzle/topology/triangular-cut-generator.ts#23` (line 126): The index helpers drK, dlK, drStartK, dlStartK are cryptic parity-dependent column offsets. Rename them to downRightColumnBelow, downLeftColumnBelow, columnBeforeOnDownRightLine, columnBeforeOnDownLeftLine, or extract a small neighbor-lookup function.
- **A contract** `src/puzzle/topology/triangular-cut-generator.ts#24` (line 131): The first four curves are the frame borders in the order top, right, bottom, left, per the cut-generator contract.  
  Proposed: Test that generate() output starts with the four border lines in that order.

## src/puzzle/composable

### `src/puzzle/composable/bezier-path.ts`

- **A contract** `src/puzzle/composable/bezier-path.ts#1` (line 1): bezierPathToSvg assumes the caller has already moved to path[0], emits only C commands, and for paths under 4 points emits a single L to the last point.  
  Proposed: Test that a 4-point path yields one C command, a 7-point path two, a 1-point path an L to itself and an empty path ''.
- **B** `src/puzzle/composable/bezier-path.ts#1` (line 1): BezierPath is an untyped flat Point[] whose layout (1 + 3n points, cp1/cp2/end per segment) is only implied; model it as a named type or helpers (start point plus CubicSegment tuples, or a segments accessor) so reverse and SVG code read as segment operations.

### `src/puzzle/composable/tab-shapes-traced.ts`

- **A contract** `src/puzzle/composable/tab-shapes-traced.ts#1` (line 1): A traced template's generate() makes exactly one call on the outer random(); all per-edge randomness comes from a local sub-PRNG, so share links and saves stay valid.  
  Proposed: Test in tab-shapes-traced.test.ts that counts outer random() calls across generate() and asserts exactly 1.
- **A contract** `src/puzzle/composable/tab-shapes-traced.ts#2` (line 17): The sub-seed is derived as Math.floor(v * 4294967296) from the single outer draw; changing the scaling changes every traced puzzle reproduced from a link.  
  Proposed: Test that a fixed outer value yields a pinned sub-seed and a pinned first path point; the existing traced geometry digest tests may already cover it.
- **A contract** `src/puzzle/composable/tab-shapes-traced.ts#4` (line 63): createTracedTabTemplate consumes exactly one outer random() per generate() regardless of the templates list, so a new trace set changes only geometry, not the outer PRNG sequence.  
  Proposed: Test with two different template lists that the outer random() call count is 1 in both.
- **A contract** `src/puzzle/composable/tab-shapes-traced.ts#5` (line 73): The local PRNG draw order is idx, flip, scalex, scaley, mid, neckScale (6 draws); the template id is read without drawing.  
  Proposed: Test that generate() makes exactly 6 local draws and that a fixed seed yields pinned recorded choices via the recorder.
- **A contract** `src/puzzle/composable/tab-shapes-traced.ts#6` (line 76): scalex, scaley, mid, neckScale are drawn in that order as local draws 3 to 6; reordering changes every traced puzzle for a given seed.  
  Proposed: Same pinned-choices test for a fixed seed asserting the recorded scalex, scaley, mid, neckScale values.

### `src/puzzle/composable/tab-shapes.ts`

- **A contract** `src/puzzle/composable/tab-shapes.ts#1` (line 1): Every tab template path is in normalized space with x along the edge, start and end on the y=0 baseline, tab protruding toward +Y; consumers renormalize from the path's own endpoints.  
  Proposed: Parameterized test over all templates and several seeds asserting path[0].y and path[last].y are 0 and the apex y is positive.

### `src/puzzle/composable/traced-tab-recorder.ts`

- **A decision** `src/puzzle/composable/traced-tab-recorder.ts#1` (line 1): traced-tab-recorder.ts must not import from tab-shapes-traced.ts or the trace JSONs, and its consumers must not import the other half, so dev-session code does not pull in the ~80 KB of traces.  
  Proposed: Test that reads the module's import graph (or source imports) and asserts no static path from traced-tab-recorder.ts or the debug session to tab-shapes-traced.ts.

### `src/puzzle/composable/traces/index.ts`

- **A contract** `src/puzzle/composable/traces/index.ts#6` (line 57): A trace path starts and ends on the y=0 baseline with +Y protrusion; the 3n+1 length is already validated by assertTracedTemplate but the baseline and orientation are not.  
  Proposed: Extend assertTracedTemplate (or its schema test) to check path[0].y and path[last].y are 0 and the apex is positive.
- **A contract** `src/puzzle/composable/traces/index.ts#8` (line 130): TRACE_SET_V1 (the original ordered library) is frozen: never reorder or remove entries, or old share links stop reproducing.  
  Proposed: Test that pins the ordered ids of v1 (and a hash of their path data) against a checked-in list.
- **A contract** `src/puzzle/composable/traces/index.ts#9` (line 132): The v2 additions are frozen once shipped; any change to them alters puzzles for links made with trace-set version 2.  
  Proposed: Test that pins the ordered ids and a hash of the v2 set against a checked-in list.

### `src/puzzle/composable/traces/trace-set-version.ts`

- **A contract** `src/puzzle/composable/traces/trace-set-version.ts#1` (line 1): A shipped trace-set snapshot is never edited; a new set is a new TRACE_SETS entry plus a CURRENT_TRACE_SET_VERSION bump.  
  Proposed: Test that CURRENT_TRACE_SET_VERSION equals the highest TRACE_SETS key and that each earlier set's ids and data hash are pinned.

### `src/puzzle/composable/types.ts`

- **A contract** `src/puzzle/composable/types.ts#2` (line 5): PieceDefinition.edges lists the outer boundary first with each edge's end equal to the next start, then each hole loop chained end-to-start; loops are detected where the chain breaks.  
  Proposed: Test over each producer (grid, topology, fractal) that edges chain within each loop and the first loop is the outer boundary.
- **A contract** `src/puzzle/composable/types.ts#7` (line 13): mateEdgeId is -1 for a border edge.  
  Proposed: Export a BORDER_MATE constant and use it in producers and consumers, or test that border edges across generators use -1.
- **A contract** `src/puzzle/composable/types.ts#8` (line 14): matePieceId is -1 for a border edge.  
  Proposed: Same BORDER_MATE constant, or a test that mateEdgeId and matePieceId are both -1 or both valid.
- **A contract** `src/puzzle/composable/types.ts#9` (line 15): Both sides of a shared edge carry the same sharedEdgeKey, and border edges have it undefined.  
  Proposed: Test in compose tests that every sharedEdgeKey appears exactly twice and border edges have none.
- **A contract** `src/puzzle/composable/types.ts#10` (line 16): Exactly one side of each shared edge has isFirstSide true; it generates the tab and the second side reverses the stored path. Border edges leave it undefined.  
  Proposed: Test that each sharedEdgeKey pair has one true and one false isFirstSide.
- **A contract** `src/puzzle/composable/types.ts#11` (line 17): When curvePoints is present its first point equals start and its last equals end.  
  Proposed: Test over curved-cut producers that curvePoints[0] equals start and the last equals end.

## src/puzzle/fractal

### `src/puzzle/fractal/arcs.ts`

- **A contract** `src/puzzle/fractal/arcs.ts#1` (line 29): sign=1 arcs are convex (bound the piece's own tiles) and sign=0 arcs are concave (wrap neighboring tiles); mate detection and gap fills rely on this.  
  Proposed: Name constants ARC_CONVEX=1 and ARC_CONCAVE=0 and type ArcData.sign as 0 \| 1.

### `src/puzzle/fractal/convert.ts`

- **A contract** `src/puzzle/fractal/convert.ts#2` (line 29): mainArcCount must be captured before the diamond filler and orphan disc arcs are appended, so those extras become their own closed sub-paths.  
  Proposed: Test that a puzzle with orphan discs yields separate closed sub-paths for them in the output.
- **B** `src/puzzle/fractal/convert.ts#6` (line 99): The quadrant-to-cell offset switch is opaque; extract a named table (e.g. cellCoveredByConvexQuad) shared with the concave lookup.
- **A sync** `src/puzzle/fractal/convert.ts#7` (line 117): The concave arcs bordering cell (cx,cy) are tile(cx,cy) q=3, tile(cx+1,cy) q=2, tile(cx,cy+1) q=0, tile(cx+1,cy+1) q=1; this must match the sides built in appendDiamondFillerArcs and the covered-cell offsets.  
  Proposed: Share one table between computeGapFills and appendDiamondFillerArcs, or test that filling a gap yields arcs that are mates of the neighbors' concave arcs.
- **B** `src/puzzle/fractal/convert.ts#7` (line 117): Name the cell-corner table (tile offset and quad per cell corner) once and use it for both gap detection and the diamond filler.
- **A contract** `src/puzzle/fractal/convert.ts#8` (line 159): Diamond filler arcs use sign=1 on the same geometric arc as the neighbor's concave arc (opposite direction), ordered right, top, left, bottom, so they chain into a closed loop and satisfy the mate start/end invariant.  
  Proposed: Test that every filler arc has a mate with swapped start and end, and that the four sides of each gap chain end-to-start.
- **A contract** `src/puzzle/fractal/convert.ts#9` (line 182): Orphan disc arcs use sign=0 for q=0..3 in order (right, top, left, bottom) so they chain into a loop; mates for 1-2 self-mate with the owner's convex arcs and the rest sit on the border.  
  Proposed: Test that orphan disc sub-paths are closed loops and that arcs for q=1,2 find mates.
- **A contract** `src/puzzle/fractal/convert.ts#10` (line 197): The arc index is built before scaling so keys use abstract coordinates; scaling first would break mate lookup.  
  Proposed: Order is fixed in convertToStandardPieces; test that mate resolution works end to end (no unexpected mateless interior arcs).
- **A unit** `src/puzzle/fractal/convert.ts#12` (line 230): Arc coordinates are scaled in place but radii stay in abstract coordinates and are scaled per axis at draw time.  
  Proposed: Name the field or constant for abstract radius and test that arc.r is unchanged after scaleArcsToImage while cx/sx/ex are scaled.
- **B** `src/puzzle/fractal/convert.ts#13` (line 248): buildSubPaths mixes main contour, extras, trimming, seam rotation and dropping in one loop; split into named steps (collectSubPathRanges, rotateToNonMateless, replaceMatelessRuns).
- **A workaround** `src/puzzle/fractal/convert.ts#15` (line 279): In non-borderless mode a sub-path is rotated so its first arc is non-mateless; otherwise a mateless run wrapping the seam splits in two and the leading border line starts outside the trimmed rectangle.  
  Proposed: Test with a sub-path whose mateless run wraps the seam asserting one border line that starts on the trimmed rectangle.

### `src/puzzle/fractal/index.ts`

- **A bound** `src/puzzle/fractal/index.ts#2` (line 15): TILES_PER_PIECE (4.9) is an empirical average for default piece-size params; changing piece sizes or this value shifts actual piece counts away from the target.  
  Proposed: Test that for several targets scaleFractalGrid then generateFractalPuzzle yields a piece count within about 20% of the target.
- **A decision** `src/puzzle/fractal/index.ts#3` (line 17): The grid aspect must closely match the image aspect (cols/rows borderless, (cols-1)/(rows-1) framed) or tile arcs become ellipses; the search weights aspect error 10x piece-count error.  
  Proposed: Test that scaleFractalGrid's effective aspect is within a small tolerance of the image aspect across several aspects and both modes.
- **A unit** `src/puzzle/fractal/index.ts#7` (line 66): cols and rows of generateFractalPuzzle are the tile grid, not piece columns and rows.  
  Proposed: Rename parameters to tileCols and tileRows.
- **A decision** `src/puzzle/fractal/index.ts#8` (line 76): borderless is read with === true, not ?? false, so a crafted non-boolean cannot produce a borderless puzzle that the share encoder re-emits as bordered.  
  Proposed: Keep a test in index.test.ts passing borderless: 'yes' (and 1) and asserting a bordered result.

### `src/puzzle/fractal/piece-growth.ts`

- **A contract** `src/puzzle/fractal/piece-growth.ts#1` (line 1): Fractal pipeline order is createPiece, fillHoles, adoptOrphanTiles, fillEmptyCells; reordering changes output for a seed and can leave holes.  
  Proposed: Test pinning a fractal generation digest for fixed seeds and asserting full tile coverage.

### `src/puzzle/fractal/types.ts`

- **A contract** `src/puzzle/fractal/types.ts#5` (line 24): ArcData.sign is 0 or 1 (SVG sweep flag).  
  Proposed: Type sign as 0 \| 1.
- **A contract** `src/puzzle/fractal/types.ts#6` (line 25): ArcData.quad is 0 to 3.  
  Proposed: Type quad as 0 \| 1 \| 2 \| 3.

## src/puzzle (generators)

### `src/puzzle/composable-generator.ts`

- **A unit** `src/puzzle/composable-generator.ts#5` (line 12): minPieceArea is an area in px² (image coordinates).  
  Proposed: Name the local default constant DEFAULT_MIN_PIECE_AREA_PX2 (keeping the persisted field name) and use it where the unit matters.
- **A bound** `src/puzzle/composable-generator.ts#8` (line 17): DEFAULT_MIN_PIECE_AREA (4 px²) is applied when reproducing existing puzzles, so changing it changes which faces auto-group in saved and shared puzzles.  
  Proposed: Test that DEFAULT_MIN_PIECE_AREA equals 4 and that a fixed-seed default-config puzzle matches its recorded digest.

### `src/puzzle/procedural-generator.ts`

- **A contract** `src/puzzle/procedural-generator.ts#1` (line 1): The same seed must reproduce the exact cut pattern; each shared edge is generated once from the first-side perspective and the second side reverses it.  
  Proposed: Golden-digest test of generateProceduralPuzzle for fixed seeds, plus a test that mating edges are exact reverses.
- **A decision** `src/puzzle/procedural-generator.ts#12` (line 194): The first and last segment control points stay on the edge line (zero perpendicular offset) to avoid bulging that depends on tab direction.  
  Proposed: Test that the first and last segments' control points have zero perpendicular offset for both tab and blank.
- **A contract** `src/puzzle/procedural-generator.ts#17` (line 469): createIsTabMap consumes exactly 6 random() calls per edge (isTab plus 5 reserved); share links store only the seed so this sequence is on-the-wire.  
  Proposed: Test that counts random() calls and asserts 6 * width * height, plus a golden digest of the generator.

### `src/puzzle/seeded-random.ts`

- **A contract** `src/puzzle/seeded-random.ts#1` (line 1): createSeededRandom must remain exactly mulberry32 with its constants; any change breaks every share link and save.  
  Proposed: Test pinning the first several outputs for fixed seeds (including negative and fractional seeds).

## src/game

### `src/game/composable-config.ts`

- **A contract** `src/game/composable-config.ts#2` (line 18): Legacy disableTabs: true maps to tabGenerator 'none' and anything else to 'classic'; pre-traced-tabs saves, links and localStorage still hold disableTabs and must keep loading.  
  Proposed: Test legacyDisableTabsToTabGenerator(true) is 'none' and (false/undefined) is 'classic', and that localStorage, save and share-link legacy fixtures with disableTabs still load.
- **A contract** `src/game/composable-config.ts#3` (line 56): Config normalization must keep migrating legacy { disableTabs } configs when tabGenerator is absent or invalid; the migration is kept indefinitely.  
  Proposed: Test in composable-config.test.ts that a config with disableTabs and no tabGenerator normalizes to the mapped tabGenerator.
- **A bound** `src/game/composable-config.ts#4` (line 67): Persisted jitter is clamped to the slider's [0, 0.5] range so a stale or hand-edited localStorage value cannot put out-of-range jitter into the UI.  
  Proposed: Import the slider's min and max constants instead of the literals 0 and 0.5; test that 5 and -1 normalize to the slider bounds.

### `src/game/cut-style-strategies.ts`

- **A contract** `src/game/cut-style-strategies.ts#10` (line 65): The PRNG call count and order of generateProceduralPuzzle is a wire contract for every pre-upgrade Classic share link and save; it must not change.  
  Proposed: Add a golden-digest test of legacy Classic pieces for a few seeds and grids, failing on any change to the seeded random() sequence.
- **A sync** `src/game/cut-style-strategies.ts#11` (line 69): The sine config in the traced Classic strategy is hand-copied in puzzle/topology/repro-bug.test.ts, which cannot import from src/game; any added key slips past the existing value pins.  
  Proposed: Add a test in cut-style-strategies.classic-traced.test.ts asserting the exact key set of the strategy's baseCutConfig, or move the config to a constant under src/puzzle that both import.
- **A bound** `src/game/cut-style-strategies.ts#11` (line 69): Classic's sine parameters are fixed in the strategy and never read from the wire, so Classic links carry no attacker-controllable sine config.  
  Proposed: Test that a Classic request with extra sine fields in its config produces output identical to one without.
- **A decision** `src/game/cut-style-strategies.ts#12` (line 108): Fractal borderless is tested with === true, not truthiness, so a crafted non-boolean value generates the bordered puzzle that the share encoder writes as bl: false.  
  Proposed: Test scaleGrid, inscribePuzzleSize and generatePieces with borderless set to 'yes' and 1 and assert bordered output matching borderless: false.
- **A decision** `src/game/cut-style-strategies.ts#14` (line 137): Wavy's avgPieceArea (and hence minPieceArea = avgPieceArea/4) is computed from the requested grid, not the oversized internal borderless grid, so it catches only sub-pixel slivers and never auto-groups legitimate pieces.  
  Proposed: Test that the composable config for borderless Wavy has minPieceArea equal to puzzleSize area / (requested cols * rows) / 4.
- **A contract** `src/game/cut-style-strategies.ts#15` (line 162): selectTriangleRows is a released Triangles share-link contract: the receiver re-runs it from the encoded image size, so its formula, loop bound (MAX_TRIANGLE_ROWS) and strict-< tie-break (smaller row count wins) must not change.  
  Proposed: Add a table test pinning selectTriangleRows output for a spread of target counts and image sizes, including a tie and an extreme portrait that hits MAX_TRIANGLE_ROWS.
- **A decision** `src/game/cut-style-strategies.ts#17` (line 182): The Triangles preset deliberately passes no minPieceArea, avoiding wavy's avgPieceArea/4 threshold that would misfire on the lattice's clean border half-triangles.  
  Proposed: Test that the composable config the triangles strategy builds has no minPieceArea.
- **A decision** `src/game/cut-style-strategies.ts#18` (line 207): configKeyForCutStyle must use hasOwnProperty membership, so inherited keys such as 'constructor' or 'toString' do not read as a defined strategy.  
  Proposed: Test that configKeyForCutStyle('constructor'), ('toString') and ('__proto__') return undefined.

### `src/game/cut-styles.ts`

- **A contract** `src/game/cut-styles.ts#3` (line 49): LEGACY_ORDER ['classic','fractal','composable'] is the pre-migration storage order for legacy integer preferences and must not be reordered.  
  Proposed: Test in cut-styles.test.ts that loading stored integers 0, 1 and 2 yields classic, fractal and composable.

### `src/game/generate-async.ts`

- **A contract** `src/game/generate-async.ts#1` (line 1): An aborted signal terminates the worker and rejects with GenerationCanceledError and never falls back to synchronous generation.  
  Proposed: Test that aborting before and during a worker run rejects with GenerationCanceledError, terminates the worker, and does not call runGeneration on the main thread.
- **A decision** `src/game/generate-async.ts#10` (line 28): The worker-side error type is placed into WorkerGenerationError's message, not its name, because runWithErrorReport's sanitizeErrorReason reads only the message.  
  Proposed: Test that a worker response with name 'TypeError' yields a WorkerGenerationError whose message starts with 'TypeError: '.
- **A contract** `src/game/generate-async.ts#14` (line 64): A 'generation' kind worker failure is rethrown, never retried on the main thread, because generation is a pure function of the request and the rerun would freeze again and throw identically.  
  Proposed: Test that a worker response with kind 'generation' rejects the caller and does not invoke runGeneration on the main thread, while kind 'infrastructure' does fall back.
- **A workaround** `src/game/generate-async.ts#18` (line 94): After the synchronous fallback, yieldToTaskQueue must run before reading signal.aborted, otherwise a Cancel click queued during the main-thread freeze is dropped and the puzzle installs.  
  Proposed: Test that an abort scheduled via setTimeout(0) while the sync fallback runs rejects with GenerationCanceledError.
- **A contract** `src/game/generate-async.ts#20` (line 119): The worker message handler must be wrapped in try/catch so a malformed response rejects with a 'message-error' WorkerPathError instead of leaving the promise unsettled and the overlay up forever.  
  Proposed: Test that a worker message whose payload getter throws rejects with kind 'message-error' and does not hang.
- **A workaround** `src/game/generate-async.ts#21` (line 140): The worker 'error' event must be canceled with preventDefault, otherwise it is re-reported in the parent's global scope and error-tracking ships a spurious unhandled-error.  
  Proposed: Test that dispatching an error event on the worker leaves event.defaultPrevented true.
- **A contract** `src/game/generate-async.ts#22` (line 151): A synchronously thrown postMessage error (e.g. DataCloneError) must go through settle, so the worker is terminated and the abort listener removed.  
  Proposed: Test that a postMessage that throws terminates the worker, removes the abort listener, and rejects with kind 'spawn-failed'.

### `src/game/generation-core.ts`

- **A sync** `src/game/generation-core.ts#6` (line 55): requestNeedsTracedTabs must return true exactly for the requests whose strategy generates with tabGenerator 'traced' in cut-style-strategies.ts; a miss makes the sync fallback generate before the lazy chunk is loaded.  
  Proposed: Test that, for each cut style with its default and traced configs, requestNeedsTracedTabs agrees with whether runGeneration actually uses the traced-tab generator (e.g. throws TracedTabLibraryNotLoadedError when the library is not loaded).

### `src/game/group-bounds.ts`

- **A contract** `src/game/group-bounds.ts#1` (line 5): Edges must stay immutable for a puzzle's lifetime because the bounds cache is keyed by Edge reference, and the cached bounds object is shared and must be treated as read-only.  
  Proposed: Make cachedEdgePathBounds return Readonly bounds and Edge's path/start readonly; test that mutating an edge-derived bounds result is a type error or does not change later results.
- **A decision** `src/game/group-bounds.ts#8` (line 127): getGroupImageCenter samples piece-body corners only (no tabs) so the completed-puzzle spin pivots on the image's geometric center and is not offset by asymmetric tabs.  
  Proposed: Test that for a completed group with asymmetric tabs getGroupImageCenter equals the image rectangle's center.
- **A decision** `src/game/group-bounds.ts#9` (line 146): pieceCenterLocal must sample edge path geometry, not piece.bounds, because legacy-Classic edges carry no curvePoints so their bounds exclude tabs; merge measurement, merge application and snap assists must all use it or snapDelta lands the group elsewhere.  
  Proposed: Test that for a legacy-Classic piece pieceCenterLocal differs from the piece.bounds center and includes tabs, and that merge measurement and application use the same function.

### `src/game/group-merging.ts`

- **A sync** `src/game/group-merging.ts#4` (line 34): mergeGroups must rotate the moved group around the mated piece's center, the same pivot measureEdgeAlignment simulates, or snapDelta lands the group elsewhere.  
  Proposed: Test in group-merging.test.ts: with free rotation and a rotated moved group, after mergeGroups the moved piece's mate edge endpoints coincide with the target's within epsilon, using snapDelta from measureEdgeAlignment.
- **A unit** `src/game/group-merging.ts#8` (line 84): processDrop's `tolerance` parameter is in pixels (world px), while `rotationTolerance` is degrees; neither name carries the unit.  
  Proposed: Rename the parameters to `tolerancePx` and `rotationToleranceDeg`.

### `src/game/image-categories.ts`

- **A decision** `src/game/image-categories.ts#3` (line 52): The astronomy category's query must not be 'space': with the vibrant terms appended it drifts to neon abstracts (#568).  
  Proposed: Test in image-categories.test.ts asserting the astronomy option's query is not 'space' and that the vibrant-appended query contains 'astronomy'.

### `src/game/init.ts`

- **A contract** `src/game/init.ts#5` (line 36): createNewGame calls onPieceCountMismatch synchronously before it returns; callers capture the mismatch into a local and act after the return.  
  Proposed: Test in init.test.ts that a mismatching generation invokes the callback before createNewGame returns.
- **A contract** `src/game/init.ts#9` (line 58): createNewGameAsync fires onPieceCountMismatch before the promise resolves, and rejects with GenerationCanceledError (not another error) when the signal aborts.  
  Proposed: Tests in init.test.ts: callback has fired by the time the awaited promise resolves; an aborted signal rejects with an instance of GenerationCanceledError.
- **A contract** `src/game/init.ts#12` (line 192): Non-anchor pieces in an auto-group get local offset anchor.imageOffset - piece.imageOffset (sign flipped) so the image renders seamlessly across the group.  
  Proposed: Test in init.test.ts: for an auto-grouped puzzle, each piece's world clip-path position plus its imageOffset is identical across the group (seamless), and matches the offsets a mid-game merge would derive.
- **B** `src/game/init.ts#12` (line 192): The sign of the offset delta (anchor.imageOffset - piece.imageOffset) depends on imageOffset being 'image relative to clip-path'; rename the variables/extract a helper named for that convention so the sign is not mistaken for a bug.
- **A contract** `src/game/init.ts#13` (line 202): autoGroups' pieceIds are sorted ascending and the group id equals the smallest piece id, so pieceIds[0] is the anchor.  
  Proposed: Test on autoGroupSmallPieces asserting each group's pieceIds are ascending and its id equals pieceIds[0].

### `src/game/merge-detection.ts`

- **A sync** `src/game/merge-detection.ts#2` (line 15): MERGE_ROTATION_TOLERANCE_DEG (10) must equal the Strict preset's rotation tolerance in merge-tolerance.ts; Normal and Forgiving override it.  
  Proposed: Test that it equals the Strict preset's rotationTolerance, or derive it by importing that value.
- **A sync** `src/game/merge-detection.ts#9` (line 47): The simulated rotation snap must match what rotateGroup actually does (same pivot and normalization), otherwise measured distance and snapDelta diverge from the real merge result.  
  Proposed: Same test as for the pivot: rotate-and-merge a group and assert the measured snapDelta lands mate endpoints together.
- **A sync** `src/game/merge-detection.ts#14` (line 85): The simulated snap in measureEdgeAlignment pivots on the moved piece's center (not the group bbox); mergeGroups must snap around the same pivot or snapDelta lands elsewhere (#530).  
  Proposed: Test in merge-detection.test.ts: a flush edge measures distance 0 at several group sizes with a rotated group, and mergeGroups produces the aligned result.
- **A decision** `src/game/merge-detection.ts#15` (line 107): Mate edges run in opposite directions, so moved start is compared to target end and moved end to target start; 'fixing' this to start-start breaks every merge.  
  Proposed: Test that a correctly placed mated pair measures distance 0 and snapDelta 0 in measureEdgeAlignment.

### `src/game/path-bounds.ts`

- **A contract** `src/game/path-bounds.ts#1` (line 3): getPathBounds must always contain the full path geometry, including bezier control points; it may be larger than the curve but never smaller.  
  Proposed: Test in path-bounds.test.ts with curved paths: sampled curve points all lie within the returned bounds.

### `src/game/pile-detection.ts`

- **A decision** `src/game/pile-detection.ts#6` (line 85): Suppression requires non-mate overlaps to outnumber mate overlaps, not just reach the threshold, so placing a piece into a gap in an assembled section still merges.  
  Proposed: Test in pile-detection.test.ts: a single piece dropped into a gap surrounded by 3+ overlapping groups, with more mate groups than non-mate ones, is not suppressed.

### `src/game/puzzle-sizes.ts`

- **A contract** `src/game/puzzle-sizes.ts#3` (line 23): LEGACY_ORDER is the pre-migration storage order for the legacy-integer preference migration and must never be reordered.  
  Proposed: Test in puzzle-sizes.test.ts that legacy integers 0..3 migrate to ids '24','48','96','192'.

### `src/game/reconstruct-groups.ts`

- **A sync** `src/game/reconstruct-groups.ts#1` (line 1): Offsets are relative to the group anchor and use the mate convention edge.start meets the neighbor's mateEdge.end, consistent with how merges (mergeGroups) compute offsets.  
  Proposed: Round-trip test in reconstruct-groups.test.ts: merge pieces via processDrop, then computeMergedOffsets on the same ids must equal the merged group's piece offsets.
- **A contract** `src/game/reconstruct-groups.ts#4` (line 59): All merges are validated before any state is mutated, so a bad merge entry returns false and leaves state untouched.  
  Proposed: Test that a progress with a valid merge followed by an invalid one returns false and leaves state.groups unchanged.
- **A contract** `src/game/reconstruct-groups.ts#5` (line 71): A starting group whose pieces are absorbed by a reconstructed merge is removed whole; partial absorption must not leave a piece in two groups or in none (crafted links must not corrupt pieceToGroup).  
  Proposed: Test with a crafted merge listing part of an auto-group: it is either rejected or every piece ends up in exactly one group.
- **A contract** `src/game/reconstruct-groups.ts#6` (line 78): Wire format for merged-group rotation: 'free' carries degrees 0..359 directly; 'quarter-turn' carries counts 0..3 multiplied by 90.  
  Proposed: Round-trip test: encode then reconstruct in both rotation modes yields the original rotations.
- **A sync** `src/game/reconstruct-groups.ts#7` (line 82): Free rotation values are normalized to [0, 360) in the decoder, mirroring the encoder, which also clamps out-of-range values from a hand-crafted link.  
  Proposed: Test that an out-of-range mr value (e.g. 725, -10) yields a rotation in [0, 360) and that the encoder output decodes unchanged.
- **A contract** `src/game/reconstruct-groups.ts#8` (line 86): Reconstructed groups sit at position (0,0) as a placeholder; the caller must run gatherAndZoomToFit afterward or all groups overlap.  
  Proposed: Test on the share-link/save load path that gatherAndZoomToFit runs after reconstructGroups and groups no longer share a position.
- **A sync** `src/game/reconstruct-groups.ts#9` (line 100): Single-piece rotations (sr) are normalized to [0, 360) in free mode, mirroring the encoder.  
  Proposed: Covered by the same out-of-range test applied to the sr field.

### `src/game/rotate-group.ts`

- **A contract** `src/game/rotate-group.ts#2` (line 5): rotateGroup rotates clockwise for positive degrees, keeps pivotLocal fixed in world space (default bbox center), and mutates and returns the same group.  
  Proposed: Test in rotate-group.test.ts: world position of the pivot is unchanged after rotation by positive and negative deltas, and the returned object is the input.

### `src/game/rotation-pivot.ts`

- **A decision** `src/game/rotation-pivot.ts#1` (line 1): Pivot selection looks at snap distance only and deliberately ignores angular error, since rotating is what fixes it.  
  Proposed: Test that a mate within distance but with large angular error is still picked.
- **A contract** `src/game/rotation-pivot.ts#1` (line 1): The pivot is picked once at drag start and reused; re-picking mid-gesture moves the pivot under the pointer.  
  Proposed: Test in the rotation gesture controller that pickManualRotationPivot is called once per gesture.

### `src/game/snap-proximity-context.ts`

- **A sync** `src/game/snap-proximity-context.ts#2` (line 13): The assists must use the same distance and rotation thresholds as merge detection so they agree on 'close enough'.  
  Proposed: Test that the tolerances passed to buildProximityContext at the call site equal those passed to detectMerges for the same difficulty setting.
- **A contract** `src/game/snap-proximity-context.ts#5` (line 18): A ProximityContext is valid only while the group's composition and mates are unchanged: build at gesture start, discard on end or cancel.  
  Proposed: Test that the gesture controller discards or rebuilds the context after a merge or cancel.
- **A contract** `src/game/snap-proximity-context.ts#9` (line 23): latchedCandidateIndex is written only by selectStickyWinner.  
  Proposed: Make the field readonly in the public type with a mutable internal one, or test that other modules never assign it.
- **A decision** `src/game/snap-proximity-context.ts#11` (line 37): The isFinite check on distance is required: NaN passes the `>` gates, would latch and emit a NaN correction.  
  Proposed: Test that a candidate measuring NaN distance returns null from selectStickyWinner.
- **A decision** `src/game/snap-proximity-context.ts#12` (line 63): With anchorPieceId, candidates are restricted to that moved-group piece; otherwise manual rotation could latch a different mate and slide the anchored piece out of merge range.  
  Proposed: Test that buildProximityContext with anchorPieceId only contains candidates for that piece.

### `src/game/snap-proximity-position.ts`

- **A contract** `src/game/snap-proximity-position.ts#1` (line 1): Positional correction is one-way: it only reduces distance toward a cap equal to tolerancePx at the rotation-tolerance edge and 0 at theta=0, never pushes away.  
  Proposed: Property test in snap-proximity-position.test.ts: applied corrections never increase distance, cap equals tolerancePx at the edge and distance 0 at theta 0.
- **A unit** `src/game/snap-proximity-position.ts#3` (line 11): The returned Point is a world-pixel translation delta applied via moveGroup, not a position.  
  Proposed: Rename to computeSnapProximityTranslation or return a type named WorldDelta.

### `src/game/snap-proximity-rotation.ts`

- **A sync** `src/game/snap-proximity-rotation.ts#1` (line 1): The rotation pivots on the latched candidate piece's center, the same pivot the measurement simulates, so that candidate's distance is invariant under the applied rotation.  
  Proposed: Test that after applying computeSnapProximityRotation, the winner's measured distance is unchanged.
- **A contract** `src/game/snap-proximity-rotation.ts#1` (line 1): Rotation assist is one-way: the allowed angular error is capped by a ramp, moving closer tightens it and moving away never rotates back.  
  Proposed: Test that a sequence of approach-then-retreat positions never increases the group's angular error.
- **A bound** `src/game/snap-proximity-rotation.ts#3` (line 17): ROTATION_COMPLETE_AT_FRACTION must stay in [0, 1).  
  Proposed: Test asserting 0 <= ROTATION_COMPLETE_AT_FRACTION < 1.

### `src/game/worker-traced-tabs.ts`

- **A decision** `src/game/worker-traced-tabs.ts#1` (line 1): worker-traced-tabs must be imported only from the worker entry; a main-thread import moves the trace data into the entry chunk instead of the lazy one.  
  Proposed: Test that scans src for imports of worker-traced-tabs and allows only the worker entry.

### `src/game/z-order.ts`

- **A decision** `src/game/z-order.ts#3` (line 50): Covered groups are raised largest first so the smallest ends up on top; reversing the order hides small pieces under larger ones.  
  Proposed: Test in z-order.test.ts that after a drop covering several nested groups, z-order from bottom to top is by descending size.

## src/renderer

### `src/renderer/appearance.ts`

- **A unit** `src/renderer/appearance.ts#1` (line 1): Rgba components are in [0, 1] with straight (non-premultiplied) alpha, not 0-255 or premultiplied.  
  Proposed: Test that every default and theme appearance color has components within [0, 1]; consider a branded UnitRgba type.

### `src/renderer/types.ts`

- **A sync** `src/renderer/types.ts#2` (line 4): VIEWPORT_TRANSITION_MS is the duration of the completion zoom and spin and every renderer must use the cubic-bezier(.42,0,.58,1) easing with it.  
  Proposed: Export the easing control points from the port and test that each renderer's tween uses them and VIEWPORT_TRANSITION_MS.
- **A contract** `src/renderer/types.ts#3` (line 6): Animation promises settle within VIEWPORT_TRANSITION_MS + SETTLE_GRACE_MS via a timer even if no animation frame runs (hidden tab).  
  Proposed: Fake-timer tests in the renderer animation test: with no tick calls, transitionViewport and animateGroupRotation resolve after the duration plus grace.
- **A unit** `src/renderer/types.ts#4` (line 15): Viewport transform convention is screen = world × scale + offset (offset in screen pixels, applied after scale).  
  Proposed: Test that setViewportTransform with scale and offset maps a known world point to the expected screen point, for example through pieceIdAtPoint.
- **A unit** `src/renderer/types.ts#7` (line 31): The point passed to pieceIdAtPoint is in screen space, not world or group-local coordinates.  
  Proposed: Rename the parameter to screenPoint, or add a ScreenPoint branded type.

### `src/renderer/webgl/animation.ts`

- **A contract** `src/renderer/webgl/animation.ts#1` (line 105): Each transition also settles on a timer and applies its final value, because a hidden tab runs no animation frames and callers await these promises.  
  Proposed: Fake-timer test that a started transition's promise resolves and the final value is applied without any tick() call.
- **A decision** `src/renderer/webgl/animation.ts#3` (line 125): setViewport cancels a running viewport tween; otherwise the tween would override a pinch or wheel until it ends.  
  Proposed: Test that setViewport during a running transitionViewport stops further tick updates from applying tween values.
- **A contract** `src/renderer/webgl/animation.ts#4` (line 131): The group is marked overridden synchronously in animateGroupRotation, before the caller writes the final model transform right after the call.  
  Proposed: Test that immediately after animateGroupRotation returns (before any tick) the group is reported as overridden/rotating.

### `src/renderer/webgl/corner-clip.ts`

- **A bound** `src/renderer/webgl/corner-clip.ts#1` (line 8): CLIP_MAX_EXTENT must be at least the widest stroke extent the shader draws, (1.5 + 0.5 / DPR) / MIN_SCALE at DPR >= 1, in world units.  
  Proposed: Test that CLIP_MAX_EXTENT >= (1.5 + 0.5) / MIN_SCALE using the real MIN_SCALE constant.
- **A sync** `src/renderer/webgl/corner-clip.ts#2` (line 13): The clip record's texel layout ([px,py,invSin,count], [nx,ny,behind,side], then [x,y,along,0] per point) must match what the stroke fragment shader reads.  
  Proposed: Define the texel/component indices as shared constants used by both cornerClip and the shader template, or add a test that decodes a record via the shader's constants.
- **A sync** `src/renderer/webgl/corner-clip.ts#3` (line 55): outsideCorner is the CPU twin of the fragment shader's outsideCorner and must give the same answer for the same record, extent and point.  
  Proposed: Add a parity test that evaluates the shader logic (or a JS transcription generated from the same constants) against outsideCorner on sample records.

### `src/renderer/webgl/draw-list.ts`

- **B** `src/renderer/webgl/draw-list.ts#6` (line 95): Why inner strokes keep caps/ends at convex outer-edge corners (cap interior half and acute band end reach outside the piece) is only in the comment. Extract named predicates such as `endReachesOutsidePiece` and name keepCap's flag.

### `src/renderer/webgl/frame-scheduler.ts`

- **A contract** `src/renderer/webgl/frame-scheduler.ts#1` (line 8): FrameWork.draw must be a no-op when nothing is dirty, because both the rAF path and the after-task path can fire for one change.  
  Proposed: Test that calling draw twice (or draw after tick) with no dirt does no GL work.
- **A decision** `src/renderer/webgl/frame-scheduler.ts#3` (line 12): Input-driven changes draw on the next frame, but drawAfterTask (used from the app's own rAF callback) must draw after the current task, not via a nested rAF that fires a frame late.  
  Proposed: Test with a fake FrameHost that drawAfterTask never calls requestAnimationFrame and draws on the task queue; name the method path accordingly.

### `src/renderer/webgl/geometry-store.ts`

- **A contract** `src/renderer/webgl/geometry-store.ts#4` (line 66): Index arrays hold absolute indices into vertices(), and halo quads occupy the first haloCapacity * 4 vertices, so stroke and fill vertices must start after them.  
  Proposed: Test that the first non-halo vertex index is >= haloCapacity * 4 and that haloIndices use the same base.
- **A unit** `src/renderer/webgl/geometry-store.ts#5` (line 100): Clip records are 4 floats per texel and a clip tail's tag values are texel offsets (not float offsets) into them.  
  Proposed: Name the tag field `recordTexel` and test that a tag round-trips to the right record in clipRecords().data.
- **A sync** `src/renderer/webgl/geometry-store.ts#10` (line 295): Stroke vertices carry their clip tags in the imagePosition slot because stroke fragments never read the image position; the shader must read the tags from that same attribute.  
  Proposed: Name a `clipTag` accessor shared by geometry-store and shader template, and test that written tags are read from A.imagePosition.

### `src/renderer/webgl/gl-context.ts`

- **A decision** `src/renderer/webgl/gl-context.ts#1` (line 32): createGl must not register a webglcontextcreationerror listener, because Chrome's statusMessage carries GPU vendor/device ids and driver name, which the app does not collect without consent.  
  Proposed: Test that createGl and its callers never add a 'webglcontextcreationerror' listener (spy on canvas.addEventListener).

### `src/renderer/webgl/halo-atlas-plan.ts`

- **A bound** `src/renderer/webgl/halo-atlas-plan.ts#2` (line 9): ATLAS_GUTTER must stay large enough that after the last mip level (ATLAS_LEVELS - 1) one gutter texel is still left between neighbors.  
  Proposed: Test that ATLAS_GUTTER >> (ATLAS_LEVELS - 1) >= 1.
- **A sync** `src/renderer/webgl/halo-atlas-plan.ts#3` (line 12): SCRATCH_BYTES_PER_TEXEL (4 + 1 + 1) must equal the bytes per texel of the halo RGBA8 target plus the two R8 silhouette and blur targets that halo-gl allocates.  
  Proposed: Derive it from format constants shared with halo-gl, or test that it matches the allocated target formats.
- **A bound** `src/renderer/webgl/halo-atlas-plan.ts#4` (line 13): MAX_LAYERS caps atlas memory at 64 MiB including mips; puzzles needing more play without halos.  
  Proposed: Test that MAX_LAYERS * ATLAS_LAYER_BYTES <= 64 MiB.
- **A unit** `src/renderer/webgl/halo-atlas-plan.ts#5` (line 40): HaloLayout origin is in world units in the silhouette's frame, and texel (0,0) of the halo image starts there.  
  Proposed: Rename to originWorldX/originWorldY or similar and test haloLayout origin against the silhouette bounds minus margin.
- **A contract** `src/renderer/webgl/halo-atlas-plan.ts#9` (line 124): Shelf.spans are free x intervals [start, end), sorted and disjoint.  
  Proposed: Property test: after random alloc/free sequences every shelf's spans are sorted, non-overlapping and non-adjacent-unmerged.
- **A contract** `src/renderer/webgl/halo-atlas-plan.ts#13` (line 296): In a RepackPlan each move's destination is clear of every other slot's halo at the time of that step, and added slots are clear after the last step.  
  Proposed: Test that replaying planRepack steps on an occupancy grid never overlaps live halos.
- **A bound** `src/renderer/webgl/halo-atlas-plan.ts#14` (line 301): REPACK_ITEM_MAX_WORK is the most grid cells one planning item visits (one layer of a free-space search); callers rely on it to bound overrun of maxWork.  
  Proposed: Test that no single yield from repackSteps exceeds REPACK_ITEM_MAX_WORK.
- **B** `src/renderer/webgl/halo-atlas-plan.ts#18` (line 333): The repack generator's strategy (re-check moves only when target cells are vacated, break cycles by parking in free space, evict as last resort) is not visible from the loop. Split into named phases such as tryMoves, parkToBreakCycle, evictRemaining.

### `src/renderer/webgl/halo-gl.ts`

- **A bound** `src/renderer/webgl/halo-gl.ts#4` (line 41): WORK_PER_CALL must fit one batch of BATCH_FETCHES plus its render passes (PASS_WORK each), or a single batch can never complete within one call.  
  Proposed: Derive WORK_PER_CALL from BATCH_FETCHES and a max pass count, or test WORK_PER_CALL >= BATCH_FETCHES + passes * PASS_WORK.
- **A contract** `src/renderer/webgl/halo-gl.ts#7` (line 83): createHaloPrograms returns null when the context is lost or throws ShaderBuildError, and in both cases deletes every program it created.  
  Proposed: Test with a mock gl that failing the second program deletes the first, in both the null and throw paths.
- **A contract** `src/renderer/webgl/halo-gl.ts#9` (line 218): buildPending expects the transform texture bound on its unit and the vertex buffer current when called.  
  Proposed: Bind both inside buildPending, or test the caller sequence; at least test that buildPending issues the bind calls itself.

### `src/renderer/webgl/halo-recipe.ts`

- **A decision** `src/renderer/webgl/halo-recipe.ts#1` (line 6): HaloStep.sigma is a Gaussian standard deviation in world units equal to the CSS drop-shadow blur length (Chromium measured), not half of it as box-shadow does; color is opaque RGB and alpha the full step opacity.  
  Proposed: Rename to `dropShadowSigma` and keep a test pinning preset sigma values to the CSS drop-shadow lengths.
- **B** `src/renderer/webgl/halo-recipe.ts#3` (line 51): Why haloMargin takes min(support, spread) (variances add under chained blurs; 8-bit storage rounds the tail to zero past 3 combined sigma) is only in the comment. Name the two terms `summedKernelSupport` and `quantizedTailSpread`.

### `src/renderer/webgl/halo-slots.ts`

- **A contract** `src/renderer/webgl/halo-slots.ts#5` (line 48): Slot.reserved is what the packer holds and differs from rect only while a repack is moving the slot; frees must use reserved.  
  Proposed: Test that after a completed repack every slot has rect equal to reserved, and that freeSlot frees reserved.
- **B** `src/renderer/webgl/halo-slots.ts#6` (line 61): Group.want is tri-state (undefined = never requested, null = no halo, Want = wanted). Replace with a discriminated union such as {kind:'unrequested'\|'none'\|'wanted'}.
- **A contract** `src/renderer/webgl/halo-slots.ts#9` (line 92): layoutRevision is bumped whenever any group's slotsOf result changes, so consumers can cache by it.  
  Proposed: Test that each mutation (commit, release, evict, drop, repack move) that alters slotsOf output increments layoutRevision.
- **A contract** `src/renderer/webgl/halo-slots.ts#12` (line 171): slotsOf returns slots oldest first (retiring before current), which is the draw order; quad() null tells which do not draw.  
  Proposed: Test slotsOf ordering after a rebuild with a retiring slot present.
- **A contract** `src/renderer/webgl/halo-slots.ts#16` (line 286): commit must be called only once the build's pixels are in its region, since it makes the slot visible and frees retiring slots.  
  Proposed: Test in halo-gl that commit is invoked after the copy step, never before; or have commit take a completion token returned by the copy.
- **A decision** `src/renderer/webgl/halo-slots.ts#18` (line 349): While a repack plan is in progress, no new slot is allocated: the plan covers exactly the slots that existed when it started, so a new group waits in needSlots.  
  Proposed: Test that a group requested during planning gets no slot until the plan is adopted.

### `src/renderer/webgl/inner-tails.ts`

- **A bound** `src/renderer/webgl/inner-tails.ts#3` (line 27): TIP_MIN_COS (89 degrees) is chosen so square corners, which measure up to about half a degree acute, are not treated as sharp and overhang at most 0.026 units.  
  Proposed: Name it SHARP_CORNER_MAX_DEGREES and test sharpCorner returns null for a 89.5 degree corner and non-null for 88.
- **B** `src/renderer/webgl/inner-tails.ts#6` (line 54): HalfPlane's sign and axis conventions (keeps (x-p)·h >= 0, k runs along the boundary) are not in the field names. Rename px/py/hx/hy/kx/ky to origin, keepNormal and along.
- **B** `src/renderer/webgl/inner-tails.ts#8` (line 87): regionsBeyond builds the outside-of-piece regions from the neighbor's own path (strip per segment, wedge at inward turns, skip backward segments); the geometric reasoning is not visible. Split into stripFor(segment) and wedgeAt(vertex) with names stating that.
- **A unit** `src/renderer/webgl/inner-tails.ts#9` (line 137): sharpCorner's [fx, fy] must be a unit vector (cosFirst divides only by the neighbor segment's length).  
  Proposed: Normalize inside sharpCorner or test that scaling the input vector does not change the result.
- **B** `src/renderer/webgl/inner-tails.ts#9` (line 137): The sharpness definition (chords or first segments meet under 89 degrees; band leaves piece only within extent / sin theta) is only in the comment. Extract `chordsMeetSharply` and `firstSegmentsMeetSharply` and name the reach formula.
- **B** `src/renderer/webgl/inner-tails.ts#10` (line 150): `behind` is true when every direction leaving the corner points ahead of the neighbor's first segment, which is not clear from ahead(). Rename ahead to pointsAlongNeighbor and behind to cornerWedgeOutsideSegment.
- **B** `src/renderer/webgl/inner-tails.ts#11` (line 208): crossing places clip points where the boundary meets the centerline/offset line so they stay on it at every extent, while which lines it crosses is decided at the reference extent. Split into crossingOnLine and crossingOnBoundary with those names.
- **B** `src/renderer/webgl/inner-tails.ts#13` (line 278): tailLength's stopping rule (ends before the first segment wholly inside the piece that leaves the corner neighborhood, ignoring tiny reversals at the corner) is implicit in the loop. Extract the rule into a named predicate.
- **A contract** `src/renderer/webgl/inner-tails.ts#14` (line 349): fragmentTails for a clipped end uses the reach computed at the largest extent (CLIP_MAX_EXTENT), keeping the band whole there; the fragment shader cuts it at the drawn extent.  
  Proposed: Test that callers compute clip reach with CLIP_MAX_EXTENT, and that a tail built at max extent covers the one cut at a smaller extent.

### `src/renderer/webgl/path-flatten.ts`

- **A contract** `src/renderer/webgl/path-flatten.ts#2` (line 104): Cubics are flattened in a canonical direction so a mate edge traversed in reverse yields bit-identical vertices; neighboring fills stay watertight.  
  Proposed: Test that flattening a cubic and its reverse give identical point sets reversed, bit for bit.

### `src/renderer/webgl/photo-loader.ts`

- **A decision** `src/renderer/webgl/photo-loader.ts#1` (line 14): Every image request, prefetches included, uses crossOrigin 'anonymous' (needed for CORS-clean texture upload); a prefetch in another mode would miss the cache.  
  Proposed: Use one shared constant for the crossOrigin value in load and prefetch and test both set it.
- **A contract** `src/renderer/webgl/photo-loader.ts#2` (line 31): load must be called once per new game, and a blank puzzle (url null) never settles its promise, so callers must not await it.  
  Proposed: Test that load(null) leaves settle unresolved and that callers guard on a null url.

### `src/renderer/webgl/photo-mapping.ts`

- **A sync** `src/renderer/webgl/photo-mapping.ts#1` (line 3): sliceUv must match the mapping of an SVG <image preserveAspectRatio="xMidYMid slice"> of imageSize at imageOffset showing a photo of photoSize.  
  Proposed: Test sliceUv against an independently computed slice mapping for wide and tall photos.
- **A decision** `src/renderer/webgl/photo-mapping.ts#2` (line 15): textureSizeFor pins the long side to maxTextureSize exactly, because flooring width * factor can land 1 px short.  
  Proposed: Test that e.g. 4001x3000 at max 4096 gives a long side of exactly 4096.

### `src/renderer/webgl/piece-mesh.ts`

- **A unit** `src/renderer/webgl/piece-mesh.ts#1` (line 16): fillVertices are piece-local xy pairs, not image-frame (weldSeams converts).  
  Proposed: Rename to fillVerticesLocal and have weldSeams take it by that name.
- **A contract** `src/renderer/webgl/piece-mesh.ts#3` (line 20): edgeOutlines of one loop are contiguous and in boundary order; corner and neighbor logic relies on it.  
  Proposed: Test that buildPieceMesh yields contiguous outlines per loop with each outline's end meeting the next one's start.
- **A decision** `src/renderer/webgl/piece-mesh.ts#4` (line 76): Only strokes are simplified; fills keep every flattened point so mate seams stay bit-identical.  
  Proposed: Test that mate pieces' fill points agree exactly and that fills ignore STROKE_SIMPLIFY_FRACTION.
- **A unit** `src/renderer/webgl/piece-mesh.ts#5` (line 78): FLATTEN_TOLERANCE is in world units: half a CSS pixel at the maximum zoom of 5.  
  Proposed: Derive it as 0.5 / MAX_ZOOM from the zoom source of truth.
- **A bound** `src/renderer/webgl/piece-mesh.ts#6` (line 80): SPIKY_MIN_POINTS, MAX_COMPACTNESS (perimeter^2 / 4*pi*area) and MAX_FILL_POINTS exist because earcut turns quadratic or worse on comb-shaped and dense outlines (#759); they prevent a hang.  
  Proposed: Test that a comb-shaped and a very dense crafted outline omit the fill (fillOmitted) quickly.
- **A decision** `src/renderer/webgl/piece-mesh.ts#7` (line 84): loopInside decides on a vertex clear of outer's boundary, since sibling regions often touch and an inner vertex can lie on the boundary.  
  Proposed: Test loopInside with an inner loop whose first vertices lie on the outer boundary.
- **B** `src/renderer/webgl/piece-mesh.ts#8` (line 210): interiorSide sign convention (ccw loop has interior on the left; a hole's piece interior is outside its loop) is not stated by the expression. Name the pieces `interiorOnLeft` and `isHole` and derive interiorSide through a helper.
- **B** `src/renderer/webgl/piece-mesh.ts#9` (line 311): endCorner's chord-length rule (directions are chords a stroke width long, so short hooks don't decide) is invisible in the call chordDirection. Name the chord length constant and the function chordOneStrokeWidth.

### `src/renderer/webgl/pixel-ratio.ts`

- **A workaround** `src/renderer/webgl/pixel-ratio.ts#1` (line 1): A ResizeObserver misses a move to a display with another pixel ratio, and a resolution media query matches one ratio only, so it must be re-armed for the new ratio after each change.  
  Proposed: Test with a fake matchMedia that two consecutive DPR changes both call onChange.

### `src/renderer/webgl/render-plan.ts`

- **A decision** `src/renderer/webgl/render-plan.ts#1` (line 8): Piece ids restart at 0 each game, so game identity must use the pieces array, count and first piece's edges, not ids.  
  Proposed: Test that a new game with identical ids and a replaced pieces array in place is detected as a new identity.
- **A sync** `src/renderer/webgl/render-plan.ts#2` (line 70): haloKey must include everything in the appearance that a halo's pixels depend on.  
  Proposed: Test that each appearance field that changes haloSteps or silhouetteStroke output changes the key, and that unrelated fields do not.

### `src/renderer/webgl/scene.ts`

- **A bound** `src/renderer/webgl/scene.ts#2` (line 19): HOME_ALIGN_EPSILON (1e-3 world units): a piece further than this from its home position relative to the group's first piece keeps its own transform; closer ones share the group transform.  
  Proposed: Test that pieces displaced just under and over the epsilon share or split transforms, and name the unit in the constant.
- **A unit** `src/renderer/webgl/scene.ts#3` (line 31): RotationOverride.anchor is a world position pinned when the override was set, while pivot is in group-local coordinates.  
  Proposed: Rename to pivotLocal and anchorWorld.
- **A decision** `src/renderer/webgl/scene.ts#5` (line 237): Vertices are in the image frame so pieces of one group share one transform; identical values on both sides of a seam keep it free of float32 cracks (#771).  
  Proposed: Test that two adjacent pieces of a group get the same transform values for the seam, bit for bit.

### `src/renderer/webgl/seam-weld.ts`

- **A bound** `src/renderer/webgl/seam-weld.ts#1` (line 4): SEAM_WELD_TOLERANCE (world units) is one 0.01 path quantum plus slack, the amount stored mate geometry can disagree by.  
  Proposed: Derive it from the path quantum constant and test tolerance >= quantum.
- **A bound** `src/renderer/webgl/seam-weld.ts#2` (line 7): CELL_RANGE gives +-16384 world units per half axis, which must exceed share links' 8192-unit image cap.  
  Proposed: Test (CELL_RANGE - 1) * CELL > the share-link image cap, imported from its source.
- **A bound** `src/renderer/webgl/seam-weld.ts#3` (line 8): MAX_CHAIN_WALK caps the walk of one grid cell's chain (real puzzles walk about 25) so crafted geometry crowding one cell stays linear.  
  Proposed: Test that weldSeams on many coincident crafted points finishes in bounded time.
- **A contract** `src/renderer/webgl/seam-weld.ts#4` (line 15): weldSeams snaps each fill vertex to the float32 value another piece already gave the same point, so both sides of a seam send bit-identical vertices (#771); pieces without fill vertices are absent from the result.  
  Proposed: Test that mate pieces' welded positions are bit-identical and that empty meshes are absent.
- **A decision** `src/renderer/webgl/seam-weld.ts#5` (line 75): Vertices are registered in the grid even when snapped, because points closer than the tolerance exist and the mate must find this vertex's own point, not a neighbor that resolved differently.  
  Proposed: Test a cluster of three points within tolerance of each other welding consistently from both orders.

### `src/renderer/webgl/shaders.ts`

- **A unit** `src/renderer/webgl/shaders.ts#1` (line 20): Attribute offsets are in floats from the start of an interleaved vertex, not bytes.  
  Proposed: Rename to offsetFloats and test the byte conversion used in vertexAttribPointer.
- **A sync** `src/renderer/webgl/shaders.ts#2` (line 23): Halo quads (kind 2) reuse the vertex layout: position is an image-frame corner, slot the reference piece's slot, imagePosition the atlas UV, normal.x the atlas layer, side 0; writeHalo and the shader must agree.  
  Proposed: Test that writeHalo output decodes through the shader's attribute offsets as documented.
- **A workaround** `src/renderer/webgl/shaders.ts#3` (line 63): RGBA32F is not filterable in core WebGL2: the transform texture needs NEAREST filters and no mipmaps or it is incomplete and texelFetch reads zeros.  
  Proposed: Test with a mock gl that the transform texture is set to NEAREST and never mipmapped.
- **A workaround** `src/renderer/webgl/shaders.ts#5` (line 91): Shaders must not use `flat` varyings: Safari 17's ANGLE Metal reads past the index buffer for them (WebKit bug 289524).  
  Proposed: Test that MAIN_VS and the fragment shaders contain no `flat` qualifier.
- **A sync** `src/renderer/webgl/shaders.ts#7` (line 415): BLUR_Y_FS output is tinted and must be blended under the halo so far with destination-over blending set by halo-gl.  
  Proposed: Test with a mock gl that the vertical blur pass sets the destination-over blend function.

### `src/renderer/webgl/stroke-mesh.ts`

- **A contract** `src/renderer/webgl/stroke-mesh.ts#3` (line 30): Stroke normals are longer than unit length at mitred joints (1/cos(turn/2)), so the vertex shader must use them as given and never normalize them.  
  Proposed: Add a test that pairs the mesh's mitre normal lengths with a check that the stroke vertex shader source contains no normalize() on the normal attribute.
- **A decision** `src/renderer/webgl/stroke-mesh.ts#11` (line 54): neighborClipPath is the simplified stroke path, not the raw neighbor path; corner records are built from it so dense flattened outlines stay within the corner-record point cap.  
  Proposed: Test that a dense flattened neighbor edge produces a corner record within the point cap, which fails if neighborPath is passed instead.
- **A unit** `src/renderer/webgl/stroke-mesh.ts#16` (line 214): interiorSide 1 means the piece interior is on the left normal (-dy, dx) of the direction of travel; -1 means the right normal. Callers and neighborInteriorSide share this convention.  
  Proposed: Give the type a named constant pair (INTERIOR_LEFT = 1, INTERIOR_RIGHT = -1) and add a stroke-mesh test with an L-shaped polyline checking which side the interior fan lands on.
- **B** `src/renderer/webgl/stroke-mesh.ts#17` (line 279): The atan2 start angle and turnSign/side arithmetic encode which normal is outer for a left vs right turn; extract a named helper (outerNormalAngle(turnSign, d0)) so the sign convention is explicit.
- **B** `src/renderer/webgl/stroke-mesh.ts#18` (line 300): The cap's two half-fans (exterior side +1 at tip - quarter, interior side -1 at tip) and the tangent-relative interiorSide are not obvious; name the two fans (exteriorHalf, interiorHalf).

### `src/renderer/webgl/webgl-renderer.ts`

- **A contract** `src/renderer/webgl/webgl-renderer.ts#5` (line 81): onHalosUnavailable('halo-shader') fires at most once per renderer and 'halo-atlas' at most once per game, so the app does not show repeated degradation notices.  
  Proposed: Test in webgl-renderer.test.ts that repeated draws and rebuilds after failure call onHalosUnavailable once per kind.
- **A contract** `src/renderer/webgl/webgl-renderer.ts#6` (line 82): onFillsOmitted fires once per installed game that draws pieces without a fill, not per frame or per piece.  
  Proposed: Test that installing a game with skipped fills calls onFillsOmitted exactly once.
- **B** `src/renderer/webgl/webgl-renderer.ts#9` (line 233): The `true` (inFrame) argument to markDirty/sync depends on the caller already being inside rAF; rename the parameter or option (e.g. callerIsInsideFrame) so a reader sees why no extra frame is scheduled.
- **A bound** `src/renderer/webgl/webgl-renderer.ts#10` (line 331): GeometryStore halo capacity is 2 * pieces + 16 because merges keep earlier halos until new ones are built, so slots can briefly outnumber groups; lowering it overflows halo slots.  
  Proposed: Name the capacity (haloSlotCapacity(pieceCount)) and test a merge-heavy sequence that never exceeds it.
- **A workaround** `src/renderer/webgl/webgl-renderer.ts#12` (line 434): Resizing the canvas clears it, so the renderer must draw immediately after a resize instead of waiting for the next dirty frame, or a blank frame is presented.  
  Proposed: Test that resize triggers a draw in the same call (draw count after resize), with the reason in the test name.
- **A workaround** `src/renderer/webgl/webgl-renderer.ts#17` (line 629): Halo vertex data is written via a staging buffer plus copyBufferSubData, not bufferSubData into the in-use vertex buffer, because direct CPU writes stall or copy the whole buffer on ANGLE/Metal (iPad, #753).  
  Proposed: Test with a mock GL that halo writes never call bufferSubData on the vertex buffer; name the helper writeHaloQuadsViaGpuCopy.
- **A contract** `src/renderer/webgl/webgl-renderer.ts#19` (line 711): Halo slot release must run after all halo requests are issued, so an absorbed group's halo goes to a survivor whose wanted state is already post-merge.  
  Proposed: Test a merge where the absorbed group's slot is released only after requests; reorder breaks it.
- **A decision** `src/renderer/webgl/webgl-renderer.ts#20` (line 836): Install throws on non-finite piece bounds or image offset, so a bad share link rolls back at load rather than breaking halo planning on every later frame.  
  Proposed: Test that installing a game with a NaN bound throws.

## src/app

### `src/app/boot-sequence.ts`

- **A contract** `src/app/boot-sequence.ts#6` (line 40): onResumed must run after session.install, because install's onInstalled hook clears the cached analytics and would wipe what onResumed sets.  
  Proposed: Test in boot-sequence.test.ts that onResumed is called after session.install for a saved game.
- **A decision** `src/app/boot-sequence.ts#9` (line 60): With an unreadable save, boot must not start a fresh puzzle until the recovery dialog is dismissed (the fresh puzzle would overwrite the save), and the loading overlay must be hidden first so the modal is visible.  
  Proposed: Test that start is not called until onDismiss fires, and that hideLoadingOverlay is called before the dialog is created.
- **A sync** `src/app/boot-sequence.ts#10` (line 74): The first-load start must pass every remembered preference the New Game dialog path passes, or the save and its share links will not match what the player last chose.  
  Proposed: Test that the start options at boot contain a value for each preference field the dialog start path sets (derive the field list from StartNewGameOptions or the preference loaders).
- **A decision** `src/app/boot-sequence.ts#12` (line 103): The boot fallback start keeps size, image source, category, vibrancy and rotation but passes no per-style configs and forces Classic, because a saved config the build cannot generate may be what failed.  
  Proposed: Test that startFallback's options include bootFallback: true and no cutStyle or composable/fractal/wavy config fields.
- **A decision** `src/app/boot-sequence.ts#13` (line 110): The boot fallback gate must use session.hasGame(), not current() !== undefined, because install makes the state current before rendering and wiring interaction, so a throw would report success over a blank canvas.  
  Proposed: Test that when install throws after setting current, the fallback start still runs; with a fully installed game it does not.

### `src/app/bootstrap.ts`

- **A contract** `src/app/bootstrap.ts#1` (line 1): Statement order in bootstrap is a contract: installGlobalHandlers first, installGeometryTokenInvalidation before boot, and the hashchange listener after boot is kicked off.  
  Proposed: bootstrap.test.ts asserts the call order of those steps with mocks (installGlobalHandlers, then installGeometryTokenInvalidation, then boot, then hashchange registration).
- **A contract** `src/app/bootstrap.ts#3` (line 53): installGeometryTokenInvalidation must be called before boot starts, because a storage event reaches only a document already listening and is never replayed.  
  Proposed: Test that the storage listener is registered before runBootSequence is invoked.
- **A contract** `src/app/bootstrap.ts#4` (line 55): Every session install must clear the cached current-game analytics (currentGameAnalytics, resumed flag, start time), so a throw between install and reassignment cannot attribute the previous puzzle's payload to the new game.  
  Proposed: Test that after a second install, buildPuzzleCompletedData receives no cached payload from the first game.
- **A decision** `src/app/bootstrap.ts#5` (line 59): The renderer's piece count comes from the installedPieceCount variable, not session.current(), because the renderer can report context loss before session exists.  
  Proposed: Test that a renderer context loss reported during startRenderer (before session creation) does not throw.
- **A decision** `src/app/bootstrap.ts#6` (line 62): When the renderer fails to start, initPwaUpdates must still run so a later build that fixes the failure can be delivered by the service worker.  
  Proposed: Test that bootstrap calls initPwaUpdates when startRenderer returns nothing.
- **A decision** `src/app/bootstrap.ts#13` (line 137): createOnInstalled must stay a function taking rotationUi.syncVisibility as an argument evaluated at the createGameSession call site, not be inlined into the deps literal, so reordering createGameSession before createRotationUi is a compile error rather than a boot-time TDZ crash.  
  Proposed: bootstrap.test.ts asserts createRotationUi is invoked before createGameSession; a type-level check is not available.
- **A contract** `src/app/bootstrap.ts#15` (line 148): The completion overlay of the previous game must be removed on install, because the presenter's show is a no-op while one is already up and the new game would show a stale overlay.  
  Proposed: Test that installing a second completed game shows its own completion overlay after the first was showing.
- **A decision** `src/app/bootstrap.ts#18` (line 173): The deferred completion callback must compare session.current() === state before showing the overlay, so a stale celebration (new game, restored save, second puzzle solved during the zoom) never shows the wrong share link.  
  Proposed: Test that celebrateCompletion does not show the overlay if the session's current state changed before the zoom callback fires.
- **A contract** `src/app/bootstrap.ts#21` (line 213): fitView must render again after gatherAndZoomToFit, because session.install already rendered at pre-gather positions and the repositioning would not reach the screen.  
  Proposed: Test that fitView calls renderer.renderState after gatherAndZoomToFit.
- **A decision** `src/app/bootstrap.ts#22` (line 241): hasCurrentGame must use session.hasGame(), not current() !== undefined, since current() can be set over a blank canvas and Cancel's "return to your current puzzle" needs an interactive game.  
  Proposed: Test the new-game dialog's hasCurrentGame returns false when install failed after setting current.
- **A decision** `src/app/bootstrap.ts#24` (line 254): Dev-console starts must be reported with source 'dev', while the dev-build new-game dialog stays 'fresh', so dev cut-parameter games do not inflate field-incident counts and genuine mismatches are not suppressed.  
  Proposed: Test that the dev hook's start passes 'dev' to startNewGame and the dialog's start passes the default.
- **A decision** `src/app/bootstrap.ts#25` (line 255): __reproPuzzle's replay must load with source 'repro', never a real `#p=` link source, so a developer re-running a known-bad puzzle is not counted as a field incident.  
  Proposed: Test that the dev hook's loadShared passes 'repro' to loadSharedPuzzle.
- **A contract** `src/app/bootstrap.ts#28` (line 312): The hashchange listener is registered after boot is kicked off, and the loader must change the hash only via history.replaceState (which does not fire hashchange), or loading a link would re-trigger itself.  
  Proposed: Test that tryLoad does not dispatch hashchange (uses replaceState) and that the listener is registered after boot starts.

### `src/app/bundled-image.ts`

- **A contract** `src/app/bundled-image.ts#1` (line 1): public/puzzle-image.jpg must stay deployed untouched, because old saves and share links reference it with 800x600 geometry.  
  Proposed: Test that public/puzzle-image.jpg exists and has 800x600 dimensions.

### `src/app/dev-hooks.ts`

- **A contract** `src/app/dev-hooks.ts#1` (line 1): The dev-console hooks __solvePuzzle, __startVennPuzzle, __newComposableGame and __reproPuzzle are used from the browser console, so their names, signatures and return values must not change.  
  Proposed: Test that installDevHooks defines those four window properties as functions with the expected arities and return types.
- **A contract** `src/app/dev-hooks.ts#8` (line 145): __reproPuzzle resolves true once on screen or on cancel (nothing installed), false on failure, and leaves the address bar alone so a `#p=` link stays reloadable; params must pass through the share codec's validation and clamps.  
  Proposed: Test in dev-hooks.test.ts: resolves true on success and cancel, false on invalid params, window.location.hash unchanged, and out-of-range params clamped like a share link.
- **A contract** `src/app/dev-hooks.ts#12` (line 163): The previous save must stay untouched until loadShared's own persistNewPuzzle replaces it, so a canceled or failing replay keeps it; no eager clear.  
  Proposed: Test that a failing and a canceled __reproPuzzle replay leave the stored save unchanged.

### `src/app/game-session.ts`

- **A decision** `src/app/game-session.ts#1` (line 1): session.current() must return the live installed GameState object, not a copy or frozen clone, because callers (merge result, viewport fit, dev hooks, interaction layer) mutate it in place.  
  Proposed: Test that session.current() === the state passed to install and that a mutation through it is visible on the next call.
- **B** `src/app/game-session.ts#4` (line 14): hasGame() means rendered and interactive, which is stricter than current() !== undefined, but the name suggests the opposite; rename it (e.g. isInteractive) and rename the fallback gate dependency to match.
- **A contract** `src/app/game-session.ts#5` (line 16): uninstall must tear down interaction and drop the reference so current() is undefined and hasGame() is false, leaving no half-applied puzzle after a share load that throws post-install.  
  Proposed: Test that after install then uninstall, current() is undefined, hasGame() is false and teardown ran.
- **A decision** `src/app/game-session.ts#10` (line 35): applyTransform must push the viewport transform without persisting it, because auto-pan calls it every frame of an edge drag and must not restart the debounced save.  
  Proposed: Rename the dep to applyTransformWithoutSaving; test that auto-pan frames do not call save/onViewportChanged.
- **A contract** `src/app/game-session.ts#11` (line 72): In install, cancelPendingSave must run after selectionManager.clearAll, because clearAll arms an autosave of the outgoing state that must be dropped before the new puzzle takes the save slot.  
  Proposed: Test that installing a new game while a selection exists writes no save for the outgoing state.
- **A contract** `src/app/game-session.ts#13` (line 87): The teardown assignment from setupInteraction must be the last statement of install and unconditional, since hasGame() reads it as 'rendered and interactive' for the boot fallback.  
  Proposed: Test that if onInstalled or setupInteraction throws, hasGame() is false and current() does not report a finished game; after a successful install hasGame() is true.

### `src/app/global-handlers.ts`

- **A contract** `src/app/global-handlers.ts#1` (line 1): installGlobalHandlers must initialize analytics, then error tracking, then the service-worker error bridge, so every reporting channel is up before anything that can throw.  
  Proposed: Test that mocks the three inits and asserts call order.
- **A decision** `src/app/global-handlers.ts#2` (line 6): The contextmenu suppression is delegated from #app and checks isOnPuzzleTable, so modals' context menus (long-press copy of share links and repro params) still reach the browser.  
  Proposed: Test that a contextmenu event on a modal element is not defaultPrevented, and on the puzzle table it is.
- **A workaround** `src/app/global-handlers.ts#3` (line 12): iOS shows its text-selection loupe on tap-then-hold despite user-select: none, and only a cancelled touchstart (non-passive) stops it; it is limited to the puzzle table because cancelling touchstart also suppresses click.  
  Proposed: Name the handler (e.g. preventIosLoupeOnTable); test that touchstart on the table is defaultPrevented with passive: false and on a button is not.
- **A bound** `src/app/global-handlers.ts#6` (line 25): The Resource Timing buffer must be larger than the 250-entry default, or the traced-chunk entry can be evicted on long PWA sessions and cacheState degrades to unknown.  
  Proposed: Extract RESOURCE_TIMING_BUFFER_SIZE = 500 and test that installGlobalHandlers calls setResourceTimingBufferSize with a value above 250.

### `src/app/install-toolbar.ts`

- **A contract** `src/app/install-toolbar.ts#1` (line 1): Toolbar controls are appended in visual order (left-hand tools, then the right-hand column top to bottom), because Tab order follows DOM append order.  
  Proposed: Test in install-toolbar.test.ts that the toolbar's focusable elements, in DOM order, match the expected sequence of controls.
- **A decision** `src/app/install-toolbar.ts#6` (line 52): The New Game button's isCompleted/getGroupCount/getPieceCount reads must tolerate session.current() being undefined (zero counts, no confirm), so the dialog stays reachable when boot left no game.  
  Proposed: Test in install-toolbar.test.ts that clicking New Game with session.current() returning undefined opens the dialog without throwing or confirming.

### `src/app/load-shared-puzzle.ts`

- **A contract** `src/app/load-shared-puzzle.ts#1` (line 1): Nothing in loadSharedPuzzle may add, remove or reorder a call reaching createNewGameAsync, because a share link or __reproPuzzle replay reproduces the puzzle by re-running the seeded PRNG sequence from the seed alone.  
  Proposed: Test that loading a fixed share payload yields a pinned puzzle digest (piece geometry hash) via loadSharedPuzzle.
- **A contract** `src/app/load-shared-puzzle.ts#4` (line 24): replacedGameAnalytics must be read before session.install, which replaces the game it describes, and must be given the saved game for a link opened on a fresh page load.  
  Proposed: Test in load-shared-puzzle.test.ts that replacedGameAnalytics is invoked before session.install and receives savedState.
- **A contract** `src/app/load-shared-puzzle.ts#6` (line 28): Any binding of loadSharedPuzzle that is not a real recipient (the __reproPuzzle replay) must pass source 'repro'; the default 'shared' pollutes piece-count-mismatch and generation-canceled analytics.  
  Proposed: Test at the composition root that the __reproPuzzle binding calls loadSharedPuzzle with 'repro' and the share-link binding uses 'shared'.
- **A contract** `src/app/load-shared-puzzle.ts#7` (line 43): Legacy share links carrying the synthesized white data-URL PNG, and links with i === 'blank', must both load as no image (imageUrl null).  
  Proposed: Test in load-shared-puzzle.test.ts that payloads with i 'blank' and i as a data URL both call createNewGameAsync with a null imageUrl.
- **A contract** `src/app/load-shared-puzzle.ts#10` (line 86): Install, fit and persist form one unit: a throw before the save is persisted must uninstall the session, otherwise the boot fallback reads the rendered-but-unsaved puzzle as finished and refuses to replace it.  
  Proposed: Test that when fitView or persistNewPuzzle throws, session.uninstall is called and the error is rethrown.

### `src/app/new-game-flow.ts`

- **A decision** `src/app/new-game-flow.ts#3` (line 171): saveImageSourcePreference must keep being written on every dialog start although no UI reads it, because first-run detection depends on the key existing and analytics classifies by it.  
  Proposed: Test in new-game-flow.test.ts that starting a game from the dialog leaves the image-source preference key set in storage ('blank' or 'random').
- **A decision** `src/app/new-game-flow.ts#4` (line 178): The dialog must not clear the current save before starting; deps.start persists the new puzzle only after generation succeeds, so a cancel or throw leaves the previous save intact.  
  Proposed: Test that a canceled or failing deps.start from the dialog leaves the previously saved state in storage.

### `src/app/new-game-payload.ts`

- **A decision** `src/app/new-game-payload.ts#1` (line 37): The new-game payload must classify image source with resolveNewGameImageSource (which honors the 'first-run' sentinel), not classifyImageSource, which cannot tell first-run from blank/bundled URLs.  
  Proposed: Test in new-game-payload.test.ts that a first-run imageSource yields 'first-run' in the payload while the shared-game payload classifies by URL.
- **A sync** `src/app/new-game-payload.ts#4` (line 84): The shared-game orientation test (rows > cols is portrait, squares landscape) must match orientGridSize's normalization and the generation-canceled event in load-shared-puzzle.ts, which repeats the same test.  
  Proposed: Add orientationOfGrid(grid) to orientation.ts and use it in both new-game-payload.ts and load-shared-puzzle.ts instead of inline rows/cols comparisons.

### `src/app/orientation.ts`

- **A contract** `src/app/orientation.ts#2` (line 3): orientationForViewport returns landscape for a square or 0x0 viewport; changing the comparison to >= would change which grid orientation replays of saves and share links reproduce.  
  Proposed: Test in orientation.test.ts that square and 0x0 viewports are 'landscape'.

### `src/app/piece-count-mismatch-payload.ts`

- **A decision** `src/app/piece-count-mismatch-payload.ts#5` (line 21): STYLE_CONFIG_READERS must have a null prototype: otherwise a lookup of 'constructor' returns Object, Object(repro) returns repro, and styleConfig would serialize the whole repro including imageUrl, which this event must never carry.  
  Proposed: Test in piece-count-mismatch-payload.test.ts that a state whose cut style resolves to 'constructor' or '__proto__' yields no styleConfig and no imageUrl in the payload.
- **A decision** `src/app/piece-count-mismatch-payload.ts#6` (line 23): styleConfig must be selected by the resolved cutStyle, not by whichever config block is present, so a stray foreign block in a crafted link or edited save is not attributed to the wrong style.  
  Proposed: Test that a repro state with cutStyle 'classic' plus a stray wavyConfig produces no styleConfig, and that cutStyle 'wavy' reports the wavy block.
- **A decision** `src/app/piece-count-mismatch-payload.ts#10` (line 42): The reported seed is normalized with >>> 0 so a crafted out-of-range or fractional seed cannot lose its row in Umami's DECIMAL(19,4) column or round into a false-replayable seed.  
  Proposed: Test that seeds -1, 2**32 + 5 and 1.5 are reported as their uint32 normalization and that a normal seed is unchanged.
- **A bound** `src/app/piece-count-mismatch-payload.ts#11` (line 52): A styleConfig that stringifies longer than the Umami string limit, or whose stringify throws (circular, BigInt), is omitted with styleConfigOmitted rather than truncated or thrown, since the builder runs after install inside the load flow.  
  Proposed: Test with an oversized composable config and a circular config: both give styleConfigOmitted true, no styleConfig, and no throw.

### `src/app/resolve-image.ts`

- **A contract** `src/app/resolve-image.ts#1` (line 72): A fetch aborted by a canceled start must throw GenerationCanceledError and not be tracked as image-fetch-failed, so startNewGame tears down the overlay.  
  Proposed: Test in resolve-image.test.ts that aborting during the Unsplash fetch rejects with GenerationCanceledError and emits no image-fetch-failed event.

### `src/app/rotation-ui.ts`

- **A workaround** `src/app/rotation-ui.ts#3` (line 74): Selection visuals must be re-applied after every renderer.renderState, because renderState may recreate group elements and drop their selected styling.  
  Proposed: Add one helper (renderStateKeepingSelection) used by rotation-ui, merge-result and the frame coalescer instead of repeating the loop; test it re-marks selected groups after renderState.
- **A contract** `src/app/rotation-ui.ts#4` (line 87): The manual rotation pivot is latched once in onRotateStart, cleared at drag end, never re-picked mid-gesture, and carries its group id so it cannot apply to another group.  
  Proposed: Test in rotation-ui.test.ts that successive rotate ticks within one drag use the same pivot even when mates change, and that it is cleared on commit.
- **A workaround** `src/app/rotation-ui.ts#5` (line 93): Selection visuals must be re-applied after renderState in the frame-coalesced render too, since renderState may recreate elements.  
  Proposed: Use the same shared renderStateKeepingSelection helper here; test that a coalesced render re-marks selected groups.
- **A decision** `src/app/rotation-ui.ts#6` (line 106): Snap-position assist starts only when a mate is within snap distance, anchored to the same piece as the pivot; with no mate in range it stays off and the pivot is the tab-inclusive bounds center, otherwise a far mate could latch mid-drag and translate a pure rotation.  
  Proposed: Tests in rotation-ui.test.ts that snapPosition.start is not called when pickManualRotationPivot returns null, and that with a mate the pivot piece equals the assist piece.

### `src/app/run-with-error-report.ts`

- **A contract** `src/app/run-with-error-report.ts#3` (line 21): A dialog-path new-game-failed event must reach Umami with no phase key at all (absence marks the dialog path), so the payload is built conditionally instead of passing phase: undefined.  
  Proposed: Test in run-with-error-report.test.ts that tracking a failure without phase calls track with an object where 'phase' in data is false.

### `src/app/save-coordinator.ts`

- **A workaround** `src/app/save-coordinator.ts#8` (line 55): Both pagehide and visibilitychange-to-hidden must flush the debounced save, because pagehide is not guaranteed to fire on mobile app-switch or background-kill.  
  Proposed: Test in save-coordinator.test.ts that dispatching visibilitychange with visibilityState 'hidden' flushes a pending save, and so does pagehide.

### `src/app/share-link-loader.ts`

- **A contract** `src/app/share-link-loader.ts#1` (line 1): At most one service-worker rescue per undecodable link body, guarded by a sessionStorage entry, so a link the update still cannot decode falls through to the invalid-link toast instead of reload-looping.  
  Proposed: Test in share-link-loader.test.ts that a second tryLoad of the same undecodable hash after a recorded attempt does not call attemptRescue and shows the invalid-link toast.
- **A contract** `src/app/share-link-loader.ts#7` (line 28): After a rescue update is applied, isRescueReloadPending must be true and the boot flow must skip its overlay teardown and game start, or the page flashes blank before the reload lands.  
  Proposed: Test in share-link-loader.test.ts that outcome 'updated' resolves tryLoad to true with isRescueReloadPending true and the overlay not hidden; boot test asserts no teardown when pending.
- **A contract** `src/app/share-link-loader.ts#11` (line 40): If the rescue guard cannot be persisted (recordRescueAttempt fails), the rescue is skipped, since an unpersistable guard would let a still-invalid link reload forever.  
  Proposed: Test that when recordRescueAttempt returns false, attemptRescue is never called and tryLoad falls through to the invalid-link toast.
- **A contract** `src/app/share-link-loader.ts#15` (line 56): hashBody is captured once before any await, and the post-rescue check compares against a fresh slice of the current hash, so a hashchange during the rescue makes the older invocation skip the toast and hash strip.  
  Proposed: Test that changing location.hash while attemptRescue is pending results in no 'Invalid share link' toast and no replaceState from the older invocation.
- **A decision** `src/app/share-link-loader.ts#21` (line 84): The loader must not clear the previous save before deps.loadShared succeeds; a cancel or throw (including a schema-valid link that trips the topology pipeline) must leave the previous save intact and be reported and toasted, not left as an unhandled rejection.  
  Proposed: Test that a rejecting or canceled loadShared leaves the stored save unchanged, shows the failure toast, and tracks shared-load-failed.

### `src/app/start-new-game.ts`

- **A contract** `src/app/start-new-game.ts#1` (line 1): The number and order of calls reaching createNewGameAsync (seeded PRNG consumption) must not change, because share links and saves replay a puzzle from the seed alone.  
  Proposed: Add a golden-digest test over startNewGame/createNewGameAsync for each cut style at fixed seeds so any added, removed or reordered random() call changes a pinned digest.
- **A contract** `src/app/start-new-game.ts#5` (line 45): deps.resetViewport runs only after generation resolves, immediately before session.install; a canceled or failed start must leave the current pan/zoom untouched.  
  Proposed: Test in start-new-game.test.ts that resetViewport is not called when generation rejects or is canceled, and is called after generation and before install.
- **A contract** `src/app/start-new-game.ts#6` (line 49): deps.replacedGameAnalytics() must be called before session.install, which replaces the game it describes.  
  Proposed: Test in start-new-game.test.ts recording call order: replacedGameAnalytics before install, and the replaced data reflects the previous game.
- **A decision** `src/app/start-new-game.ts#8` (line 54): The source parameter defaults to 'fresh' on purpose, so any non-player start (dev console hooks such as __newComposableGame) must pass 'dev' or it pollutes incident and cancel-rate analytics.  
  Proposed: Test that each dev-hook binding calls startNewGame with 'dev'; or make the parameter required so a forgotten binding fails to compile.
- **A contract** `src/app/start-new-game.ts#14` (line 134): deps.prefetchPhoto(imageUrl) must be called before generation starts so the photo download overlaps the worker run.  
  Proposed: Test in start-new-game.test.ts that prefetchPhoto is called before createNewGameAsync.
- **A workaround** `src/app/start-new-game.ts#15` (line 145): yieldForPaint must be awaited before createNewGameAsync so the loading overlay paints before the synchronous fallback blocks the main thread.  
  Proposed: Test that yieldForPaint is awaited before createNewGameAsync is invoked.
- **A decision** `src/app/start-new-game.ts#17` (line 161): triggerPhotoDownload fires only after generation succeeded (never for a failed or canceled start), is fire-and-forget, and goes only to the proxy that served the photo.  
  Proposed: Tests: a canceled and a failing start never call triggerPhotoDownload; a rejecting triggerPhotoDownload does not fail the start; the report goes to servedBy.
- **A contract** `src/app/start-new-game.ts#18` (line 172): resetViewport runs after generation resolves and before install, never earlier, so every cancellation checkpoint unwinds without touching the transform.  
  Proposed: Same ordering test as block 5: resetViewport not called on cancel or throw, and called before install.
- **A decision** `src/app/start-new-game.ts#22` (line 207): The generation-canceled event reports the post-transpose oriented grid (oriented.cols/rows), not the requested landscape-normalized grid.  
  Proposed: Test that canceling a portrait start tracks generation-canceled with the oriented cols and rows.

### `src/app/start-renderer.ts`

- **A contract** `src/app/start-renderer.ts#1` (line 17): startRenderer's pieceCount callback can be called during renderer init, so the caller's binding must return a valid number before any game is installed.  
  Proposed: Test that startRenderer with a pieceCount returning 0 (no game yet) initializes without throwing, and that the main.ts binding tolerates an absent game.

### `src/app/start-with-boot-fallback.ts`

- **A contract** `src/app/start-with-boot-fallback.ts#5` (line 15): hasGame must return true only when a puzzle is rendered and interactive; an over-optimistic answer skips both the fallback and every message, leaving a dead and silent app.  
  Proposed: Test the real hasGame binding at its wiring site: false after a failed install and before the first render, true only once the game is rendered.
- **A decision** `src/app/start-with-boot-fallback.ts#6` (line 23): Both runWithErrorReport calls (preferred start and fallback) must pass logInProduction: true so boot failures stay visible in a production console.  
  Proposed: Test in start-with-boot-fallback.test.ts that both runWithErrorReport calls receive logInProduction: true.
- **A decision** `src/app/start-with-boot-fallback.ts#7` (line 27): The failure-report calls must not show a toast; only the final block shows one, because the message depends on whether recovery worked and only one toast renders at a time.  
  Proposed: Test that showToast is called exactly once per path (fallback started or boot failed) and never by the first-attempt failure report.
- **A decision** `src/app/start-with-boot-fallback.ts#8` (line 31): If the preferred start rejects after the game was installed (hasGame true), the fallback must not run; replacing the player's puzzle with Classic would be a regression.  
  Proposed: Test that start rejecting while hasGame() is true does not call startFallback or show a toast.
- **A decision** `src/app/start-with-boot-fallback.ts#11` (line 46): The success toast is chosen after the fallback settles using recovered \|\| hasGame(), so a fallback that rejects after rendering still reads 'started a Classic one' rather than 'try reloading'.  
  Proposed: Test that startFallback rejecting while hasGame() becomes true shows FALLBACK_STARTED_TOAST, not BOOT_FAILED_TOAST.

### `src/app/trace-set-version.ts`

- **A decision** `src/app/trace-set-version.ts#1` (line 4): traceSetVersionOf is gated on cutStyle's config key, not on whichever config block is present, so a stray foreign block (crafted share link, hand-edited save) cannot attribute a version to a style that did not generate with one.  
  Proposed: Test that a state with cutStyle 'fractal' or 'classic' carrying a wavyConfig traceSetVersion returns undefined.

### `src/app/viewport-fit.ts`

- **A contract** `src/app/viewport-fit.ts#1` (line 18): renderCurrent runs up to 1000ms after zoomToFitCompletedPuzzle returns, so the binding must resolve the current game at call time, not capture the game at call time.  
  Proposed: Test the wiring: start a new game before the delayed cleanup fires and assert renderCurrent renders the new game, not the completed one.
- **A contract** `src/app/viewport-fit.ts#2` (line 59): onComplete runs exactly once, up to 1000ms late, with no cancel handle, so it must not assume the completed game is still installed; the only model write is the completed group's upright position and rotation = 0 when rotation was non-zero.  
  Proposed: Test that onComplete is called exactly once after the animations settle, and that a caller's onComplete is harmless after a new game is installed.

## src/ui

### `src/ui/attribution.ts`

- **A decision** `src/ui/attribution.ts#2` (line 20): The credit link href is assigned only when isSafeHttpUrl passes, because the fallback credit is built from unvalidated fields and a javascript: URL must never reach the DOM.  
  Proposed: Test in attribution.test.ts that a fallback credit with a javascript: href renders as an anchor with no href attribute.

### `src/ui/background-color.ts`

- **A contract** `src/ui/background-color.ts#2` (line 12): A preference stored under the legacy British-spelling key 'puzzle-background-colour' must still be read at load and migrated, and counts as the user having chosen a color when adopting a shared link.  
  Proposed: Test that a value under the legacy key is loaded as the preference and that adoptSharedBackgroundColor returns 'kept-own' when only the legacy key exists.
- **A contract** `src/ui/background-color.ts#5` (line 56): LEGACY_ORDER must keep its exact order and contents, because old saved preferences are bare integer indexes into it ('3' resolves like 'light').  
  Proposed: Test pinning resolveStoredId for each index 0-11 to the swatch of the corresponding legacy id.
- **A decision** `src/ui/background-color.ts#8` (line 111): Whether the recipient already chose a color must be tested by raw localStorage key existence, not loadColorPreference(), which returns the default either way.  
  Proposed: Test that adoptSharedBackgroundColor returns 'kept-own' when the stored preference explicitly equals the default, and 'adopted' when no key exists.
- **A decision** `src/ui/background-color.ts#13` (line 163): applyBackgroundColor must set document.body's backgroundColor before reading it back; without it body is transparent, rgba(0,0,0,0) parses fine, and the UI scheme silently sticks on dark.  
  Proposed: Test that applying a light preset sets data-ui-scheme to 'light' (stubbing getComputedStyle to echo body.style.backgroundColor).

### `src/ui/corrupt-save-dialog.ts`

- **A decision** `src/ui/corrupt-save-dialog.ts#4` (line 59): The corrupt-save dialog must not dismiss on backdrop click (dismissOn 'none'), since a stray click could lose the only copy of the raw save; Escape still dismisses through onDismiss.  
  Proposed: Test in corrupt-save-dialog.test.ts that clicking the overlay backdrop does not remove the dialog or call onDismiss, while Escape does.

### `src/ui/dismissable-overlay.ts`

- **A contract** `src/ui/dismissable-overlay.ts#1` (line 1): createDismissableOverlay's onDismiss fires only for helper-owned dismissal paths (Escape, click), never when the caller calls dismiss() directly; callers such as the corrupt-save dialog call dismiss() then proceed() and would otherwise run their handler twice.  
  Proposed: Test in dismissable-overlay.test.ts that calling the returned dismiss() does not call onDismiss, while Escape and backdrop click do.
- **A decision** `src/ui/dismissable-overlay.ts#6` (line 34): The overlay makes inert only the container's children, not elements beyond the container, because toasts and the update indicator are drawn above overlays and inert would let clicks on them fall through to the backdrop.  
  Proposed: Test that opening an overlay leaves a sibling outside the container without the inert attribute.
- **A contract** `src/ui/dismissable-overlay.ts#8` (line 88): attachDismissablePopover's onDismiss is not fired when the caller invokes dismiss() directly, only for user-initiated dismissal.  
  Proposed: Test that calling the handle's dismiss() does not invoke onDismiss, while outside pointerdown and Escape do.
- **A workaround** `src/ui/dismissable-overlay.ts#11` (line 129): Popover listeners are installed in a requestAnimationFrame, so the click that opened the popover does not immediately close it.  
  Proposed: Test that dispatching a pointerdown in the same frame as attach does not dismiss, and one after the next frame outside the panel does.
- **A decision** `src/ui/dismissable-overlay.ts#12` (line 132): The popover's pointerdown listener must use the capture phase so dismissal fires even when drag handlers capture pointer events at lower nodes.  
  Proposed: Test that an outside pointerdown whose target stops propagation still dismisses the popover.

### `src/ui/image-picker.ts`

- **A decision** `src/ui/image-picker.ts#3` (line 70): The photographer credit anchor must be a sibling of the tile button, not nested inside it (a link in a button is invalid HTML), so clicking it never starts a game.  
  Proposed: Test that the credit is not a descendant of the tile button and that clicking it does not call onPick.
- **A decision** `src/ui/image-picker.ts#6` (line 156): Tile click handlers are assigned via the onclick property, not addEventListener, because tiles are reused across refreshes and listeners would accumulate and fire onPick for stale candidates.  
  Proposed: Test that after two refreshes a single tile click calls onPick exactly once with the latest candidate.
- **A decision** `src/ui/image-picker.ts#7` (line 159): The credit href is the candidate's photographerUrl unmodified (it already carries utm_source=puzzle from the API layer) and is assigned only when isSafeHttpUrl passes.  
  Proposed: Test that the credit href equals photographerUrl exactly, and that a javascript: URL leaves the anchor without an href.

### `src/ui/index.ts`

- **A decision** `src/ui/index.ts#1` (line 1): preference-store.ts must not be re-exported from the ui barrel: game/ imports it directly and loads the barrel transitively, so re-exporting creates an import cycle.  
  Proposed: Test (or import-cycle lint check) asserting src/ui/index.ts does not export from preference-store.js and that src/ has no import cycle through the barrel.

### `src/ui/loading-overlay.ts`

- **A decision** `src/ui/loading-overlay.ts#4` (line 28): While the loading overlay is up, the app root must be inert, because the overlay has no focus trap and Shift+Tab would otherwise reach the toolbar behind it and start a second flow.  
  Proposed: Test that showLoadingOverlay sets inert on #app and hideLoadingOverlay removes it.
- **A sync** `src/ui/loading-overlay.ts#5` (line 49): The overlay's live region (role=status, aria-live=polite) must sit on the text element, not the overlay, and match the markup pre-rendered in index.html, so the Cancel button is not part of the announcement.  
  Proposed: Test that the text element carries role=status and the overlay element does not, and that index.html's pre-rendered overlay has the same structure.
- **A contract** `src/ui/loading-overlay.ts#6` (line 62): The previously focused element must be saved before setAppInert and the Cancel focus (both destroy focus), and a re-show while the overlay is up must not recapture it.  
  Proposed: Test that focus returns to the original element after show, re-show, hide.
- **A decision** `src/ui/loading-overlay.ts#7` (line 86): Cancel is focused only when the button is created, not on every show, so a re-show leaves focus where it is.  
  Proposed: Test that a second showLoadingOverlay call does not move focus away from an element the user focused.
- **A decision** `src/ui/loading-overlay.ts#8` (line 88): The click and keydown listeners are registered unconditionally (duplicate registration of stable callbacks is a no-op), so a pre-rendered Cancel button from index.html still works.  
  Proposed: Test that a Cancel button present in the DOM before the first show invokes onCancel on click.
- **A contract** `src/ui/loading-overlay.ts#9` (line 97): hideLoadingOverlay must remove inert before restoring focus, since focusing inside an inert subtree is rejected.  
  Proposed: Test that after hide, document.activeElement is the previously focused element.

### `src/ui/merge-tolerance.ts`

- **A contract** `src/ui/merge-tolerance.ts#1` (line 1): Merge-tolerance preset ids ('strict', 'forgiving', 'normal') are persisted in localStorage by released builds and must not be renamed.  
  Proposed: Test in merge-tolerance.test.ts that the preset ids are exactly the known stored set and that each loads from its stored string.
- **A contract** `src/ui/merge-tolerance.ts#5` (line 46): LEGACY_ORDER must stay ['strict', 'forgiving', 'normal'] in that order, because old saves store integer indices that map by position.  
  Proposed: Test that stored '0', '1' and '2' load as strict, forgiving and normal respectively.

### `src/ui/new-game-dialog.ts`

- **A contract** `src/ui/new-game-dialog.ts#12` (line 122): OfflineImagesOptions.download resolves to the number of photos saved, and 0 means the attempt failed; the dialog treats 0 as failure.  
  Proposed: Test in new-game-dialog.test.ts that a download resolving 0 shows the failure state and a positive count shows success.
- **A decision** `src/ui/new-game-dialog.ts#18` (line 556): The composable section reports the raw borderless checkbox state and must not coerce it for triangular, because the config builder already forces it off and coercing here would lose the player's sine choice when toggling back.  
  Proposed: Test in new-game-dialog.test.ts: check borderless, switch base cut to triangular, switch back to sine, and assert borderless is still checked.

### `src/ui/palette.ts`

- **A sync** `src/ui/palette.ts#1` (line 1): Every swatch color var(--color-<hue>-<tone>) must be defined in src/palette.css, including the dark-mode override, for every hue and tone in PALETTE_HUES x PALETTE_TONES.  
  Proposed: Test that reads src/palette.css and asserts each PALETTE_SWATCHES color variable is defined in both the light and the dark block.
- **A sync** `src/ui/palette.ts#5` (line 20): PALETTE_SWATCHES is tone-major, and the swatch pickers' 20-column grid must equal the number of hues so rows are tones and columns are hues.  
  Proposed: Export a column count derived from PALETTE_HUES.length and use it in swatch-picker.ts and piece-outline-color-picker.ts instead of the literal 20; test that swatch order is tone-major.
- **A contract** `src/ui/palette.ts#6` (line 29): onColorSchemeChange fires only on later changes, not on subscription, and is a no-op returning a no-op unsubscribe when matchMedia is unavailable.  
  Proposed: Test in palette.test.ts that subscribing does not invoke the callback, a simulated change does, unsubscribing stops it, and the missing-matchMedia case does not throw.

### `src/ui/piece-outline-color.ts`

- **A contract** `src/ui/piece-outline-color.ts#1` (line 1): The outline color is saved by its stable swatch id under the key 'puzzle-piece-outline-color', so swatch ids (hue-tone) and the key must not change.  
  Proposed: Test that the preference key equals the released value and that previously stored ids such as 'gray-darker-3' and 'blue-default' are still in the allowed set.

### `src/ui/piece-outline.ts`

- **A contract** `src/ui/piece-outline.ts#1` (line 4): Piece outline preset ids are persisted in localStorage by released builds and must not be renamed.  
  Proposed: Test in piece-outline.test.ts that the preset ids equal the known stored set.

### `src/ui/preference-store.ts`

- **A contract** `src/ui/preference-store.ts#3` (line 134): Id preference stores read either an id or a legacy integer index (via legacyOrder), but always write the id form, replacing the legacy value on the next change.  
  Proposed: Test in preference-store.test.ts that a stored legacy index loads as the matching id and that save() writes the id string.

### `src/ui/rotate-buttons.ts`

- **A unit** `src/ui/rotate-buttons.ts#3` (line 23): getViewportSize returns CSS pixels (default visualViewport size, falling back to window.innerWidth/innerHeight), matching the screen bounds' coordinate space, not device pixels.  
  Proposed: Test that the default viewport size comes from visualViewport and is not scaled by devicePixelRatio, and that it falls back to innerWidth/innerHeight.
- **A workaround** `src/ui/rotate-buttons.ts#5` (line 111): A forced layout (getBoundingClientRect) must happen between inserting the buttons at opacity 0 and adding the fade-in class, or the browser skips the transition.  
  Proposed: Extract one shared helper such as forceReflowBeforeFadeIn(element) used by rotate-buttons.ts and rotate-handle.ts, and test that spawning calls it before adding the fade-in class.
- **A bound** `src/ui/rotate-buttons.ts#10` (line 209): The removal fallback timer must fire slightly after the CSS transition ends (fallbackMs + 100), so it does not race a normal transitionend and remove the element mid-fade.  
  Proposed: Name the 100 as a constant (for example REMOVAL_FALLBACK_GRACE_MS) and test with fake timers that the element is not removed before fallbackMs elapses.

### `src/ui/rotate-handle.ts`

- **A contract** `src/ui/rotate-handle.ts#2` (line 15): onCommit fires once at drag end, after the final onRotate and before onRotateEnd, because the host runs merge detection there.  
  Proposed: Test in rotate-handle.test.ts that a completed drag calls onRotate, then onCommit, then onRotateEnd, in that order.
- **A contract** `src/ui/rotate-handle.ts#3` (line 16): onRotateStart fires exactly once per drag at pointerdown, before the first onRotate. Returning null declines the drag, so no drag starts and no onRotateEnd follows.  
  Proposed: Test that one drag calls onRotateStart once, and that a null return starts no drag and calls neither onRotate nor onRotateEnd.
- **A contract** `src/ui/rotate-handle.ts#4` (line 17): onRotateEnd fires at the end of every started drag, on commit and on cancel, after any final onRotate/onCommit, so the host's per-gesture latch is always released.  
  Proposed: Test that commit, pointercancel, multi-touch cancel and focus-change cancel each call onRotateEnd exactly once.
- **A unit** `src/ui/rotate-handle.ts#5` (line 22): getGroupRotation returns degrees, while the drag math uses radians, so the two must be converted explicitly.  
  Proposed: Rename the option to getGroupRotationDegrees and test that a quarter-turn drag emits onRotate deltas of 90 degrees.
- **A contract** `src/ui/rotate-handle.ts#7` (line 128): Drag finalization must use the groupId captured when the handle was spawned, not active?.groupId, because a focus change nulls active before cancelling the drag and skipping onRotateEnd would leak the host's latch into the next drag.  
  Proposed: Test that changing focus mid-drag calls onRotateEnd with the original groupId, and that the next drag starts cleanly.
- **A contract** `src/ui/rotate-handle.ts#9` (line 143): getGroupRotation must be checked before onRotateStart is called, so a drag that is declined for a missing rotation never leaves the host with an opened gesture.  
  Proposed: Test that when getGroupRotation returns null on pointerdown, onRotateStart is not called.
- **A workaround** `src/ui/rotate-handle.ts#13` (line 191): The touchstart preventDefault stops the iOS tap-then-hold loupe (#751). A cancelled touchstart also suppresses click, so the handle must stay pointer-driven and never rely on click.  
  Proposed: Move it into a named function such as suppressIosTapHoldLoupe and test that touchstart on the handle is default-prevented.
- **A workaround** `src/ui/rotate-handle.ts#14` (line 195): A forced reflow must separate inserting the handle at opacity 0 from adding the fade-in class, or the browser skips the fade transition (same as rotate-buttons.ts).  
  Proposed: Use the same shared forceReflowBeforeFadeIn helper as rotate-buttons.ts, and test that it runs before the fade-in class is added.

### `src/ui/share-section.ts`

- **A workaround** `src/ui/share-section.ts#1` (line 54): The share URL preview must be a readonly <input> (not a div) so Chrome Android shows its long-press Copy toolbar, and it must select all on focus so one tap selects the whole URL.  
  Proposed: Test in share-section.test.ts that the share-url-preview element is an input with readOnly set and that focusing it selects its full value.

### `src/ui/share.ts`

- **A decision** `src/ui/share.ts#1` (line 1): A cancelled native share (AbortError) is a silent no-op and must not fall through to the clipboard.  
  Proposed: Test in share.test.ts that navigator.share rejecting with AbortError neither writes to the clipboard nor calls onError or onClipboardFallback.
- **A contract** `src/ui/share.ts#2` (line 5): onClipboardFallback fires only after a successful clipboard write following unavailable or failed native share; native share success and AbortError cancel fire nothing.  
  Proposed: Test each path in share.test.ts and assert onClipboardFallback is called exactly once, and only on the clipboard-success path.
- **A workaround** `src/ui/share.ts#3` (line 26): AbortError is detected by duck-typed name rather than instanceof Error, because older WebKit throws a DOMException that does not inherit from Error.  
  Proposed: Test that a plain object {name: 'AbortError'} rejected from share is treated as a cancel.

### `src/ui/snap-haptic.ts`

- **A workaround** `src/ui/snap-haptic.ts#2` (line 16): isSnapHapticSupported must also check for a coarse pointer, because desktop Chromium exposes a no-op navigator.vibrate and would otherwise report support.  
  Proposed: Test that with navigator.vibrate defined but (pointer: coarse) not matching, isSnapHapticSupported returns false.

### `src/ui/swatch-picker.ts`

- **A contract** `src/ui/swatch-picker.ts#5` (line 104): setSelected updates the highlighted swatch without firing onSelect, and dismisses any open panel (the grid rebuilds from the current id on next open).  
  Proposed: Test in swatch-picker.test.ts that setSelected does not call onSelect, closes an open panel, and the next open highlights the new id.

### `src/ui/tool-icons.ts`

- **A sync** `src/ui/tool-icons.ts#1` (line 72): The icon shapes come from Lucide 1.77.0 (ISC; plus and x via Feather, MIT), and THIRD-PARTY-NOTICES.md must carry matching notices.  
  Proposed: Test that THIRD-PARTY-NOTICES.md exists and mentions Lucide (with its license) and Feather.

## src/pwa

### `src/pwa/bundled-photo-revalidation.ts`

- **A decision** `src/pwa/bundled-photo-revalidation.ts#1` (line 13): The revalidation request uses cache: 'no-cache', not 'default', because Pages serves max-age=600 and a pre-deploy copy could be stored under the new revision.  
  Proposed: Test in bundled-photo-revalidation.test.ts that the plugin's returned Request has cache 'no-cache'.

### `src/pwa/share-link-rescue.ts`

- **A decision** `src/pwa/share-link-rescue.ts#1` (line 1): The rescue loop guard lives in sessionStorage, not localStorage, so a stale guard cannot outlive the tab and suppress a legitimate future rescue.  
  Proposed: Test that recordRescueAttempt with no storage argument writes to sessionStorage and leaves localStorage untouched.
- **A contract** `src/pwa/share-link-rescue.ts#3` (line 16): recordRescueAttempt returns true only when the guard verifiably persisted (read-back matches); callers skip the rescue on false, since an unpersisted guard lets an invalid link reload-loop forever.  
  Proposed: Test with a storage whose setItem silently drops and one that throws: both return false.
- **A contract** `src/pwa/share-link-rescue.ts#14` (line 50): attemptShareLinkRescue never rejects: rejections and a missing or hanging registration resolve to 'unavailable' at the deadline.  
  Proposed: Tests that a rejecting getRegistration and a never-resolving one both resolve 'unavailable' and the promise never rejects.

### `src/pwa/stash-image-handler.ts`

- **A workaround** `src/pwa/stash-image-handler.ts#2` (line 14): cache.match must be called with request.url (a string), not the Request, because negotiated-format responses carry Vary: Accept and WebKit's cache misses on an img request's own Accept header.  
  Proposed: Test in stash-image-handler.test.ts that cache.match is called with the URL string.

### `src/pwa/sw-error-reporter.ts`

- **A contract** `src/pwa/sw-error-reporter.ts#3` (line 7): SwErrorReport must stay structured-clonable (plain data) because it crosses realms via postMessage.  
  Proposed: Test that structuredClone of a report produced by createSwErrorReporter deep-equals the original.

### `src/pwa/sw.ts`

- **A workaround** `src/pwa/sw.ts#2` (line 14): The literal string `self.__WB_MANIFEST` must appear verbatim in sw.ts because Workbox replaces it at build time via its injectionPoint; renaming `self` leaves the precache manifest uninjected.  
  Proposed: Build test asserting the emitted sw.js contains no __WB_MANIFEST and a non-empty precache list.
- **A decision** `src/pwa/sw.ts#6` (line 35): The worker never activates itself (registerType 'prompt'): skipWaiting is called only from the SKIP_WAITING message handler, and there is no clientsClaim or install-time skipWaiting.  
  Proposed: Test that sw.ts calls skipWaiting only inside the SKIP_WAITING message handler (dispatch install and a different message, assert skipWaiting not called).

## src/interaction

### `src/interaction/auto-pan.ts`

- **A bound** `src/interaction/auto-pan.ts#4` (line 106): Frame delta time is capped at 0.1 s so a stalled or backgrounded frame cannot cause a huge pan jump.  
  Proposed: Name the constant MAX_FRAME_DT_SECONDS; test in auto-pan.test.ts that a 5 s gap between frames pans by no more than maxSpeed * 0.1.
- **A unit** `src/interaction/auto-pan.ts#5` (line 111): Positive velocity.x means the pointer wants to pan right, so the viewport delta is the negated velocity times dt; the sign must not be flipped.  
  Proposed: Test in auto-pan.test.ts that a pointer in the right edge zone calls panViewport with a negative x delta and moveGroup with a positive world x delta.

### `src/interaction/marquee-controller.ts`

- **A contract** `src/interaction/marquee-controller.ts#8` (line 96): getGroupVisualBounds returns a 0x0 box as its no-geometry sentinel; groupScreenRect must return null for it so geometry-less groups are never selected.  
  Proposed: Test in marquee-controller.test.ts that a group with no findable geometry yields null, and that getGroupVisualBounds returns width 0 and height 0 for it.

### `src/interaction/snap-proximity-rotation-controller.ts`

- **A contract** `src/interaction/snap-proximity-rotation-controller.ts#1` (line 1): Callers must call stop() before a cancel-restore, otherwise the restore's moveGroup callback triggers a stray proximity evaluation.  
  Proposed: Test in setup-interaction.test.ts that cancelling a rotation-assisted drag calls snapRotation.stop() before the restoring moveGroup.

## src/analytics

### `src/analytics/error-tracking.ts`

- **A decision** `src/analytics/error-tracking.ts#7` (line 55): The `error` listener is registered without capture, so failed-resource load errors are never reported as unhandled errors; only uncaught script exceptions are.  
  Proposed: Test in error-tracking.test.ts that an error event dispatched on an img element does not call track, and that a window ErrorEvent does.
- **A decision** `src/analytics/error-tracking.ts#9` (line 61): CSP violation rate limiting is keyed on the effective directive, not the blocked URI, so a page blocking many images cannot exhaust the session budget.  
  Proposed: Test that many violations with the same directive and different blockedURIs send at most MAX_PER_REASON events and leave budget for other reasons.

## src (root files)

### `src/diagnostics.ts`

- **A decision** `src/diagnostics.ts#1` (line 1): Diagnostics is enabled only in dev and test and stays off in every production build including /dev/; nothing may bind enableDiagnostics to a window or console hook, so warn is a local-loop signal only.  
  Proposed: Test that with a production env diagnostics.enabled is false and that no window global exposes enableDiagnostics.

### `src/node-builtins.d.ts`

- **A decision** `src/node-builtins.d.ts#1` (line 1): The app's types stay browser-only: @types/node is deliberately not added, and these ambient declarations cover only what tests import.  
  Proposed: Test that tsconfig.json compilerOptions.types equals ['vite/client','vite-plugin-pwa/client'] and does not include 'node'.

## src/move

### `src/move/move-keys.ts`

- **A contract** `src/move/move-keys.ts#1` (line 1): MOVED_KEYS lists the keys the frozen legacy build sends, including names main has since renamed or dropped; a key is never removed because main stopped using it.  
  Proposed: Test that MOVED_KEYS is a superset of a fixture list of the legacy-frozen build's keys.

## src/test-helpers

### `src/test-helpers/generation-style-cases.ts`

- **A sync** `src/test-helpers/generation-style-cases.ts#3` (line 56): generateRaw must repeat createNewGame's scaleGrid -> inscribePuzzleSize -> generatePieces sequence, or the precision tests compare a different puzzle (notably for Fractal's derived grid).  
  Proposed: Test that generateRaw output for each style equals the pieces createNewGame passes to quantization, or extract the sequence into one function both call.
