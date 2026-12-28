import { describe, it, expect, vi, afterEach } from 'vitest';
import { computeOuterLoopArea, generateTopologyPuzzle } from './generator.js';
import type { TopologyGeneratorConfig } from './generator.js';
import { getBaseCutGenerator, registerBaseCutGenerator, registerTabGenerator } from './generator-registry.js';
import type { BaseCutGenerator, TabGenerator } from './plugin-types.js';
import { Curve } from './curve.js';
import { diagnostics } from '../../diagnostics.js';
import { buildShape } from '../../test-helpers/build-shape.js';
import { CHAIN_EPSILON } from '../../model/path-format.js';
import type { EdgeDefinition } from '../composable/types.js';

function seededRandom(seed: number): () => number {
    let s = seed;
    return () => {
        s = (s * 1664525 + 1013904223) & 0x7fffffff;
        return s / 0x7fffffff;
    };
}

function sineConfig(opts: {
    ha?: number;
    hf?: number;
    va?: number;
    vf?: number;
    disableTabs?: boolean;
}): TopologyGeneratorConfig {
    return {
        baseCutGeneratorId: 'sine',
        baseCutConfig: {
            ha: opts.ha ?? 0.15,
            hf: opts.hf ?? 1.5,
            va: opts.va ?? 0.15,
            vf: opts.vf ?? 1.5,
        },
        tabGeneratorId: opts.disableTabs ? 'none' : 'classic',
    };
}

