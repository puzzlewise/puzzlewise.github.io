import type { GeneratedPiece, Point, Size } from '../../model/types.js';
import { CHAIN_EPSILON } from '../../model/path-format.js';
import { buildDCEL, getFaceEdges } from './dcel.js';
import type { Face, HalfEdge } from './dcel.js';
import { walkLoop } from './half-edge-loop.js';
import { facesToPieceDefinitions } from './faces-to-pieces.js';
import type { EdgeDefinition } from '../composable/types.js';
import { composePuzzle } from '../composable/compose.js';
import { applyTabs } from './apply-tabs.js';
import type { TabDebugSession, TabDebugReport } from './tab-debug.js';
import { autoGroupSmallPieces } from './auto-group.js';
import type { AutoGroup } from './auto-group.js';
import { getBaseCutGenerator, getTabGenerator } from './generator-registry.js';
import { stripBorderRing } from './strip-border-ring.js';
import { clampGridDim } from './grid-dim.js';
import { diagnostics } from '../../diagnostics.js';

export interface TopologyGeneratorConfig {
    baseCutGeneratorId?: string;
    baseCutConfig?: Record<string, unknown>;
    tabGeneratorId?: string;
    tabConfig?: Record<string, unknown>;
    minPieceArea?: number;
    borderless?: boolean;
    tabDebug?: TabDebugSession;
}

export interface PieceCountMismatch {
    expected: number;
    actual: number;
    baseCutId: string;
}

export interface TopologyPuzzle {
    pieces: GeneratedPiece[];
    autoGroups: AutoGroup[];
    tabDebugReport?: TabDebugReport;
    pieceCountMismatch?: PieceCountMismatch;
}

export function generateTopologyPuzzle(
    cols: number,
    rows: number,
    imageSize: Size,
    random: () => number,
    config?: TopologyGeneratorConfig,
): TopologyPuzzle {
    const baseCutId = config?.baseCutGeneratorId ?? 'sine';
    const tabId = config?.tabGeneratorId ?? 'classic';

    const baseCutGenerator = getBaseCutGenerator(baseCutId);
    const applyBorderless =
        config?.borderless === true && baseCutGenerator.supportsBorderless === true;
    const baseCutCfg = {
        ...config?.baseCutConfig,
        cols: clampGridDim(cols),
        rows: clampGridDim(rows),
        borderless: applyBorderless,
    };
    const curves = baseCutGenerator.generate(imageSize, random, baseCutCfg);

    diagnostics.log('cuts', `Generated ${curves.length} curves (4 border + ${curves.length - 4} internal)`, {
        curveSegments: curves.map((c, i) => ({
            index: i,
            segments: c.segments.length,
            start: c.start,
            end: c.end,
        })),
    });

    const graph = buildDCEL({ curves });

    const tabGenerator = getTabGenerator(tabId);
    const tabConfig =
        baseCutId === 'triangular'
            ? { ...config?.tabConfig, deepResolve: true }
            : config?.tabConfig;
    applyTabs(graph, tabGenerator, random, {
        tabConfig,
        onCandidate: config?.tabDebug?.onCandidate,
    });

    const computeArea = (face: { outerEdge: HalfEdge }) => {
        let area = 0;
        for (const current of walkLoop(face.outerEdge)) {
            const a = current.origin.position;
            const b = current.twin.origin.position;
            area += (a.x * b.y - b.x * a.y);
        }
        return area / 2;
    };
    logFaceDetails('dcel-faces', graph.faces, computeArea as (face: Face) => number);

    const pieceDefs = facesToPieceDefinitions(graph);

    diagnostics.log('pieces', `Generated ${pieceDefs.length} piece definitions`);

    let pieceCountMismatch: PieceCountMismatch | undefined;
    const expectedPieces = baseCutGenerator.expectedPieceCount?.(baseCutCfg);
    if (expectedPieces !== undefined && expectedPieces !== pieceDefs.length) {
        pieceCountMismatch = {
            expected: expectedPieces,
            actual: pieceDefs.length,
            baseCutId,
        };
        const grid = baseCutCfg.borderless
            ? `${baseCutCfg.cols}x${baseCutCfg.rows}, borderless — expected counts`
                + " the generator's oversized grid, pre-strip"
            : `${baseCutCfg.cols}x${baseCutCfg.rows}`;
        diagnostics.warn(
            `[piece-count] ${baseCutId}: expected ${expectedPieces} pieces, `
            + `got ${pieceDefs.length} (requested grid ${grid})`,
        );
    }

    const minPieceArea = config?.minPieceArea;
    let autoGroups: AutoGroup[] = [];
    if (minPieceArea !== undefined) {
        const areas = new Map<number, number>();
        const neighbours = new Map<number, Set<number>>();
        for (const def of pieceDefs) {
            areas.set(def.id, computeOuterLoopArea(def.edges));
            const ns = new Set<number>();
            for (const e of def.edges) {
                if (e.matePieceId >= 0) ns.add(e.matePieceId);
            }
            neighbours.set(def.id, ns);
        }
        autoGroups = autoGroupSmallPieces(
            {
                pieceIds: pieceDefs.map(d => d.id),
                areasPx2: areas,
                neighbours,
            },
            minPieceArea,
        );
    }

    const composed = composePuzzle(pieceDefs, null, random, { disableTabs: true });

    const { pieces, autoGroups: finalAutoGroups } = applyBorderless
        ? stripBorderRing(composed, autoGroups)
        : { pieces: composed, autoGroups };

    if (applyBorderless) {
        diagnostics.log(
            'borderless-strip',
            `Stripped outer ring: ${composed.length - pieces.length} removed, ${pieces.length} survivors`,
            { before: composed.length, removed: composed.length - pieces.length, after: pieces.length },
        );
    }

    const tabDebugReport = config?.tabDebug?.finish(graph);

    return { pieces, autoGroups: finalAutoGroups, tabDebugReport, pieceCountMismatch };
}

