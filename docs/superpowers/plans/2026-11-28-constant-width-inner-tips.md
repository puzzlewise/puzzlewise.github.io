# Inner-outline tips at the drawn width — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** With inside outlines and constant width both on, sharp convex tips neither spill past the tip nor thin toward it, at every zoom (#758).

**Architecture:** In that mode only, tail triangles near sharp corners are drawn whole. They are tagged with offsets into a float texture of corner records, and the stroke fragment shader discards fragments in the regions outside the piece, evaluated at the drawn extent. Scaled-width inside outlines keep today's CPU-cut tails. `DrawPasses` gets a flag that picks between the two tail sets.

**Tech Stack:** TypeScript, WebGL2 (GLSL ES 3.00), Vitest (jsdom).

**Spec:** `docs/superpowers/specs/2026-11-28-constant-width-inner-tips-design.md`

**Reference code:** the spike in `/Users/bot/src/puzzlewise-758` (uncommitted, branch `spike/758-fragment-clip`). It implements the same records, tails, shader and texture, with experiments (`USE_FRAGMENT_CLIP`, `u_clipMode`, early exit, a three-texel header) that this plan drops. Read it; do not copy the experiments.

## Global Constraints

- Scaled-width inside outlines and outer outlines must produce exactly today's index lists and vertices, except that stroke vertices' `imagePosition` becomes −1.
- No `flat` varyings (Safari 17 bug, `shaders.ts`; `shaders.test.ts` enforces it).
- Record layout: 2 header texels, then one texel per point, at most `CLIP_MAX_POINTS = 64` points; texture width `CLIP_TEXTURE_WIDTH = 1024`, RGBA32F, NEAREST, read with `texelFetch`.
- `CLIP_MAX_EXTENT = 40` units (≥ `(OUTLINE_HALF_WIDTH + 0.5) / MIN_SCALE`, the largest drawn extent at DPR ≥ 1).
- The clip texture uses texture unit `CLIP_TEXTURE_UNIT = 6`.
- Comment policy in `CLAUDE.md`: categories 5–6 only. American English in code.
- Run tooling through fnm so `.nvmrc` (Node 22) applies: `/Users/bot/homebrew/bin/fnm exec npx vitest run <file>`, `… fnm exec npm run lint|build|test`.

## Review Focus

1. Toggling "Same width at any zoom" while inside outlines are on must switch tip geometry immediately, with no reload → `appearanceDirt` test in Task 4.
2. WebGL context loss and restore must rebuild the clip texture → renderer test in Task 5.
3. A short edge whose two ends are both sharp, with overlapping tails, must clip against both corners → store test in Task 3 and end-to-end test in Task 4.
4. Strokes with no sharp end, including pieces whose fill was omitted (no corner neighbors), get no records and no tagged copies, and draw exactly as today → Task 2 and Task 3 tests.
5. Fringe vertices keep their image positions; they color the antialiased edge with the photo in outer-outline mode → Task 3 test.

---

### Task 1: Corner records and the reference outside test

**Files:**
- Create: `src/renderer/webgl/corner-clip.ts`
- Modify: `src/renderer/webgl/inner-tails.ts` (extract the sharpness test from `cornerCut`)
- Test: `src/renderer/webgl/corner-clip.test.ts`

**Interfaces:**
- Produces, in `corner-clip.ts`:
  - `CLIP_HEADER_TEXELS = 2`, `CLIP_MAX_POINTS = 64`, `CLIP_TEXTURE_WIDTH = 1024`, `CLIP_MAX_EXTENT = 40`
  - `interface CornerClip { record: Float32Array; reach: number }`
  - `cornerClip(p: Point, first: [number, number], corner: StrokeCorner | undefined, maxExtent: number): CornerClip | null`
  - `outsideCorner(data: Float32Array, record: number, x: number, y: number, extent: number): boolean`. `record` is a texel offset into `data`, 4 floats per texel.
- Produces, in `inner-tails.ts`: `sharpCorner(p: Point, first: [number, number], corner: StrokeCorner | undefined): SharpCorner | null` with `interface SharpCorner { cos: number; cosChord: number; nx: number; ny: number; behind: boolean }`. `cornerCut` uses it, and returns the same `Cut`s as today.

