# Ripples Cut Style (preview) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `ripples` base cut (concentric rings around one to three centres, joined where the ring sets meet) that can be played from the dev-only Composable dialog.

**Architecture:** A new `BaseCutGenerator` in the topology pipeline. Pure geometry modules compute the centres, the ring arcs and the radial cuts on plain points; the generator module turns them into `Curve`s, counts its own pieces, and searches the band width for the requested piece count. The framework (`buildDCEL`, `applyTabs`, piece extraction, saving, rendering) is used unchanged. The Composable dialog gets a third base cut with four controls.

**Tech Stack:** TypeScript, Vite, Vitest (jsdom for dialog and preference tests).

**Spec:** `docs/superpowers/specs/2026-12-18-ripples-cut-style-design.md`

**Reference, if present:** `/Users/bot/src/puzzlewise/.superpowers/ripples-mock/` (gitignored, main checkout only) holds the throwaway mock the rules and numbers come from: `rules-x.mjs` is its generator, `out/rules-sheet.png` a check sheet drawn with these rules, `earlier/ripples-joined.png` the picture Adrian approved before the rules were worked out. This plan is complete without it. Where the two differ, the plan wins: Task 4 step 8 fixes a defect the mock has.

## Global Constraints

- Run tools through fnm so `.nvmrc` (Node 22) applies: `/Users/bot/homebrew/bin/fnm exec npm test -- <path>`, `… npm run lint`, `… npm run build`. Never bare `npm`/`npx`. If the worktree has no `node_modules`, run `/Users/bot/homebrew/bin/fnm exec npm ci` first.
- Add paths to git explicitly; never `git add -A` or `git add .`.
- Comment policy in `CLAUDE.md`: categories 5/6 only, and only when definitely valuable. Default to none.
- American English in identifiers, config keys and comments (`centers`, not `centres`), the key inside `cf.bgc` included. Dialog labels are British like the rest of the app's copy ("Centres"). The prose of the spec and of this plan says "centre".
- No edits to `dcel.ts`, `apply-tabs.ts`, `curve-clamp.ts`, `curve.ts`. Both geometry digests stay green and are never re-recorded (`vitest -u` is forbidden).
- The generator makes exactly one `random()` call on the outer PRNG, whatever the config; all other randomness comes from `createSeededRandom(seedFromFloat(v))`.
- `supportsBorderless` stays unset and `expectedPieceCount` is not implemented for `ripples`.
- `minPieceArea` is not changed anywhere.
- The thresholds in Task 7 are the spec's. If the generator built to the rules cannot meet one, stop and report the measured numbers. Do not change a threshold, and do not add auto-grouping to pass.
- Out of scope: a `ripples` entry in `CutStyle`, help text, new analytics events or properties, a geometry digest for ripples.

Shared vocabulary (spec § Terms): band width `w`; piece length `s = proportion · w`; normal piece area `A0 = w · s`; region = the part of the frame nearest one center; dividing line = border between two regions; band `k` = between ring `k` (radius `k·w`) and ring `k+1`.

## Review Focus

1. A Composable dialog preference stored by a build before this one (no ripples fields) must load and show the ripples defaults, not reset the whole preference. Pinned in Task 8.
2. A request the frame cannot hold (three centers, spacing 15, 24 pieces on a 9:20 image) must still give a playable puzzle with fewer centers or a smaller spacing. Pinned in Tasks 2 and 7.
3. A real 192-piece 20:1 panorama must not hit the ring cap that exists for crafted links. Pinned in Task 7.
4. Traced knobs on arc edges: most edges must keep their knob, or the pieces come out flat-sided. Pinned in Task 7.
5. Switching the base cut in the dialog and back must keep each cut's own values. Pinned in Task 8.

---

### Task 1: Geometry helpers

**Files:**
- Create: `src/puzzle/topology/ripples-geometry.ts`
- Test: `src/puzzle/topology/ripples-geometry.test.ts`

**Interfaces:**
- Consumes: `Point`, `Size` from `src/model/types.ts`; `Curve.fromBezierPath` from `./curve.js`.
- Produces:

```ts
export const TAU: number;                                   // 2π
export type EdgeKind = 'frame' | 'seam';
export interface CellEdge { a: Point; b: Point; kind: EdgeKind }
/** Convex polygon; each edge's `b` is the next edge's `a`. */
export type Cell = CellEdge[];
/** Radians, a0 in [0, 2π), a1 > a0; a1 may exceed 2π. */
export type Interval = [number, number];

export function wrapAngle(theta: number): number;           // into [0, 2π)
export function angleInInterval(theta: number, iv: Interval): boolean;
export function pointOnRing(c: Point, r: number, theta: number): Point;
/** One cell per center: the frame clipped to the points nearest that center. */
export function buildCells(centers: readonly Point[], frame: Size): Cell[];
/** Distance from c along theta to the cell boundary, and what it hits. */
export function rayToCell(c: Point, theta: number, cell: Cell): { rho: number; kind: EdgeKind };
/** Where the circle (c, r) lies inside the cell. 'all' when it never leaves. */
export function ringIntervals(c: Point, r: number, cell: Cell): 'all' | Interval[];
/** Cubic Béziers of at most 45° each, control distance 4/3·tan(Δ/4)·r. */
export function arcCurve(c: Point, r: number, a0: number, a1: number): Curve;
```

Angles use `Math.atan2(dy, dx)` in screen coordinates (y down), so `theta = π/2` points toward larger `y`.

- [ ] **Step 1: Write the failing tests**

Fixtures: `FRAME = { width: 1000, height: 600 }`, `A = { x: 300, y: 300 }`, `B = { x: 700, y: 300 }`.

```ts
describe('buildCells', () => {
    it('gives a lone center the whole frame', () => {
        const [cell] = buildCells([A], FRAME);
        expect(cell).toHaveLength(4);
        expect(cell.every(e => e.kind === 'frame')).toBe(true);
        expect(polygonArea(cell)).toBeCloseTo(600_000, 3);
    });
    it('splits two centers along the line midway between them', () => {
        const [left, right] = buildCells([A, B], FRAME);
        const seams = left.filter(e => e.kind === 'seam');
        expect(seams).toHaveLength(1);
        expect(seams[0].a.x).toBeCloseTo(500, 6);
        expect(seams[0].b.x).toBeCloseTo(500, 6);
        expect(polygonArea(left)).toBeCloseTo(300_000, 3);
        expect(polygonArea(right)).toBeCloseTo(300_000, 3);
    });
    it('makes three cells meet at the point equidistant from all three', () => {
        const cells = buildCells([{ x: 300, y: 200 }, { x: 700, y: 200 }, { x: 500, y: 500 }], FRAME);
        for (const cell of cells) {
            expect(cell.filter(e => e.kind === 'seam')).toHaveLength(2);
            expect(cell.some(e => Math.hypot(e.a.x - 500, e.a.y - 850 / 3) < 1e-6)).toBe(true);
        }
    });
});

describe('rayToCell', () => {
    const [left] = buildCells([A, B], FRAME);
    it('reports the dividing line', () => {
        expect(rayToCell(A, 0, left)).toEqual({ rho: expect.closeTo(200, 6), kind: 'seam' });
    });
    it('reports the frame', () => {
        expect(rayToCell(A, Math.PI, left)).toEqual({ rho: expect.closeTo(300, 6), kind: 'frame' });
        expect(rayToCell(A, Math.PI / 2, left)).toEqual({ rho: expect.closeTo(300, 6), kind: 'frame' });
    });
});

describe('ringIntervals', () => {
    const [left] = buildCells([A, B], FRAME);
    it('is "all" for a ring that stays inside', () => {
        expect(ringIntervals(A, 100, left)).toBe('all');
    });
    it('cuts one gap where the ring crosses the dividing line', () => {
        const iv = ringIntervals(A, 250, left) as Interval[];
        expect(iv).toHaveLength(1);
        expect(iv[0][0]).toBeCloseTo(0.6435, 3);
        expect(iv[0][1]).toBeCloseTo(5.6397, 3);
    });
    it('keeps four arcs when the ring leaves through all four sides', () => {
        const iv = ringIntervals(A, 320, left) as Interval[];
        const expected = [[0.8957, 1.2154], [1.9262, 2.7862], [3.4970, 4.3570], [5.0678, 5.3875]];
        expect(iv).toHaveLength(4);
        iv.forEach(([a0, a1], i) => {
            expect(a0).toBeCloseTo(expected[i][0], 3);
            expect(a1).toBeCloseTo(expected[i][1], 3);
        });
    });
    it('is empty for a ring wholly outside', () => {
        expect(ringIntervals(A, 1000, left)).toEqual([]);
    });
});

describe('arcCurve', () => {
    it('follows the circle and ends where asked', () => {
        const c = { x: 0, y: 0 };
        const arc = arcCurve(c, 500, 0.3, 3.3);
        expect(arc.segments).toHaveLength(4);
        expect(arc.start.x).toBeCloseTo(pointOnRing(c, 500, 0.3).x, 9);
        expect(arc.end.y).toBeCloseTo(pointOnRing(c, 500, 3.3).y, 9);
        for (let t = 0; t <= 1; t += 0.05) {
            const p = arc.pointAt(t);
            expect(Math.abs(Math.hypot(p.x, p.y) - 500)).toBeLessThan(0.05);
        }
    });
});
```

