import type { Point } from '../../model/types.js';
import { Curve } from './curve.js';
import type { CurveIntersection, BoundingBox } from './curve.js';
import { findComponents } from './components.js';
import { assignHoles } from './holes.js';
import { walkLoop } from './half-edge-loop.js';

export interface Vertex {
    id: number;
    position: Point;
    outgoing: HalfEdge | null;
}

export interface HalfEdge {
    id: number;
    origin: Vertex;
    twin: HalfEdge;
    next: HalfEdge;
    prev: HalfEdge;
    face: Face | null;
    curve: Curve;
}

interface MutableHalfEdge {
    id: number;
    origin: Vertex;
    twin: MutableHalfEdge | null;
    next: MutableHalfEdge | null;
    prev: MutableHalfEdge | null;
    face: Face | null;
    curve: Curve;
}

export interface Face {
    id: number;
    outerEdge: HalfEdge;
    isOuter: boolean;
    innerBoundaries: HalfEdge[];
}

export interface CutSet {
    curves: Curve[];
    nonIntersectingGroups?: Curve[][];
}

export interface TopologyGraph {
    vertices: Vertex[];
    halfEdges: HalfEdge[];
    faces: Face[];
    outerFace: Face;
}

export const VERTEX_MERGE_TOLERANCE = 3;

export const ENDPOINT_ON_CURVE_TOLERANCE = 2 * VERTEX_MERGE_TOLERANCE;

export function buildDCEL(cutSet: CutSet): TopologyGraph {
    const { curves, nonIntersectingGroups } = cutSet;

    const allIntersections = findAllIntersections(
        curves, nonIntersectingGroups,
    );

    let segments = splitCurvesAtIntersections(curves, allIntersections);

    segments = splitClosedCurves(segments);

    const vertexMap = new VertexPool();
    const halfEdges: HalfEdge[] = [];
    let nextHalfEdgeId = 0;

    for (const segment of segments) {
        const originVertex = vertexMap.getOrCreate(segment.start);
        const targetVertex = vertexMap.getOrCreate(segment.end);

        if (originVertex === targetVertex) continue;

        const [he1, he2] = makeTwinPair(
            nextHalfEdgeId, nextHalfEdgeId + 1,
            originVertex, targetVertex, segment,
        );
        nextHalfEdgeId += 2;

        halfEdges.push(he1, he2);

        if (!originVertex.outgoing) originVertex.outgoing = he1;
        if (!targetVertex.outgoing) targetVertex.outgoing = he2;
    }

    const vertices = vertexMap.all();

    linkHalfEdges(vertices, halfEdges);

    const faces = discoverFaces(halfEdges);

    const outerFace = identifyOuterFace(faces);

    const result: TopologyGraph = { vertices, halfEdges, faces, outerFace };
    const components = findComponents(result);
    assignHoles(result, components);
    return result;
}

interface CurveIntersectionRecord {
    curveIndexA: number;
    curveIndexB: number;
    intersection: CurveIntersection;
}

function findAllIntersections(
    curves: Curve[],
    nonIntersectingGroups?: Curve[][],
): CurveIntersectionRecord[] {
    const results: CurveIntersectionRecord[] = [];

    const skipPairs = new Set<string>();
    if (nonIntersectingGroups) {
        for (const group of nonIntersectingGroups) {
            const indices = group.map(c => curves.indexOf(c)).filter(i => i >= 0);
            for (let i = 0; i < indices.length; i++) {
                for (let j = i + 1; j < indices.length; j++) {
                    skipPairs.add(`${indices[i]},${indices[j]}`);
                }
            }
        }
    }

    const boxes = curves.map(c => c.boundingBox());
    const pairs = curveBroadPhasePairs(boxes, BROAD_PHASE_MARGIN);

    for (const [i, j] of pairs) {
        if (skipPairs.has(`${i},${j}`)) continue;

        const intersections = curves[i].intersect(curves[j]);
        for (const ix of intersections) {
            results.push({
                curveIndexA: i,
                curveIndexB: j,
                intersection: ix,
            });
        }

        addEndpointOnCurve(curves[i], curves[j], i, j, results);
        addEndpointOnCurve(curves[j], curves[i], j, i, results);
    }

    return results;
}