describe('generateTopologyPuzzle', () => {
    it('generates correct piece count for a 2×2 grid', () => {
        const { pieces } = generateTopologyPuzzle(
            2, 2, { width: 100, height: 100 },
            seededRandom(42),
            sineConfig({ ha: 0, va: 0, disableTabs: true }),
        );
        expect(pieces).toHaveLength(4);
    });

    it('generates correct piece count for a 3×3 grid', () => {
        const { pieces } = generateTopologyPuzzle(
            3, 3, { width: 90, height: 90 },
            seededRandom(42),
            sineConfig({ ha: 0, va: 0, disableTabs: true }),
        );
        expect(pieces).toHaveLength(9);
    });

    it('generates correct piece count for a 4×6 grid', () => {
        const { pieces } = generateTopologyPuzzle(
            4, 6, { width: 400, height: 600 },
            seededRandom(42),
            sineConfig({ ha: 0, va: 0, disableTabs: true }),
        );
        expect(pieces).toHaveLength(24);
    });

    it('each piece has edges', () => {
        const { pieces } = generateTopologyPuzzle(
            3, 3, { width: 90, height: 90 },
            seededRandom(42),
            sineConfig({ ha: 0, va: 0, disableTabs: true }),
        );
        for (const piece of pieces) {
            expect(piece.edges.length).toBeGreaterThan(0);
        }
    });

    it('assigns unique piece IDs', () => {
        const { pieces } = generateTopologyPuzzle(
            3, 3, { width: 90, height: 90 },
            seededRandom(42),
            sineConfig({ ha: 0, va: 0 }),
        );
        const ids = pieces.map(p => p.id);
        expect(new Set(ids).size).toBe(ids.length);
    });

    it('assigns unique edge IDs across all pieces', () => {
        const { pieces } = generateTopologyPuzzle(
            3, 3, { width: 90, height: 90 },
            seededRandom(42),
            sineConfig({ ha: 0, va: 0 }),
        );
        const allEdgeIds = pieces.flatMap(p => p.edges.map(e => e.id));
        expect(new Set(allEdgeIds).size).toBe(allEdgeIds.length);
    });

    it('mate relationships are bidirectional', () => {
        const { pieces } = generateTopologyPuzzle(
            3, 3, { width: 90, height: 90 },
            seededRandom(42),
            sineConfig({ ha: 0, va: 0 }),
        );
        const edgeMap = new Map<number, { pieceId: number; mateEdgeId: number; matePieceId: number }>();
        for (const p of pieces) {
            for (const e of p.edges) {
                edgeMap.set(e.id, { pieceId: p.id, mateEdgeId: e.mateEdgeId, matePieceId: e.matePieceId });
            }
        }

        for (const p of pieces) {
            for (const e of p.edges) {
                if (e.mateEdgeId === -1) continue;
                const mate = edgeMap.get(e.mateEdgeId);
                expect(mate).toBeDefined();
                expect(mate!.mateEdgeId).toBe(e.id);
                expect(mate!.matePieceId).toBe(p.id);
                expect(mate!.pieceId).toBe(e.matePieceId);
            }
        }
    });

    it('works with wavy cuts (non-zero amplitude)', () => {
        const { pieces } = generateTopologyPuzzle(
            2, 2, { width: 200, height: 200 },
            seededRandom(42),
            sineConfig({ ha: 0.15, hf: 1.5, va: 0.15, vf: 1.5 }),
        );
        expect(pieces.length).toBeGreaterThanOrEqual(4);
    });

    it('works with tabs enabled', () => {
        const { pieces } = generateTopologyPuzzle(
            2, 2, { width: 200, height: 200 },
            seededRandom(42),
            sineConfig({ ha: 0, va: 0, disableTabs: false }),
        );
        expect(pieces.length).toBeGreaterThanOrEqual(4);
        for (const piece of pieces) {
            expect(piece.edges.length).toBeGreaterThan(0);
        }
    });

    it('works with both wavy cuts and tabs', () => {
        const { pieces } = generateTopologyPuzzle(
            2, 2, { width: 200, height: 200 },
            seededRandom(42),
            sineConfig({ ha: 0.1, hf: 1, va: 0.1, vf: 1, disableTabs: false }),
        );
        expect(pieces.length).toBeGreaterThanOrEqual(4);
    });

    it('default config produces valid pieces', () => {
        const { pieces } = generateTopologyPuzzle(
            2, 2, { width: 200, height: 200 },
            seededRandom(42),
            sineConfig({}),
        );
        expect(pieces.length).toBeGreaterThanOrEqual(4);
    });

    it('wavy 3×2 with freq 1 produces correct piece count', () => {
        const { pieces } = generateTopologyPuzzle(
            3, 2, { width: 300, height: 200 },
            seededRandom(42),
            sineConfig({ ha: 0.1, hf: 1, va: 0.1, vf: 1, disableTabs: true }),
        );
        expect(pieces).toHaveLength(6);
    });

    it('wavy 2×2 with freq 10 produces at least 4 pieces', () => {
        const { pieces, pieceCountMismatch } = generateTopologyPuzzle(
            2, 2, { width: 200, height: 200 },
            seededRandom(42),
            sineConfig({ ha: 0.15, hf: 10, va: 0.15, vf: 10, disableTabs: true }),
        );
        expect(pieces.length).toBeGreaterThanOrEqual(4);
        expect(pieceCountMismatch).toEqual({ expected: 4, actual: 6, baseCutId: 'sine' });
    });

    it('wavy cuts produce pieces with bidirectional mates', () => {
        const { pieces } = generateTopologyPuzzle(
            3, 2, { width: 300, height: 200 },
            seededRandom(42),
            sineConfig({ ha: 0.1, hf: 1, va: 0.1, vf: 1, disableTabs: true }),
        );
        const edgeMap = new Map<number, { pieceId: number; mateEdgeId: number; matePieceId: number }>();
        for (const p of pieces) {
            for (const e of p.edges) {
                edgeMap.set(e.id, { pieceId: p.id, mateEdgeId: e.mateEdgeId, matePieceId: e.matePieceId });
            }
        }
        for (const p of pieces) {
            for (const e of p.edges) {
                if (e.mateEdgeId === -1) continue;
                const mate = edgeMap.get(e.mateEdgeId);
                expect(mate).toBeDefined();
                expect(mate!.mateEdgeId).toBe(e.id);
                expect(mate!.matePieceId).toBe(p.id);
            }
        }
    });

    it('wavy cuts with tabs produce valid pieces', () => {
        const { pieces } = generateTopologyPuzzle(
            3, 2, { width: 600, height: 400 },
            seededRandom(42),
            sineConfig({ ha: 0.1, hf: 1, va: 0.1, vf: 1, disableTabs: false }),
        );
        expect(pieces.length).toBeGreaterThanOrEqual(6);
        for (const piece of pieces) {
            expect(piece.edges.length).toBeGreaterThan(0);
        }
    });
});

const FRAME = { width: 400, height: 400 };
const rng = () => 0.5;

