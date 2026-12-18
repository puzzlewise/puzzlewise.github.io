# Ripples cut style (joined rings) — design

Covers the first of two PRs: a dev-only preview of the cut inside the
Composable style. The public "Ripples" style is a later PR, outlined at the end.

## Intent

A cut whose pieces follow concentric rings around one to three centres, like
ripples on water. Where two sets of rings meet, nothing is cut along the
dividing line. The bands run into each other, and the piece at each crossing
belongs to both sets and bends where they meet.

Adrian picked this from a round of mock-ups as the first new cut style to
build. The preview exists so he can play it and judge the look and feel before
anything is offered to players.

## Goals

- A `ripples` base cut in the topology pipeline, playable from the Composable
  dialog on dev deploys.
- The look Adrian approved: joined rings, no cut along the dividing line.
- Pieces of even size, no slivers, and a piece count close to the chosen size.
- Dialog controls for exploring it: number of centres, centre spacing, piece
  proportion, seam piece size.
- Safe against crafted links. Registering a base cut makes it reachable on
  production through a Composable share link.

## Non-goals

- A "Ripples" entry in the style picker, help text, analytics changes, a fixed
  preset. All of that is the second PR.
- A promise that preview puzzles reproduce across builds (see Preview status).
- Borderless.
- Knob shapes tuned for curved edges.
- Cutting the large piece where the first bands of two centres join.

## Anti-goals

- Slivers hidden by auto-grouping. A small piece glued to a neighbour at the
  start still shows its outline and hides the defect from the tests.
- A change to any shared pipeline module (`dcel.ts`, `apply-tabs.ts`,
  `curve-clamp.ts`, `curve.ts`). Both geometry digests must stay green without
  re-recording.
- Thresholds loosened quietly. If the real pipeline cannot meet the numbers
  under Tested outcome, the builder reports back.

## Approaches

**A. A new base-cut generator in the topology pipeline (chosen).** The
generator returns curves; the framework already finds intersections, builds
faces, adds knobs with collision rejection, and hands pieces to rendering and
saving. Wavy and Triangles work this way. Throwaway probes in the real pipeline
confirmed it carries this geometry: with rings clipped to the frame the piece
areas summed to the frame within 0.32 % (one centre) and 0.09 % (two joined
centres), ring ends meeting on a dividing line merged into one vertex, and
traced knobs were accepted on 94–98 % of edges.

**B. A stand-alone generator that builds piece outlines directly, as Fractal
does.** Full control over each outline, but it would need its own knobs,
collision handling and piece extraction. Nothing in the look needs that.

**C. A sine grid bent into polar coordinates.** Rows become rings, columns
become spokes. The spokes divide every ring into the same number of pieces, so
outer pieces come out many times longer than inner ones, and there is no way
to express a second centre.

Within A, three ways to handle two centres were mocked up: a cut along the
dividing line, rings that cross each other, and joined rings. Adrian rejected
the first two and chose joined rings.

Adrian also approved shipping it dev-only inside Composable first.

## What Adrian decided

- Joined rings, as in the mock-ups he pointed at.
- Pieces that span a dividing line are the same size as other pieces by
  default, with a control in the Composable dialog to change that.
- Centres sit a whole number of band widths apart.
- Dev-only first, as a third base cut in the Composable dialog.

Everything else in this document is a call made while writing it. The
substantial ones are listed under Calls made here.

## Design

### Terms

- **Band width `w`**: the distance between neighbouring rings.
- **Region**: each centre owns the part of the frame nearer to it than to any
  other centre.
- **Dividing line**: the border between two regions. It is never cut.
- **Band `k`**: the area between ring `k` and ring `k+1` (radii `k·w` and
  `(k+1)·w`). Band 0 is the disc inside ring 1 and is one piece.
- **Normal piece**: area `w · s`, where `s = proportion · w` is the intended
  piece length along a ring.
- **Bridge**: the first band that reaches across between two centres. It is
  one piece and larger than normal.

### The generator

`src/puzzle/topology/ripples-cut-generator.ts`, a `BaseCutGenerator` with
`id: 'ripples'`, registered in `generator-registry.ts`. It follows
`triangular-cut-generator.ts` where the two overlap: border curves first (top,
right, bottom, left), every interior curve clipped to the frame, exactly one
outer `random()` draw seeding a local `createSeededRandom`, config read through
one coercing helper.

