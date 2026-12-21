import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { TabDebugSession } from './tab-debug.js';
import { generateComposablePuzzle } from '../composable-generator.js';
import { recordTracedTabChoice, setTracedTabChoiceRecorder, type TracedTabChoice } from '../composable/traced-tab-recorder.js';
import { buildDCEL, type HalfEdge, type TopologyGraph } from './dcel.js';
import { Curve } from './curve.js';
import { arcCurve, TAU } from './ripples-geometry.js';
import { preloadTracedTabGenerator } from './traced-tab-loader.js';

describe('TabDebugSession', () => {
    beforeAll(async () => {
        await preloadTracedTabGenerator();
    });

    afterEach(() => {
        setTracedTabChoiceRecorder(null);
    });

    it('produces a report keyed by piece id for a traced-tab puzzle', () => {
        const debug = new TabDebugSession();
        const result = generateComposablePuzzle(3, 3, { width: 600, height: 600 }, 42, {
            baseCutGenerator: 'sine',
            baseCutConfig: { cols: 3, rows: 3, ha: 0.5, hf: 1.5, va: 0.5, vf: 1.5 },
            tabGenerator: 'traced',
            tabDebug: debug,
        });
        const report = result.tabDebugReport!;
        expect(report).toBeDefined();
        const pieceIds = Object.keys(report).map(Number);
        expect(pieceIds.length).toBeGreaterThan(0);
        expect(pieceIds.length).toBeLessThanOrEqual(9);
        for (const entries of Object.values(report)) {
            for (const e of entries) {
                expect(typeof e.halfEdgeId).toBe('number');
                expect(typeof e.edgeIndex).toBe('number');
                expect(e.edgeIndex).toBeGreaterThanOrEqual(0);
                expect(typeof e.accepted).toBe('boolean');
                expect(e.traced).not.toBeNull();
                expect(typeof e.traced!.templateIdx).toBe('number');
                expect(typeof e.traced!.templateId).toBe('string');
                expect(e.traced!.templateId).toMatch(/^\d{2}-tab-/);
            }
        }
    });

    it('produces a report for non-traced generators with traced=null', () => {
        const debug = new TabDebugSession();
        const result = generateComposablePuzzle(3, 3, { width: 600, height: 600 }, 7, {
            baseCutGenerator: 'sine',
            baseCutConfig: { cols: 3, rows: 3, ha: 0.5, hf: 1.5, va: 0.5, vf: 1.5 },
            tabGenerator: 'classic',
            tabDebug: debug,
        });
        const report = result.tabDebugReport!;
        expect(Object.keys(report).length).toBeGreaterThan(0);
        for (const entries of Object.values(report)) {
            for (const e of entries) {
                expect(e.traced).toBeNull();
            }
        }
    });

    it('exposes a shared edge under BOTH piece ids on either side', () => {
        const debug = new TabDebugSession();
        const result = generateComposablePuzzle(3, 3, { width: 600, height: 600 }, 99, {
            baseCutGenerator: 'sine',
            baseCutConfig: { cols: 3, rows: 3, ha: 0.5, hf: 1.5, va: 0.5, vf: 1.5 },
            tabGenerator: 'traced',
            tabDebug: debug,
        });
        const report = result.tabDebugReport!;
        for (const [pieceIdStr, entries] of Object.entries(report)) {
            const pieceId = Number(pieceIdStr);
            for (const e of entries) {
                if (e.matePieceId === null) continue;
                const mateEntries = report[e.matePieceId];
                expect(mateEntries, `mate piece ${e.matePieceId} of ${pieceId} should have entries`)
                    .toBeDefined();
                const found = mateEntries.some(m => m.halfEdgeId === e.halfEdgeId);
                expect(found, `mate ${e.matePieceId} should also list halfEdgeId=${e.halfEdgeId}`)
                    .toBe(true);
            }
        }
    });

    it('omits tabDebugReport when no session is passed', () => {
        const result = generateComposablePuzzle(3, 3, { width: 600, height: 600 }, 42, {
            baseCutGenerator: 'sine',
            baseCutConfig: { cols: 3, rows: 3, ha: 0.5, hf: 1.5, va: 0.5, vf: 1.5 },
            tabGenerator: 'traced',
        });
        expect(result.tabDebugReport).toBeUndefined();
    });

    it('is deterministic for a fixed seed', () => {
        const seed = 1234;
        const a = generateComposablePuzzle(3, 3, { width: 600, height: 600 }, seed, {
            baseCutGenerator: 'sine',
            baseCutConfig: { cols: 3, rows: 3, ha: 0.5, hf: 1.5, va: 0.5, vf: 1.5 },
            tabGenerator: 'traced',
            tabDebug: new TabDebugSession(),
        }).tabDebugReport!;
        const b = generateComposablePuzzle(3, 3, { width: 600, height: 600 }, seed, {
            baseCutGenerator: 'sine',
            baseCutConfig: { cols: 3, rows: 3, ha: 0.5, hf: 1.5, va: 0.5, vf: 1.5 },
            tabGenerator: 'traced',
            tabDebug: new TabDebugSession(),
        }).tabDebugReport!;
        expect(Object.keys(a).sort()).toEqual(Object.keys(b).sort());
        for (const pid of Object.keys(a)) {
            const at = a[Number(pid)].map(e => e.traced?.templateId);
            const bt = b[Number(pid)].map(e => e.traced?.templateId);
            expect(at).toEqual(bt);
        }
    });
});

