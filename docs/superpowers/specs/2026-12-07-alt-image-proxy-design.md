# Alternative image proxy (dev-only) — design

## Intent

Adrian wants puzzles with images from sources other than Unsplash, for his own
use. He already runs a proxy that speaks the same Unsplash-shaped protocol as
our Worker (`/search`, `/topics/<slug>/photos`, Unsplash photo JSON, `x-total`).
The hard requirement: Unsplash must never receive a download report (or any
other call) for a photo that didn't come from Unsplash.

## Goals

- A text field in the New Puzzle dialog, visible only when `isDevDeploy()`,
  accepting an alternative proxy base URL.
- When non-empty, the picker candidates and Surprise draws come from that proxy
  instead of `VITE_IMAGE_PROXY_URL`.
- No `/download` trigger for any photo fetched from the alternative proxy.
- Images from arbitrary HTTPS hosts load on dev-deploys.

## Non-goals

- Source-neutral attribution: "Photo by … on Unsplash", `utm_` suffixes and
  `auto=format` stay as they are.
- Support for proxies with a different protocol.
- Production exposure of any of this.
- Making dev-deploy share links with non-Unsplash images display on production
  (production's CSP will block them; acceptable).

## Approaches

1. **Thread the URL like the query override, tag each photo with its origin**
   — chosen. The dialog value travels the same path as `queryOverride` to the
   picker fetch, Surprise draws and `startNewGame`, replacing
   `getImageProxyBaseUrl()` there. Each fetched photo records whether it came
   from the alternative proxy; the download trigger fires only for photos from
   the regular proxy. Correct even if the field is cleared after picking.
2. Global setting read by `getImageProxyBaseUrl()`, download trigger disabled
   while set. Fewer touch points, but the background offline stash would fill
   with alternative-proxy photos, and the no-report decision would follow the
   current setting rather than the photo's origin.
3. Like 1 without per-photo tagging: skip reports whenever the field is
   non-empty at Start. Wrong when the field changes between pick and Start.

## Decisions

- **Offline stash** keeps using the regular proxy only, so its contents and
  their download reports stay all-Unsplash.
- **Fallbacks** (stash, bundled pool) still serve Unsplash photos when the
  alternative proxy fails, as today.
- **CSP:** the dev-deploy build (and `npm run dev`) emits
  `img-src 'self' https:`; production keeps `img-src 'self' https://*.unsplash.com`.
- **Persistence:** the field's value is saved to localStorage and pre-filled
  on dev-deploys only; production neither reads nor writes it.
- Changing the field refreshes picker candidates the same way the query
  override does.
- Trailing slashes are trimmed, as `getImageProxyBaseUrl()` does.

## Left to the builder

- How the dev/prod CSP split is produced (e.g. a Vite `transformIndexHtml`
  step keyed on the same condition as `isDevDeploy()`).
- Exact shape of the per-photo origin tag and where it is checked, provided
  every `triggerPhotoDownload` call site honours it.
- Input validation beyond trimming (an invalid URL may simply fail the fetch
  and fall back as a proxy error does).