Record layout (texels of `[r, g, b, a]`):
- texel 0: `[p.x, p.y, 1 / max(sqrt(1 − cos²), sin 3°), pointCount]`
- texel 1: `[nx, ny, behind ? 1 : 0, neighborInteriorSide]`, where `(nx, ny)` is the unit direction to the neighbor's first point farther than 1e-6 from `p`.
- texel 2 + j: `[q.x, q.y, along ? 1 : 0, 0]`. `along` means the segment q_j → q_{j+1} runs along the neighbor chord: direction · `corner.neighbor` > 0. It is 0 for the last point.

The points are `corner.neighborPath` from its first point. Stop after pushing the first point whose distance from `neighborPath[0]` exceeds `limit = reach + maxExtent`, or after 64 points, where `reach = maxExtent · invSin + maxExtent`.

`outsideCorner` reads the record and, with `depth = 2 · extent`, `limit = extent · invSin + 2 · extent` and `m = interiorSide · (−dy, dx)`, returns true when any of these holds:

- **behind** is set and `q = (x, y) − p` has `−depth ≤ q·n ≤ 0` and `|q·(−ny, nx)| ≤ depth`;
- for each segment a → b with `along` set, scanning from j = 0 and stopping at the first `a` farther than `limit` from `p`, the point lies in its strip: `−depth ≤ q·m ≤ 0` and `0 ≤ q·d ≤ |b − a|`, with `q = (x, y) − a`;
- at an inward turn between two consecutive `along` segments (`cross(prevD, d) · interiorSide > 0`), the point lies in the wedge: `q·prevD ≥ 0`, `q·d ≤ 0`, `q·prevM ≥ −depth`, `q·m ≥ −depth`.

A segment without `along` clears the previous segment. Segments shorter than 1e-6 are skipped without clearing it. These are `regionsBeyond` plus `cornerCut`'s behind region, evaluated at `extent`.

- [ ] **Step 1: Write the failing tests** in `corner-clip.test.ts`

```ts
test('CLIP_MAX_EXTENT covers the widest drawn extent', () => {
    expect(CLIP_MAX_EXTENT).toBeGreaterThanOrEqual((OUTLINE_HALF_WIDTH + 0.5) / MIN_SCALE);
});

test('no record without a corner, at a right angle, or when the edges coincide', () => {
    expect(cornerClip(P, [1, 0], undefined, 1.5)).toBeNull();
    expect(cornerClip(P, [1, 0], straightCorner(0, 90), 1.5)).toBeNull();
    expect(cornerClip(P, [1, 0], straightCorner(0, 0), 1.5)).toBeNull();
});

test('a 40° corner on a straight 40-unit neighbor gives a two-point record', () => {
    const clip = cornerClip(P, [1, 0], straightCorner(0, 40), 1.5)!;
    const s = Math.sin(40 * Math.PI / 180), c = Math.cos(40 * Math.PI / 180);
    expect(Array.from(clip.record)).toEqual([
        0, 0, close(1 / s), 2,  close(c), close(s), 1, side,  0, 0, 1, 0,  close(40 * c), close(40 * s), 0, 0,
    ]);
    expect(clip.reach).toBeCloseTo(1.5 / s + 1.5);
});

test('points stop after the first one beyond reach + extent', () => {
    // 20° corner, neighbor points every 0.5: limit = 1.5 / sin 20° + 3 ≈ 7.386, so 0 … 7.5 → 16 points
    expect(cornerClip(P, [1, 0], denseCorner(0, 20, 0.5, 200), 1.5)!.record[3]).toBe(16);
});

test('points are capped at CLIP_MAX_POINTS', () => {
    expect(cornerClip(P, [1, 0], denseCorner(0, 20, 0.5, 200), CLIP_MAX_EXTENT)!.record[3]).toBe(64);
});

test.each(cases)('outsideCorner matches the piece for the %s at extent %f', (_, neighborPath, extent) => {
    // own edge: (30,0) → (4,0) → (2,0.3) → (0,0); neighbor leaves (0,0) at 20°.
    // Sample the own edge's interior half-band (depths 0.1, 0.5, 0.9 × extent, 20 steps per segment)
    // within reach of the corner; skip samples within 0.02 × extent of the neighbor path.
    // Expect outsideCorner(...) === !insideEvenOdd([piecePolygon], x, y), and at least 20 samples each way.
});
```