describe('generateTopologyPuzzle minPieceArea unit', () => {
    function autoGroupCount(minPieceArea: number): number {
        return generateTopologyPuzzle(2, 2, FRAME, rng, {
            baseCutConfig: { ha: 0, hf: 0, va: 0, vf: 0 }, tabGeneratorId: 'none', minPieceArea,
        }).autoGroups.filter(group => group.pieceIds.length > 1).length;
    }

    it('groups 200x200 px pieces when minPieceArea is just above 40000 because it is in square pixels', () => {
        expect(autoGroupCount(41000)).toBeGreaterThan(0);
    });

    it('leaves 200x200 px pieces alone when minPieceArea is just below 40000 because it is in square pixels', () => {
        expect(autoGroupCount(39000)).toBe(0);
    });
});

describe('computeOuterLoopArea chain break threshold', () => {
    function edge(id: number, start: [number, number], end: [number, number]): EdgeDefinition {
        return {
            id,
            start: { x: start[0], y: start[1] },
            end: { x: end[0], y: end[1] },
            mateEdgeId: -1,
            matePieceId: -1,
        };
    }

    function outerSquare(secondEdgeStartOffset: number): EdgeDefinition[] {
        return [
            edge(0, [0, 0], [100, 0]),
            edge(1, [100, secondEdgeStartOffset], [100, 100]),
            edge(2, [100, 100], [0, 100]),
            edge(3, [0, 100], [0, 0]),
        ];
    }

    it('keeps an edge whose start is within CHAIN_EPSILON of the previous end in the outer loop, as the renderer does', () => {
        expect(computeOuterLoopArea(outerSquare(CHAIN_EPSILON * 0.9))).toBe(10000);
    });

    it('stops the outer loop at a gap beyond CHAIN_EPSILON so the hole loop after it adds no area, as the renderer does', () => {
        const hole = [
            edge(4, [CHAIN_EPSILON * 1.1, 0], [50, 0]),
            edge(5, [50, 0], [50, 50]),
            edge(6, [50, 50], [CHAIN_EPSILON * 1.1, 0]),
        ];
        expect(computeOuterLoopArea([...outerSquare(0), ...hole])).toBe(10000);
    });
});

describe('generateTopologyPuzzle borderless', () => {
    it('bordered 3x3 → 9 pieces', () => {
        const { pieces } = generateTopologyPuzzle(3, 3, FRAME, rng, {
            baseCutConfig: { ha: 0, hf: 0, va: 0, vf: 0 }, tabGeneratorId: 'none', minPieceArea: 0,
        });
        expect(pieces.length).toBe(9);
    });

    it('borderless 3x3 → still 9 pieces (oversized to 5x5, ring stripped)', () => {
        const { pieces } = generateTopologyPuzzle(3, 3, FRAME, rng, {
            baseCutConfig: { ha: 0, hf: 0, va: 0, vf: 0 }, tabGeneratorId: 'none', minPieceArea: 0,
            borderless: true,
        });
        expect(pieces.length).toBe(9);
    });

    it('borderless 9x1 oversizes both axes (11x3 → strip → 9) not just one', () => {
        const { pieces } = generateTopologyPuzzle(9, 1, FRAME, rng, {
            baseCutConfig: { ha: 0, hf: 0, va: 0, vf: 0 }, tabGeneratorId: 'none', minPieceArea: 0,
            borderless: true,
        });
        expect(pieces.length).toBe(9);
    });

    it('ignores borderless for a base cut generator without the capability', () => {
        const fake: BaseCutGenerator = {
            id: 'fake-grid-2x2-no-borderless',
            generate: () => ({
                curves: [
                    Curve.line({ x: 0, y: 0 }, { x: 400, y: 0 }),
                    Curve.line({ x: 400, y: 0 }, { x: 400, y: 400 }),
                    Curve.line({ x: 400, y: 400 }, { x: 0, y: 400 }),
                    Curve.line({ x: 0, y: 400 }, { x: 0, y: 0 }),
                    Curve.line({ x: 0, y: 200 }, { x: 400, y: 200 }),
                    Curve.line({ x: 200, y: 0 }, { x: 200, y: 400 }),
                ],
            }),
        };
        registerBaseCutGenerator(fake);
        const { pieces } = generateTopologyPuzzle(2, 2, FRAME, rng, {
            baseCutGeneratorId: fake.id, tabGeneratorId: 'none', minPieceArea: 0,
            borderless: true,
        });
        expect(pieces.length).toBe(4);
    });

    it('groups a small piece with a neighbor that survives the strip when its largest neighbor is stripped', () => {
        const grid = borderlessGrid('fake-small-piece-beside-large-border', [300, 20, 100, 300], [200, 100, 200]);
        registerBaseCutGenerator(grid);

        const { pieces, autoGroups } = generateTopologyPuzzle(2, 1, FRAME, rng, {
            baseCutGeneratorId: grid.id, tabGeneratorId: 'none', minPieceArea: 3000,
            borderless: true,
        });

        expect(pieces).toHaveLength(2);
        expect(autoGroups.map((group) => group.pieceIds)).toEqual([pieceIdsOf(pieces)]);
    });

    it('joins small pieces through a neighbor that survives the strip, not through stripped pieces', () => {
        const grid = borderlessGrid('fake-small-pieces-joined-by-border', [60, 40, 100, 40, 60], [200, 100, 80]);
        registerBaseCutGenerator(grid);

        const { pieces, autoGroups } = generateTopologyPuzzle(3, 1, FRAME, rng, {
            baseCutGeneratorId: grid.id, tabGeneratorId: 'none', minPieceArea: 5000,
            borderless: true,
        });

        expect(pieces).toHaveLength(3);
        expect(autoGroups.map((group) => group.pieceIds)).toEqual([pieceIdsOf(pieces)]);
    });
});

