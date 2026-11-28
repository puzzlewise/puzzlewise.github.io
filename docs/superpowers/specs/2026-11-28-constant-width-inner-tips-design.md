# Inner-outline tips at the drawn width

Issue: #758. Background: #757 (CPU-cut inner tails), #769 (WebGL renderer on `main`).

## Intent

With "Draw inside the edge" and "Same width at any zoom" both on, the outline at a
sharp tip is cut for a stroke 1.5 units wide, while constant-width mode draws it at
`1.5 / zoom` units. Zoomed out, the outline spills past the tip; zoomed in past
about 3×, it thins toward the point and the picture shows through. #758 has the
measurements and the cause.

The cut has to be evaluated at the width actually drawn. Vertex positions are
linear in the extent, but where a band crosses a curved neighbor is not, so no
fixed geometry can be right at every zoom. The stroke fragment shader decides
instead.

Adrian's trade-off (2026-11-26): correct rendering on every device is worth some
frame rate on the weakest one.

## Goals

- With constant width and inside outlines, no outline past a sharp convex tip,
  and no thinning toward it, at any zoom from `MIN_SCALE` (0.05) to `MAX_SCALE` (5).
- Scaled-width inside outlines and outer outlines render exactly as today and
  cost nothing new on any device.
- Pixel 7a stays at full frame rate in the affected mode.

## Non-goals

- The mid-edge case where a piece is narrower than the stroke (thin necks on
  Triangles and Wavy at overview zoom). `main` has it too; it is a separate issue.
- Full frame rate on the iPad 6th gen in the affected mode. The spike measured
  about 40–46 fps there against 60 without the clip test (fresh load, ~1× zoom,
  193-piece Fractal, both served from one origin); that is accepted.
- Cutting the clipped region back to save iPad time at the expense of
  correctness at low zoom.

## Approaches

1. **Fragment clip only in constant-width mode (chosen).** Keep today's CPU-cut
   tails, which are exact at the reference width, for scaled-width inside
   outlines. In constant-width mode draw the tail band whole and let the stroke
   shader discard fragments outside the piece at the drawn extent.
2. **Fragment clip in every inside-outline mode.** Simpler data (one tail set), but
   puts the iPad cost on scaled-width inside outlines, which today are already
   correct.
3. **Per-vertex signed distance (`d0 + d1 · extent`) in the spare attribute.**
   Exact for one straight neighbor line and cheap, but a curved neighbor crosses
   several lines, so it needs either triangles split per neighbor segment (which
   brings back the fixed-extent topology problem) or the polyline test of 1/2
   anyway.

## Design

Measured in the spike (`spike/758-fragment-clip`, Fractal seed 1, 8×6, DPR 2):
spill past tips at 0.1× goes from 116 device px to 0, and at 3–5× the outline
reaches the point solid where `main` breaks up. Classic and scaled-width output
are unchanged.

**Corner records.** For each stroke end at a sharp convex corner (the same
conditions as `cornerCut`: the chord or first-segment angle under 89°), build a
record of float texels:

- header: corner point, `1 / max(sin θ, sin 3°)`, point count; first-segment
  direction of the neighbor, whether the "behind the corner" region applies, the
  neighbor's interior side;
- then each neighbor-path point from the corner outward (x, y, and whether the
  segment starting there runs along the chord), until the first point beyond
  `reach + extent` at the largest drawn extent, capped at 64 points.

The largest drawn extent is constant width at `MIN_SCALE` plus the shader's
half-pixel margin, about 31 units. The 64-point cap was never reached on a
193-piece Fractal game.

**Fragment-clip tails.** In constant-width mode the replaced range is every
segment, and joint fan, whose near point lies within `reach` of the corner at the
largest extent; usually most of the edge at a sharp tip. Its triangles are drawn
unclipped. The store keeps copies of their vertices tagged with the record
offsets: start only, end only, both. Untagged stroke vertices carry −1. The tag
travels in `a_imagePosition`, which stroke fragments never read. It goes through
an ordinary varying, `v_clip`, not a `flat` one (the Safari 17 bug noted in
`shaders.ts`); all three vertices of a tail triangle carry the same values.

**Shader.** For stroke vertices the vertex shader passes the piece-local position
in `v_imagePosition` and the tags in `v_clip`. In the stroke branch, after the
inside-only discard, a fragment with a tag runs `outsideCorner` for each tagged
record at the drawn extent and is discarded if it lies in any region. The regions
are the ones `inner-tails.ts` builds:

- the strip just outside each neighbor segment, two extents deep, that runs
  along the chord;
- the wedge at each inward turn;
- the region behind the corner along the neighbor's first segment.

The loop stops at the first point farther than `reach + extent` from the corner
for the current extent. No early exit by distance: the spike found it does not
help on the iPad.

**Texture.** One RGBA32F texture, 1024 texels wide, NEAREST, read with
`texelFetch` on its own unit, as the transform texture is. It is uploaded
whenever vertices are, so context-loss recovery rebuilds it through `ALL_DIRT`.

**Choosing the tails.** `DrawPasses` gains a flag set when inside outlines and
constant width are both on. `pushInnerStroke` takes the fragment-clip body and
tails when it is set, the CPU-cut ones otherwise. The flag is part of the passes,
so toggling "Same width at any zoom" re-assembles indices through the existing
`appearanceDirt` path. Shadow silhouettes keep using the whole band and are
unchanged.

**Cost.** On a 193-piece Fractal game: about 23k extra vertices (+0.8 MB, +4%)
and a 284 KB texture. Building strokes in idle time took 355 ms against 470 ms on
`main` (M-series Mac), because the fragment-clip tails need no polygon clipping.
Stroke building now produces both tail sets, so this gain will partly go; measure
it.

## Tests

- A TypeScript port of `outsideCorner`, checked against the CPU region semantics
  (`regionsBeyond` plus the behind region) on sample points around corners, at
  extents 0.25, 1.5, 6 and 30. Include the issue's three-segment edge
  (30 → 4 → 2 → 0, 20° corner).
- Record layout: header values, point limit and cap, chord flags.
- Tail selection: which segments and fans fall in the fragment-clip tail, and
  that tagged copies carry the right offsets and leave other stroke vertices at −1.
- `drawPasses`/`appearanceDirt`: toggling constant width re-assembles indices only
  when inside outlines are on.
- Draw list: constant-width inside outlines use the fragment-clip parts;
  scaled-width ones keep today's.

## Verification outside the suite

- Screenshot comparison against `main`, as in the spike: spill past tips at 0.1×
  and 0.25×, and outline pixels inside the piece at 3–5×, on Fractal and Wavy.
  Scaled width must be unchanged.
- iPad 6th gen and Pixel 7a, constant width with inside outlines, ~1× zoom and
  whole-board zoom, `main` and the branch served from one origin under two paths.
  Record the numbers in the PR. Also check that scaled-width inside outlines match
  `main` on the iPad.

## Left to the builder

Names, module boundaries (the record builder can live beside `cornerCut` in
`inner-tails.ts` or in its own module), and how `StrokeParts` holds the two tail
sets.