`polygonArea` is a local shoelace helper in the test file over the cell's `a` points.

- [ ] **Step 2: Run** `/Users/bot/homebrew/bin/fnm exec npm test -- src/puzzle/topology/ripples-geometry.test.ts` — Expected: FAIL (module not found).

- [ ] **Step 3: Implement the module**

`buildCells`: start from the frame rectangle with four `'frame'` edges and clip it once per other center against the half-plane nearer to this center. A clip keeps the kind of every surviving piece of an old edge and gives the new edge along the clip line the kind `'seam'`.

`ringIntervals`: collect the angles where the circle crosses each cell edge, sort them, and keep each gap between neighbors whose midpoint has `rayToCell(...).rho > r`. Drop gaps narrower than `1e-6` rad. With fewer than two crossings, return `'all'` when `rayToCell(c, 0, cell).rho > r`, else `[]`.

- [ ] **Step 4: Run** the same command — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/puzzle/topology/ripples-geometry.ts src/puzzle/topology/ripples-geometry.test.ts
git commit -m "feat: geometry helpers for the ripples cut"
```

---

### Task 2: Center placement

**Files:**
- Create: `src/puzzle/topology/ripples-layout.ts`
- Test: `src/puzzle/topology/ripples-layout.test.ts`

**Interfaces:**
- Consumes: `buildCells`, `TAU` from Task 1.
- Produces:

```ts
export const LAYOUT_TRIES = 1500;
/** `sides`: center distances in band widths — [] for one center, [m] for two, [a, b, c] (a largest) for three. */
export interface Layout { centers: Point[]; sides: number[] }
export interface LayoutRequest { frame: Size; w: number; count: number; spacing: number }
/**
 * Largest shortfall against spec rule 3; a layout passes when this is <= 0.
 * Returns -1 when there is nothing to check.
 */
export function layoutPenalty(centers: readonly Point[], w: number, frame: Size): number;
/** Requires frame.width > w and frame.height > w, count in 1..3, spacing an odd integer >= 3. */
export function chooseLayout(req: LayoutRequest, rng: () => number): Layout;
```

Rules (spec § Rules 2–3), with the spec's numbers:

- Every center lies at least `0.5 · w` inside every border.
- Two centers are exactly `spacing · w` apart, in a seeded direction.
- Three centers: the longest side is `spacing`; each candidate draws the other two from the odd integers in `[3, spacing]` such that they form a triangle (`b + c > a`) whose largest angle is at most 120° (`b² + c² − a² ≥ −b·c`).
- `layoutPenalty` checks, per center: for each `'frame'` edge of its cell whose perpendicular foot from the center falls strictly inside the edge, with `d` the distance and `d ≥ w`, the shortfall is `0.25 − frac(d / w)`. For each cell vertex between two `'seam'` edges, with `x = distance / w`, the shortfall is `0.2 − min(frac(x), 1 − frac(x))`.
- `chooseLayout` tries up to `LAYOUT_TRIES` candidates and returns the first with penalty `<= 0`, else the one with the smallest penalty. A candidate with a center outside the inset frame does not count as fitting. If none fits, `spacing` drops by 2 and it tries again, down to 3; then `count` drops by one and `spacing` restarts from the requested value. One center always fits.

- [ ] **Step 1: Write the failing tests**

`seeded(n)` is the inline mulberry32 used in `triangular-cut-generator.test.ts`.

```ts
const FRAME = { width: 1200, height: 900 };

describe('layoutPenalty', () => {
    it('passes a center whose rings stay clear of the borders', () => {
        expect(layoutPenalty([{ x: 430, y: 450 }], 100, FRAME)).toBeCloseTo(-0.05, 6);
    });
    it('fails a center with a ring just short of a border', () => {
        expect(layoutPenalty([{ x: 405, y: 450 }], 100, FRAME)).toBeCloseTo(0.2, 6);
    });
    it('ignores a border nearer than one band width', () => {
        expect(layoutPenalty([{ x: 50, y: 450 }], 100, FRAME)).toBeCloseTo(-0.25, 6);
    });
    it('fails three centers whose meeting point sits on a ring', () => {
        const centers = [{ x: 300, y: 200 }, { x: 700, y: 200 }, { x: 500, y: 500 }];
        const meetingDistance = Math.hypot(200, 250 / 3);
        expect(layoutPenalty(centers, meetingDistance / 2, { width: 1000, height: 600 }))
            .toBeGreaterThanOrEqual(0.19);
    });
});

describe('chooseLayout', () => {
    const inset = (p: Point, w: number) =>
        p.x >= 0.5 * w && p.x <= FRAME.width - 0.5 * w && p.y >= 0.5 * w && p.y <= FRAME.height - 0.5 * w;

    it.each([1, 2, 3, 4, 5, 6, 7, 8])('places one center that passes the rules (seed %i)', (seed) => {
        const { centers, sides } = chooseLayout({ frame: FRAME, w: 80, count: 1, spacing: 9 }, seeded(seed));
        expect(centers).toHaveLength(1);
        expect(sides).toEqual([]);
        expect(inset(centers[0], 80)).toBe(true);
        expect(layoutPenalty(centers, 80, FRAME)).toBeLessThanOrEqual(0);
    });
    it('puts two centers exactly the asked spacing apart', () => {
        const { centers, sides } = chooseLayout({ frame: FRAME, w: 80, count: 2, spacing: 9 }, seeded(3));
        expect(sides).toEqual([9]);
        expect(Math.hypot(centers[0].x - centers[1].x, centers[0].y - centers[1].y)).toBeCloseTo(720, 6);
        expect(centers.every(c => inset(c, 80))).toBe(true);
    });
    it.each([1, 2, 3, 4])('gives three centers odd spacings and no angle over 120° (seed %i)', (seed) => {
        const { centers, sides } = chooseLayout({ frame: FRAME, w: 64, count: 3, spacing: 9 }, seeded(seed));
        expect(centers).toHaveLength(3);
        expect(sides[0]).toBe(9);
        const [a, b, c] = sides;
        expect(b + c).toBeGreaterThan(a);
        expect(b * b + c * c - a * a).toBeGreaterThanOrEqual(-b * c);
        const measured = [[0, 1], [0, 2], [1, 2]]
            .map(([i, j]) => Math.hypot(centers[i].x - centers[j].x, centers[i].y - centers[j].y) / 64)
            .sort((p, q) => q - p);
        measured.forEach((m, i) => expect(m).toBeCloseTo(sides[i], 6));
        for (const m of sides) expect(m % 2).toBe(1);
    });
    it('falls back when the frame cannot hold the request', () => {
        const small = { width: 400, height: 300 };
        const { centers, sides } = chooseLayout({ frame: small, w: 100, count: 3, spacing: 15 }, seeded(1));
        expect(centers.length).toBeGreaterThanOrEqual(1);
        expect(centers.length).toBeLessThan(3);
        for (const m of sides) expect(m % 2).toBe(1);
        for (const c of centers) {
            expect(c.x).toBeGreaterThanOrEqual(50);
            expect(c.x).toBeLessThanOrEqual(350);
            expect(c.y).toBeGreaterThanOrEqual(50);
            expect(c.y).toBeLessThanOrEqual(250);
        }
    });
    it('is deterministic for a seed', () => {
        const req = { frame: FRAME, w: 80, count: 3, spacing: 11 };
        expect(chooseLayout(req, seeded(7))).toEqual(chooseLayout(req, seeded(7)));
    });
});
```

- [ ] **Step 2: Run** `/Users/bot/homebrew/bin/fnm exec npm test -- src/puzzle/topology/ripples-layout.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `layoutPenalty` and `chooseLayout` to the rules above.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add src/puzzle/topology/ripples-layout.ts src/puzzle/topology/ripples-layout.test.ts
git commit -m "feat: seeded center placement for the ripples cut"
```

---

### Task 3: Rings and the small-cap rule

**Files:**
- Create: `src/puzzle/topology/ripples-bands.ts`
- Test: `src/puzzle/topology/ripples-bands.test.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces:

