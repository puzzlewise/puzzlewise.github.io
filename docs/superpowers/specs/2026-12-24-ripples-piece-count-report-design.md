# Ripples piece-count report design, 2026-12-24

Issue: #833

## Why

`piece-count-mismatch` exists because fused-piece bugs shipped unseen. Ripples is exempt from it: its count depends on the frame and the seed, and `BaseCutGenerator.expectedPieceCount(config)` sees neither. Ripples is dev-only in the dialog, but the share-link decoder accepts any registered base cut, so ripples links already run in production.

## Goal

A ripples puzzle that comes out with the wrong number of pieces is reported the way a sine one is.

## Non-goals

- Counts for triangular or venn. They stay exempt.
- Any change to generated geometry, to the number or order of `random()` calls, to the event payload, or to save and link formats.
- Fixing the `buildDCEL` face loss on borders over about 6000 px. Such ripples puzzles will now be reported, which is correct.

## Design

- `generate()` returns `BaseCut`: `{ curves: Curve[]; expectedPieceCount?: number }`. The `expectedPieceCount(config)` hook is removed.
- Sine returns `cols * rows` of the grid it generates (oversized when borderless, as today). Ripples returns the `pieceCount` that `generateRipples` already computes. Triangular and venn omit the count.
- `generateTopologyPuzzle` compares against the returned count. The comparison and the warning text do not change.
- The exemption test in `generator-registry.test.ts` runs every registered generator, and `ripples` leaves its list.
- `docs/analytics-query-spec.md` stops saying that only sine is checked.

## Approaches

1. **Return the count with the curves (chosen).** One place to declare a count, available to generators that only know it after generating. Costs a mechanical `.curves` edit in the tests.
2. **Pass frame and seed to the hook.** Repeats the ripples layout search, and the hook would need the generator's random draw without advancing the shared stream.
3. **Keep the hook and also allow a returned count.** Fewer test edits, but two ways to declare one thing.

## Evidence

A throwaway probe over 144 ripples puzzles (four frames, 24/96/192 pieces, 1–3 centers, four seeds, classic tabs) found no mismatch between the computed and generated counts. Removing the last curve, a radial cut, gave exactly one piece too few in every case.
