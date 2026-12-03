# Seam-tight merged groups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the single-pixel table-color cracks on seams inside merged groups (#771) by drawing every piece in the image frame with one shared transform per group, and welding seam vertices to identical float32 values.

**Architecture:** Vertex positions in the main vertex buffer move from piece-local to image-frame coordinates (`local − imageOffset`), fixed at load. `Scene` writes one image-frame→world transform per group to every piece slot of the group. The consumers of piece-local coordinates convert: hit-test, debug overlay, halo bounds and corner-clip records. A load-time seam weld makes both sides of every mated edge write bit-identical float32 fill positions.

**Tech Stack:** TypeScript, WebGL2, Vitest. Run tests through fnm so `.nvmrc` (Node 22) applies: `/Users/bot/homebrew/bin/fnm exec npm test -- <path>`.

**Spec:** `docs/superpowers/specs/2026-12-01-group-frame-seams-design.md`

## Global Constraints

- No vertex rewrites or uploads on merge: merges stay index- and transform-only (`sceneDirt` keeps `vertices: false`).
- `PieceMesh` (loops, bounds, edge outlines) stays piece-local. Only what goes into the GPU buffers and the clip texture changes frame.
- Image frame: a piece-local point `p` of piece `i` is `p − imageOffset_i`.
- Per-piece transform slots stay. Pieces of one group get bit-identical `cos, sin, tx, ty`.
- Weld tolerance `SEAM_WELD_TOLERANCE = 0.015` world units.
- No new comments beyond category 5/6 (see CLAUDE.md). Code is American English.
- After Task 1 the app draws pieces displaced until Task 2 lands. Do no visual or device checks before Task 2.

## Review Focus