`supportsBorderless` stays falsy. `expectedPieceCount` is not implemented: the
count depends on the frame and the seed, not on config alone.

Curves are arcs and straight radial cuts. `Curve` has no arc constructor, so
arcs are cubic Béziers of at most 45° each (`k = 4/3 · tan(Δ/4) · r`). Rings
must be clipped to the frame: a probe with unclipped rings produced extra faces
and a 900 % area error.

### Config

Opaque to the framework, coerced and clamped inside the generator. `cols` and
`rows` are injected by the topology generator as for every base cut.

| key | meaning | range | default |
|---|---|---|---|
| `centers` | number of centres | 1, 2, 3 | 2 |
| `spacing` | distance between centres, in band widths | odd integers 3–15 | 9 |
| `proportion` | piece length ÷ band width | 1.0–3.0 | 1.875 |
| `seam` | area of a piece spanning a dividing line, in normal pieces | 0.5–2.5 | 1 |

Any value that is missing, not a finite number, or out of range falls back to
the default or the nearest bound. An even or fractional `spacing` moves to the
nearest odd integer.

Keys and identifiers use American spelling (`centers`), as all code in this
repo does. Dialog labels follow the app's British copy ("Centres").

With three centres, `spacing` is the longest of the three distances. The other
two are picked by the seed from the odd values between 3 and `spacing` that
form a triangle with no angle above 120°.

### Rules for where things go

Numbers are the ones the mock used. They are starting points, not contracts.

1. **Band width.** `w = sqrt(frame area ÷ (cols · rows · proportion))`, then
   adjusted by the search in rule 8.
2. **Spacing.** Every pair of centres is an odd number of band widths apart.
   The midpoint between two centres then falls in the middle of a band. With
   an even number it falls on a ring, and the two rings there only touch.