`cases` covers `straight neighbor` and `curved neighbor`, each at extents 0.25, 1.5, 6 and 30. The curved neighbor is an arc of radius 8 from (0, 0), starting at 20° and bending away from the own edge through 90°, then straight on for 40 units along its last tangent. The piece polygon is the own edge from (30, 0) to (0, 0), then the neighbor path, closed through a far point on the interior side. Build the record with `cornerClip(…, CLIP_MAX_EXTENT)` as the store will, and pass the drawn `extent` to `outsideCorner`. Helpers `straightCorner(own°, neighbor°)` and `denseCorner(own°, neighbor°, spacing, count)` follow `corner()` in `stroke-mesh.test.ts`. `side` is that helper's `neighborInteriorSide`.

- [ ] **Step 2: Run them; expect failure** (module does not exist)

Run: `fnm exec npx vitest run src/renderer/webgl/corner-clip.test.ts`

- [ ] **Step 3: Extract `sharpCorner` from `cornerCut` and implement `corner-clip.ts`**

- [ ] **Step 4: Run the new tests and `stroke-mesh.test.ts`; expect all to pass**

Run: `fnm exec npx vitest run src/renderer/webgl/corner-clip.test.ts src/renderer/webgl/stroke-mesh.test.ts`

If the curved neighbor fails at extent 30, report the failing samples rather than loosening the test. The CPU regions have the same semantics, so a failure there is a finding for #758.

- [ ] **Step 5: Commit** — `feat(renderer): build corner records for clipping tips at the drawn width`

### Task 2: Fragment-clip tails in the stroke mesh

**Files:**
- Modify: `src/renderer/webgl/inner-tails.ts`, `src/renderer/webgl/stroke-mesh.ts`
- Modify: `src/renderer/webgl/geometry-store.test.ts` (the `STROKE` literal gains the new fields, empty)
- Test: `src/renderer/webgl/stroke-mesh.test.ts`

**Interfaces:**
- Consumes: `cornerClip`, `CornerClip`, `CLIP_MAX_EXTENT` (Task 1).
- Produces:
  - `fragmentTails(strip: Strip, startClip: CornerClip | null, endClip: CornerClip | null): { tail: IndexRange[]; triangles: number[] }` in `inner-tails.ts`. A clipped end's tail is the leading segments whose corner-side point lies within `clip.reach` of the corner, plus the joint fans inside them, all from the existing `tailItems`. `triangles` is every triangle in those ranges, unclipped.
  - `StrokeMesh` gains `clipTail: readonly IndexRange[]`, `clipTailTriangles: Uint32Array`, `startClip: Float32Array | null` and `endClip: Float32Array | null` (the records). `buildStrokeMesh` fills them with `CLIP_MAX_EXTENT` for open strokes, and keeps building today's CPU tails unchanged. Closed strokes and strokes without corner neighbors get `[]`, an empty array and `null`.

- [ ] **Step 1: Write the failing tests** (new `describe('buildStrokeMesh fragment-clip tails')`)

```ts
test('a 40° end on a 30-unit edge: the whole band is the clip tail', () => {
    const mesh = buildStrokeMesh([{ x: 30, y: 0 }, { x: 0, y: 0 }], false, -1, { end: corner(0, 40) });
    expect(mesh.startClip).toBeNull();
    expect(mesh.endClip).not.toBeNull();
    expect(sortedTriangles(mesh.clipTailTriangles)).toEqual(sortedTriangles(band(mesh)));
});

test('only segments whose corner-side point lies within reach join the clip tail', () => {
    // points every 10 units from (300,0) to (0,0); 20° end: reach = 40 / sin 20° + 40 ≈ 157
    const mesh = buildStrokeMesh(line(300, 10), false, -1, { end: corner(0, 20) });
    expect(mesh.clipTail).toHaveLength(16);
});

test('no sharp end, no neighbors, or a closed stroke: no records and no clip tail', () => {
    for (const mesh of [
        buildStrokeMesh([{ x: 30, y: 0 }, { x: 0, y: 0 }], false, -1, { end: corner(0, 90) }),
        buildStrokeMesh([{ x: 30, y: 0 }, { x: 0, y: 0 }], false, -1),
        buildStrokeMesh(square(10), true, 1),
    ]) {
        expect([mesh.startClip, mesh.endClip, mesh.clipTail.length, mesh.clipTailTriangles.length])
            .toEqual([null, null, 0, 0]);
    }
});

test('both ends sharp: both records, and the clip tail covers the short edge', () => {
    const mesh = buildStrokeMesh([{ x: 0, y: 0 }, { x: 6, y: 0 }], false, 1,
        { start: corner(0, 40), end: corner(180, 140, { x: 6, y: 0 }) });
    expect(mesh.startClip).not.toBeNull();
    expect(mesh.endClip).not.toBeNull();
    expect(sortedTriangles(mesh.clipTailTriangles)).toEqual(sortedTriangles(band(mesh)));
});
```

