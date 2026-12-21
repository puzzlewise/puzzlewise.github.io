import { describe, it, expect } from 'vitest';
import { runGeneration, requestNeedsTracedTabs } from './generation-core.js';
import type { GenerationRequest } from './generation-core.js';
import { buildShape } from '../test-helpers/build-shape.js';
import type { CutStyle } from './cut-styles.js';
import { TracedTabLibraryNotLoadedError } from '../puzzle/topology/traced-tab-loader.js';

const IMAGE = { width: 1080, height: 720 };

function legacyClassicRequest(seed = 12345): GenerationRequest {
    return {
        cutStyle: 'classic',
        gridSize: { cols: 4, rows: 3 },
        imageSize: IMAGE,
        seed,
        tabDebug: false,
    };
}

describe('runGeneration', () => {
    it('is deterministic: same request twice yields identical results', () => {
        const a = runGeneration(legacyClassicRequest());
        const b = runGeneration(legacyClassicRequest());
        expect(b).toEqual(a);
    });

    it('produces quantized, sealed pieces (bounds present, no curve samples)', () => {
        const { pieces } = runGeneration(legacyClassicRequest());
        expect(pieces).toHaveLength(12);
        for (const piece of pieces) {
            expect(piece.bounds).toBeDefined();
            for (const edge of piece.edges) {
                expect('curvePoints' in edge).toBe(false);
            }
        }
    });

    it('returns the inscribed puzzle size (full image for classic)', () => {
        const { puzzleSize } = runGeneration(legacyClassicRequest());
        expect(puzzleSize).toEqual(IMAGE);
    });

    it('survives structuredClone losslessly (worker-protocol guard)', () => {
        const result = runGeneration(legacyClassicRequest());
        expect(structuredClone(result)).toEqual(result);
    });

    it('survives structuredClone losslessly with autoGroups and tabDebugReport populated', () => {
        const request: GenerationRequest = {
            cutStyle: 'wavy',
            gridSize: { cols: 4, rows: 3 },
            imageSize: IMAGE,
            seed: 12345,
            wavyConfig: { borderless: false },
            tabDebug: true,
        };
        const result = runGeneration(request);
        expect(result.autoGroups?.length).toBeGreaterThan(0);
        expect(Object.keys(result.tabDebugReport ?? {}).length).toBeGreaterThan(0);
        expect(structuredClone(result)).toEqual(result);
    });

    it('different seeds produce different geometry', () => {
        const a = runGeneration(legacyClassicRequest(1));
        const b = runGeneration(legacyClassicRequest(2));
        expect(buildShape(a.pieces[0].edges)).not.toEqual(buildShape(b.pieces[0].edges));
    });
});

describe('requestNeedsTracedTabs agrees with runGeneration', () => {
    const configsByStyle: Record<CutStyle, Partial<GenerationRequest>[]> = {
        classic: [{}, { classicConfig: {} }, { classicConfig: { traceSetVersion: 1 } }],
        wavy: [
            {},
            { wavyConfig: {} },
            { wavyConfig: { borderless: true } },
            { wavyConfig: { traceSetVersion: 1 } },
        ],
        triangles: [{}, { trianglesConfig: {} }, { trianglesConfig: { traceSetVersion: 1 } }],
        fractal: [{}, { fractalConfig: { borderless: true } }],
        composable: [
            {},
            { composableConfig: {} },
            { composableConfig: { tabGenerator: 'classic' } },
            { composableConfig: { tabGenerator: 'none' } },
            { composableConfig: { tabGenerator: 'traced' } },
        ],
    };

    const reachesTracedLibrary = (request: GenerationRequest): boolean => {
        try {
            runGeneration(request);
            return false;
        } catch (error) {
            if (error instanceof TracedTabLibraryNotLoadedError) return true;
            throw error;
        }
    };

    it.each(
        Object.entries(configsByStyle).flatMap(([cutStyle, overrides]) =>
            overrides.map((override) => [cutStyle, JSON.stringify(override), override] as const),
        ),
    )('%s %s: needs traced tabs exactly when generation reaches the traced tab library, because a miss generates before the lazy chunk loads', (cutStyle, _label, override) => {
        const request: GenerationRequest = {
            cutStyle: cutStyle as CutStyle,
            gridSize: { cols: 4, rows: 3 },
            imageSize: IMAGE,
            seed: 12345,
            tabDebug: false,
            ...override,
        };
        expect(requestNeedsTracedTabs(request)).toBe(reachesTracedLibrary(request));
    });
});
