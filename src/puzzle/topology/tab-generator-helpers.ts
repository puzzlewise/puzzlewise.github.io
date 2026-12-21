import type { Point } from '../../model/types.js';
import { Curve } from './curve.js';
import type { BezierSegment } from './curve.js';
import type { TabTemplate } from '../composable/tab-shapes.js';
import type { BezierPath } from '../composable/bezier-path.js';
import { mirrorBezierPathY } from '../composable/bezier-path.js';
import type { TabSplicer } from './plugin-types.js';

export interface TabPlacementConfig {
    minEdgeLength: number;
    centerRange: [number, number];
}

export const DEFAULT_TAB_PLACEMENT: TabPlacementConfig = {
    minEdgeLength: 20,
    centerRange: [0.3, 0.7],
};

export interface PreparedTab {
    tabCurve: Curve;
    before: Curve;
    after: Curve;
}

export function prepareTab(
    curve: Curve,
    tCenter: number,
    isTab: boolean,
    template: TabTemplate,
    random: () => number,
): PreparedTab | null {
    return prepareTabFromPath(curve, tCenter, isTab, template.generate(random));
}

export function prepareTabFromPath(
    curve: Curve,
    tCenter: number,
    isTab: boolean,
    tabPath: BezierPath,
): PreparedTab | null {
    let normalizedPath = tabPath;
    if (!isTab) {
        normalizedPath = mirrorBezierPathY(normalizedPath);
    }

    const templateStartX = normalizedPath[0].x;
    const templateEndX = normalizedPath[normalizedPath.length - 1].x;

    const templateMidX = (templateStartX + templateEndX) / 2;

    const allXs = normalizedPath.map(p => p.x);
    const tabMinX = Math.min(...allXs);
    const tabMaxX = Math.max(...allXs);

    const headOverhangLeft = templateMidX - tabMinX;
    const headOverhangRight = tabMaxX - templateMidX;

    const margin = 0.12;
    const sCenterMin = margin + headOverhangLeft;
    const sCenterMax = 1 - margin - headOverhangRight;

    if (sCenterMax < sCenterMin) {
        return null;
    }

    let sCenter = Math.max(sCenterMin, Math.min(sCenterMax, tCenter));

    const sLeft = Math.max(0.001, sCenter + (templateStartX - templateMidX));
    const sRight = Math.min(0.999, sCenter + (templateEndX - templateMidX));

    const tLeft = curve.arcLengthToT(sLeft);
    const tRight = curve.arcLengthToT(sRight);

    const pLeft = curve.pointAt(tLeft);
    const pRight = curve.pointAt(tRight);

    const edgeLength = curve.arcLength();
    const transformedPath = transformTabToEdge(
        normalizedPath, pLeft, pRight, edgeLength,
    );

    const leftResolved = curve.resolveTWithIndex(tLeft);
    const rightResolved = curve.resolveTWithIndex(tRight);

    const [before, rest] = curve.splitAtSegmentLocal(
        leftResolved.segmentIndex, leftResolved.localT,
    );

    let restSegIndex: number;
    let restLocalT: number;

    if (rightResolved.segmentIndex === leftResolved.segmentIndex) {
        restSegIndex = 0;
        const remainingRange = 1 - leftResolved.localT;
        restLocalT = remainingRange > 1e-10
            ? (rightResolved.localT - leftResolved.localT) / remainingRange
            : 0.5;
    } else {
        restSegIndex = rightResolved.segmentIndex - leftResolved.segmentIndex;
        restLocalT = rightResolved.localT;
    }

    const [_middle, after] = rest.splitAtSegmentLocal(restSegIndex, restLocalT);

    const snappedPath = [...transformedPath];
    snappedPath[0] = { ...before.end };
    snappedPath[snappedPath.length - 1] = { ...after.start };

    const tabCurve = Curve.fromBezierPath(snappedPath);
    return { tabCurve, before, after };
}

export function commitTab(prepared: PreparedTab): Curve {
    return joinCurves([prepared.before, prepared.tabCurve, prepared.after]);
}