```ts
/** An emitted ring arc. `chain` is shared by arcs that join end to end across dividing lines. */
export interface RingArc { center: number; k: number; interval: Interval | 'all'; chain: number }
export interface OmittedArc { center: number; k: number; interval: Interval }
export interface Rings { cells: Cell[]; arcs: RingArc[]; omitted: OmittedArc[] }
export const CAP_MIN = 0.4;
export function buildRings(
    centers: readonly Point[], frame: Size, w: number, normalArea: number, maxRings: number,
): Rings;
```

Rules (spec § Rules 4–5):

- For each center and each `k` from 1 up to `maxRings`, stop at the first `k` whose radius exceeds the farthest vertex of the center's cell. Ring `k` is `ringIntervals(center, k·w, cell)`.
- Two arcs of the same `k` from different centers belong to one chain when an endpoint of one lies within `0.5` px of an endpoint of the other. A full circle is a chain of its own.
- The area beyond an arc is `∫ ½ (ρ(θ)² − (k·w)²) dθ` over its interval, `ρ` from `rayToCell`, sampled at steps of at most `0.004` rad. A chain whose arcs together have less than `CAP_MIN · normalArea` beyond them is not emitted; its arcs go to `omitted`. Full circles are never omitted.

- [ ] **Step 1: Write the failing tests**

```ts
const FRAME = { width: 1200, height: 900 };

describe('buildRings', () => {
    it('emits full circles, clipped arcs, and no small corner caps', () => {
        const w = 88;
        const { arcs, omitted } = buildRings([{ x: 600, y: 450 }], FRAME, w, w * 165, 160);
        const of = (k: number) => arcs.filter(a => a.k === k);
        for (let k = 1; k <= 5; k++) expect(of(k).map(a => a.interval)).toEqual(['all']);
        expect(of(6)).toHaveLength(2);
        expect(of(7)).toHaveLength(4);
        expect(arcs.some(a => a.k >= 8)).toBe(false);
        expect(omitted.filter(o => o.k === 8)).toHaveLength(4);
    });

    it('joins equal-numbered rings of two centers into chains', () => {
        const w = 80;
        const centers = [{ x: 300, y: 450 }, { x: 300 + 9 * w, y: 450 }];
        const { arcs } = buildRings(centers, FRAME, w, w * 150, 160);
        const ring5 = arcs.filter(a => a.k === 5);
        expect(ring5).toHaveLength(4);
        const chains = new Map<number, number[]>();
        for (const a of ring5) chains.set(a.chain, [...(chains.get(a.chain) ?? []), a.center]);
        expect(chains.size).toBe(2);
        for (const members of chains.values()) expect(members.sort()).toEqual([0, 1]);
        const ring4 = arcs.filter(a => a.k === 4);
        expect(new Set(ring4.map(a => a.chain)).size).toBe(ring4.length);
    });

    it('drops the arcs around a three-region meeting point just outside a ring', () => {
        const frame = { width: 1000, height: 600 };
        const centers = [{ x: 300, y: 200 }, { x: 700, y: 200 }, { x: 500, y: 500 }];
        const w = Math.hypot(200, 250 / 3) / 2.05;
        const { arcs, omitted } = buildRings(centers, frame, w, w * w * 1.875, 160);
        expect(omitted.filter(o => o.k === 2)).toHaveLength(3);
        const meeting = { x: 500, y: 850 / 3 };
        for (const a of arcs.filter(x => x.k === 2 && x.interval !== 'all')) {
            const [a0, a1] = a.interval as Interval;
            for (const th of [a0, a1]) {
                const p = pointOnRing(centers[a.center], 2 * w, th);
                expect(Math.hypot(p.x - meeting.x, p.y - meeting.y)).toBeGreaterThan(20);
            }
        }
    });

    it('stops at maxRings', () => {
        const { arcs } = buildRings([{ x: 600, y: 450 }], FRAME, 10, 10 * 18.75, 12);
        expect(Math.max(...arcs.map(a => a.k))).toBe(12);
    });
});
```

- [ ] **Step 2: Run** `/Users/bot/homebrew/bin/fnm exec npm test -- src/puzzle/topology/ripples-bands.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `buildRings` to the rules above.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add src/puzzle/topology/ripples-bands.ts src/puzzle/topology/ripples-bands.test.ts
git commit -m "feat: joined ring arcs for the ripples cut"
```

---

### Task 4: Radial cuts placed by area

**Files:**
- Modify: `src/puzzle/topology/ripples-bands.ts`
- Test: `src/puzzle/topology/ripples-bands.test.ts`

**Interfaces:**
- Consumes: `Rings` from Task 3; Task 1.
- Produces:

```ts
export interface RipplesParams { w: number; s: number; seam: number }
/** From ring k of `center` outward along `theta` to `endRadius`: ring k+1, or the frame. */
export interface RadialCut { center: number; k: number; theta: number; endRadius: number; endsOnFrame: boolean }
export function placeCuts(
    centers: readonly Point[], rings: Rings, params: RipplesParams, rng: () => number,
): RadialCut[];
```