function borderlessGrid(id: string, widths: number[], heights: number[]): BaseCutGenerator {
    const xs = runningSum(widths);
    const ys = runningSum(heights);
    const right = xs.at(-1)!;
    const bottom = ys.at(-1)!;

    return {
        id,
        supportsBorderless: true,
        generate: () => ({
            curves: [
                Curve.line({ x: 0, y: 0 }, { x: right, y: 0 }),
                Curve.line({ x: right, y: 0 }, { x: right, y: bottom }),
                Curve.line({ x: right, y: bottom }, { x: 0, y: bottom }),
                Curve.line({ x: 0, y: bottom }, { x: 0, y: 0 }),
                ...xs.slice(0, -1).map((x) => Curve.line({ x, y: 0 }, { x, y: bottom })),
                ...ys.slice(0, -1).map((y) => Curve.line({ x: 0, y }, { x: right, y })),
            ],
        }),
    };
}

function runningSum(sizes: number[]): number[] {
    let total = 0;
    return sizes.map((size) => (total += size));
}

function pieceIdsOf(pieces: { id: number }[]): number[] {
    return pieces.map((piece) => piece.id).sort((a, b) => a - b);
}

describe('generateTopologyPuzzle with triangular base cut', () => {
    function triangularConfig(jitter: number): TopologyGeneratorConfig {
        return {
            baseCutGeneratorId: 'triangular',
            baseCutConfig: { jitter },
            tabGeneratorId: 'none',
        };
    }

    it.each([0, 0.15, 0.4])('produces valid pieces through the DCEL pipeline (jitter %s)', (jitter) => {
        const { pieces } = generateTopologyPuzzle(
            6, 6, { width: 600, height: 400 },
            seededRandom(42),
            triangularConfig(jitter),
        );
        expect(pieces.length).toBeGreaterThan(0);
        for (const p of pieces) {
            expect(p.edges.length).toBeGreaterThan(0);
        }
    });

    it('assigns unique piece IDs and bidirectional mates', () => {
        const { pieces } = generateTopologyPuzzle(
            6, 6, { width: 600, height: 400 },
            seededRandom(7),
            triangularConfig(0.2),
        );
        const ids = new Set(pieces.map((p) => p.id));
        expect(ids.size).toBe(pieces.length);

        const edgeMap = new Map<number, { pieceId: number; mateEdgeId: number; matePieceId: number }>();
        for (const p of pieces) {
            for (const e of p.edges) {
                edgeMap.set(e.id, { pieceId: p.id, mateEdgeId: e.mateEdgeId, matePieceId: e.matePieceId });
            }
        }
        for (const p of pieces) {
            for (const e of p.edges) {
                if (e.mateEdgeId === -1) continue;
                const mate = edgeMap.get(e.mateEdgeId);
                expect(mate).toBeDefined();
                expect(mate!.mateEdgeId).toBe(e.id);
                expect(mate!.matePieceId).toBe(p.id);
                expect(mate!.pieceId).toBe(e.matePieceId);
            }
        }
    });

    it('works with classic tabs applied', () => {
        const { pieces } = generateTopologyPuzzle(
            6, 6, { width: 600, height: 400 },
            seededRandom(99),
            { baseCutGeneratorId: 'triangular', baseCutConfig: { jitter: 0.15 }, tabGeneratorId: 'classic' },
        );
        expect(pieces.length).toBeGreaterThan(0);
        for (const p of pieces) {
            expect(p.edges.length).toBeGreaterThan(0);
        }
    });
});