export function computeTabPlacement(
    curve: Curve,
    config: TabPlacementConfig,
    random: () => number,
): { tCenter: number; isTab: boolean } | null {
    const length = curve.arcLength();

    if (length < config.minEdgeLength) {
        return null;
    }

    if (length < minTabEdgeLength(config)) {
        return null;
    }

    const tCenter = lerp(config.centerRange[0], config.centerRange[1], random());
    const isTab = random() > 0.5;

    return { tCenter, isTab };
}

export function minTabEdgeLength(config: TabPlacementConfig): number {
    return config.minEdgeLength * 1.5;
}

function joinCurves(curves: Curve[]): Curve {
    const allSegments: BezierSegment[] = [];
    for (const c of curves) {
        for (const seg of c.segments) {
            const len = Math.sqrt(
                (seg.p3.x - seg.p0.x) ** 2 + (seg.p3.y - seg.p0.y) ** 2,
            );
            if (len < 1e-6) continue;
            allSegments.push(seg);
        }
    }

    if (allSegments.length === 0) {
        return curves[0];
    }

    return new Curve(allSegments);
}

function transformTabToEdge(
    path: BezierPath,
    pLeft: Point,
    pRight: Point,
    edgeLength: number,
): BezierPath {
    const dx = pRight.x - pLeft.x;
    const dy = pRight.y - pLeft.y;
    const chordLen = Math.sqrt(dx * dx + dy * dy);

    const ux = dx / chordLen;
    const uy = dy / chordLen;
    const px = -uy;
    const py = ux;

    const templateStartX = path[0].x;
    const templateEndX = path[path.length - 1].x;
    const templateMidX = (templateStartX + templateEndX) / 2;

    const midX = (pLeft.x + pRight.x) / 2;
    const midY = (pLeft.y + pRight.y) / 2;

    return path.map(p => {
        const alongChord = (p.x - templateMidX) * edgeLength;
        const perpendicular = p.y * edgeLength;

        return {
            x: midX + alongChord * ux + perpendicular * px,
            y: midY + alongChord * uy + perpendicular * py,
        };
    });
}

function lerp(a: number, b: number, t: number): number {
    return a + (b - a) * t;
}

export const standardTabSplicer: TabSplicer = {
    id: 'standard',
    splice(edge, placement, template, random) {
        const prepared = prepareTab(edge, placement.tCenter, placement.isTab, template, random);
        return prepared ? commitTab(prepared) : null;
    },
};

export function spliceSmoothedFromPath(
    edge: Curve,
    tCenter: number,
    isTab: boolean,
    tabPath: BezierPath,
): Curve | null {
    const prepared = prepareTabFromPath(edge, tCenter, isTab, tabPath);
    if (!prepared) return null;
    return commitTab(alignTangentsAtSplice(prepared));
}

export const smoothedTabSplicer: TabSplicer = {
    id: 'tangent-smoothed',
    splice(edge, placement, template, random) {
        return spliceSmoothedFromPath(
            edge, placement.tCenter, placement.isTab, template.generate(random),
        );
    },
};

const SPLICE_SMOOTHING_RAMP_DEG_TO_CHORD_FRACTION: ReadonlyArray<readonly [number, number]> = [
    [10, 0.0],
    [30, 0.05],
    [60, 0.15],
    [90, 0.30],
];

export function spliceSmoothingChordFraction(thetaRadians: number): number {
    const deg = (thetaRadians * 180) / Math.PI;
    const ramp = SPLICE_SMOOTHING_RAMP_DEG_TO_CHORD_FRACTION;
    if (deg <= ramp[0][0]) return 0;
    const last = ramp[ramp.length - 1];
    if (deg >= last[0]) return last[1];
    for (let i = 1; i < ramp.length; i++) {
        const [d0, v0] = ramp[i - 1];
        const [d1, v1] = ramp[i];
        if (deg <= d1) {
            const t = (deg - d0) / (d1 - d0);
            return v0 + (v1 - v0) * t;
        }
    }
    return last[1];
}