const BROAD_PHASE_MARGIN = ENDPOINT_ON_CURVE_TOLERANCE;

const MIN_CELL = 3;

export function curveBroadPhasePairs(
    boxes: BoundingBox[],
    margin: number,
): Array<[number, number]> {
    const n = boxes.length;
    if (n < 2) return [];

    let extentSum = 0;
    for (const b of boxes) {
        extentSum += Math.max(b.maxX - b.minX, b.maxY - b.minY);
    }
    const cell = Math.max(extentSum / n, MIN_CELL);

    const grid = new Map<string, number[]>();
    const seen = new Set<number>();
    const pairs: Array<[number, number]> = [];

    for (let i = 0; i < n; i++) {
        const b = boxes[i];
        const gx0 = Math.floor((b.minX - margin) / cell);
        const gx1 = Math.floor((b.maxX + margin) / cell);
        const gy0 = Math.floor((b.minY - margin) / cell);
        const gy1 = Math.floor((b.maxY + margin) / cell);

        for (let gx = gx0; gx <= gx1; gx++) {
            for (let gy = gy0; gy <= gy1; gy++) {
                const key = `${gx},${gy}`;
                const occupants = grid.get(key);
                if (!occupants) {
                    grid.set(key, [i]);
                    continue;
                }
                for (const j of occupants) {
                    const pairKey = j * n + i;
                    if (!seen.has(pairKey)) {
                        seen.add(pairKey);
                        pairs.push([j, i]);
                    }
                }
                occupants.push(i);
            }
        }
    }

    pairs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    return pairs;
}

function addEndpointOnCurve(
    curveA: Curve,
    curveB: Curve,
    indexA: number,
    indexB: number,
    results: CurveIntersectionRecord[],
): void {
    const lastSeg = curveA.segments.length - 1;
    const endpoints = [
        { point: curveA.start, tA: 0, segA: 0, tLocalA: 0 },
        { point: curveA.end, tA: 1, segA: lastSeg, tLocalA: 1 },
    ];

    for (const { point, tA, segA, tLocalA } of endpoints) {
        const result = findPointOnCurve(curveB, point);
        if (result === null) continue;

        if ((result.globalT < 1e-4 || result.globalT > 1 - 1e-4) &&
            (tA < 1e-4 || tA > 1 - 1e-4)) {
            continue;
        }

        const isDuplicate = results.some(
            r => pointDist(r.intersection.point, point) < VERTEX_MERGE_TOLERANCE,
        );
        if (isDuplicate) continue;

        results.push({
            curveIndexA: indexA,
            curveIndexB: indexB,
            intersection: {
                point,
                tSelf: tA,
                tOther: result.globalT,
                segSelf: segA,
                tLocalSelf: tLocalA,
                segOther: result.segmentIndex,
                tLocalOther: result.localT,
            },
        });
    }
}

interface PointOnCurveResult {
    globalT: number;
    segmentIndex: number;
    localT: number;
}

function findPointOnCurve(curve: Curve, point: Point): PointOnCurveResult | null {
    const n = curve.segments.length;
    let bestSeg = 0;
    let bestLocalT = 0;
    let bestDist = Infinity;

    for (let i = 0; i < n; i++) {
        const proj = curve['beziers'][i].project({ x: point.x, y: point.y });
        const d = pointDist(proj, point);
        if (d < bestDist) {
            bestDist = d;
            bestSeg = i;
            bestLocalT = proj.t ?? 0;
        }
    }

    if (bestDist >= ENDPOINT_ON_CURVE_TOLERANCE) return null;

    return {
        globalT: (bestSeg + bestLocalT) / n,
        segmentIndex: bestSeg,
        localT: bestLocalT,
    };
}

interface SegmentSplit {
    segmentIndex: number;
    localT: number;
}

