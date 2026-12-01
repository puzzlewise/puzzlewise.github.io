# Seam-tight merged groups: draw every group in the image frame (#771)

## Why

Inside a merged group the WebGL renderer sometimes leaves a single pixel of
table color on the seam between two mated pieces. The owner sees these on
real puzzles on his phone; they appear and disappear as the puzzle is panned
and zoomed.

The cause (established in #771): every piece's vertices are stored in its own
piece-local frame and every piece gets its own transform
(`scene.ts` `rebuildTransforms`: `tx = group.x + ox·cos − oy·sin` per piece).
A seam point is therefore computed twice in float32 — once as A's local point
through A's transform, once as B's through B's — and the two results differ in
the last bits. Pixel centers that land in that sliver are left uncovered.
Which pixels are hit depends on position and zoom, hence the flicker.

GPU rasterization is watertight for triangles that share an edge *exactly*:
same vertex values through the same arithmetic. The fix is to make both sides
of every seam feed the GPU identical numbers through identical math.

## Goals

- No table-color pixels on seams inside a merged group, at any zoom, pan or
  rotation, on any cut style.
- No change to how anything else looks: outlines, halos, AA fringe, photo
  mapping, debug overlay all render as before (sub-ulp position differences
  aside).

## Non-goals

- The doubled-fringe spots at stroke caps (#772, closed as not planned).
- Any change to the model, the save format, or game logic (merging, hit-test
  semantics, snapping).
- Restructuring the transform texture into per-group slots. Per-piece slots
  stay; pieces of one group simply get identical values.

## Anti-goals

- **No vertex rewrites or uploads on merge.** Merges must stay index- and
  transform-only (`sceneDirt` → `vertices: false`). Big `bufferSubData`
  writes stall on the iPad (#753).
- No measurable frame-time regression on the iPad 6th gen.
- No visible shift of pieces, outlines or halos.

## Approaches considered

1. **Meld merged pieces into one polygon** (union outline, re-triangulated
   per merge). Rejected: needs a polygon union and an earcut re-triangulation
   on every merge — earcut already degrades on dense outlines (#759) — plus a
   vertex upload per merge (the #753 stall). It fixes nothing the chosen
   approach doesn't.
2. **Weld seam vertices in each group's own frame**, rewriting the absorbed
   group's vertices on merge. Rejected: per-merge vertex rewrites and uploads.
3. **Chosen: store all geometry in the image frame and give every piece of a
   group one identical transform.** A group's pieces always sit at their home
   positions relative to each other, so the image frame is a valid shared
   frame for every group. Vertices never change after load; a merge only
   changes which transform values a piece gets. Picked by the owner in
   conversation.

## Design

### Frames

- **Image frame (home frame):** the puzzle image's coordinates, world units.
  A piece-local point `p` of piece `i` is `h = p − imageOffset_i` in the image
  frame (`-imageOffset` is the piece's home position; the fill's existing
  `a_imagePosition` attribute is already exactly this value).
- **Image frame → world**, for group `g` with rotation `R` (cos, sin):
  `world = R·h + T_g`.

### Vertex data (`geometry-store.ts`)

Every vertex position written to the main vertex buffer is in the image frame:
`x − imageOffset.x`, `y − imageOffset.y`, computed in double and stored in the
Float32Array once. This covers fills, strokes, AA fringe, tagged clip-tail
copies, and the mateless/debug stroke copies (which copy already-written
vertices). Normals, sides and kinds are unchanged. For fills and fringe the
`imagePosition` attribute keeps its current value, which now equals the
position. Strokes keep `-1` / clip tags there as today.

Stroke fragments read `v_imagePosition = local` for the corner clip test; with
positions in the image frame this becomes an image-frame point, so the clip
records must be in the image frame too:

- **Corner-clip records** (`corner-clip.ts` layout): shift the corner point
  (header texel `xy`) and each neighbor point (`xy` of the point texels) by
  `−imageOffset` when the record is added to the store. Directions, `invSin`,
  counts and flags are unchanged. The CPU twin `outsideCorner` is only used by
  tests on records as built; if a test feeds it store data, it must use the
  same frame as the points it tests.

Piece meshes on the CPU (`PieceMesh`: loops, bounds, edge outlines) stay
piece-local; hit-testing and halo bounds convert (below).

### Seam weld

Image-frame positions of the two sides of a seam must be **bit-identical
float32 values**. Two sources of difference:

- Double rounding of `p − imageOffset` on each side. Differences are ~1e-13
  and almost always collapse to the same float32, but not always.
- Stored mate geometry that differs at the 0.01 level: a non-canonical edge
  keeps its own `path` whenever `deriveMatePath` does not rebuild it
  byte-identically, which `serialization.ts` documents as a per-item fact.

Requirement: for every mated edge pair, the fill vertices of the
non-canonical side (`mateEdgeId < id`) take their image-frame float32
positions from the canonical side's corresponding points (reversed order),
whenever the two flattened polylines have the same point count and every
corresponding pair is within 0.015 world units (one 0.01 path quantum plus
slack). If either check fails, that edge is left as is. The tolerance is kept
that tight because the weld moves only the fill, not the same piece's own
fringe and outline, which also draw while the piece is loose. At 0.015 that
shift stays below the 0.025 the stroke simplification already introduces.
*(Builder's call, from the design review.)* Shared seam endpoints (where three or more
pieces meet) must resolve to one value too; the builder picks how (e.g. a
canonical value per endpoint taken from the lowest edge id touching it).

This weld changes only the float32 positions written to the vertex buffer,
not the triangulation, which stays on the piece-local loops.

### Transforms (`scene.ts`)

`rebuildTransforms` computes one transform per group and writes it to every
piece slot of that group:

- Reference piece: `layout[0]`, the same reference halos already use.
- `c = offset_ref + imageOffset_ref` (the group-local position of the image
  origin, from the reference piece).
- Normal: `T = group.position + R·c`.
- Rotation override: `T = anchor + R·(c − pivot)`.
- Write `cos, sin, T.x, T.y` (and the group slot) to every piece of the group.
  Values are computed once per group, so pieces of one group carry
  bit-identical transforms.

Pieces whose stored offsets deviate from home-relative positions (rounding at
merge time, ~1e-10 units) are drawn at exact home-relative positions. A save
with genuinely misaligned offsets would render aligned; that is acceptable
under the hostile-input rule, and #761 already aligns legacy saves.

### Consumers of the transforms

- **Main vertex shader:** unchanged (`world = R·position + T`).
- **Silhouette vertex shader:** unchanged; its `refLocal` becomes an
  image-frame point because every piece of the group shares the reference's
  transform.
- **Halo bounds** (`webgl-renderer.ts` `haloSource`): piece bounds are placed
  at home positions (`x = −imageOffset.x`, `y = −imageOffset.y`, as
  `solvedFills` already does) instead of `offset − ref offset`. Halo quads are
  then in the image frame, drawn through the reference slot as today.
- **Hit-test** (`hit-test.ts`): the inverse transform yields an image-frame
  point; add the piece's `imageOffset` to get the piece-local point before the
  bounds and even-odd tests.
- **Debug overlay** (`debug-overlay.ts`): piece elements are laid out
  piece-local; prepend a translation by the piece's home position
  (`−imageOffset`) to the CSS matrix, or lay the elements out in the image
  frame. Builder's call.

### Precision

Image coordinates are at most about 1080 world units (`DISPLAY_WIDTH`; older
or custom puzzles may be somewhat larger). float32 spacing just above 1024 is
about 1.2e-4 units; at zoom 5 and DPR 3 (15 px per unit) that is about
0.002 px of absolute position error, and it is the same on both sides of a seam, so it
cannot open a crack.

## Verification

- **Unit tests:**
  - All pieces of a group get bit-identical transform values, with and without
    a rotation override.
  - Mated seam vertices in the vertex buffer are bit-identical float32 pairs,
    including a pair whose stored paths differ at the 0.01 level.
  - Hit-test and halo bounds give the same results as before for a fixture,
    with ±1e-6 tolerance where floating-point order changed.
  - Clip records: `outsideCorner` gives the same answers as before at test
    points kept away from clip boundaries. Exact coordinate comparison doesn't
    work here, because the records are float32 and their image-frame values
    can't match the old ones to 1e-6.
- **Crack measurement, before and after**, with a throwaway Playwright
  harness (not committed), the method from #771: WebKit, blank puzzles,
  solved single group, zoom 0.3–5 in several steps, count table-color pixels
  inside the group. Puzzles: Wavy 8×6, traced Classic 16×12 and Triangles 4×3
  over several seeds, plus a free-rotation group at a non-axis angle (for
  example 37°). Expected after: 0 everywhere. Also run Chromium with
  SwiftShader, which showed more cracks before.
- **Visual parity:** screenshots before and after of a mixed scene (loose
  pieces, a merged group, selection glow, drag shadow, inner outline,
  constant width, debug view). Differences should be limited to seam pixels.
- **Devices:** the USB Pixel and the iPad. Crack check plus frame time while
  dragging a large group on the iPad 6th gen. Then the owner checks on his own
  phone.

## Left to the builder

- How the seam weld maps fill vertices to edge points, and how shared
  endpoints get one value.
- Where the image-frame shift happens (in `GeometryStore.write` or upstream
  in the mesh builders), as long as the CPU-side `PieceMesh` stays
  piece-local.
- The debug overlay approach.
- Test fixture construction.