function alignTangentsAtSplice(prepared: PreparedTab): PreparedTab {
    const { before, after } = prepared;
    const segs = prepared.tabCurve.segments.slice();
    if (segs.length === 0) return prepared;

    const beforeTangent = tangentAtEnd(before);
    const afterTangent = tangentAtStart(after);

    const { firstSurvL, lastSurvR } = computeSpliceZones(
        segs, beforeTangent, afterTangent,
    );

    const leftRemoves = firstSurvL > 1;
    const rightRemoves = lastSurvR < segs.length - 1;

    if (!leftRemoves && !rightRemoves) {
        return alignOutermostOnly(prepared, segs, beforeTangent, afterTangent);
    }

    const m = segs.length;
    const result: BezierSegment[] = [];

    if (leftRemoves) {
        result.push(buildLeftBridge(segs, firstSurvL, beforeTangent));
    } else {
        result.push(rotateFirstCp(segs[0], beforeTangent));
    }

    const midStart = leftRemoves ? firstSurvL : 1;
    const midEnd = rightRemoves ? lastSurvR - 1 : m - 2;
    for (let i = midStart; i <= midEnd; i++) {
        result.push(segs[i]);
    }

    if (rightRemoves) {
        result.push(buildRightBridge(segs, lastSurvR, afterTangent));
    } else {
        result.push(rotateLastCp(segs[m - 1], afterTangent));
    }

    return { before, tabCurve: new Curve(result), after };
}

function angleBetweenUnit(a: Point, b: Point): number {
    const dot = Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y));
    return Math.acos(dot);
}

function unitVec(dx: number, dy: number, fbx: number, fby: number): Point {
    const len = Math.hypot(dx, dy);
    return len < 1e-9 ? { x: fbx, y: fby } : { x: dx / len, y: dy / len };
}

