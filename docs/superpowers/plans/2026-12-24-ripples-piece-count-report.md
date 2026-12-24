# Ripples Piece-Count Report Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Report a ripples puzzle that comes out with the wrong number of pieces, as sine puzzles already are.

**Architecture:** `BaseCutGenerator.generate()` returns its curves together with an optional expected piece count, replacing the config-only `expectedPieceCount` hook. `generateTopologyPuzzle` compares that count with the pieces it built.

**Tech Stack:** TypeScript, Vitest, oxlint

**Spec:** `docs/superpowers/specs/2026-12-24-ripples-piece-count-report-design.md`

## Global Constraints

- No comments in any file under `src/`.
- No change to generated geometry or to the number or order of `random()` calls. Never re-record a digest or run `vitest -u`.
- The mismatch warning text and the event payload do not change.
- Run npm through `/Users/bot/homebrew/bin/fnm exec npm …` (Node 22 from `.nvmrc`).

## Review Focus

- Borderless sine: the count is that of the oversized grid, so a healthy borderless puzzle reports nothing. Pinned by the existing test "compares against the pre-strip count in borderless mode".
- Ripples on a frame too small for any ring: one piece expected, one built, nothing reported. Test in Task 2.
- Ripples with tabs: tabs must not cause a false report. Test in Task 2.
- Ripples asked for borderless, which it does not support: nothing reported. Test in Task 2.

---

### Task 1: Return the expected count from `generate()`

**Files:**
- Modify: `src/puzzle/topology/plugin-types.ts`, `generator.ts`, `sine-cut-generator.ts`, `triangular-cut-generator.ts`, `venn-cut-generator.ts`, `ripples-cut-generator.ts`
- Test: `generator.test.ts`, `generator-registry.test.ts`, `sine-cut-generator.test.ts`, `triangular-cut-generator.test.ts`, `venn-cut-generator.test.ts`, `ripples-cut-generator.test.ts`, `tab-rejection-measurement.test.ts` (all in `src/puzzle/topology/`)

**Interfaces:**
- Produces, in `plugin-types.ts`:

```ts
export interface BaseCut {
    curves: Curve[];
    expectedPieceCount?: number;
}

export interface BaseCutGenerator {
    readonly id: string;
    readonly supportsBorderless?: boolean;
    generate(frame: Size, random: () => number, config: unknown): BaseCut;
}
```

- [ ] **Step 1: Change the tests to the new contract**

In `sine-cut-generator.test.ts`, replace the `sineCutGenerator.expectedPieceCount` describe block:

```ts
describe('sineCutGenerator expected piece count', () => {
    const expectedFor = (config: unknown) =>
        sineCutGenerator.generate({ width: 100, height: 100 }, () => 0.5, config).expectedPieceCount;

    it('is cols x rows for a bordered grid', () => {
        expect(expectedFor({ cols: 16, rows: 12 })).toBe(192);
    });

    it('oversizes by one piece on each side when borderless', () => {
        expect(expectedFor({ cols: 16, rows: 12, borderless: true })).toBe(18 * 14);
    });

    it('is one piece for a config with no dims', () => {
        expect(expectedFor({})).toBe(1);
        expect(expectedFor(undefined)).toBe(1);
        expect(sineCutGenerator.generate({ width: 100, height: 100 }, () => 0.5, {}).curves).toHaveLength(4);
    });
});
```

In `generator-registry.test.ts`, replace the exemption test, keeping `PIECE_COUNT_EXEMPT = ['ripples', 'triangular', 'venn']` for now:

```ts
it('every registered base cut returns an expected piece count or is listed exempt', () => {
    const config = {
        cols: 4, rows: 3,
        leftCenter: { x: 150, y: 150 }, leftRadius: 80,
        rightCenter: { x: 250, y: 150 }, rightRadius: 80,
    };
    const undeclared = listBaseCutGeneratorIds()
        .filter(id => getBaseCutGenerator(id)
            .generate({ width: 400, height: 300 }, () => 0.5, config).expectedPieceCount === undefined)
        .sort();

    expect(undeclared).toEqual(PIECE_COUNT_EXEMPT);
});
```

In `generator.test.ts`, make each fake return `{ curves: [...], expectedPieceCount: N }` with its current N (no count for the fakes that declare none), and delete the `it.each(['venn', 'triangular', 'ripples'])` exemption test, which the registry test covers.

In `ripples-cut-generator.test.ts`, drop the `expectedPieceCount` assertion and "or an expected count" from the registration test.

Everywhere else, read `.curves` from `<generator>.generate(...)`. In `triangular-cut-generator.test.ts`, the `allStraight` parameter type becomes `Curve[]`.

- [ ] **Step 2: Run the topology tests and see them fail**