describe('generateTopologyPuzzle grid-dim clamp (issue #440)', () => {
    const FLAT_SINE = { ha: 0, hf: 0, va: 0, vf: 0 } as const;

    it('ignores rows/cols smuggled into baseCutConfig (override neutralized)', () => {
        const baseline = generateTopologyPuzzle(
            3, 3, { width: 300, height: 300 }, seededRandom(42),
            { baseCutGeneratorId: 'sine', baseCutConfig: { ...FLAT_SINE }, tabGeneratorId: 'none' },
        ).pieces.length;

        const crafted = generateTopologyPuzzle(
            3, 3, { width: 300, height: 300 }, seededRandom(42),
            {
                baseCutGeneratorId: 'sine',
                baseCutConfig: { ...FLAT_SINE, rows: 70, cols: 70 },
                tabGeneratorId: 'none',
            },
        ).pieces.length;

        expect(baseline).toBe(9);
        expect(crafted).toBe(baseline);
    });

    it('clamps oversized grid args themselves to MAX_GRID_DIM (defense in depth)', () => {
        const clamped = generateTopologyPuzzle(
            1000, 1000, { width: 640, height: 640 }, seededRandom(42),
            { baseCutGeneratorId: 'sine', baseCutConfig: { ...FLAT_SINE }, tabGeneratorId: 'none' },
        ).pieces.length;
        const atCeiling = generateTopologyPuzzle(
            64, 64, { width: 640, height: 640 }, seededRandom(42),
            { baseCutGeneratorId: 'sine', baseCutConfig: { ...FLAT_SINE }, tabGeneratorId: 'none' },
        ).pieces.length;
        expect(clamped).toBe(atCeiling);
    });

    it('an in-range rows/cols in baseCutConfig is inert (no crash, identical geometry)', () => {
        const withoutOverride = generateTopologyPuzzle(
            4, 5, { width: 400, height: 500 }, seededRandom(7),
            { baseCutGeneratorId: 'sine', baseCutConfig: { ...FLAT_SINE }, tabGeneratorId: 'none' },
        ).pieces.map(p => buildShape(p.edges));

        const withMatchingOverride = generateTopologyPuzzle(
            4, 5, { width: 400, height: 500 }, seededRandom(7),
            { baseCutGeneratorId: 'sine', baseCutConfig: { ...FLAT_SINE, rows: 5, cols: 4 }, tabGeneratorId: 'none' },
        ).pieces.map(p => buildShape(p.edges));

        expect(withMatchingOverride).toEqual(withoutOverride);
    });

    it('ignores borderless: true smuggled into baseCutConfig because only the framework may oversize the grid', () => {
        const pieces = generateTopologyPuzzle(
            3, 3, { width: 300, height: 300 }, seededRandom(42),
            {
                baseCutGeneratorId: 'sine',
                baseCutConfig: { ...FLAT_SINE, borderless: true },
                tabGeneratorId: 'none',
            },
        ).pieces.length;

        expect(pieces).toBe(9);
    });

    it('ignores borderless: false smuggled into baseCutConfig because the strip pass needs the oversized grid', () => {
        const pieces = generateTopologyPuzzle(
            3, 3, { width: 300, height: 300 }, seededRandom(42),
            {
                baseCutGeneratorId: 'sine',
                baseCutConfig: { ...FLAT_SINE, borderless: false },
                tabGeneratorId: 'none',
                borderless: true,
            },
        ).pieces.length;

        expect(pieces).toBe(9);
    });
});

