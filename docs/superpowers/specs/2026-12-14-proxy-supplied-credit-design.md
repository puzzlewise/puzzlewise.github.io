# Proxy-supplied image credit — design

## Intent

The credit line under a puzzle reads "Photo by <name> on Unsplash", with
"Unsplash" hard-coded in `src/ui/attribution.ts`. Dev-deploys can already fetch
from an alternative image proxy that speaks the Unsplash protocol but serves
other sources (`2026-12-07-alt-image-proxy-design.md`). Before Adrian could run
a second proxy in production, the proxy itself — not the client — must say how
its photos are credited. Other sources have other credit formats (e.g. CC
licenses need a license name and link), so the proxy supplies the whole line.

The other places where the client assumes "every photo is Unsplash" move the
same way: decided per photo or per proxy, not hard-coded.

## Goals

- Each photo in a proxy response may carry a `credit`: an ordered list of
  segments, each plain text or text with a link. The client renders it as is.
- The production Worker (`src/worker/image-proxy.ts`) emits `credit` for every
  Unsplash photo it returns, with the `utm_source=puzzle&utm_medium=referral`
  referral already on its links.
- A photo without `credit` (old saves, old share links, offline-stash entries
  written by older builds, the backup pool, the bundled images, a proxy that
  doesn't send one) renders exactly as today, built from
  `photographerName`/`photographerUrl`/`photoUrl`.
- Share links carry the credit only when it differs from what that fallback
  would produce, so Unsplash share links stay byte-identical to today's.
- Referral params: the client adds them only to photos without a proxy credit.
- Download reports go to the proxy that served the photo.
- `auto=format` is appended only to `images.unsplash.com` URLs.
- Analytics distinguish non-Unsplash remote photos from `fallback`.

## Non-goals

- The Help modal's static "Photos from Unsplash" line stays. A new production
  proxy gets its own static line there when it is added.
- The production CSP (`img-src 'self' https://*.unsplash.com` in
  `index.html`) stays. It is build config a proxy cannot supply; a new
  production proxy adds its image host there.
- Renaming existing analytics values (`imageSource: 'unsplash'`,
  candidate `source: 'unsplash'`) — they keep Umami history queryable.
- Localizing the credit line.
- Any change outside this repo.

## Anti-goals

- Any HTML or template string from a proxy or share link reaching the DOM.
  Segments render with `textContent`, and an `href` is set only when
  `isSafeHttpUrl` passes — the same sinks `attribution.ts` uses today.
- Unsplash receiving a download report (or any call) for a non-Unsplash photo
  — the hard rule from the alt-proxy design must still hold, and stay pinned
  by a test.
- Breaking a share link or save that a released build produced.

## Approaches

1. **Proxy supplies segments; client falls back to the Unsplash template** —
   chosen (agreed in conversation). Generic enough for any credit format,
   safe to render, and the structured photographer fields stay for the
   features that read them.
2. **Proxy supplies only a source name** ("Unsplash", "Pexels") into a fixed
   "Photo by X on Y" template. Simpler, but cannot express credits that need
   a license and its link.
3. **Proxy supplies a full string or HTML template.** Rejected: credits travel
   in share links, so this is an injection sink, and plain text loses links.

For the production Worker: emitting `credit` itself (chosen by Adrian) versus
leaving it a passthrough with the client's Unsplash template as the effective
default. The latter leaves the hard-coding in place, which is what this change
is meant to remove.

## Design

### Credit shape

```ts
interface CreditSegment {
    text: string;
    href?: string;
    /** Which existing analytics link this segment counts as when clicked. */
    role?: 'photographer' | 'photo';
}
```

`ImageAttribution` gains `credit?: CreditSegment[]`. `photographerName`,
`photographerUrl` and `photoUrl` stay required: the blocked-photographer
filter, the offline-stash validator, the image picker and the share payload
read them.

Worker output for an Unsplash photo:

```json
"credit": [
  { "text": "Photo by " },
  { "text": "<user.name>", "href": "<user.links.html>?utm_…", "role": "photographer" },
  { "text": " on " },
  { "text": "Unsplash", "href": "<links.html>?utm_…", "role": "photo" }
]
```

### One validator

A single `normalizeCredit(value: unknown): CreditSegment[] | undefined` in the
client returns a clean copy or `undefined`. It requires an array of 1..N
segments (cap e.g. 8), `text` a string with a length cap (e.g. 200), `href`
absent or passing `isSafeHttpUrl`, `role` absent or one of the two values;
unknown keys are dropped. Anything else → `undefined` (the whole credit, never
partial). It runs at every ingress: proxy response parse, share-link decode,
and at render time (which covers saves and stash entries, whose loaders don't
validate attribution today). An invalid credit falls back to the template; it
never fails the photo, the save or the link.

### Rendering

`createAttributionElement` renders `normalizeCredit(attribution.credit) ??
fallbackCredit(attribution)`, where `fallbackCredit` builds today's four
segments. A segment with `role` calls `onLinkOpen(role)` on click.
`formatAttributionText` joins the segments' text.

The image picker's per-tile credit link (photographer name) uses the
`role: 'photographer'` segment's `href` when the credit has one, else
`photographerUrl` — so it keeps the referral when the proxy supplies it.

### Worker

For 2xx responses on the photo routes only (`/random`, `/search`, `/photos`,
`/topics/<slug>/photos`), the Worker parses the body, adds `credit` to each
photo object that has the needed string fields, and re-serializes. Shapes:
`/random` is a single photo or an array, `/search` is `{ results: [...] }`,
the others are arrays. `/topics` (topic list), `/download`, non-2xx statuses,
and bodies that fail to parse pass through unchanged. A photo missing a field
is left without `credit` (the client falls back). Routes stay additive and the
change only adds a field, so precached older clients are unaffected (they
ignore it).

The Worker must not import client code (pinned by `image-proxy.test.ts`), so
it builds the segments with its own small code; the client tests pin that its
output passes `normalizeCredit`.

### Client parsing and referral

`parseUnsplashResponse` reads `credit` through `normalizeCredit`. When a credit
is present, the client adds no referral params itself: `photographerUrl` and
`photoUrl` take the `href` of the credit's `role: 'photographer'` /
`role: 'photo'` segment, falling back to the raw API URL when the credit has no
such segment. When absent, the existing rule stays (referral for the regular
proxy, none for an alternative one).

This keeps three things true for Worker-served Unsplash photos (builder-check
finding; my call): `photographerUrl`/`photoUrl` carry the referral exactly as
today, so share links stay byte-identical; `fallbackCredit` of the attribution
equals the Worker's credit, so no `c` block is written; and saves keep
referral-tagged URLs for older clients. The Worker must not rewrite
`user.links.html`/`links.html` themselves: precached older clients append the
referral to those, which would double it.

### Share links

The attribution block `a: { n, u, p }` gains optional `c` (the segments,
compact keys allowed). The encoder writes `c` only when the credit is present
and differs from `fallbackCredit` of the same attribution. The decoder runs
`normalizeCredit` on `c` and drops it when invalid, without refusing the link.
Released decoders already ignore unknown keys in `a` (`isValidAttribution`
checks only `n`/`u`/`p`), so new links still open in old clients, showing the
template credit.

### Download reports

A fetched photo carries, in memory only, the base URL of the proxy that served
it (replacing the role `fromAlternativeProxy` plays for the download gate).
`startNewGame` reports to that proxy; the offline stash already reports via the
regular proxy that served it. Photos with no remembered proxy (backup pool,
bundled) keep today's behavior: the backup pool reports via the regular proxy.
The proxy URL is never written to saves, share links or analytics.
`fromAlternativeProxy` stays for its analytics use.

This deliberately replaces the alt-proxy design's "no `/download` trigger for
alternative-proxy photos" (agreed with Adrian): whether a report means anything
is the serving proxy's business. A proxy that doesn't want reports answers
`/download` with an empty 2xx; a failing report is fire-and-forget as today.

The hard rule now holds because a non-Unsplash proxy's photos are reported to
that proxy, never to the production Worker; the production Worker additionally
accepts only `api.unsplash.com` download locations. A test pins that an
alternative-proxy photo's report goes to the alternative proxy and never to the
regular one.

### `auto=format`

`withAutoFormat` appends only when the URL's host is `images.unsplash.com`.

### Analytics

`classifyImageSource` returns a new value (e.g. `'remote'`) for an http(s)
image URL on a host other than `images.unsplash.com`, instead of
`'fallback'`. `'unsplash'` and the candidate `source: 'unsplash'` stay. The
`umami.ts` query-spec comments are updated to match.

## Left to the builder

- Exact names (`normalizeCredit`, `fallbackCredit`, the new analytics value,
  the share-link compact keys) and the exact caps.
- Where the shared credit module lives (e.g. `src/images/credit.ts`).
- How the remembered proxy URL travels from fetch to `startNewGame`.