Algorithm (spec § Rule 6; the numbers are the spec's). With `A0 = w · s`, for each center, for `k = 1, 2, …` in order, for each emitted arc of ring `k` (a *stretch* of band `k`; a full circle is a *closed* stretch):

1. **Sample** the stretch at `N = max(8, ceil(span / 0.004))` equal angular steps, at step midpoints. Per sample: `{ rho, kind } = rayToCell(...)`; `capped` = the angle lies in an omitted arc of ring `k+1`; `outer = capped ? rho : min(rho, (k+1)·w)`; `area = max(0, ½ (outer² − (k·w)²) · dθ)`.
2. **Where a cut may sit.** A sample is `ok` when either
   - it is not capped and `rho ≥ (k+1)·w + 6` (the cut ends on ring `k+1`), or
   - `kind === 'frame'`, `rho ≥ (k + 0.35)·w`, and it is capped or `rho ≤ (k + 0.88)·w` (the cut ends on the frame at `rho`).
3. **Clearance.** A sample is `clear` when it and every sample within `0.25·s / ((k+1)·w)` radians of it are `ok`. Past the end of an open stretch counts as not `ok` when that end sample's `kind` is `'seam'`, otherwise as `ok`. A closed stretch wraps.
4. **Zones.** A zone is a maximal run of samples that are not `ok`. It is a *seam zone* when most of its samples have `kind === 'seam'`.
5. **Sub-stretches.**
   - Closed, no seam zone: `n = max(3, round(T / A0))` cuts, `T` the stretch's total area, at cumulative areas `((m + phase + j) mod n) · T / n` for `m = 0 … n−1`, `phase = rng()`, `j = (rng() − 0.5) · 0.2`. Go to step 7 treating the stretch as cyclic.
   - Closed, with seam zones: start the sample order at the area midpoint of the first seam zone. Both ends are `'split'` ends. Every further seam zone splits the order at its area midpoint, making two more `'split'` ends.
   - Open: the start (end) is a `'seam'` end when the first (last) sample has `kind === 'seam'` and is not `ok`, otherwise a `'frame'` end. Every seam zone that touches neither end splits at its area midpoint into two `'split'` ends.
6. **Targets** per sub-stretch with total area `T`: reserve `h = ½ · seam · A0` at a `'seam'` end, `h / 4` at a `'split'` end, `0` at a `'frame'` end. `middle = T − reserves`, `n = round(middle / A0)`.
   - `n < 1`: one target at `T / 2` when neither end is a `'frame'` end and `T > 0.8 · A0`; otherwise none.
   - else targets at `reserveAtStart + (m + j) · middle / n` for `m` from (`'frame'` start ? 1 : 0) to (`'frame'` end ? `n − 1` : `n`), with `j = (rng() − 0.5) · 0.2` except `j = 0` at `m = 0` and `m = n`.
7. **Snap.** Each target moves to the `clear` sample whose cumulative area (to the sample's midpoint) is nearest, if that is within `0.6 · A0`; otherwise it is dropped. Sort the picks; drop any pick less than `0.4 · A0` of cumulative area after the previous kept one (for a cyclic stretch, also the last against the first).
8. **Against the neighbors.** For each resulting angle, in order:
   - if it is within `g = 0.25·s / (k·w)` radians of a cut of band `k−1` of the same center, move it to that cut's angle plus or minus `g`, trying the nearer side first, and keep the first side where step 2 allows a cut, ring `k` is emitted, and no other cut of band `k−1` is nearer than `g`; drop it when neither side works;
   - drop it when it is within `0.4·s / ((k + 0.5)·w)` radians of a cut already placed in band `k` of this center.

Band 0 (the disc inside ring 1) gets no cuts. The order of `rng()` calls is not a contract.

- [ ] **Step 1: Write the failing tests**

`seeded` as in Task 2. Helpers in the test file: `cutPoint(centers, cut, t)` = the point at fraction `t` along the cut; `nearestCenter(centers, p)`.

```ts
describe('placeCuts', () => {
    const FRAME = { width: 1200, height: 900 };
    const two = [{ x: 300, y: 450 }, { x: 1020, y: 450 }];
    const params = { w: 80, s: 150, seam: 1 };
    const build = (centers: Point[], seed: number, p = params) => {
        const rings = buildRings(centers, FRAME, p.w, p.w * p.s, 160);
        return { rings, cuts: placeCuts(centers, rings, p, seeded(seed)) };
    };

    it.each([1, 2, 3, 4, 5])('keeps every cut inside its own region and the frame (seed %i)', (seed) => {
        const { cuts } = build(two, seed);
        expect(cuts.length).toBeGreaterThan(40);
        for (const cut of cuts) {
            for (const t of [0.02, 0.25, 0.5, 0.75, 0.98]) {
                const p = cutPoint(two, cut, t);
                expect(nearestCenter(two, p)).toBe(cut.center);
                expect(p.x).toBeGreaterThanOrEqual(-1e-6);
                expect(p.x).toBeLessThanOrEqual(FRAME.width + 1e-6);
                expect(p.y).toBeGreaterThanOrEqual(-1e-6);
                expect(p.y).toBeLessThanOrEqual(FRAME.height + 1e-6);
            }
        }
    });

    it.each([1, 2, 3])('ends every cut on the next ring or on the frame (seed %i)', (seed) => {
        const { cuts } = build(two, seed);
        expect(cuts.every(c => c.k >= 1)).toBe(true);
        for (const cut of cuts) {
            if (cut.endsOnFrame) {
                const p = cutPoint(two, cut, 1);
                const toBorder = Math.min(p.x, p.y, FRAME.width - p.x, FRAME.height - p.y);
                expect(Math.abs(toBorder)).toBeLessThan(1e-6);
                expect(cut.endRadius).toBeGreaterThanOrEqual((cut.k + 0.35) * 80 - 1e-6);
            } else {
                expect(cut.endRadius).toBeCloseTo((cut.k + 1) * 80, 9);
            }
        }
    });

    it.each([1, 2, 3])('keeps cut ends on a shared ring a quarter piece length apart (seed %i)', (seed) => {
        const { cuts } = build(two, seed);
        for (const center of [0, 1]) {
            for (let k = 2; k <= 12; k++) {
                const angles = cuts
                    .filter(c => c.center === center && ((c.k === k) || (c.k === k - 1 && !c.endsOnFrame)))
                    .map(c => c.theta);
                for (let i = 0; i < angles.length; i++) for (let j = i + 1; j < angles.length; j++) {
                    const gap = Math.abs(Math.atan2(Math.sin(angles[i] - angles[j]), Math.cos(angles[i] - angles[j])));
                    expect(gap * k * 80).toBeGreaterThanOrEqual(0.25 * 150 * 0.99);
                }
            }
        }
    });

    it('divides full rings into pieces of about one normal area', () => {
        const p = { w: 88, s: 165, seam: 1 };
        const { cuts } = build([{ x: 600, y: 450 }], 1, p);
        const perBand = (k: number) => cuts.filter(c => c.k === k).length;
        expect(Math.abs(perBand(1) - 5)).toBeLessThanOrEqual(1);
        expect(Math.abs(perBand(2) - 8)).toBeLessThanOrEqual(1);
        expect(Math.abs(perBand(3) - 12)).toBeLessThanOrEqual(1);
    });
});
```

(Band `k` of a full ring has area `(2k+1)·π·w²`; divided by `w·s = 1.875·w²` that is 5.03, 8.38 and 11.73 pieces for `k` = 1, 2, 3.)

- [ ] **Step 2: Run** `/Users/bot/homebrew/bin/fnm exec npm test -- src/puzzle/topology/ripples-bands.test.ts` — Expected: the new tests FAIL (`placeCuts` is not exported).
- [ ] **Step 3: Implement** `placeCuts` to the algorithm above.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add src/puzzle/topology/ripples-bands.ts src/puzzle/topology/ripples-bands.test.ts
git commit -m "feat: area-based radial cuts for the ripples cut"
```

---

### Task 5: Piece count and the assembled plan

**Files:**
- Modify: `src/puzzle/topology/ripples-bands.ts`
- Test: `src/puzzle/topology/ripples-bands.test.ts`

**Interfaces:**
- Consumes: Tasks 3 and 4.
- Produces:

```ts
export function countPieces(centers: readonly Point[], rings: Rings, cuts: readonly RadialCut[]): number;
export interface RipplesPlan { rings: Rings; cuts: RadialCut[]; pieceCount: number }
export function planRipples(
    centers: readonly Point[], frame: Size, params: RipplesParams, rng: () => number, maxRings: number,
): RipplesPlan;
```

Counting rule (spec § Rule 8): start at 1 and add 1 per chain. Track connected sets of curves: the frame is one set; a chain with an arc end that is not shared with another arc is in the frame's set; a chain of full circles or of arcs that close on themselves starts as its own set. Then for each cut in the order `placeCuts` returned them: its inner end is on the arc of ring `k` containing `theta`, its outer end is on the frame or on the arc of ring `k+1` containing `theta`. If both are already in the same set, add 1; otherwise merge the two sets and add nothing.

`planRipples` is `buildRings` (with `normalArea = w · s`), then `placeCuts`, then `countPieces`.

- [ ] **Step 1: Write the failing tests**

```ts
describe('countPieces', () => {
    const FRAME = { width: 1200, height: 900 };
    const centers = [{ x: 600, y: 450 }];
    const w = 190;
    const rings = buildRings(centers, FRAME, w, w * 356, 160);
    const cut = (k: number, theta: number): RadialCut =>
        ({ center: 0, k, theta, endRadius: (k + 1) * w, endsOnFrame: false });

    it('counts the disc, the bands and the two side regions when nothing is cut', () => {
        expect(rings.arcs.map(a => a.k).sort()).toEqual([1, 2, 3, 3]);
        expect(countPieces(centers, rings, [])).toBe(5);
    });
    it('adds nothing for the first cut between two loose circles, one for the next', () => {
        expect(countPieces(centers, rings, [cut(1, 0.1)])).toBe(5);
        expect(countPieces(centers, rings, [cut(1, 0.1), cut(1, 3)])).toBe(6);
    });
    it('treats arcs that end on the frame as connected to it', () => {
        const band1 = [cut(1, 0.1), cut(1, 3)];
        expect(countPieces(centers, rings, [...band1, cut(2, 0.2)])).toBe(6);
        expect(countPieces(centers, rings, [...band1, cut(2, 0.2), cut(2, 3.3)])).toBe(7);
    });
    it('counts a cut that ends on the frame', () => {
        const toFrame: RadialCut = { center: 0, k: 3, theta: 0, endRadius: 600, endsOnFrame: true };
        expect(countPieces(centers, rings, [toFrame])).toBe(6);
    });
});

describe('planRipples', () => {
    it('returns rings, cuts and a count for two centers', () => {
        const centers = [{ x: 300, y: 450 }, { x: 1020, y: 450 }];
        const plan = planRipples(centers, { width: 1200, height: 900 }, { w: 80, s: 150, seam: 1 }, seeded(1), 160);
        expect(plan.cuts.length).toBeGreaterThan(40);
        expect(plan.pieceCount).toBeGreaterThan(70);
        expect(plan.pieceCount).toBeLessThan(110);
    });
});
```

(With `w = 190` and the center in the middle of 1200×900: rings 1 and 2 are full circles, ring 3 leaves through top and bottom as two arcs, ring 4 lies outside the frame.)

- [ ] **Step 2: Run** `/Users/bot/homebrew/bin/fnm exec npm test -- src/puzzle/topology/ripples-bands.test.ts` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement** `countPieces` and `planRipples`.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add src/puzzle/topology/ripples-bands.ts src/puzzle/topology/ripples-bands.test.ts
git commit -m "feat: exact piece count for the ripples cut"
```

---

### Task 6: The generator, its config and its limits

**Files:**
- Create: `src/puzzle/topology/ripples-config.ts`
- Create: `src/puzzle/topology/ripples-cut-generator.ts`
- Modify: `src/puzzle/topology/generator-registry.ts` (register after `triangularCutGenerator`)
- Modify: `src/puzzle/topology/generator.test.ts:533` (`it.each(['venn', 'triangular'])` → add `'ripples'`)
- Modify: `src/analytics/umami.ts` (doc comment near line 1200)
- Test: `src/puzzle/topology/ripples-config.test.ts`, `src/puzzle/topology/ripples-cut-generator.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 2, 5; `createSeededRandom` from `../seeded-random.js`; `Curve.line`, `Curve.circle`; `BaseCutGenerator` from `./plugin-types.js`.
- Produces, in `ripples-config.ts` (imports nothing, so the dialog can use it):

```ts
export interface RipplesCutConfig {
    cols: number; rows: number;
    centers: number; spacing: number; proportion: number; seam: number;
}
export const RIPPLES_DEFAULTS = { centers: 2, spacing: 9, proportion: 1.875, seam: 1 } as const;
export const RIPPLES_LIMITS = {
    centers: { min: 1, max: 3 },
    spacing: { min: 3, max: 15 },
    proportion: { min: 1, max: 3 },
    seam: { min: 0.5, max: 2.5 },
} as const;
/** Nearest odd integer (ties go up), clamped to the spacing limits; the default for a non-finite input. */
export function coerceRipplesSpacing(value: unknown): number;
/** Every field coerced: a value that is not a finite number becomes the default, the rest are clamped. */
export function resolveRipplesConfig(config: unknown): RipplesCutConfig;
```

- Produces, in `ripples-cut-generator.ts`:

```ts
export const MAX_TARGET_PIECES = 400;
export const MAX_RINGS_PER_CENTER = 160;
export const MIN_BAND_WIDTH_PX = 8;
export const BAND_WIDTH_FACTORS = [1, 1.03, 0.97, 1.06, 0.94, 1.09, 0.91, 0.88, 0.85, 0.82, 0.79, 0.76];
export interface RipplesResult { curves: Curve[]; pieceCount: number; centers: Point[]; bandWidth: number }
export function generateRipples(frame: Size, random: () => number, config: unknown): RipplesResult;
export const ripplesCutGenerator: BaseCutGenerator;        // id 'ripples'; generate returns generateRipples(...).curves
```

Behavior of `generateRipples`:

- `resolveRipplesConfig`, then `target = min(cols · rows, MAX_TARGET_PIECES)`, `w0 = sqrt(width · height / (target · proportion))`.
- One `random()` call gives the sub-seed. For each factor in `BAND_WIDTH_FACTORS`, in order: `w = max(MIN_BAND_WIDTH_PX, w0 · factor)`; skip the factor unless `width > w` and `height > w`; create a fresh `createSeededRandom` from the sub-seed; `chooseLayout`; `planRipples` with `s = proportion · w`, `maxRings = MAX_RINGS_PER_CENTER`. Keep the plan whose `pieceCount` is nearest `target`; the earlier factor wins a tie.
- Curves: the four borders first (top, right, bottom, left, as in `triangular-cut-generator.ts`). Then each ring arc, split at every cut end that lies on it, so that arc and cut share an exact endpoint computed by the same `pointOnRing(center, radius, theta)` call; a full circle with no cut end on it is `Curve.circle`. Then each cut as `Curve.line`.
- A frame that is not finite and positive in both dimensions, or where every factor was skipped, returns the four borders, `pieceCount: 1`, `centers: []`.

- [ ] **Step 1: Write the failing config tests** (`ripples-config.test.ts`)

```ts
describe('resolveRipplesConfig', () => {
    it('fills defaults', () => {
        expect(resolveRipplesConfig({ cols: 12, rows: 8 }))
            .toEqual({ cols: 12, rows: 8, centers: 2, spacing: 9, proportion: 1.875, seam: 1 });
        expect(resolveRipplesConfig(undefined))
            .toEqual({ cols: 1, rows: 1, centers: 2, spacing: 9, proportion: 1.875, seam: 1 });
    });
    it.each([
        [{ centers: 7 }, { centers: 3 }],
        [{ centers: 0 }, { centers: 1 }],
        [{ centers: 2.4 }, { centers: 2 }],
        [{ spacing: 8 }, { spacing: 9 }],
        [{ spacing: 9.9 }, { spacing: 9 }],
        [{ spacing: 2 }, { spacing: 3 }],
        [{ spacing: 99 }, { spacing: 15 }],
        [{ proportion: 0 }, { proportion: 1 }],
        [{ proportion: 50 }, { proportion: 3 }],
        [{ seam: -1 }, { seam: 0.5 }],
        [{ seam: 9 }, { seam: 2.5 }],
        [{ centers: Number.NaN, spacing: Infinity, proportion: 'wide', seam: null }, RIPPLES_DEFAULTS],
        [{ cols: 1e9, rows: -3 }, { cols: 64, rows: 1 }],
    ])('coerces %j', (input, expected) => {
        expect(resolveRipplesConfig(input)).toMatchObject(expected);
    });
});
```

(`cols` and `rows` are floored and clamped to 1–64, the framework's own grid limit.)

- [ ] **Step 2: Run** `/Users/bot/homebrew/bin/fnm exec npm test -- src/puzzle/topology/ripples-config.test.ts` — Expected: FAIL (module not found). **Implement** `ripples-config.ts`. **Run again** — Expected: PASS.

- [ ] **Step 3: Write the failing generator tests** (`ripples-cut-generator.test.ts`)

`seeded` and `countingRandom` as in `triangular-cut-generator.test.ts`. `FRAME = { width: 1600, height: 1200 }`.

```ts
describe('ripplesCutGenerator', () => {
    it('is registered under "ripples" without borderless or an expected count', () => {
        expect(getBaseCutGenerator('ripples')).toBe(ripplesCutGenerator);
        expect(ripplesCutGenerator.supportsBorderless).toBeFalsy();
        expect(ripplesCutGenerator.expectedPieceCount).toBeUndefined();
    });

    it('puts the four borders first', () => {
        const curves = ripplesCutGenerator.generate(FRAME, seeded(1), { cols: 12, rows: 8 });
        const ends = curves.slice(0, 4).map(c => [c.start, c.end]);
        expect(ends).toEqual([
            [{ x: 0, y: 0 }, { x: 1600, y: 0 }],
            [{ x: 1600, y: 0 }, { x: 1600, y: 1200 }],
            [{ x: 1600, y: 1200 }, { x: 0, y: 1200 }],
            [{ x: 0, y: 1200 }, { x: 0, y: 0 }],
        ]);
    });

    it.each([
        { cols: 6, rows: 4, centers: 1 },
        { cols: 12, rows: 8, centers: 2 },
        { cols: 16, rows: 12, centers: 3, spacing: 15, proportion: 3, seam: 2.5 },
        { cols: 64, rows: 64, centers: 'x' },
    ])('draws exactly once from the outer PRNG for %j', (config) => {
        const r = countingRandom();
        ripplesCutGenerator.generate(FRAME, r.fn, config);
        expect(r.calls()).toBe(1);
    });

    it('is deterministic', () => {
        const config = { cols: 12, rows: 8, centers: 3 };
        const a = ripplesCutGenerator.generate(FRAME, seeded(5), config).map(c => c.segments);
        const b = ripplesCutGenerator.generate(FRAME, seeded(5), config).map(c => c.segments);
        expect(a).toEqual(b);
    });

    it('keeps every curve end inside the frame', () => {
        for (const centers of [1, 2, 3]) {
            for (const c of ripplesCutGenerator.generate(FRAME, seeded(2), { cols: 12, rows: 8, centers })) {
                for (const p of [c.start, c.end]) {
                    expect(p.x).toBeGreaterThanOrEqual(-1e-6);
                    expect(p.x).toBeLessThanOrEqual(1600 + 1e-6);
                    expect(p.y).toBeGreaterThanOrEqual(-1e-6);
                    expect(p.y).toBeLessThanOrEqual(1200 + 1e-6);
                }
            }
        }
    });

    it.each([1, 2, 3, 4, 5, 6])('counts the faces the DCEL finds (seed %i)', (seed) => {
        for (const centers of [1, 2, 3]) {
            const { curves, pieceCount } = generateRipples(FRAME, seeded(seed), { cols: 12, rows: 8, centers });
            const faces = buildDCEL({ curves }).faces.filter(f => !f.isOuter);
            expect(faces).toHaveLength(pieceCount);
        }
    });

    it('lands near the requested count', () => {
        const { pieceCount } = generateRipples(FRAME, seeded(1), { cols: 12, rows: 8, centers: 2 });
        expect(Math.abs(pieceCount - 96)).toBeLessThanOrEqual(10);
    });
});

describe('ripples against crafted input', () => {
    const hostileConfigs = [
        null, undefined, 'ripples', 42,
        { cols: 64, rows: 64 },
        { cols: 64, rows: 64, centers: 1e9, spacing: 1e9, proportion: 1e-9, seam: 1e9 },
        { cols: Number.NaN, rows: Infinity, centers: -5, spacing: -5, proportion: -5, seam: -5 },
        { cols: '12', rows: [8], centers: {}, spacing: 'far', proportion: true, seam: null },
    ];
    const frames = [
        FRAME, { width: 8192, height: 8192 }, { width: 8192, height: 20 }, { width: 8192, height: 1 }, { width: 1, height: 8192 },
        { width: 3, height: 3 }, { width: 0, height: 0 }, { width: Number.NaN, height: 600 },
    ];
    it.each(frames)('never throws and stays within the caps on %j', (frame) => {
        for (const config of hostileConfigs) {
            const { curves, pieceCount } = generateRipples(frame, seeded(1), config);
            expect(curves.length).toBeGreaterThanOrEqual(4);
            expect(curves.length).toBeLessThanOrEqual(6000);
            expect(pieceCount).toBeLessThanOrEqual(MAX_TARGET_PIECES * 1.25);
        }
    });
    it('returns only the borders when no ring fits', () => {
        expect(generateRipples({ width: 3, height: 3 }, seeded(1), { cols: 4, rows: 4 }).curves).toHaveLength(4);
    });
});
```

- [ ] **Step 4: Run** `/Users/bot/homebrew/bin/fnm exec npm test -- src/puzzle/topology/ripples-cut-generator.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 5: Implement** `ripples-cut-generator.ts` and register it in `generator-registry.ts`.
- [ ] **Step 6: Run** the same command — Expected: PASS. If `counts the faces the DCEL finds` fails, print both numbers per seed and fix the generator or `countPieces`; the rule in Task 5 is the reference.
- [ ] **Step 7: Update the two places that list generators without an expected count.** In `generator.test.ts`, add `'ripples'` to the `it.each(['venn', 'triangular'])`. In `umami.ts`, in the doc comment that enumerates them: add a bullet for `composable` with `baseCutGenerator: 'ripples'` in the shape of the `'triangular'` bullet, and reword the Venn bullet so it no longer says "the other registered base cut" or "pins both".
- [ ] **Step 8: Run** `/Users/bot/homebrew/bin/fnm exec npm test -- src/puzzle/topology` — Expected: PASS, both geometry digests included.
- [ ] **Step 9: Commit**

```bash
git add src/puzzle/topology/ripples-config.ts src/puzzle/topology/ripples-config.test.ts \
    src/puzzle/topology/ripples-cut-generator.ts src/puzzle/topology/ripples-cut-generator.test.ts \
    src/puzzle/topology/generator-registry.ts src/puzzle/topology/generator.test.ts src/analytics/umami.ts
git commit -m "feat: ripples base-cut generator"
```

---

### Task 7: The tested outcome

**Files:**
- Modify: `src/puzzle/topology/generator.ts:255` (add `export` to `computeOuterLoopArea`; no other change)
- Test: `src/puzzle/topology/ripples-quality.test.ts`

**Interfaces:**
- Consumes: `generateRipples`, `MAX_RINGS_PER_CENTER` (Task 6); `buildDCEL` (`./dcel.js`); `facesToPieceDefinitions` (`./faces-to-pieces.js`); `computeOuterLoopArea` (`./generator.js`); `applyTabs` (`./apply-tabs.js`); `getTabGenerator` (`./generator-registry.js`); `preloadTracedTabGenerator` (`./traced-tab-loader.js`); `PUZZLE_SIZE_OPTIONS` (`../../game/puzzle-sizes.js`).
- Produces: nothing for later tasks.

- [ ] **Step 1: Write the test**

Helpers in the file: `seeded` as in Task 2. `areasOf(frame, seed, config)` runs `generateRipples(frame, seeded(seed), config)`, `buildDCEL({ curves })`, `facesToPieceDefinitions(graph)`, and returns `{ areas: number[] (sorted), pieceCount, result }` with one `computeOuterLoopArea(def.edges)` per piece. `median(areas)` is the middle element.

Every `it` in this file takes a 60 s timeout as its last argument, as in `traced-geometry-digest.test.ts`: one test generates several puzzles, each with a 12-step band-width search, and CI runners are 3–5 times slower than this machine.

```ts
const FRAMES = {
    '4:3': { width: 1600, height: 1200 },
    '3:4': { width: 1200, height: 1600 },
    '3:1': { width: 2400, height: 800 },
    '9:20': { width: 900, height: 2000 },
};
const SEEDS = [1, 2, 3, 4];
const MAX_LARGEST = { 1: 4, 2: 7, 3: 10 } as const;

describe.each(PUZZLE_SIZE_OPTIONS.map(o => [o.pieceCount, o.cols, o.rows] as const))(
    'ripples at %i pieces', (pieceCount, cols, rows) => {
        describe.each(Object.entries(FRAMES))('on a %s frame', (_name, frame) => {
            it.each([1, 2, 3] as const)('meets the spec with %i center(s)', (centers) => {
                for (const seed of SEEDS) {
                    const { areas, pieceCount: counted } = areasOf(frame, seed, { cols, rows, centers });
                    const frameArea = frame.width * frame.height;
                    const total = areas.reduce((a, b) => a + b, 0);
                    const med = median(areas);

                    expect(Math.abs(total - frameArea) / frameArea).toBeLessThan(0.005);
                    expect(areas).toHaveLength(counted);
                    expect(Math.abs(counted - pieceCount)).toBeLessThanOrEqual(Math.max(3, 0.1 * pieceCount));
                    expect(areas[0]).toBeGreaterThanOrEqual(0.1 * med);
                    expect(areas.filter(a => a < 0.25 * med).length).toBeLessThanOrEqual(2);
                    expect(areas[areas.length - 1]).toBeLessThanOrEqual(MAX_LARGEST[centers] * med);
                }
            });
        });
    },
);

describe('ripples at the ends of each control', () => {
    it.each([
        { spacing: 3 }, { spacing: 15 }, { proportion: 1 }, { proportion: 3 }, { seam: 0.5 }, { seam: 2.5 },
        { spacing: 3, proportion: 3, seam: 2.5 }, { spacing: 15, proportion: 1, seam: 0.5 },
    ])('stays a correct puzzle with %j', (controls) => {
        const frame = FRAMES['4:3'];
        const frameArea = frame.width * frame.height;
        for (const centers of [1, 2, 3]) {
            for (const seed of [1, 2]) {
                const { areas, pieceCount: counted } = areasOf(frame, seed, { cols: 12, rows: 8, centers, ...controls });
                const total = areas.reduce((a, b) => a + b, 0);
                expect(Math.abs(total - frameArea) / frameArea).toBeLessThan(0.005);
                expect(areas).toHaveLength(counted);
            }
        }
    });
});

describe('ripples edge cases the rules must survive', () => {
    it('still makes a full puzzle when three wide-apart centers cannot fit', () => {
        const { areas, result } = areasOf(FRAMES['9:20'], 1, { cols: 6, rows: 4, centers: 3, spacing: 15 });
        expect(result.centers.length).toBeGreaterThanOrEqual(1);
        expect(Math.abs(areas.length - 24)).toBeLessThanOrEqual(3);
    });

    it('does not reach the ring cap on a real 20:1 panorama at 192 pieces', () => {
        const frame = { width: 8000, height: 400 };
        for (const centers of [1, 2, 3]) {
            const { areas, result } = areasOf(frame, 1, { cols: 16, rows: 12, centers });
            const farthest = Math.max(...result.centers.map(c => Math.max(c.x, frame.width - c.x)));
            expect(farthest / result.bandWidth).toBeLessThan(MAX_RINGS_PER_CENTER);
            expect(Math.abs(areas.length - 192)).toBeLessThanOrEqual(19);
        }
    });

    it('makes pieces across a dividing line bigger when the seam size goes up', () => {
        const spanning = (seam: number) => {
            const ratios: number[] = [];
            for (const seed of SEEDS) ratios.push(...spanningRatios(FRAMES['4:3'], seed, { cols: 12, rows: 8, centers: 2, seam }));
            return ratios.reduce((a, b) => a + b, 0) / ratios.length;
        };
        expect(spanning(2.5)).toBeGreaterThan(1.5 * spanning(0.5));
    });

    it('keeps traced knobs on most arc and radial edges', async () => {
        await preloadTracedTabGenerator();
        const random = seeded(1);
        const { curves } = generateRipples(FRAMES['4:3'], random, { cols: 12, rows: 8, centers: 2 });
        const graph = buildDCEL({ curves });
        let accepted = 0, total = 0;
        applyTabs(graph, getTabGenerator('traced'), random, {
            onCandidate: (_halfEdge, ok) => { total++; if (ok) accepted++; },
        });
        expect(total).toBeGreaterThan(100);
        expect(accepted / total).toBeGreaterThanOrEqual(0.85);
    });
});
```

`spanningRatios(frame, seed, config)`: for each piece, take the points of its outer loop (`curvePoints` where present, else `start`); a piece *spans* when at least one point is more than 2 px nearer to center 0 than to center 1 and at least one the other way round. Return `area / median` for every spanning piece except the largest (the bridge).

The knob test follows `tab-rejection-measurement.test.ts`: preload the traced chunk, resolve it from the registry, count `onCandidate` calls (one per eligible edge).

The size thresholds are asserted at the default `spacing`, `proportion` and `seam` only (spec § Tested outcome). The "ends of each control" block asserts correctness alone; do not add size assertions to it.

- [ ] **Step 2: Run** `/Users/bot/homebrew/bin/fnm exec npm test -- src/puzzle/topology/ripples-quality.test.ts` — Expected: PASS.

If the file takes more than about 60 s here, cut `SEEDS` to `[1, 2, 3]` and say so in the final report.

If an assertion fails: find the cause in the generator (print the offending piece's area, position and the layout) and fix the generator within the spec's rules. The constants in Tasks 2–4 may be tuned (spec § Left to the builder). The thresholds of the size matrix (the spec's) may not. The `1.5` in the seam-size test is the one number in this file with no measurement behind it: if spanning pieces grow with `seam` but by less, lower it to what the generator gives and report the measured ratio. If the rules as written cannot meet a threshold, stop and report: which threshold, the measured distribution over all cases, and what would have to change.

- [ ] **Step 3: Measure and note for the final report.** Add a temporary `console.log` (removed before commit) or run a scratch script to time `generateRipples`: (a) 192 pieces on 1600×1200 with three centers, (b) `{ cols: 64, rows: 64 }` on 8192×8192, (c) `{ cols: 64, rows: 64 }` on 8192×1. Record the milliseconds. If (b) or (c) exceeds 2 s, lower `MAX_TARGET_PIECES` or `MAX_RINGS_PER_CENTER` until it does not while the panorama test still passes.

- [ ] **Step 4: Commit**

```bash
git add src/puzzle/topology/generator.ts src/puzzle/topology/ripples-quality.test.ts
git commit -m "test: ripples piece sizes and counts through the real pipeline"
```

---

### Task 8: Composable dialog and stored preference

**Files:**
- Modify: `src/game/composable-config.ts`
- Modify: `src/ui/new-game-dialog.ts:19-29` (`ComposableSliderConfig`) and `:394-553` (`buildComposableSlidersSection`)
- Modify (fixtures that build a full preference): `src/game/composable-config.test.ts`, `src/app/new-game-flow.test.ts`, `src/app/boot-sequence.test.ts`, `src/test-helpers/generated-fill-cases.ts`
- Test: `src/game/composable-config.test.ts`, `src/ui/new-game-dialog.test.ts`, `src/sharing/share-link.test.ts`

**Interfaces:**
- Consumes: `RIPPLES_DEFAULTS`, `RIPPLES_LIMITS`, `coerceRipplesSpacing` from `src/puzzle/topology/ripples-config.ts` (Task 6).
- Produces: `ComposableBaseCut = 'sine' | 'triangular' | 'ripples'`; four new required fields on both `ComposableSliderPreference` and `ComposableSliderConfig`: `ripplesCenters: number`, `ripplesSpacing: number`, `ripplesProportion: number`, `ripplesSeam: number`.

Behavior:

- `parseComposableConfig`: `baseCut` accepts `'ripples'`. Each new field is clamped to its `RIPPLES_LIMITS` range (`ripplesCenters` rounded, `ripplesSpacing` through `coerceRipplesSpacing`), and takes its `RIPPLES_DEFAULTS` value when missing or not a finite number, the way `jitter` is handled today.
- `composableGeneratorConfigForNewGame` for `baseCut: 'ripples'` returns `{ baseCutGenerator: 'ripples', baseCutConfig: { centers, spacing, proportion, seam }, tabGenerator, tabConfig, borderless: false }`.
- Dialog: the "Base cut" row gains `{ value: 'ripples', label: 'Ripples' }`. A third container, `data-testid="composable-ripples-controls"`, is shown only for Ripples; the sine controls, the triangular controls and the Borderless wrap are hidden while it is. Inside it, in this order:
  - **Centres**: `appendSegmentedRow` with values `'1' | '2' | '3'`.
  - **Centre spacing**: range input, `data-testid="composable-ripples-spacing"`, min 3, max 15, step 2.
  - **Piece proportion**: range input, `data-testid="composable-ripples-proportion"`, min 1, max 3, step 0.125.
  - **Seam piece size**: range input, `data-testid="composable-ripples-seam"`, min 0.5, max 2.5, step 0.1.

  Each starts from `args.saved` or the default, and shows its value beside it like the Irregularity slider. The labels are British spelling because they are UI copy shown to Adrian; identifiers stay American.
- `getValues()` returns the four fields as numbers whatever base cut is selected.

- [ ] **Step 1: Write the failing preference tests** (add to `composable-config.test.ts`; also add the four default fields to `sampleConfig` and to every other full preference literal in the file)

```ts
it('loads a preference stored before the ripples fields existed', () => {
    localStorage.setItem(COMPOSABLE_CONFIG_KEY, JSON.stringify({
        baseCut: 'triangular', horizontalAmplitude: 0.25, horizontalFrequency: 3, verticalAmplitude: 0.1,
        verticalFrequency: 5, tabGenerator: 'traced', borderless: false, jitter: 0.2, smooth: true,
    }));
    expect(loadComposableConfigPreference()).toMatchObject({
        baseCut: 'triangular', jitter: 0.2, smooth: true,
        ripplesCenters: 2, ripplesSpacing: 9, ripplesProportion: 1.875, ripplesSeam: 1,
    });
});

it('keeps a stored ripples selection and clamps its values', () => {
    localStorage.setItem(COMPOSABLE_CONFIG_KEY, JSON.stringify({
        ...sampleConfig, baseCut: 'ripples',
        ripplesCenters: 7, ripplesSpacing: 8, ripplesProportion: 0, ripplesSeam: 'big',
    }));
    expect(loadComposableConfigPreference()).toMatchObject({
        baseCut: 'ripples', ripplesCenters: 3, ripplesSpacing: 9, ripplesProportion: 1, ripplesSeam: 1,
    });
});

it('emits the ripples generator config and never borderless', () => {
    expect(composableGeneratorConfigForNewGame({
        ...sampleConfig, baseCut: 'ripples', tabGenerator: 'traced', borderless: true,
        ripplesCenters: 3, ripplesSpacing: 7, ripplesProportion: 2, ripplesSeam: 1.5,
    })).toEqual({
        baseCutGenerator: 'ripples',
        baseCutConfig: { centers: 3, spacing: 7, proportion: 2, seam: 1.5 },
        tabGenerator: 'traced',
        tabConfig: { traceSetVersion: CURRENT_TRACE_SET_VERSION },
        borderless: false,
    });
});
```

- [ ] **Step 2: Write the failing dialog tests** (add to the `describe` that holds `openDialogAndSelectComposable`, near `new-game-dialog.test.ts:983`; `pickSurprise` and `onSelect` are that file's existing helpers)

```ts
const pick = (value: string, root: ParentNode = container) =>
    root.querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`)!.click();
const setRange = (testId: string, value: string) => {
    const input = container.querySelector<HTMLInputElement>(`[data-testid="${testId}"]`)!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
};
const display = (testId: string) =>
    container.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!.style.display;

it('shows the ripples controls and hides the others when Ripples is picked', () => {
    createNewGameDialog({
        container, selectedSizeId: '48', selectedCutStyleId: 'composable',
        composableSupportsBorderless: true, onSelect: vi.fn(),
    });
    pick('ripples');
    expect(display('composable-ripples-controls')).not.toBe('none');
    expect(display('composable-sine-controls')).toBe('none');
    expect(display('composable-triangular-controls')).toBe('none');
    const borderless = container.querySelector<HTMLElement>('[data-testid="composable-borderless-toggle"]')!;
    expect(borderless.closest<HTMLElement>('[style*="display: none"]')).not.toBeNull();
});

it('reports the ripples values through onSelect', () => {
    const onSelect = openDialogAndSelectComposable();
    pick('ripples');
    pick('3', container.querySelector('[data-testid="composable-ripples-controls"]')!);
    setRange('composable-ripples-spacing', '7');
    setRange('composable-ripples-proportion', '2');
    setRange('composable-ripples-seam', '1.5');
    pickSurprise(container);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({
        cutStyleId: 'composable',
        composableConfig: expect.objectContaining<Partial<ComposableSliderConfig>>({
            baseCut: 'ripples', ripplesCenters: 3, ripplesSpacing: 7, ripplesProportion: 2, ripplesSeam: 1.5,
        }),
    }));
});

it('keeps each base cut\'s values when switching between them', () => {
    const onSelect = openDialogAndSelectComposable();
    pick('triangular');
    setRange('composable-jitter-slider', '0.3');
    pick('ripples');
    setRange('composable-ripples-spacing', '11');
    pick('triangular');
    pickSurprise(container);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({
        composableConfig: expect.objectContaining<Partial<ComposableSliderConfig>>({
            baseCut: 'triangular', jitter: 0.3, ripplesSpacing: 11,
        }),
    }));
});

it('restores a saved ripples selection', () => {
    createNewGameDialog({
        container, selectedSizeId: '48', selectedCutStyleId: 'composable', onSelect: vi.fn(),
        savedComposableConfig: {
            baseCut: 'ripples', horizontalAmplitude: 0.15, horizontalFrequency: 1.5, verticalAmplitude: 0.15,
            verticalFrequency: 1.5, tabGenerator: 'classic', borderless: false, jitter: 0.15, smooth: false,
            ripplesCenters: 1, ripplesSpacing: 5, ripplesProportion: 1.875, ripplesSeam: 1,
        },
    });
    expect(display('composable-ripples-controls')).not.toBe('none');
    expect(container.querySelector<HTMLInputElement>('[data-testid="composable-ripples-spacing"]')!.value).toBe('5');
    const ripples = container.querySelector<HTMLElement>('[data-testid="composable-ripples-controls"]')!;
    expect(ripples.querySelector<HTMLInputElement>('input[type="radio"][value="1"]')!.checked).toBe(true);
});
```

- [ ] **Step 3: Write the share-link round-trip test** (beside the triangular one near `share-link.test.ts:472`)

```ts
it('round-trips a ripples composable config', () => {
    const payload: SharePayload = {
        v: 1, i: 'x', is: [100, 100], g: [4, 3], c: 'composable', s: 1, r: 'none',
        cf: { bg: 'ripples', bgc: { centers: 3, spacing: 7, proportion: 2, seam: 1.5 }, tg: 'classic', tgc: {} },
    };
    expect(decodePayload(encodePayload(payload))).toEqual(payload);
});
```

- [ ] **Step 4: Run** `/Users/bot/homebrew/bin/fnm exec npm test -- src/game/composable-config.test.ts src/ui/new-game-dialog.test.ts src/sharing/share-link.test.ts` — Expected: the new tests FAIL (the share-link one may already pass; that is fine).
- [ ] **Step 5: Implement** the `composable-config.ts` and `new-game-dialog.ts` changes.
- [ ] **Step 6: Fix the fixtures the compiler now rejects.** Run `/Users/bot/homebrew/bin/fnm exec npx tsc --noEmit` and add the four fields (default values) to each full preference literal it reports: `new-game-flow.test.ts`, `boot-sequence.test.ts`, the default object in `composable()` in `generated-fill-cases.ts`.
- [ ] **Step 7: Add ripples to the fill suites.** In `generated-fill-cases.ts`, under `composable:` in `CASES`:

```ts
'ripples traced tabs v2': { style: composable({ baseCut: 'ripples', tabGenerator: 'traced' }, 2), images: [LANDSCAPE, PHONE], seeds: ONE_SEED },
'ripples three centers classic tabs': { style: composable({ baseCut: 'ripples', ripplesCenters: 3 }), images: [LANDSCAPE, PHONE], seeds: ONE_SEED },
```

- [ ] **Step 8: Run** `/Users/bot/homebrew/bin/fnm exec npm test -- src/game src/ui src/sharing src/app src/renderer` — Expected: PASS. A fill-suite failure on a ripples case is a real finding (an outline the renderer cannot fill): report it with the case name and numbers rather than removing the case.
- [ ] **Step 9: Commit**

```bash
git add src/game/composable-config.ts src/game/composable-config.test.ts src/ui/new-game-dialog.ts \
    src/ui/new-game-dialog.test.ts src/sharing/share-link.test.ts src/app/new-game-flow.test.ts \
    src/app/boot-sequence.test.ts src/test-helpers/generated-fill-cases.ts
git commit -m "feat: ripples as a base cut in the Composable dialog"
```

---

### Task 9: Full verification and a play check

- [ ] **Step 1:** `/Users/bot/homebrew/bin/fnm exec npm run lint` — Expected: 0 errors, 0 warnings.
- [ ] **Step 2:** `/Users/bot/homebrew/bin/fnm exec npm run build` — Expected: success.
- [ ] **Step 3:** `/Users/bot/homebrew/bin/fnm exec npm test` — Expected: all pass, including both geometry digests. Afterwards run `ps -Ao pid,ppid,%cpu,etime,command | awk '$2==1 && /vitest/'` and kill any orphaned worker from this repo.
- [ ] **Step 4: Play it.** Start the dev server (`/Users/bot/homebrew/bin/fnm exec npm run dev`), open it in a browser, and in the new-game dialog choose Composable → Base cut: Ripples → Tab style: Traced. Start a 96-piece game with two centers, then a 24-piece game with three centers on a portrait viewport, then a 192-piece game with one center. For each: the pieces render with filled faces and outlines, a piece can be dragged, and two neighbors snap together. Take one screenshot of each assembled-enough view to show the cut. In the two-center game the bands must run through the dividing line with no cut along it and the first joined band must be one piece, as in the check sheet (`out/rules-sheet.png` in the reference folder). Reload mid-game once and confirm the game resumes.
- [ ] **Step 5: Stale preview save.** With a ripples game in progress, edit the stored save in `localStorage` so its Composable `baseCutConfig.centers` differs from the one it was made with, and reload. Expected: either a playable puzzle or the existing corrupt-save path; never a frozen tab or a blank screen. Record which. Add no code for it.
- [ ] **Step 6:** Stop the dev server and close the browser tab.
- [ ] **Step 7: Report** the three timings from Task 7, the outcome of Step 5, the screenshots, and any constant that was tuned away from the plan's value, with the reason.