function splitCurvesAtIntersections(
    curves: Curve[],
    intersections: CurveIntersectionRecord[],
): Curve[] {
    const splitsByCurve: Map<number, SegmentSplit[]> = new Map();

    for (const record of intersections) {
        const { curveIndexA, curveIndexB, intersection } = record;

        if (!splitsByCurve.has(curveIndexA)) splitsByCurve.set(curveIndexA, []);
        if (!splitsByCurve.has(curveIndexB)) splitsByCurve.set(curveIndexB, []);

        splitsByCurve.get(curveIndexA)!.push({
            segmentIndex: intersection.segSelf,
            localT: intersection.tLocalSelf,
        });
        splitsByCurve.get(curveIndexB)!.push({
            segmentIndex: intersection.segOther,
            localT: intersection.tLocalOther,
        });
    }

    const allSegments: Curve[] = [];

    for (let i = 0; i < curves.length; i++) {
        const splits = splitsByCurve.get(i);
        if (!splits || splits.length === 0) {
            allSegments.push(curves[i]);
            continue;
        }

        const numSegs = curves[i].segments.length;

        const filtered = splits.filter(s =>
            !(s.segmentIndex === 0 && s.localT < 1e-4) &&
            !(s.segmentIndex === numSegs - 1 && s.localT > 1 - 1e-4),
        );

        filtered.sort((a, b) =>
            a.segmentIndex !== b.segmentIndex
                ? a.segmentIndex - b.segmentIndex
                : a.localT - b.localT,
        );

        const deduped: SegmentSplit[] = [];
        for (const s of filtered) {
            const last = deduped[deduped.length - 1];
            if (last && last.segmentIndex === s.segmentIndex &&
                Math.abs(last.localT - s.localT) < 1e-3) {
                continue;
            }
            deduped.push(s);
        }

        if (deduped.length === 0) {
            allSegments.push(curves[i]);
            continue;
        }

        allSegments.push(...splitCurveAtSortedSplits(curves[i], deduped));
    }

    return allSegments;
}

function splitCurveAtSortedSplits(curve: Curve, splits: SegmentSplit[]): Curve[] {
    let current = curve;
    const pieces: Curve[] = [];

    let lastSplitSeg = -1;
    let remainingSegmentUpperT = 1;

    for (let j = splits.length - 1; j >= 0; j--) {
        const { segmentIndex, localT } = splits[j];

        let adjustedLocalT: number;
        if (segmentIndex === lastSplitSeg) {
            adjustedLocalT = localT / remainingSegmentUpperT;
        } else {
            adjustedLocalT = localT;
            lastSplitSeg = segmentIndex;
        }
        remainingSegmentUpperT = localT;

        const [before, after] = current.splitAtSegmentLocal(segmentIndex, adjustedLocalT);
        pieces.unshift(after);
        current = before;
    }
    pieces.unshift(current);

    return pieces;
}

function splitClosedCurves(segments: Curve[]): Curve[] {
    const result: Curve[] = [];

    for (const segment of segments) {
        const startDist = pointDist(segment.start, segment.end);
        if (startDist < VERTEX_MERGE_TOLERANCE) {
            const [first, second] = segment.splitAt(0.5);
            result.push(first, second);
        } else {
            result.push(segment);
        }
    }

    return result;
}

export class VertexPool {
    private vertices: Vertex[] = [];
    private nextId = 0;
    private buckets = new Map<string, Vertex[]>();

    getOrCreate(point: Point): Vertex {
        const cx = Math.floor(point.x / VERTEX_MERGE_TOLERANCE);
        const cy = Math.floor(point.y / VERTEX_MERGE_TOLERANCE);

        let best: Vertex | null = null;
        for (let gx = cx - 1; gx <= cx + 1; gx++) {
            for (let gy = cy - 1; gy <= cy + 1; gy++) {
                const bucket = this.buckets.get(`${gx},${gy}`);
                if (!bucket) continue;
                for (const v of bucket) {
                    if (pointDist(v.position, point) < VERTEX_MERGE_TOLERANCE &&
                        (best === null || v.id < best.id)) {
                        best = v;
                    }
                }
            }
        }
        if (best !== null) return best;

        const v: Vertex = {
            id: this.nextId++,
            position: { x: point.x, y: point.y },
            outgoing: null,
        };
        this.vertices.push(v);
        const key = `${cx},${cy}`;
        const bucket = this.buckets.get(key);
        if (bucket) bucket.push(v);
        else this.buckets.set(key, [v]);
        return v;
    }