1. **A group whose stored offsets are not home-relative.** This covers test fixtures, hand-edited saves, and `makeMatedPiecePair`, whose pieces both have `imageOffset (0,0)`. Expected: each piece still renders at its stored offset, as today. Plan decision (refines the spec's "render exactly home-relative"): a piece whose `offset + imageOffset` differs from the reference piece's by more than `HOME_ALIGN_EPSILON = 1e-3` keeps its own transform. Pinned by a Task 2 test.
2. **Rotation-override drags** (the completion spin and free rotation while dragging). Expected: the pivot stays pinned and all pieces share one transform. Pinned by a Task 2 test.
3. **Junctions where three or four pieces meet.** Expected: every piece's fill vertex at the junction gets the same float32 value. Pinned by a Task 3 test.
4. **Pieces whose fill was omitted** (fill budget exhausted, earcut failure, spiky outline). Expected: the weld skips them without throwing, and their strokes still draw. Pinned by a Task 3 test.
5. **Halo of a group under a rotation override or with a misaligned piece.** Expected: halo bounds still cover every piece. Pinned by a Task 2 test on the bounds helper.

---

### Task 1: Image-frame vertex data and clip records

**Files:**
- Modify: `src/renderer/webgl/geometry-store.ts` (`write`, `addFill`, `addClipRecord`)
- Modify: `src/renderer/webgl/corner-clip.ts` (add `shiftClipRecord`)
- Test: `src/renderer/webgl/geometry-store.test.ts`, `src/renderer/webgl/corner-clip.test.ts`

**Interfaces:**
- Produces: `GeometryStore.addFill(mesh: PieceMesh, positions?: Float32Array): void`. `positions` holds image-frame xy pairs, one per fill vertex. When absent, the store computes `Math.fround(x − imageOffset.x)`, and likewise for y.
- Produces: `shiftClipRecord(record: Float32Array, dx: number, dy: number): Float32Array` in `corner-clip.ts`. Returns a copy with the header point (texel 0 `xy`) and every neighbor point (texels `CLIP_HEADER_TEXELS…` `xy`) shifted. The direction texel (texel 1) and all other components are unchanged.

- [ ] **Step 1: Update and add the failing tests**

In `geometry-store.test.ts`:
- `fill vertices carry local position, …` → rename to `fill vertices carry their image-frame position as both position and image position, …`. For piece 1 (`imageOffset (−100, 0)`), expect `position: [x + 100, y]` and `imagePosition: [x + 100, y]`.
- `fill vertices take the given image-frame positions when provided`: call `addFill(mesh, positions)` with `positions[i] = 1000 + i` and expect each vertex position to be `[positions[2i], positions[2i+1]]`.
- `stroke vertices carry centers, …`: expect `position` to be the stroke center minus the piece's `imageOffset`. Normals and sides are unchanged.
- `fringe vertices keep the image position`: expect `imagePosition` to equal `position`.
- `clip records are stored in the image frame`: add strokes for piece 1 with `bothSharp()`, read `clipRecords().data`, and expect the header `x` to equal the stroke's `startClip[0] + 100`. Expect the texel-1 values to equal the stroke's.

In `corner-clip.test.ts`:
- `shiftClipRecord moves points, not directions`: build a record with `cornerClip`, shift it by `(5, −7)`, and compare texel by texel.
- `outsideCorner answers the same for shifted records at shifted points`: test 20 points kept at least `0.1` from the clip boundaries, against both the original and the shifted record.

- [ ] **Step 2: Run them to see them fail**

Run: `/Users/bot/homebrew/bin/fnm exec npm test -- src/renderer/webgl/geometry-store.test.ts src/renderer/webgl/corner-clip.test.ts`
Expected: the new and renamed tests FAIL. The rest pass.

- [ ] **Step 3: Implement**

- In `write`, store `x − info.imageOffset.x`, `y − info.imageOffset.y` as the position. For non-stroke kinds, write the same values to `imagePosition`. Strokes keep `-1` there.
- Give `addFill` the optional `positions` argument. It writes those values as both position and image position.
- In `addClipRecord`, store `shiftClipRecord(record, −imageOffset.x, −imageOffset.y)`. `clipTails` needs the piece's `info` passed through.
- `taggedCopy` and the stroke copies already reuse `write` or `copyWithin`, so they need no change.

- [ ] **Step 4: Run the renderer tests**

Run: `/Users/bot/homebrew/bin/fnm exec npm test -- src/renderer/webgl`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/webgl/geometry-store.ts src/renderer/webgl/geometry-store.test.ts src/renderer/webgl/corner-clip.ts src/renderer/webgl/corner-clip.test.ts
git commit -m "refactor(renderer): store vertex positions and clip records in the image frame (#771)"
```

### Task 2: One image-frame transform per group, and its consumers

**Files:**
- Modify: `src/renderer/webgl/scene.ts` (`constructor`, `rebuildTransforms`, new `imageOffsetOf`, `HOME_ALIGN_EPSILON`)
- Modify: `src/renderer/webgl/hit-test.ts`
- Modify: `src/renderer/webgl/debug-overlay.ts`
- Modify: `src/renderer/webgl/halo-atlas-plan.ts` (new `groupSilhouetteBounds`)
- Modify: `src/renderer/webgl/webgl-renderer.ts` (`haloSource` uses `groupSilhouetteBounds`)
- Test: `scene.test.ts`, `hit-test.test.ts`, `debug-overlay.test.ts`, `halo-atlas-plan.test.ts`

**Interfaces:**
- Consumes: Task 1's image-frame vertex positions.
- Produces:
  - `Scene.imageOffsetOf(pieceId: number): Point | undefined`.
  - `export const HOME_ALIGN_EPSILON = 1e-3` in `scene.ts`.
  - Transform semantics: slot values map an image-frame point `h` to world as `R·h + (tx, ty)`.
  - `groupSilhouetteBounds(pieces: readonly { bounds: Bounds; offset: Point; imageOffset: Point }[], stroke: boolean): Bounds` in `halo-atlas-plan.ts`. It returns the bounds in the image frame of `pieces[0]`, placing piece `k` at `offset_k − offset_0 − imageOffset_0`.

`rebuildTransforms` for one group, with `ref = layout[0]` and `c_k = offset_k + imageOffset_k`:

```
shared = |c_k − c_ref| ≤ HOME_ALIGN_EPSILON (both axes)
c = shared ? c_ref : c_k
T = override ? anchor + R·(c − pivot) : position + R·c
```

Compute the `c_ref` transform once per group and write the same numbers to every shared piece.

- [ ] **Step 1: Update and add the failing tests**

In `scene.test.ts`, add a helper `worldOfLocal(t: Float32Array, slot: number, imageOffset: Point, p: Point): Point`, which applies the slot to `p − imageOffset`. Then:
- Re-express `piece transform maps local (0,0) to group.position + offset for rotation 0`, `rotation 90 rotates about the group origin` and `rotation override rotates about the pivot, …` through `worldOfLocal`, keeping their expected world points.
- `pieces of a home-aligned group share bit-identical transforms`: use `makeRectPiece` ids 0–2 (home x = 0, 100, 200) in one group with offsets `0, 100.0000000001, 200`, rotation 33. Slots 0–2 must hold identical values for components 0–3, both with and without `setRotationOverride(…, 50, {x: 10, y: 20})`.
- `a piece whose offset is not home-relative keeps its own transform`: `makeMatedPiecePair` (both `imageOffset (0,0)`) merged through `mergePair`. Expect `worldOfLocal` for piece 1's local (0,0) to be at group position + (100, 0), and slots 0 and 1 to differ.

In `hit-test.test.ts`:
- Existing tests must pass unchanged.
- Add `hits pieces of a rotated, home-aligned group by their own outline`: two `makeRectPiece`s merged at offsets (0,0) and (100,0), rotation 30. Points 10 units inside each piece's world-space center hit that piece.

In `debug-overlay.test.ts`:
- Existing matrix expectations must pass unchanged. The overlay keeps writing the piece-local → world matrix.

In `halo-atlas-plan.test.ts`:
- `groupSilhouetteBounds places pieces relative to the reference's image frame`: two pieces with `bounds 0..100`, offsets (0,0) and (100,0), imageOffsets (−300,0) and (−400,0). Expect `{ minX: 300, maxX: 500, minY: 0, maxY: 100 }` without stroke, and the same grown by `OUTLINE_HALF_WIDTH` with stroke.

- [ ] **Step 2: Run them to see them fail**

Run: `/Users/bot/homebrew/bin/fnm exec npm test -- src/renderer/webgl`
Expected: the new and re-expressed tests FAIL. Hit-test and debug-overlay tests also FAIL, because Task 1 changed the frame.

- [ ] **Step 3: Implement**

- **Scene:** store `imageOffset` per piece from `state.pieces` in the constructor, add `imageOffsetOf`, and rewrite `rebuildTransforms` as above.
- **Hit-test:** after the inverse transform, add the piece's `imageOffsetOf` to get the local point.
- **Debug overlay:** keep the per-piece `imageOffset` in `OverlayPiece`. Write `x = tx − (cos·io.x − sin·io.y)` and `y = ty − (sin·io.x + cos·io.y)`, so element matrices are unchanged.
- **Halos:** `haloSource.bounds` calls `groupSilhouetteBounds` with each layout entry's mesh bounds, offset and `scene.imageOffsetOf(id)`.

- [ ] **Step 4: Run all tests, lint, and build**

Run: `/Users/bot/homebrew/bin/fnm exec npm test && /Users/bot/homebrew/bin/fnm exec npm run lint && /Users/bot/homebrew/bin/fnm exec npm run build`
Expected: all PASS.

- [ ] **Step 5: Smoke-check in the browser**

Run the dev server from the worktree, open a new game in WebKit, solve it with the debug Solve, and screenshot. Expected: the solved picture renders whole, with outline and halo in place. Then drag a loose piece and check it follows the pointer.

- [ ] **Step 6: Commit**

```bash
git add src/renderer/webgl
git commit -m "fix(renderer): draw each group through one image-frame transform (#771)"
```

### Task 3: Seam weld

**Files:**
- Create: `src/renderer/webgl/seam-weld.ts`
- Modify: `src/renderer/webgl/webgl-renderer.ts` (`installGame`: weld after `buildFills`, pass positions to `addFill`)
- Test: `src/renderer/webgl/seam-weld.test.ts`

**Interfaces:**
- Consumes: `GeometryStore.addFill(mesh, positions?)` from Task 1.
- Produces:
  - `export const SEAM_WELD_TOLERANCE = 0.015`.
  - `export function weldSeams(pieces: readonly Piece[], meshes: readonly PieceMesh[]): Map<number, Float32Array>`. It maps a piece id to the image-frame fill positions for every fill vertex of that piece. Pieces with no fill vertices are absent.

Algorithm (my call within the spec's "builder picks how"; it also covers 3- and 4-piece junctions):
1. Seam vertices are fill vertices whose coordinates equal `Math.fround` of a point on one of the piece's mated edge polylines (`mesh.edgeOutlines`, with the edge's `mateEdgeId ≥ 0`).
2. Process pieces in ascending id. For each seam vertex, take `h = x − imageOffset` in double.
3. Look up the nearest point registered by a **different** piece within `SEAM_WELD_TOLERANCE`, using a hash grid with cell size `0.05` and a 3×3 cell search. If one is found, take its stored float32 pair. Otherwise register `(Math.fround(h.x), Math.fround(h.y))` under this piece.
4. Non-seam vertices get `Math.fround(h)`.

This departs slightly from the spec's per-edge, point-count-checked mapping. Points of a pair with different point counts still weld where they coincide, which can only remove cracks.

- [ ] **Step 1: Write the failing tests**

In `seam-weld.test.ts`:
- `welds a seam whose stored geometry differs at the 0.01 level`: two mated 100×100 pieces built with `makePiece`, with A at home (0,0) and B at home (100,0). B's local left-edge points are at x = 0.01. Expect every B seam vertex's welded pair to equal A's corresponding pair exactly, compared as `Float32Array` elements.
- `leaves points further apart than the tolerance alone`: same, with x = 0.05. Expect B's pairs to equal `Math.fround(x − imageOffset)`.
- `gives all pieces at a four-piece junction one value`: a 2×2 grid of mated squares. Perturb the shared center point by 0.004, 0.008 and 0.012 in three pieces' local geometry, and expect all four pieces' center vertices to be identical.
- `matches every seam of a generated puzzle bit for bit`: `finalizePieceGeometry(generateProceduralPuzzle(8, 6, { width: 1080, height: 722 }, 7))`. For every mated edge pair, every point on one side has a welded pair identical to the welded pair at the matching point on the other side.
- `skips pieces without a fill`: build one mesh with `buildPieceFill(piece, 0.1, false)` and expect the map to have no entry for that piece and no throw.
- `never welds two vertices of the same piece`: a piece whose mated edge has two points 0.01 apart, with no mate present. Expect both to keep their own `Math.fround` values.

- [ ] **Step 2: Run them to see them fail**

Run: `/Users/bot/homebrew/bin/fnm exec npm test -- src/renderer/webgl/seam-weld.test.ts`
Expected: FAIL (module missing).

- [ ] **Step 3: Implement `weldSeams` and wire it**

In `installGame`, call `const welded = weldSeams(state.pieces, meshes)` after `buildFills`, then `store.addFill(mesh, welded.get(mesh.pieceId))`.

- [ ] **Step 4: Run all tests, lint, and build**

Run: `/Users/bot/homebrew/bin/fnm exec npm test && /Users/bot/homebrew/bin/fnm exec npm run lint && /Users/bot/homebrew/bin/fnm exec npm run build`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/webgl/seam-weld.ts src/renderer/webgl/seam-weld.test.ts src/renderer/webgl/webgl-renderer.ts
git commit -m "fix(renderer): weld seam vertices to identical float32 positions (#771)"
```

### Task 4: Measure and verify (no code committed)

**Files:**
- Create, untracked: a Playwright script under `/tmp/seams771/`, using WebKit from `~/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` and `playwright-core` from the npx cache, as in the #772 measurement.

- [ ] **Step 1: Crack count before and after**

Run against `origin/main` (a temporary worktree) and against the branch, using the same seeds:
- **Setup:** WebKit 1200×800 at DPR 1. Blank puzzles. Solved single group, written as a progress save with all pieces at home offsets.
- **Puzzles:** Wavy 8×6, traced Classic 16×12 and Triangles 4×3, three seeds each.
- **Scale and rotation:** zoom 0.3, 0.5, 0.8, 1.3, 2.2, 3.7 and 5. Rotation 0, plus 37 under free rotation.
- **Metric:** pixels of table color inside the group's interior, meaning a mask of piece pixels eroded by 2 px.

Repeat with Chromium (`--use-angle=swiftshader`).
Expected: main shows some cracks. The branch shows 0 everywhere.

- [ ] **Step 2: Visual parity**

Take before/after screenshots of one save covering:
- loose pieces and a merged group
- a selected group and a dragged group
- inner outline and constant width
- debug view

Diff them. Expected: differences only on seam pixels. Bring any other difference to the owner with side-by-sides.

- [ ] **Step 3: Devices**

- Pixel over USB (`adb reverse`, localhost) and iPad (LAN IP). On both, assert the asset hash and that no service-worker update is pending before measuring.
- Crack check by eye at several zooms.
- iPad 6th gen: frame time while dragging a 100+ piece group, and new-game install time, before vs after.

Expected: no cracks, and no frame-time or install-time regression.

- [ ] **Step 4: Report**

Give the owner the numbers. Ask them to check on their own phone, then open the PR.