Run: `/Users/bot/homebrew/bin/fnm exec npm test -- src/puzzle/topology`
Expected: FAIL, among others the sine expected-count tests.

- [ ] **Step 3: Implement the contract**

- Sine returns `expectedPieceCount: cols * rows` from the `resolveGrid` result it already has.
- Triangular, venn and ripples return `{ curves }` only.
- `generateTopologyPuzzle` destructures `{ curves, expectedPieceCount }` and uses it in the existing comparison.
- Remove the old hook.

- [ ] **Step 4: Verify**

Run: `/Users/bot/homebrew/bin/fnm exec npm test -- src/puzzle/topology`, then `… npm run build`, then `… npm run lint`
Expected: all pass, with both geometry digest tests green and no snapshot written.

- [ ] **Step 5: Commit**

```bash
git add src/puzzle/topology
git commit -m "refactor(topology): return the expected piece count from generate"
```

### Task 2: Report ripples mismatches

**Files:**
- Modify: `src/puzzle/topology/ripples-cut-generator.ts`, `docs/analytics-query-spec.md` (`PieceCountMismatchData.baseCut` section)
- Test: `src/puzzle/topology/generator.test.ts`, `generator-registry.test.ts`

**Interfaces:**
- Consumes: `BaseCut` from Task 1; `generateRipples(frame, random, config): RipplesResult`, which has `curves` and `pieceCount`.

- [ ] **Step 1: Write the failing tests**

In `generator-registry.test.ts`: `PIECE_COUNT_EXEMPT = ['triangular', 'venn']`.

In `generator.test.ts`, inside `generateTopologyPuzzle piece-count invariant`:

```ts
it('reports a ripples puzzle that comes out a piece short', () => {
    const ripples = getBaseCutGenerator('ripples');
    const missingCut: BaseCutGenerator = {
        id: 'fake-ripples-missing-cut',
        generate: (frame, random, config) => {
            const cut = ripples.generate(frame, random, config);
            return { ...cut, curves: cut.curves.slice(0, -1) };
        },
    };
    registerBaseCutGenerator(missingCut);

    const { pieces, pieceCountMismatch } = generateTopologyPuzzle(
        6, 4, { width: 1080, height: 722 }, seededRandom(1),
        { baseCutGeneratorId: missingCut.id, tabGeneratorId: 'none' },
    );

    expect(pieceCountMismatch).toEqual({
        expected: pieces.length + 1,
        actual: pieces.length,
        baseCutId: missingCut.id,
    });
});

it.each([
    ['with tabs', { width: 1080, height: 722 }, { tabGeneratorId: 'classic' }],
    ['asked for borderless', { width: 1080, height: 722 }, { tabGeneratorId: 'none', borderless: true }],
    ['too small for a ring', { width: 3, height: 3 }, { tabGeneratorId: 'none' }],
])('reports nothing for a healthy ripples puzzle %s', (_name, frame, config) => {
    const { pieces, pieceCountMismatch } = generateTopologyPuzzle(
        6, 4, frame, seededRandom(1), { baseCutGeneratorId: 'ripples', ...config },
    );
    expect(pieces.length).toBeGreaterThan(0);
    expect(pieceCountMismatch).toBeUndefined();
});
```

- [ ] **Step 2: Run them and see the right ones fail**

Run: `/Users/bot/homebrew/bin/fnm exec npm test -- src/puzzle/topology/generator.test.ts src/puzzle/topology/generator-registry.test.ts`
Expected: the "piece short" test and the exemption test FAIL. The "healthy" tests already pass; they guard against false reports after Step 3.

- [ ] **Step 3: Return the count**

`ripplesCutGenerator.generate` returns `curves` and `expectedPieceCount: pieceCount` from `generateRipples`. `centers` and `bandWidth` are not part of the returned object.

- [ ] **Step 4: Correct `docs/analytics-query-spec.md`**

In the `PieceCountMismatchData.baseCut` section, shed the claims this falsifies rather than extending them:

- Remove "`'sine'` on every row today, because sine is the only generator that implements `expectedPieceCount`".
- "only THREE cut styles reach a checked one": the Composable entry becomes a Composable game whose base cut returns an expected count.
- The `triangles` bullet says its base cut returns no expected count.
- The last `composable` bullet covers base cuts that return no expected count, and keeps the sentence about share links reaching production with any registered base cut.

- [ ] **Step 5: Verify everything**

Run: `/Users/bot/homebrew/bin/fnm exec npm test`, then `… npm run build`, then `… npm run lint`
Expected: all pass. Also `grep -rn "expectedPieceCount?*(" src` finds nothing.

- [ ] **Step 6: Commit**

```bash
git add src/puzzle/topology docs/analytics-query-spec.md
git commit -m "feat(topology): report piece-count mismatches for ripples"
```