3. **Centre placement.** Centres are picked by the seed inside the frame, at
   least `0.5 w` from every border, and a candidate layout is accepted when:
   - no ring stops just short of a border. Measured from a centre straight to
     a border (where that point lies in the centre's own region), the distance
     is either under `w` or at least a quarter of a band past the last ring
     before it. Otherwise a thin strip of band is squeezed between ring and
     border;
   - with three centres, the point where the three regions meet is at least
     `0.2 w` from the nearest ring.

   Up to a fixed number of candidates are tried (mock: 1500). If none passes,
   the best one is used. If no candidate fits inside the frame at all,
   `spacing` drops by 2 until it reaches 3, then the centre count drops by
   one. One centre always fits.
4. **Rings.** Circles of radius `k·w` around each centre, kept only inside
   that centre's region. Rings of equal number from two centres end at the
   same point on the dividing line, which is what joins them.
5. **No small caps.** A ring arc (followed across dividing lines) that would
   cut off less than 0.4 of a normal piece between itself and the frame is not
   emitted. This is what happens at most frame corners, where a dividing line
   reaches a border, and at a three-region meeting point. The cut-off area
   becomes part of the band inside it.
6. **Radial cuts.** Straight cuts along a radius divide each band into pieces.
   - A cut stays inside one region. It never crosses a dividing line.
   - It runs from ring `k` to ring `k+1`, or to the frame where the band is cut
     short by a border, provided it is at least `0.35 w` long and does not end
     within `0.12 w` of where ring `k+1` meets the frame.
   - Cuts are placed by area: along each stretch of band, so that every piece
     gets about one normal piece of area, with ±10 % seeded variation.
   - The piece spanning a dividing line gets `seam` normal pieces of area in
     total, half from each side.
   - A cut keeps at least `0.25 s`, measured along the ring, from any point
     where a ring meets a dividing line or the frame, and from the cuts of the
     neighbouring band on the ring they share.
   - A cut that would leave a piece under 0.4 of a normal piece is dropped.
7. **Bridge.** Left whole, as in the approved mock-ups, and kept as small as
   rule 6 allows. Expect about 3–6 normal pieces of area.
8. **Piece count.** The generator can count its own pieces exactly: start at
   one, add one per ring (a ring followed across dividing lines counts once),
   add one per radial cut unless that cut is the first link between two curves
   that were not yet connected. It builds the layout for a fixed list of
   band-width factors (mock: 0.76 to 1.09 in steps of 0.03), restarting the
   local PRNG for each, and keeps the one whose count is nearest `cols · rows`.
   Ties go to the factor nearest 1.

### Limits for crafted input

A Composable link carries `cf.bg` (any registered base cut) and `cf.bgc` (an
object whose numbers are only checked for being finite). `decodePayload`
clamps a link's grid to 16 per side (`MAX_LINK_GRID_DIM`, 256 pieces) and its
image to 8192 px per side, with no limit on aspect ratio. The topology
generator injects `cols` and `rows` after spreading `cf.bgc` and clamps each to
64 as a backstop for every other route. The generator does not rely on either:
it caps its own piece target, above the largest real puzzle (192) and the
largest a link can ask for (256).

- Every config value goes through the coercing helper.
- Hard caps on rings per centre and on total curves, in the spirit of
  `TARGET_MAX_CURVES` and `MAX_ROWS` in the triangular generator. When a cap
  is reached the generator stops adding rings and cuts. Real puzzles must stay
  clear of the caps: a 192-piece 20:1 panorama needs roughly 90 rings from one
  centre.
- Every loop has a fixed bound: layout candidates, band-width factors, angular
  samples per band.
- A frame too small or thin for any ring yields the four border curves only.

The requirement is the repo's usual one: no freeze, no throw past the load
path. A degraded puzzle is fine.

### Composable dialog

In `buildComposableSlidersSection` (`src/ui/new-game-dialog.ts`) the "Base
cut" row gains a third option, `Ripples`, with its own control container
(`composable-ripples-controls`) switched by `applyBaseCutVisibility`:

- **Centres**: segmented row `1` | `2` | `3`.
- **Centre spacing**: slider 3–15, step 2.
- **Piece proportion**: slider 1.0–3.0, step 0.125 (so the default 1.875 is a
  slider position).
- **Seam piece size**: slider 0.5–2.5, step 0.1.

The sine sliders, the triangular controls and Borderless are hidden while
Ripples is selected. Tab style stays shared.

`src/game/composable-config.ts`: `ComposableBaseCut` gains `'ripples'`,
`ComposableSliderPreference` gains the four values, `parseComposableConfig`
clamps them the way it clamps `jitter`, and
`composableGeneratorConfigForNewGame` emits
`{ baseCutGenerator: 'ripples', baseCutConfig: { centers, spacing, proportion, seam }, borderless: false }`.
`minPieceArea` keeps its default.

### What needs no change

- Share links: `bg: 'ripples'` and `bgc` round-trip through the existing
  generic path.
- Saves: the Composable config is stored as an opaque object.
- Rotation: Composable already rotates freely.
- Dev console: `__newComposableGame({ baseCutGenerator: 'ripples', … })`.
- Help text: Composable is dev-only and undocumented.

### Preview status

Until the public style ships, the generator's output for a given seed may
change between builds. No geometry digest is added for it in this PR. A save
or link made with one preview build may load as a different puzzle on a later
one. The builder checks that such a save fails safely through the existing
paths and adds nothing new for it.

### Analytics

No new events or properties. One doc comment in `src/analytics/umami.ts` lists
the base cuts that declare no expected piece count and calls Venn "the other"
one. Registering `ripples` makes that sentence wrong; correct it, and add
`ripples` to the `it.each` in `generator.test.ts` that pins which generators
declare no count.

### Tested outcome

A kept test runs the generator through the real pipeline (`buildDCEL`, face
extraction) at 24, 48, 96 and 192 pieces, on 4:3, 3:4, 3:1 and 9:20 frames,
for one, two and three centres, over several seeds, with `spacing`,
`proportion` and `seam` at their defaults, and asserts:

- piece areas sum to the frame area within 0.5 %;
- the generator's own count equals the number of faces;
- the count is within 10 % of `cols · rows`, or within 3 pieces at the smaller
  sizes;
- no piece is under 10 % of the median piece area, and at most two are under
  25 %;
- the largest piece is at most 4 times the median with one centre, 7 times
  with two, 10 times with three.

These numbers come from a throwaway mock that drew the rules above and
measured the result by flood fill: 576 puzzles, the same sizes, frames and
centre counts, 12 seeds each. It gave counts of 22–26, 45–52, 91–101 and
183–200; no piece under 10 % of the median with one centre; a largest piece of
at most 3.6, 6.5 and 9.3 times the median for one, two and three centres. The
mock is not the real pipeline, and it had defects of its own: one three-centre
run in 192 produced two nearly coincident cuts, and layouts that failed rule 3
left specks at the three-region point. Treat the thresholds as the target and
report back if the real pipeline cannot meet them.

The mock measured the default `spacing`, `proportion` and `seam` only, so the
size thresholds apply there only. At the ends of each control's range the test
asserts correctness alone: areas sum to the frame within 0.5 % and the
generator's count equals the number of faces. How the pieces look out there is
what the preview is for.

The mock's source and pictures are kept outside the repo's history, in
`.superpowers/ripples-mock/` of the main checkout (gitignored, so it may be
absent). `earlier/ripples-joined.png` is the picture Adrian approved.
`out/rules-sheet.png` is a check sheet drawn afterwards with the rules in this
document, so it already shows calls 4 and 5. Where this document leaves a rule
open, the plan pins what the mock did.

Other kept tests:

- Generator contract, mirroring `triangular-cut-generator.test.ts`: id, border
  curves first, exactly one outer draw whatever the config, same input gives
  identical curves, all endpoints inside the frame, hostile config values
  (`NaN`, `Infinity`, negatives, strings, huge numbers, extreme frames) never
  throw and stay within the caps.
- Dialog: selecting Ripples shows its controls and hides the others;
  `getValues()` returns the four values.
- Config: clamping of stored values, the emitted generator config, share-link
  round trip of `bg: 'ripples'`.
- `src/test-helpers/generated-fill-cases.ts` gains Composable ripples cases so
  the fill and outline suites cover arc edges.

Fixtures that build a full `ComposableSliderPreference` need the new fields;
the compiler finds them.

## Calls made here

1. **Odd spacing only.** "A whole number of band widths" is implemented as
   odd numbers. At 8 and 10 the two middle rings only touch, which the mock
   showed as specks and pinched pieces.
2. **Three centres stay**, with the meeting-point rule and the fallback to
   fewer centres when nothing fits. Their bridge pieces run larger than with
   two centres.
3. **Piece proportion instead of band width** as the control. The size
   buttons already set how big pieces are; the open question is their shape.
4. **Small corner caps are not cut off.** The approved pictures had tiny
   pieces in some frame corners. Those now belong to the neighbouring piece.
5. **Cuts may end on the frame.** Without this, a band running along a border
   stayed one long piece.
6. **Band width is searched** to hit the piece count, instead of accepting
   whatever the area formula gives. Without it the mock came out 4–25 % short.
7. **The bridge stays whole.** One cut on the line between the two centres
   would halve it. Not asked for, and the approved pictures show it whole.
8. **No auto-grouping of slivers.** They are prevented by the rules above and
   caught by the test.
9. **Preview status** as written above, including that the cut is loadable on
   production from a hand-made link.
10. **Thresholds come from the mock**, not from the real pipeline.
11. **Size thresholds hold at the default control values only.** With a slider
    at the end of its range the test checks that the puzzle is correct, not
    that its pieces are even.

## Left to the builder

- Data structures, sampling resolution, how arcs are split into curves, and
  whether cuts end on a ring as a shared vertex or a T-junction.
- The constants in the rules, where the test passes with other values.
- The values of the caps, measured: report the worst-case generation time for
  a crafted link, and the time for a real 192-piece puzzle.
- Whether Centre spacing is disabled or just ignored with one centre.
- Whether cuts under an omitted cap extend to the frame or are left out.

## Later: the public style (second PR, not planned here)

After the preview has been played: a `ripples` entry in `CutStyle` with a
fixed preset, its own config key and share-link wire key, traced knobs, help
text, analytics, and a geometry digest that freezes the output. The Triangles
style is the template for the touch points.