export function computeOuterLoopArea(edges: EdgeDefinition[]): number {
    if (edges.length === 0) return 0;
    const polyline: Point[] = [];
    for (let i = 0; i < edges.length; i++) {
        const cur = edges[i];
        if (i > 0) {
            const prev = edges[i - 1];
            if (Math.abs(prev.end.x - cur.start.x) > CHAIN_EPSILON
                || Math.abs(prev.end.y - cur.start.y) > CHAIN_EPSILON) {
                break;
            }
        }
        if (cur.curvePoints && cur.curvePoints.length >= 2) {
            const startIdx = polyline.length === 0 ? 0 : 1;
            for (let j = startIdx; j < cur.curvePoints.length; j++) {
                polyline.push(cur.curvePoints[j]);
            }
        } else {
            if (polyline.length === 0) polyline.push(cur.start);
            polyline.push(cur.end);
        }
    }
    if (polyline.length < 3) return 0;
    let area = 0;
    for (let i = 0; i < polyline.length; i++) {
        const a = polyline[i];
        const b = polyline[(i + 1) % polyline.length];
        area += a.x * b.y - b.x * a.y;
    }
    return Math.abs(area) / 2;
}

function logFaceDetails(
    stage: string,
    faces: Face[],
    computeArea: (face: Face) => number,
): void {
    if (!diagnostics.enabled) return;
    const innerFaces = faces.filter(f => !f.isOuter);
    diagnostics.log(stage, `Total faces: ${faces.length}, inner: ${innerFaces.length}`);

    for (const face of innerFaces) {
        const edges = getFaceEdges(face);
        const area = computeArea(face);
        const verts = edges.map(e => e.origin.position);
        const bbox = computeBBox(verts);
        diagnostics.log(stage, `Face ${face.id}: edges=${edges.length}, area=${area.toFixed(1)}, bbox=${bboxStr(bbox)}`);
    }
}

function computeBBox(points: Point[]): { minX: number; minY: number; maxX: number; maxY: number } {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of points) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
    }
    return { minX, minY, maxX, maxY };
}

function bboxStr(b: { minX: number; minY: number; maxX: number; maxY: number }): string {
    return `[${b.minX.toFixed(0)},${b.minY.toFixed(0)}]→[${b.maxX.toFixed(0)},${b.maxY.toFixed(0)}]`;
}
