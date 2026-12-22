import { describe, it, expect, beforeAll } from 'vitest';
import { createNewGame } from './init.js';
import { parseEdgePath } from '../model/edge-path.js';
import { finalizePieceGeometry } from '../model/finalize-geometry.js';
import type { PathSegment } from '../model/edge-path.js';
import { GEOMETRY_PRECISION_DECIMALS } from '../model/quantize-geometry.js';
import { recombine, serializeProgress, serializeStatic } from '../persistence/serialization.js';
import { registerTabGenerator } from '../puzzle/topology/generator-registry.js';
import { tracedTabGenerator } from '../puzzle/topology/traced-tab-generator.js';
import { worstPrecision } from '../test-helpers/precision.js';
import { generateRaw, imageSize, SEED, styles, viewport } from '../test-helpers/generation-style-cases.js';
import type { GameState, GeneratedPiece } from '../model/types.js';

beforeAll(() => {
    registerTabGenerator(tracedTabGenerator);
});

function segmentNumbers(s: PathSegment): number[] {
    switch (s.cmd) {
        case 'L':
            return [s.to.x, s.to.y];
        case 'C':
            return [s.c1.x, s.c1.y, s.c2.x, s.c2.y, s.to.x, s.to.y];
        case 'A':
            return [s.rx, s.ry, s.rotation, s.largeArc, s.sweep, s.to.x, s.to.y];
    }
}

describe('generated geometry precision', () => {
    for (const style of styles) {
        describe(style.name, () => {
            let state: GameState;
            let raw: GeneratedPiece[];

            beforeAll(() => {
                state = createNewGame('img', imageSize, viewport, style.grid, {
                    ...style.options,
                    seed: SEED,
                });
                raw = generateRaw(style);
            });

            it(`carries no coordinate finer than ${GEOMETRY_PRECISION_DECIMALS} decimals`, () => {
                expect(state.pieces.length).toBeGreaterThan(0);

                const worst = worstPrecision(state.pieces);

                expect(worst.decimals, `pieces${worst.path} = ${worst.value}`)
                    .toBeLessThanOrEqual(GEOMETRY_PRECISION_DECIMALS);
            });

            it('moves no path coordinate more than 0.02 px from the raw generator output', () => {
                const finalEdges = state.pieces.flatMap((p) => p.edges);
                const rawEdges = raw.flatMap((p) => p.edges);
                expect(finalEdges.map((e) => e.id)).toEqual(rawEdges.map((e) => e.id));

                finalEdges.forEach((edge, i) => {
                    const label = `edge ${edge.id}: ${rawEdges[i].path} -> ${edge.path}`;
                    const final = parseEdgePath(edge.path);
                    const before = parseEdgePath(rawEdges[i].path);
                    expect(final, label).not.toBeNull();
                    expect(before, label).not.toBeNull();
                    expect(final!.map((s) => s.cmd), label).toEqual(before!.map((s) => s.cmd));
                    const finalNumbers = final!.flatMap(segmentNumbers);
                    const beforeNumbers = before!.flatMap(segmentNumbers);
                    const drift = finalNumbers.map((n, k) => Math.abs(n - beforeNumbers[k]));
                    expect(Math.max(...drift), label).toBeLessThanOrEqual(0.02 + 1e-9);
                });
            });

            it('seals pieces: bounds present, curve samples dropped', () => {
                for (const piece of state.pieces) {
                    expect(piece.bounds).toBeDefined();
                    for (const edge of piece.edges) {
                        expect('curvePoints' in edge).toBe(false);
                    }
                }
            });

            it('restores identical pieces through save → JSON → load', () => {
                const blob = JSON.parse(JSON.stringify(serializeStatic(state)));
                const progress = JSON.parse(JSON.stringify(serializeProgress(state)));

                const restored = recombine(blob, progress);

                expect(restored.pieces).toEqual(state.pieces);
            });
        });
    }
});

describe('the raw-geometry helper', () => {
    const offRatio = { width: 1000, height: 720 };

    it.each(styles)('builds the same $name puzzle as createNewGame, or comparisons against it are meaningless', (style) => {
        const state = createNewGame('img', offRatio, viewport, style.grid, {
            ...style.options,
            seed: SEED,
        });

        expect(finalizePieceGeometry(generateRaw(style, offRatio))).toEqual(state.pieces);
    });
});

const SIZE_GUARD_CHARS = 800_000;

describe('persisted geometry size', () => {
    it(
        "keeps the largest supported puzzle's blob within the dedup size guard",
        { timeout: 20_000 },
        () => {
            const state = createNewGame('img', imageSize, viewport, { cols: 16, rows: 12 }, {
                cutStyle: 'wavy',
                wavyConfig: { traceSetVersion: 1 },
                seed: SEED,
            });

            const chars = JSON.stringify(serializeStatic(state)).length;

            expect(state.pieces.length).toBe(192);
            expect(chars).toBeLessThan(SIZE_GUARD_CHARS);
        },
    );
});