    all(): Vertex[] {
        return this.vertices;
    }
}

function makeTwinPair(
    id1: number,
    id2: number,
    originA: Vertex,
    originB: Vertex,
    curve: Curve,
): [HalfEdge, HalfEdge] {
    const he1: MutableHalfEdge = {
        id: id1, origin: originA, curve,
        twin: null, next: null, prev: null, face: null,
    };
    const he2: MutableHalfEdge = {
        id: id2, origin: originB, curve: curve.reverse(),
        twin: null, next: null, prev: null, face: null,
    };
    he1.twin = he2;
    he2.twin = he1;
    he1.next = he1; he1.prev = he1;
    he2.next = he2; he2.prev = he2;
    return [he1 as HalfEdge, he2 as HalfEdge];
}

function linkHalfEdges(_vertices: Vertex[], halfEdges: HalfEdge[]): void {
    const outgoingByVertex = new Map<number, HalfEdge[]>();

    for (const he of halfEdges) {
        const vid = he.origin.id;
        if (!outgoingByVertex.has(vid)) outgoingByVertex.set(vid, []);
        outgoingByVertex.get(vid)!.push(he);
    }

    for (const [_vid, outgoing] of outgoingByVertex) {
        if (outgoing.length <= 1) {
            if (outgoing.length === 1) {
                outgoing[0].twin.next = outgoing[0];
                outgoing[0].prev = outgoing[0].twin;
            }
            continue;
        }

        linkForClockwiseFacesAtVertex(outgoing);
    }
}

function linkForClockwiseFacesAtVertex(outgoing: HalfEdge[]): void {
    outgoing.sort((a, b) => yDownClockwiseAngle(a) - yDownClockwiseAngle(b));

    const n = outgoing.length;
    for (let i = 0; i < n; i++) {
        const prevInCW = outgoing[(i - 1 + n) % n];
        outgoing[i].twin.next = prevInCW;
        prevInCW.prev = outgoing[i].twin;
    }
}

function yDownClockwiseAngle(he: HalfEdge): number {
    const t = he.curve.tangentAt(0);
    return Math.atan2(t.y, t.x);
}

function discoverFaces(halfEdges: HalfEdge[]): Face[] {
    const visited = new Set<number>();
    const faces: Face[] = [];
    let nextFaceId = 0;

    for (const he of halfEdges) {
        if (visited.has(he.id)) continue;

        const face: Face = {
            id: nextFaceId++,
            outerEdge: he,
            isOuter: false,
            innerBoundaries: [],
        };

        for (const current of walkLoop(he)) {
            visited.add(current.id);
            current.face = face;
        }

        faces.push(face);
    }

    return faces;
}

function identifyOuterFace(faces: Face[]): Face {
    let outerFace = faces[0];
    let mostNegativeArea = Infinity;

    for (const face of faces) {
        const area = computeYDownSignedArea(face);
        if (area < mostNegativeArea) {
            mostNegativeArea = area;
            outerFace = face;
        }
    }

    outerFace.isOuter = true;
    return outerFace;
}

function computeYDownSignedArea(face: Face): number {
    let area = 0;
    for (const current of walkLoop(face.outerEdge)) {
        const a = current.origin.position;
        const b = current.twin.origin.position;
        area += (a.x * b.y - b.x * a.y);
    }
    return area / 2;
}

export function getFaceVertices(face: Face): Point[] {
    return walkLoop(face.outerEdge).map(he => he.origin.position);
}

export function getFaceEdges(face: Face): HalfEdge[] {
    return walkLoop(face.outerEdge);
}

export function countFaceEdges(face: Face): number {
    return walkLoop(face.outerEdge).length;
}

function pointDist(a: Point, b: Point): number {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    return Math.sqrt(dx * dx + dy * dy);
}