describe('generateTopologyPuzzle deep-resolution gating', () => {
    function recordingTabGenerator(id: string, sink: { config?: unknown }): TabGenerator {
        return {
            id,
            generate: () => null,
            generateVariants: (_edge, _random, config) => {
                sink.config = config;
                return [];
            },
        };
    }

    it('sets deepResolve for the triangular base cut', () => {
        const sink: { config?: unknown } = {};
        registerTabGenerator(recordingTabGenerator('test-record-triangular', sink));
        generateTopologyPuzzle(6, 6, { width: 600, height: 600 }, seededRandom(42), {
            baseCutGeneratorId: 'triangular',
            baseCutConfig: { jitter: 0.1 },
            tabGeneratorId: 'test-record-triangular',
        });
        expect((sink.config as { deepResolve?: unknown }).deepResolve).toBe(true);
    });

    const VENN_CONFIG = {
        leftCenter: { x: 220, y: 300 }, leftRadius: 150,
        rightCenter: { x: 380, y: 300 }, rightRadius: 150,
    };

    it.each([
        ['sine', undefined],
        ['venn', VENN_CONFIG],
        ['ripples', undefined],
    ])(
        'does not set deepResolve for the %s base cut because only triangular opts into the deep ladder',
        (baseCutId, baseCutConfig) => {
            const seen: unknown[] = [];
            registerTabGenerator({
                id: 'test-record-' + baseCutId,
                generate: () => null,
                generateVariants: (_edge, _random, config) => {
                    seen.push(config);
                    return [];
                },
            });
            generateTopologyPuzzle(6, 6, { width: 600, height: 600 }, seededRandom(42), {
                baseCutGeneratorId: baseCutId,
                baseCutConfig,
                tabGeneratorId: 'test-record-' + baseCutId,
            });
            expect(seen.length).toBeGreaterThan(0);
            for (const config of seen) {
                expect((config as { deepResolve?: unknown } | undefined)?.deepResolve).not.toBe(true);
            }
        },
    );
});

describe('generateTopologyPuzzle piece-count invariant', () => {
    it('reports a mismatch when a generator produces fewer faces than it declared', () => {
        const fake: BaseCutGenerator = {
            id: 'fake-declares-4-emits-2',
            generate: () => ({
                curves: [
                    Curve.line({ x: 0, y: 0 }, { x: 400, y: 0 }),
                    Curve.line({ x: 400, y: 0 }, { x: 400, y: 400 }),
                    Curve.line({ x: 400, y: 400 }, { x: 0, y: 400 }),
                    Curve.line({ x: 0, y: 400 }, { x: 0, y: 0 }),
                    Curve.line({ x: 0, y: 200 }, { x: 400, y: 200 }),
                ],
                expectedPieceCount: 4,
            }),
        };
        registerBaseCutGenerator(fake);

        const { pieces, pieceCountMismatch } = generateTopologyPuzzle(
            2, 2, FRAME, rng,
            { baseCutGeneratorId: fake.id, tabGeneratorId: 'none', minPieceArea: 0 },
        );

        expect(pieces).toHaveLength(2);
        expect(pieceCountMismatch).toEqual({
            expected: 4,
            actual: 2,
            baseCutId: 'fake-declares-4-emits-2',
        });
    });

    it('reports nothing when the declared count matches', () => {
        const fake: BaseCutGenerator = {
            id: 'fake-declares-4-emits-4',
            generate: () => ({
                curves: [
                    Curve.line({ x: 0, y: 0 }, { x: 400, y: 0 }),
                    Curve.line({ x: 400, y: 0 }, { x: 400, y: 400 }),
                    Curve.line({ x: 400, y: 400 }, { x: 0, y: 400 }),
                    Curve.line({ x: 0, y: 400 }, { x: 0, y: 0 }),
                    Curve.line({ x: 0, y: 200 }, { x: 400, y: 200 }),
                    Curve.line({ x: 200, y: 0 }, { x: 200, y: 400 }),
                ],
                expectedPieceCount: 4,
            }),
        };
        registerBaseCutGenerator(fake);

        const { pieces, pieceCountMismatch } = generateTopologyPuzzle(
            2, 2, FRAME, rng,
            { baseCutGeneratorId: fake.id, tabGeneratorId: 'none', minPieceArea: 0 },
        );

        expect(pieces).toHaveLength(4);
        expect(pieceCountMismatch).toBeUndefined();
    });

    it('exempts a generator that declares no expected count', () => {
        const fake: BaseCutGenerator = {
            id: 'fake-no-expectation',
            generate: () => ({
                curves: [
                    Curve.line({ x: 0, y: 0 }, { x: 400, y: 0 }),
                    Curve.line({ x: 400, y: 0 }, { x: 400, y: 400 }),
                    Curve.line({ x: 400, y: 400 }, { x: 0, y: 400 }),
                    Curve.line({ x: 0, y: 400 }, { x: 0, y: 0 }),
                    Curve.line({ x: 0, y: 200 }, { x: 400, y: 200 }),
                ],
            }),
        };
        registerBaseCutGenerator(fake);

        const { pieceCountMismatch } = generateTopologyPuzzle(
            2, 2, FRAME, rng,
            { baseCutGeneratorId: fake.id, tabGeneratorId: 'none', minPieceArea: 0 },
        );

        expect(pieceCountMismatch).toBeUndefined();
    });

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

    it('compares against the pre-strip count in borderless mode', () => {
        const { pieces, pieceCountMismatch } = generateTopologyPuzzle(
            2, 2, FRAME, rng,
            { baseCutGeneratorId: 'sine', tabGeneratorId: 'none', minPieceArea: 0,
              baseCutConfig: { cols: 2, rows: 2 }, borderless: true },
        );

        expect(pieces).toHaveLength(4);
        expect(pieceCountMismatch).toBeUndefined();
    });
});