describe('TabDebugSession against a built graph', () => {
    const choice: TracedTabChoice = { templateIdx: 3, templateId: '03-tab-x', flip: false, scalex: 0.1, scaley: 1, mid: 0.5, neckScale: 1 };

    afterEach(() => {
        setTracedTabChoiceRecorder(null);
    });

    function holedGraph(): TopologyGraph {
        const [width, height] = [600, 400];
        return buildDCEL({
            curves: [
                Curve.line({ x: 0, y: 0 }, { x: width, y: 0 }),
                Curve.line({ x: width, y: 0 }, { x: width, y: height }),
                Curve.line({ x: width, y: height }, { x: 0, y: height }),
                Curve.line({ x: 0, y: height }, { x: 0, y: 0 }),
                Curve.line({ x: 300, y: 0 }, { x: 300, y: height }),
                Curve.line({ x: 300, y: 200 }, { x: width, y: 200 }),
                arcCurve({ x: 150, y: 200 }, 80, 0, TAU),
            ],
        });
    }

    function candidateEdges(graph: TopologyGraph): HalfEdge[] {
        return graph.halfEdges.filter(he => he.id < he.twin.id && he.face && !he.face.isOuter && he.twin.face && !he.twin.face.isOuter);
    }

    function entriesFor(report: ReturnType<TabDebugSession['finish']>, halfEdgeId: number) {
        return Object.values(report).flat().filter(e => e.halfEdgeId === halfEdgeId);
    }

    it('credits each recorded choice to the next candidate and gives a candidate with none traced null, because an edge too short for a tab records no choice', () => {
        const graph = holedGraph();
        const [first, second, third] = candidateEdges(graph);
        const later: TracedTabChoice = { ...choice, templateIdx: 4, templateId: '04-tab-y' };
        const session = new TabDebugSession();
        recordTracedTabChoice(choice);
        session.onCandidate(first, true);
        session.onCandidate(second, false);
        recordTracedTabChoice(later);
        session.onCandidate(third, true);
        const report = session.finish(graph);
        expect(entriesFor(report, first.id).map(e => e.traced)).toEqual([choice, choice]);
        expect(entriesFor(report, second.id).map(e => e.traced)).toEqual([null, null]);
        expect(entriesFor(report, third.id).map(e => e.traced)).toEqual([later, later]);
    });

    it('stops receiving choices once finish has run because a finished session must restore the no-op recorder', () => {
        const graph = holedGraph();
        const [first, second] = candidateEdges(graph);
        const session = new TabDebugSession();
        session.onCandidate(first, true);
        session.finish(graph);
        recordTracedTabChoice(choice);
        session.onCandidate(second, true);
        const report = session.finish(graph);
        expect(entriesFor(report, second.id).every(e => e.traced === null)).toBe(true);
    });
});

