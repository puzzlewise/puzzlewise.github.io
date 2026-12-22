import { describe, it, expect, vi } from 'vitest';
import { buildPieceCountMismatchData } from './piece-count-mismatch-payload.js';
import type { GameState } from '../model/types.js';
import { createSeededRandom } from '../puzzle/seeded-random.js';
import { makeGameState } from '../test-helpers/fixtures.js';
import { getCutStyleStrategy } from '../game/cut-style-strategies.js';
import { CUT_STYLE_OPTIONS } from '../game/cut-styles.js';

function stateFixture(overrides: Partial<GameState> = {}): GameState {
    return makeGameState({
        seed: 124741785,
        cutStyle: 'classic',
        imageUrl: 'https://images.unsplash.com/photo-123?w=1080&q=80',
        imageSize: { width: 1080, height: 720 },
        gridSize: { cols: 16, rows: 12 },
        rotationMode: 'none',
        classicConfig: { traceSetVersion: 1 },
        ...overrides,
    });
}

const MISMATCH = { expected: 192, actual: 189, baseCutId: 'sine' };

describe('buildPieceCountMismatchData', () => {
    it('carries the counts and the base cut that declared them', () => {
        const data = buildPieceCountMismatchData(stateFixture(), MISMATCH, 'fresh');
        expect(data.expected).toBe(192);
        expect(data.actual).toBe(189);
        expect(data.baseCut).toBe('sine');
        expect(data.cutStyle).toBe('classic');
        expect(data.source).toBe('fresh');
    });

    it('carries a dev-console source distinctly from a real-player one', () => {
        const data = buildPieceCountMismatchData(stateFixture(), MISMATCH, 'dev');
        expect(data.source).toBe('dev');
    });

    it('carries the repro params flattened', () => {
        const data = buildPieceCountMismatchData(stateFixture(), MISMATCH, 'fresh');
        expect(data.seed).toBe(124741785);
        expect(data.cols).toBe(16);
        expect(data.rows).toBe(12);
        expect(data.imageWidth).toBe(1080);
        expect(data.imageHeight).toBe(720);
        expect(data.rotationMode).toBe('none');
        expect(data.styleConfig).toBe('{"traceSetVersion":1}');
    });

    it.each([
        ['classic', { classicConfig: { traceSetVersion: 1 } }, '{"traceSetVersion":1}'],
        ['wavy', { wavyConfig: { borderless: true } }, '{"borderless":true}'],
        ['triangles', { trianglesConfig: { traceSetVersion: 2 } }, '{"traceSetVersion":2}'],
        ['fractal', { fractalConfig: { borderless: true } }, '{"borderless":true}'],
        [
            'composable',
            { composableConfig: { baseCutGenerator: 'sine', tabGenerator: 'classic' } },
            '{"baseCutGenerator":"sine","tabGenerator":"classic"}',
        ],
    ])('reports %s\'s own config block, never a foreign one', (cutStyle, config, expected) => {
        const data = buildPieceCountMismatchData(
            stateFixture({ cutStyle, ...config } as Partial<GameState>),
            MISMATCH, 'fresh');
        expect(data.styleConfig).toBe(expected);
    });

    it.each(
        CUT_STYLE_OPTIONS.map((o) => [o.id, getCutStyleStrategy(o.id).configKey] as const),
    )(
        'reads %s\'s config from the block createNewGame writes it to',
        (cutStyle, configKey) => {
            const marker = { markerFor: cutStyle };
            const data = buildPieceCountMismatchData(
                stateFixture({
                    cutStyle,
                    classicConfig: undefined,
                    [configKey]: marker,
                } as Partial<GameState>),
                MISMATCH, 'fresh');

            expect(data.styleConfig).toBe(JSON.stringify(marker));
        },
    );

    it.each(['constructor', 'toString', '__proto__', 'valueOf'])(
        'reports no styleConfig for the inherited key %s',
        (cutStyle) => {
            const data = buildPieceCountMismatchData(
                stateFixture({ cutStyle } as Partial<GameState>), MISMATCH, 'fresh');

            expect(data.styleConfig).toBeUndefined();
            expect(data.styleConfigOmitted).toBeUndefined();
            expect(JSON.stringify(data)).not.toContain('unsplash');
        },
    );

    it('resolves no reader for an inherited key even if isCutStyle admits one', async () => {
        vi.resetModules();
        const isCutStyleStub = vi.fn(() => true);
        vi.doMock('../sharing/index.js', async (importOriginal) => {
            const actual = await importOriginal<typeof import('../sharing/index.js')>();
            return {
                ...actual,
                isCutStyle: isCutStyleStub as unknown as typeof actual.isCutStyle,
            };
        });
        try {
            const { buildPieceCountMismatchData: build } =
                await import('./piece-count-mismatch-payload.js');

            const data = build(
                stateFixture({ cutStyle: 'constructor' } as unknown as Partial<GameState>),
                MISMATCH, 'fresh');

            expect(isCutStyleStub).toHaveBeenCalledWith('constructor');
            expect(data.styleConfig).toBeUndefined();
            expect(data.styleConfigOmitted).toBeUndefined();
            expect(JSON.stringify(data)).not.toContain('unsplash');
        } finally {
            vi.doUnmock('../sharing/index.js');
            vi.resetModules();
        }
    });

    it.each([
        ['a fraction', 1.5, 1],
        ['a negative value', -1, 4294967295],
        ['a value past the uint32 range', 4294967296 + 7, 7],
        ['a value past DECIMAL(19,4)', 1e30, 0],
    ])('normalizes %s to a uint32', (_label, crafted, expected) => {
        const { seed } = buildPieceCountMismatchData(
            stateFixture({ seed: crafted }), MISMATCH, 'fresh');
        expect(seed).toBe(expected);
    });

    it('normalizes a crafted seed without changing which puzzle it replays', () => {
        const crafted = -1;
        const { seed } = buildPieceCountMismatchData(
            stateFixture({ seed: crafted }), MISMATCH, 'fresh');

        expect(seed).not.toBe(crafted);
        expect(createSeededRandom(seed)()).toBe(createSeededRandom(crafted)());
    });

    it('leaves a real uint32 seed exactly as generated', () => {
        const data = buildPieceCountMismatchData(
            stateFixture({ seed: 4294967295 }), MISMATCH, 'fresh');
        expect(data.seed).toBe(4294967295);
    });

    it('never carries the image URL, under any key', () => {
        const data = buildPieceCountMismatchData(stateFixture(), MISMATCH, 'fresh');
        const serialized = JSON.stringify(data);
        expect(serialized).not.toContain('unsplash');
        expect(serialized).not.toContain('images.unsplash.com');
        expect(Object.keys(data)).not.toContain('imageUrl');
    });

    it('omits styleConfig when the puzzle carries no per-style block', () => {
        const data = buildPieceCountMismatchData(
            stateFixture({ classicConfig: undefined }), MISMATCH, 'fresh');
        expect(data.styleConfig).toBeUndefined();
    });

    it('reads the classic config for a state with no cutStyle, matching the cutStyle fallback', () => {
        const data = buildPieceCountMismatchData(
            stateFixture({ cutStyle: undefined, classicConfig: { traceSetVersion: 1 } }),
            MISMATCH, 'fresh');
        expect(data.cutStyle).toBe('classic');
        expect(data.styleConfig).toBe('{"traceSetVersion":1}');
    });

    it('reports the user grid, not the generation grid', () => {
        const data = buildPieceCountMismatchData(
            stateFixture({ gridSize: { cols: 16, rows: 12 } }),
            { expected: 252, actual: 249, baseCutId: 'sine' },
            'fresh',
        );
        expect(data.cols).toBe(16);
        expect(data.rows).toBe(12);
        expect(data.expected).toBe(252);
    });

    it('stays inside Umami event-data limits for every production cut style', () => {
        const styles: Array<Partial<GameState>> = [
            { cutStyle: 'classic', classicConfig: { traceSetVersion: 1 } },
            { cutStyle: 'classic', classicConfig: undefined },
            {
                cutStyle: 'wavy', classicConfig: undefined,
                wavyConfig: { borderless: true, traceSetVersion: 1 },
            },
            {
                cutStyle: 'triangles', classicConfig: undefined,
                trianglesConfig: { traceSetVersion: 1 },
            },
            {
                cutStyle: 'fractal', classicConfig: undefined,
                fractalConfig: { borderless: false },
            },
        ] as unknown as Array<Partial<GameState>>;

        for (const overrides of styles) {
            const data = buildPieceCountMismatchData(
                stateFixture(overrides), MISMATCH, 'fresh');
            expect(Object.keys(data).length).toBeLessThanOrEqual(50);
            for (const [key, value] of Object.entries(data)) {
                if (typeof value === 'string') {
                    expect(value.length, `${overrides.cutStyle}/${key}`)
                        .toBeLessThanOrEqual(500);
                }
                if (typeof value === 'number') {
                    expect(Number.isFinite(value), `${overrides.cutStyle}/${key}`).toBe(true);
                }
            }
        }
    });

    it('omits an oversized composable styleConfig and flags styleConfigOmitted instead', () => {
        const oversizedBaseCutConfig: Record<string, number> = {};
        for (let i = 0; i < 60; i++) {
            oversizedBaseCutConfig[`param${i}`] = i;
        }
        const data = buildPieceCountMismatchData(
            stateFixture({
                cutStyle: 'composable',
                classicConfig: undefined,
                composableConfig: {
                    baseCutGenerator: 'sine',
                    baseCutConfig: oversizedBaseCutConfig,
                    tabGenerator: 'classic',
                },
            }),
            MISMATCH, 'fresh');

        expect(JSON.stringify(oversizedBaseCutConfig).length).toBeGreaterThan(500);
        expect(data.styleConfig).toBeUndefined();
        expect(data.styleConfigOmitted).toBe(true);
        expect(Object.keys(data).length).toBeLessThanOrEqual(50);
        for (const [key, value] of Object.entries(data)) {
            if (typeof value === 'string') {
                expect(value.length, key).toBeLessThanOrEqual(500);
            }
        }
    });

    function composableStateSerializingTo(length: number): GameState {
        const configWith = (padding: number) => ({
            baseCutGenerator: 'sine',
            baseCutConfig: { pad: 'x'.repeat(padding) },
            tabGenerator: 'classic',
        });
        const padding = length - JSON.stringify(configWith(0)).length;
        return stateFixture({
            cutStyle: 'composable',
            classicConfig: undefined,
            composableConfig: configWith(padding),
        });
    }

    it('keeps a styleConfig of exactly 500 characters, the Umami string limit', () => {
        const state = composableStateSerializingTo(500);
        expect(JSON.stringify(state.composableConfig)).toHaveLength(500);

        const data = buildPieceCountMismatchData(state, MISMATCH, 'fresh');

        expect(data.styleConfig?.length).toBe(500);
        expect(data.styleConfigOmitted).toBeUndefined();
    });

    it('omits a styleConfig one character past the 500-character Umami limit', () => {
        const state = composableStateSerializingTo(501);
        expect(JSON.stringify(state.composableConfig)).toHaveLength(501);

        const data = buildPieceCountMismatchData(state, MISMATCH, 'fresh');

        expect(data.styleConfig).toBeUndefined();
        expect(data.styleConfigOmitted).toBe(true);
    });

    it('reports an unserializable styleConfig instead of throwing', () => {
        const circular: Record<string, unknown> = { ha: 0.15 };
        circular.self = circular;
        const state = stateFixture({
            cutStyle: 'composable',
            classicConfig: undefined,
            composableConfig: {
                baseCutGenerator: 'sine',
                baseCutConfig: circular,
                tabGenerator: 'classic',
            },
        });

        const data = buildPieceCountMismatchData(state, MISMATCH, 'fresh');

        expect(data.styleConfig).toBeUndefined();
        expect(data.styleConfigOmitted).toBe(true);
        expect(data.seed).toBe(124741785);
        expect(data.expected).toBe(192);
    });

    it('carries no styleConfigOmitted key at all for a normal-sized config', () => {
        const data = buildPieceCountMismatchData(
            stateFixture({
                cutStyle: 'composable',
                classicConfig: undefined,
                composableConfig: {
                    baseCutGenerator: 'sine',
                    baseCutConfig: { ha: 0.15, hf: 1.5, va: 0.15, vf: 1.5 },
                    tabGenerator: 'classic',
                },
            }),
            MISMATCH, 'fresh');

        expect(data.styleConfig).toBeDefined();
        expect(Object.keys(data)).not.toContain('styleConfigOmitted');
    });

    it('rounds fractional image dimensions to Umami number precision', () => {
        const data = buildPieceCountMismatchData(
            stateFixture({ imageSize: { width: 1080.123456, height: 719.987654 } }),
            MISMATCH, 'fresh');
        expect(data.imageWidth).toBe(1080.1235);
        expect(data.imageHeight).toBe(719.9877);
    });
});