`sortedTriangles` compares triangles as sorted index triples. Pick the second fixture's start corner direction so that both ends count as sharp under `sharpCorner`. The test asserts records on both ends, not particular angles.

- [ ] **Step 2: Run; expect failure** — `fnm exec npx vitest run src/renderer/webgl/stroke-mesh.test.ts`
- [ ] **Step 3: Implement `fragmentTails` and the `StrokeMesh` fields**
- [ ] **Step 4: Run `stroke-mesh.test.ts` and `geometry-store.test.ts`; expect all to pass**
- [ ] **Step 5: Commit** — `feat(renderer): keep whole-band tails for clipping in the shader`

### Task 3: Tagged tail copies and the record store

**Files:**
- Modify: `src/renderer/webgl/geometry-store.ts`
- Test: `src/renderer/webgl/geometry-store.test.ts`

**Interfaces:**
- Consumes: the `StrokeMesh` fields from Task 2.
- Produces:
  - `StrokeParts` gains `clipBody: Uint32Array` (the band minus the `clipTail` ranges, or the band itself when there is none), plus `startClipTail`, `endClipTail` and `bothClipTails: Uint32Array`, each empty unless the matching records exist.
  - `GeometryStore.clipRecords(): { data: Float32Array; texels: number }`. Records are appended in `addStrokes` order, and a tag is the texel offset of its record.
  - Stroke vertices (`KIND_STROKE`) get `imagePosition = [−1, −1]`. Fringe, fill and halo vertices are unchanged.
  - Each clip tail is a copy of the vertices `clipTailTriangles` uses, with kind `KIND_STROKE` and `imagePosition = [startTag, −1]`, `[−1, endTag]` or `[startTag, endTag]`. Its indices point at the copies.

- [ ] **Step 1: Write the failing tests**

```ts
test('stroke vertices carry centers, normals and sides with the stroke kind', () => {
    // existing test; imagePosition is now [-1, -1]
});

test('fringe vertices keep the image position', () => {
    // STROKE on piece 1: every fringe vertex's imagePosition is [x + 100, y]
});

test('a stroke with no sharp end gets no records and draws its band as the clip body', () => {
    // STROKE: clipRecords().texels === 0, clipBody equals band, the three clip tails are empty
});

test('both sharp ends: tagged copies reference both records', () => {
    const mesh = buildStrokeMesh([{ x: 0, y: 0 }, { x: 6, y: 0 }], false, 1, bothSharp);   // Task 2 fixture
    store.addStrokes({ pieceId: 1, edgeOutlines: [] }, new Map([[5, mesh]]));
    const start = 0;
    const end = mesh.startClip!.length / 4;
    const parts = store.strokeParts(5)!;
    expect(store.clipRecords().texels).toBe(end + mesh.endClip!.length / 4);
    expect(tags(parts.startClipTail)).toEqual([[start, -1]]);
    expect(tags(parts.endClipTail)).toEqual([[-1, end]]);
    expect(tags(parts.bothClipTails)).toEqual([[start, end]]);
    // each copy's position, normal and side equal its source vertex; kind is KIND_STROKE
    expect(parts.clipBody.length + parts.bothClipTails.length).toBe(parts.band.length);
});

test('a later stroke\'s tags start after the earlier stroke\'s records', () => {
    // two sharp-ended meshes on two edges: the second's start tag === the first's record texels
});
```

`tags(indices)` returns the distinct `imagePosition` pairs of the vertices those indices use.

- [ ] **Step 2: Run; expect failure** — `fnm exec npx vitest run src/renderer/webgl/geometry-store.test.ts`
- [ ] **Step 3: Implement the record store, the −1 image position for strokes, and the tagged copies**
- [ ] **Step 4: Run `geometry-store.test.ts` and `draw-list.test.ts`; expect all to pass**
- [ ] **Step 5: Commit** — `feat(renderer): store corner records and tag the tails that use them`

### Task 4: Choosing the tail set

**Files:**
- Modify: `src/renderer/webgl/draw-list.ts`
- Test: `src/renderer/webgl/draw-list.test.ts`, `src/renderer/webgl/render-plan.test.ts`