describe('generateTopologyPuzzle piece-count warning', () => {
    function spyOnWarn() {
        return vi.spyOn(diagnostics, 'warn').mockImplementation(() => {});
    }
    let warn: ReturnType<typeof spyOnWarn> | undefined;

    afterEach(() => {
        warn?.mockRestore();
        warn = undefined;
    });

    const twoFaceCurves = () => [
        Curve.line({ x: 0, y: 0 }, { x: 400, y: 0 }),
        Curve.line({ x: 400, y: 0 }, { x: 400, y: 400 }),
        Curve.line({ x: 400, y: 400 }, { x: 0, y: 400 }),
        Curve.line({ x: 0, y: 400 }, { x: 0, y: 0 }),
        Curve.line({ x: 0, y: 200 }, { x: 400, y: 200 }),
    ];

    it('names the generator, both counts and the requested grid', () => {
        const fake: BaseCutGenerator = {
            id: 'fake-warns-plain',
            generate: () => ({ curves: twoFaceCurves(), expectedPieceCount: 6 }),
        };
        registerBaseCutGenerator(fake);
        warn = spyOnWarn();

        generateTopologyPuzzle(
            3, 2, FRAME, rng,
            { baseCutGeneratorId: fake.id, tabGeneratorId: 'none', minPieceArea: 0 },
        );

        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith(
            '[piece-count] fake-warns-plain: expected 6 pieces, got 2 '
            + '(requested grid 3x2)',
        );
    });

    it('says so when the expectation counts an oversized borderless grid', () => {
        const fake: BaseCutGenerator = {
            id: 'fake-warns-borderless',
            supportsBorderless: true,
            generate: () => ({
                curves: [
                    Curve.line({ x: 0, y: 0 }, { x: 400, y: 0 }),
                    Curve.line({ x: 400, y: 0 }, { x: 400, y: 400 }),
                    Curve.line({ x: 400, y: 400 }, { x: 0, y: 400 }),
                    Curve.line({ x: 0, y: 400 }, { x: 0, y: 0 }),
                    Curve.line({ x: 0, y: 100 }, { x: 400, y: 100 }),
                    Curve.line({ x: 0, y: 200 }, { x: 400, y: 200 }),
                    Curve.line({ x: 0, y: 300 }, { x: 400, y: 300 }),
                    Curve.line({ x: 100, y: 0 }, { x: 100, y: 400 }),
                    Curve.line({ x: 200, y: 0 }, { x: 200, y: 400 }),
                    Curve.line({ x: 300, y: 0 }, { x: 300, y: 400 }),
                ],
                expectedPieceCount: 99,
            }),
        };
        registerBaseCutGenerator(fake);
        warn = spyOnWarn();

        generateTopologyPuzzle(
            3, 2, FRAME, rng,
            { baseCutGeneratorId: fake.id, tabGeneratorId: 'none', minPieceArea: 0,
              borderless: true },
        );

        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith(
            '[piece-count] fake-warns-borderless: expected 99 pieces, got 16 '
            + "(requested grid 3x2, borderless — expected counts the generator's"
            + ' oversized grid, pre-strip)',
        );
    });

    it('stays silent when the declared count matches', () => {
        const fake: BaseCutGenerator = {
            id: 'fake-warns-never',
            generate: () => ({ curves: twoFaceCurves(), expectedPieceCount: 2 }),
        };
        registerBaseCutGenerator(fake);
        warn = spyOnWarn();

        generateTopologyPuzzle(
            3, 2, FRAME, rng,
            { baseCutGeneratorId: fake.id, tabGeneratorId: 'none', minPieceArea: 0 },
        );

        expect(warn).not.toHaveBeenCalled();
    });
});