function farthestAnchorIndex(anchors: Point[]): number {
    const a = anchors[0];
    const b = anchors[anchors.length - 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = -(b.y - a.y) / len;
    const ny = (b.x - a.x) / len;
    let best = 1;
    let bestDist = -1;
    for (let i = 1; i < anchors.length - 1; i++) {
        const d = Math.abs((anchors[i].x - a.x) * nx + (anchors[i].y - a.y) * ny);
        if (d > bestDist) { bestDist = d; best = i; }
    }
    return best;
}

export function computeSpliceZones(
    segs: readonly BezierSegment[],
    beforeTangent: Point,
    afterTangent: Point,
): { firstSurvL: number; lastSurvR: number } {
    const m = segs.length;
    const noRemoval = { firstSurvL: 1, lastSurvR: m - 1 };
    if (m < 3) return noRemoval;

    const anchors: Point[] = [segs[0].p0, ...segs.map(s => s.p3)];
    const chord = Math.hypot(
        anchors[m].x - anchors[0].x,
        anchors[m].y - anchors[0].y,
    );
    if (chord < 1e-9) return noRemoval;

    const headIndex = farthestAnchorIndex(anchors);

    const leftNatural = unitVec(
        segs[0].cp1.x - segs[0].p0.x, segs[0].cp1.y - segs[0].p0.y,
        segs[0].p3.x - segs[0].p0.x, segs[0].p3.y - segs[0].p0.y,
    );
    const dL = spliceSmoothingChordFraction(
        angleBetweenUnit(beforeTangent, leftNatural),
    ) * chord;
    let firstSurvL = 1;
    let cum = 0;
    for (let i = 1; i < m; i++) {
        cum += Math.hypot(
            anchors[i].x - anchors[i - 1].x, anchors[i].y - anchors[i - 1].y,
        );
        if (cum < dL) firstSurvL = i + 1; else break;
    }
    firstSurvL = Math.min(firstSurvL, headIndex);

    const rightNatural = unitVec(
        segs[m - 1].p3.x - segs[m - 1].cp2.x, segs[m - 1].p3.y - segs[m - 1].cp2.y,
        segs[m - 1].p3.x - segs[m - 1].p0.x, segs[m - 1].p3.y - segs[m - 1].p0.y,
    );
    const dR = spliceSmoothingChordFraction(
        angleBetweenUnit(afterTangent, rightNatural),
    ) * chord;
    let lastSurvR = m - 1;
    cum = 0;
    for (let i = m - 1; i >= 1; i--) {
        cum += Math.hypot(
            anchors[i + 1].x - anchors[i].x, anchors[i + 1].y - anchors[i].y,
        );
        if (cum < dR) lastSurvR = i - 1; else break;
    }
    lastSurvR = Math.max(lastSurvR, headIndex);

    if (lastSurvR < firstSurvL + 1) return noRemoval;

    return { firstSurvL, lastSurvR };
}

function buildLeftBridge(
    segs: readonly BezierSegment[],
    firstSurvL: number,
    parentTangent: Point,
): BezierSegment {
    const p0 = segs[0].p0;
    const surviving = segs[firstSurvL];
    const p3 = surviving.p0;
    const fwd = unitVec(
        surviving.cp1.x - surviving.p0.x, surviving.cp1.y - surviving.p0.y,
        surviving.p3.x - surviving.p0.x, surviving.p3.y - surviving.p0.y,
    );
    const mag = Math.hypot(p3.x - p0.x, p3.y - p0.y) / 3;
    return {
        p0,
        cp1: { x: p0.x + parentTangent.x * mag, y: p0.y + parentTangent.y * mag },
        cp2: { x: p3.x - fwd.x * mag, y: p3.y - fwd.y * mag },
        p3,
    };
}

function buildRightBridge(
    segs: readonly BezierSegment[],
    lastSurvR: number,
    parentTangent: Point,
): BezierSegment {
    const m = segs.length;
    const p0 = segs[lastSurvR].p0;
    const p3 = segs[m - 1].p3;
    const prev = segs[lastSurvR - 1];
    const prevExitDir = unitVec(
        prev.p3.x - prev.cp2.x, prev.p3.y - prev.cp2.y,
        prev.p3.x - prev.p0.x, prev.p3.y - prev.p0.y,
    );
    const mag = Math.hypot(p3.x - p0.x, p3.y - p0.y) / 3;
    return {
        p0,
        cp1: { x: p0.x + prevExitDir.x * mag, y: p0.y + prevExitDir.y * mag },
        cp2: { x: p3.x - parentTangent.x * mag, y: p3.y - parentTangent.y * mag },
        p3,
    };
}

function rotateFirstCp(seg: BezierSegment, tangent: Point): BezierSegment {
    const d = Math.hypot(seg.cp1.x - seg.p0.x, seg.cp1.y - seg.p0.y);
    if (d <= 1e-9) return seg;
    return {
        ...seg,
        cp1: { x: seg.p0.x + tangent.x * d, y: seg.p0.y + tangent.y * d },
    };
}

function rotateLastCp(seg: BezierSegment, tangent: Point): BezierSegment {
    const d = Math.hypot(seg.p3.x - seg.cp2.x, seg.p3.y - seg.cp2.y);
    if (d <= 1e-9) return seg;
    return {
        ...seg,
        cp2: { x: seg.p3.x - tangent.x * d, y: seg.p3.y - tangent.y * d },
    };
}

function alignOutermostOnly(
    prepared: PreparedTab,
    segs: readonly BezierSegment[],
    beforeTangent: Point,
    afterTangent: Point,
): PreparedTab {
    const out = segs.slice();
    out[0] = rotateFirstCp(out[0], beforeTangent);
    const lastIdx = out.length - 1;
    out[lastIdx] = rotateLastCp(out[lastIdx], afterTangent);
    return {
        before: prepared.before,
        tabCurve: new Curve(out),
        after: prepared.after,
    };
}

function tangentAtEnd(curve: Curve): Point {
    const lastSeg = curve.segments[curve.segments.length - 1];
    let dx = lastSeg.p3.x - lastSeg.cp2.x;
    let dy = lastSeg.p3.y - lastSeg.cp2.y;
    let len = Math.hypot(dx, dy);
    if (len < 1e-9) {
        dx = lastSeg.p3.x - lastSeg.p0.x;
        dy = lastSeg.p3.y - lastSeg.p0.y;
        len = Math.hypot(dx, dy);
    }
    return len < 1e-9 ? { x: 1, y: 0 } : { x: dx / len, y: dy / len };
}

function tangentAtStart(curve: Curve): Point {
    const firstSeg = curve.segments[0];
    let dx = firstSeg.cp1.x - firstSeg.p0.x;
    let dy = firstSeg.cp1.y - firstSeg.p0.y;
    let len = Math.hypot(dx, dy);
    if (len < 1e-9) {
        dx = firstSeg.p3.x - firstSeg.p0.x;
        dy = firstSeg.p3.y - firstSeg.p0.y;
        len = Math.hypot(dx, dy);
    }
    return len < 1e-9 ? { x: 1, y: 0 } : { x: dx / len, y: dy / len };
}