**Interfaces:**
- Consumes: `StrokeParts` clip fields (Task 3); `outsideCorner` (Task 1), in tests only.
- Produces: `DrawPasses.clippedTips: boolean`, true when `strokesOver` is true and `appearance.constantWidth` is on. `drawPasses` reads `constantWidth`. With `clippedTips`, `pushInnerStroke` uses `clipBody` and the start, end or both clip tail under today's `keepStart`/`keepEnd` rules; otherwise it does exactly what it does today. `appearanceDirt` needs no code change, since it compares passes.

- [ ] **Step 1: Write the failing tests**

```ts
// drawPasses
test('constant width with inside outlines clips tips in the shader', () => {
    expect(drawPasses({ ...APPEARANCE, innerOutline: true, constantWidth: true }, true))
        .toEqual({ ...INNER, clippedTips: true });
    expect(drawPasses({ ...APPEARANCE, constantWidth: true }, true)).toEqual(OUTLINE);
});

// appearanceDirt (render-plan.test.ts)
test('constant width rebuilds the index buffer only with inside outlines', () => {
    const inner = { ...APPEARANCE, innerOutline: true };
    expect(appearanceDirt(inner, { ...inner, constantWidth: true }))
        .toEqual({ vertices: false, indices: true, transforms: false, halos: false, frame: true });
});
// the existing 'colors, opacity and constant width only redraw' test keeps passing (outer outline)

// end-to-end, in 'inner outline at sharp tips, judged against the piece'
test.each([0.25, 1.5, 6])('fragment-clipped tips at extent %f are drawn exactly within the piece', (extent) => {
    for (const piece of TIP_PIECES) expectTipDrawnWithinPieceAt(piece, extent);
});
```

`NO_DEBUG` and the pass constants gain `clippedTips: false`. `TIP_PIECES` are the pieces the existing tip tests build: the hook, the kink, and the arc pieces. Add a short piece whose two ends are both sharp if none exists.

`expectTipDrawnWithinPieceAt(piece, extent)` generalizes `expectTipDrawnWithinPiece`:
- It assembles indices with `{ ...FILLS_ONLY, strokesOver: true, clippedTips: true }` and places vertices at `extent`.
- A point counts as drawn when a stroke triangle covers it with interpolated side ≤ 0, and `outsideCorner(store.clipRecords().data, tag, x, y, extent)` is false for each tag ≥ 0 of that triangle's first vertex.
- Inside points within `extent − 0.05 · extent` of the edge must be drawn; outside points must not be.
- Use radius `max(14, 4 · extent)` and grid step `max(0.1, extent / 15)`, and skip points within `0.05 · max(1, extent)` of the boundary.

- [ ] **Step 2: Run; expect failure** — `fnm exec npx vitest run src/renderer/webgl/draw-list.test.ts src/renderer/webgl/render-plan.test.ts`
- [ ] **Step 3: Implement `clippedTips` and the tail-set choice in `pushInnerStroke`**
- [ ] **Step 4: Run both files; expect all to pass**
- [ ] **Step 5: Commit** — `fix(renderer): clip constant-width inner tips at the drawn width`

### Task 5: Shader and texture

**Files:**
- Modify: `src/renderer/webgl/shaders.ts`, `src/renderer/webgl/webgl-renderer.ts`
- Test: `src/renderer/webgl/shaders.test.ts`, `src/renderer/webgl/webgl-renderer.test.ts`

**Interfaces:**
- Consumes: `CLIP_MAX_POINTS`, `CLIP_HEADER_TEXELS`, `CLIP_TEXTURE_WIDTH` (Task 1); `GeometryStore.clipRecords()` (Task 3).
- Produces:
  - `MAIN_UNIFORMS.clips = 'u_clips'` and `CLIP_TEXTURE_UNIT = 6`.
  - In the vertex shader, `out vec2 v_clip`. For `KIND_STROKE`, `v_imagePosition = local` and `v_clip = a_imagePosition`; otherwise `v_clip = vec2(-1.0)` and `v_imagePosition` as today.
  - In the fragment shader, `bool outsideCorner(int record, vec2 x, float extent)`, a line-for-line port of the Task 1 reference. Its loop is `for (int j = 1; j < ${CLIP_MAX_POINTS}; j++)` with `break`s, reading texels through `clipTexel(int)` addressed with `CLIP_TEXTURE_WIDTH`.
  - In the stroke branch, after the inside-only discard: if `v_clip.x > -0.5 || v_clip.y > -0.5`, set `extent = (constantWidth ? halfWidth / scale : halfWidth) + 0.5 / (scale * pixelRatio)` and discard when `outsideCorner` is true for either tag (`int(v_clip.x + 0.5)`, `int(v_clip.y + 0.5)`).
  - `GlResources.clipTexture: WebGLTexture | null`. `createResources` sets the `u_clips` sampler to unit 6. Whenever vertices upload, upload the records into a new 1024 × `max(1, ceil(texels / 1024))` RGBA32F texture with NEAREST filters, zero-padded. `draw` binds it on unit 6, and `deleteResources` deletes it.

