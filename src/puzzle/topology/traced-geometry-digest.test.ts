import { describe, it, expect, beforeAll } from 'vitest';
import { generateComposablePuzzle } from '../composable-generator.js';
import type { ComposableConfig } from '../composable-generator.js';
import { preloadTracedTabGenerator } from './traced-tab-loader.js';
import { buildShape } from '../../test-helpers/build-shape.js';
import { CURRENT_TRACE_SET_VERSION, normalizeTraceSetVersion } from '../composable/traces/trace-set-version.js';
import { getTracedTemplates } from '../composable/traces/index.js';
import type { TracedTemplate } from '../composable/traces/index.js';
import { setTracedTabChoiceRecorder } from '../composable/traced-tab-recorder.js';

function digest(s: string): string {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
}

interface Case {
    label: string;
    cols: number;
    rows: number;
    width: number;
    height: number;
    seed: number;
    config: ComposableConfig;
}

const wavy = (
    cols: number, rows: number, width: number, height: number,
    traceSetVersion: number,
): ComposableConfig => ({
    baseCutGenerator: 'sine',
    baseCutConfig: { cols, rows, ha: 0.5, hf: cols / 2, va: 0.5, vf: rows / 2 },
    tabGenerator: 'traced',
    tabConfig: { traceSetVersion },
    minPieceArea: (width * height) / (cols * rows) / 4,
    borderless: false,
});

const classicSine = (
    cols: number, rows: number, width: number, height: number,
    traceSetVersion: number,
): ComposableConfig => ({
    baseCutGenerator: 'sine',
    baseCutConfig: { cols, rows, ha: 0.11, hf: cols / 3, va: 0.11, vf: rows / 3 },
    tabGenerator: 'traced',
    tabConfig: { traceSetVersion },
    minPieceArea: (width * height) / (cols * rows) / 4,
    borderless: false,
});

const triangles = (traceSetVersion: number): ComposableConfig => ({
    baseCutGenerator: 'triangular',
    baseCutConfig: { jitter: 0.5, smooth: true },
    tabGenerator: 'traced',
    tabConfig: { traceSetVersion },
});

const cases: Case[] = [
    { label: 'wavy 5x5 traced v1', cols: 5, rows: 5, width: 500, height: 500, seed: 101, config: wavy(5, 5, 500, 500, 1) },
    { label: 'wavy 6x5 traced v2', cols: 6, rows: 5, width: 600, height: 500, seed: 102, config: wavy(6, 5, 600, 500, 2) },
    { label: 'classic-sine 6x6 traced v1', cols: 6, rows: 6, width: 600, height: 600, seed: 103, config: classicSine(6, 6, 600, 600, 1) },
    { label: 'classic-sine 5x5 traced v2', cols: 5, rows: 5, width: 500, height: 500, seed: 104, config: classicSine(5, 5, 500, 500, 2) },
    { label: 'triangles r6 traced v2', cols: 8, rows: 6, width: 800, height: 600, seed: 106, config: triangles(2) },
];

describe('traced-tab geometry byte-identity (#574)', () => {
    beforeAll(async () => {
        await preloadTracedTabGenerator();
    });

    it('has a case for every shipped trace-set version so an edited trace in any released set fails a digest', () => {
        const covered = new Set(cases.map(c => c.config.tabConfig?.traceSetVersion));
        for (let version = 1; version <= CURRENT_TRACE_SET_VERSION; version++) {
            expect(covered.has(version), `trace set v${version}`).toBe(true);
        }
    });

    it('draws every template of every shipped trace set so an edited trace fails a digest', () => {
        const drawn = new Set<TracedTemplate>();
        try {
            for (const c of cases) {
                const templates = getTracedTemplates(normalizeTraceSetVersion(c.config.tabConfig?.traceSetVersion) ?? 1);
                setTracedTabChoiceRecorder((choice) => drawn.add(templates[choice.templateIdx]!));
                generateComposablePuzzle(
                    c.cols, c.rows, { width: c.width, height: c.height },
                    c.seed, c.config,
                );
            }
        } finally {
            setTracedTabChoiceRecorder(null);
        }
        for (let version = 1; version <= CURRENT_TRACE_SET_VERSION; version++) {
            const undrawn = getTracedTemplates(version).filter(t => !drawn.has(t)).map(t => t.id);
            expect(undrawn, `trace set v${version}`).toEqual([]);
        }
    }, 120000);

    it.each(cases)('$label produces identical geometry', (c) => {
        const { pieces } = generateComposablePuzzle(
            c.cols, c.rows, { width: c.width, height: c.height },
            c.seed, c.config,
        );
        const shapes = pieces.map(p => buildShape(p.edges)).join('|');
        expect({ count: pieces.length, digest: digest(shapes) }).toMatchSnapshot();
    }, 60000);
});