- [ ] **Step 1: Write the failing tests**

```ts
// shaders.test.ts
test('the clip loop and texel addressing use the corner-clip constants', () => {
    expect(MAIN_FS).toContain(`j < ${CLIP_MAX_POINTS}`);
    expect(MAIN_FS).toContain(`% ${CLIP_TEXTURE_WIDTH}`);
    expect(MAIN_FS).toContain('uniform highp sampler2D u_clips');
});

// webgl-renderer.test.ts
test('the corner records are uploaded with the vertices and bound on their unit for drawing', () => {
    // after strokes are built: a texStorage2D(…, 1024, rows) and a texSubImage2D of 1024 × rows floats×4,
    // and before the main drawElements an activeTexture(TEXTURE0 + CLIP_TEXTURE_UNIT) followed by bindTexture
});

test('a restored context uploads the corner records again', () => {
    // lose and restore the context (as the existing context-loss tests do): a new texStorage2D with width 1024
});
```

- [ ] **Step 2: Run; expect failure** — `fnm exec npx vitest run src/renderer/webgl/shaders.test.ts src/renderer/webgl/webgl-renderer.test.ts`
- [ ] **Step 3: Implement the shader changes and the texture plumbing**
- [ ] **Step 4: Run the whole suite, lint and build; expect all green**

Run: `fnm exec npm test`, `fnm exec npm run lint`, `fnm exec npm run build`

- [ ] **Step 5: Commit** — `feat(renderer): discard constant-width tip fragments outside the piece`

### Task 6: Verify on screen and on devices, then open the PR

Tools are in `/Users/bot/src/puzzlewise/spike/issue-758/` (gitignored; not committed). Serve builds for devices with the firewall-allowed Node, `~/.local/share/fnm/node-versions/v24.13.0/installation/bin/node perf/static.mjs <dir> 4195`. Build `main` and this branch into one directory as `/base/` and `/fix/` (`VITE_BASE_PATH=/base/` etc.). Use the debug-hook patch from `spike/perf-audit-2026-11-20/dbg-hook.patch` in the build only, never committed.

- [ ] **Step 1: Screenshot comparison.** Run `tips.mjs` for Fractal and Wavy seed 1, `main` against the branch.
  - Constant width: spill 0 (±3 px) at 0.1× and 0.25× where `main` spills, and inside counts ≥ `main` at 3–5× with `TIP_FRAMES=6`.
  - `CONSTANT=false`: spill and inside counts equal to `main`'s.
- [ ] **Step 2: Stroke build time.** Run `install.mjs` on `perf/snap-fractal-192.json` and note the idle ms for `main` and the branch.
- [ ] **Step 3: iPad.** Run `ab-ipad.mjs` with `ORIGINS_FILE` pointing at `/base/` and `/fix/` on `http://192.168.68.103:4195`:
  - `inner-constant` at fit 1 and fit 4, then `inner` at fit 4, two reps each.
  - Expected: `inner` equal to `main`; `inner-constant` about 40–50 fps on the branch, as in the spike.
- [ ] **Step 4: Pixel.** Run `tc-and.mjs` on `http://localhost:4195/fix/` (after `adb reverse tcp:4195 tcp:4195`). Expected: 59–60 fps throughout.
- [ ] **Step 5: Clean up.** Stop the servers, blank the device tabs, remove the adb mappings.
- [ ] **Step 6: Push and open the PR.** Title `fix(renderer): clip constant-width inner tips at the drawn width`. The body has the screenshot numbers, the device table, the stroke build times, and `Fixes #758`. Note the out-of-scope thin-neck spill. Watch CI to completion.
