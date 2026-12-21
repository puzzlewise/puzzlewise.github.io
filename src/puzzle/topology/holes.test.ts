import { describe, it, expect } from 'vitest';
import type { HalfEdge, Face } from './dcel.js';
import { Curve } from './curve.js';
import { buildDCEL } from './dcel.js';
import type { TopologyGraph } from './dcel.js';
import { facesToPieceDefinitions } from './faces-to-pieces.js';

function frameWithCircle() {
    const W = 600, H = 400;
    return buildDCEL({ curves: [
        Curve.line({ x: 0, y: 0 }, { x: W, y: 0 }),
        Curve.line({ x: W, y: 0 }, { x: W, y: H }),
        Curve.line({ x: W, y: H }, { x: 0, y: H }),
        Curve.line({ x: 0, y: H }, { x: 0, y: 0 }),
        Curve.circle({ x: 300, y: 200 }, 50),
    ]});
}

function frameWithVenn() {
    const W = 600, H = 400;
    return buildDCEL({ curves: [
        Curve.line({ x: 0, y: 0 }, { x: W, y: 0 }),
        Curve.line({ x: W, y: 0 }, { x: W, y: H }),
        Curve.line({ x: W, y: H }, { x: 0, y: H }),
        Curve.line({ x: 0, y: H }, { x: 0, y: 0 }),
        Curve.circle({ x: 240, y: 200 }, 120),
        Curve.circle({ x: 360, y: 200 }, 120),
    ]});
}

function everyHalfEdgeFaceIsInGraph(graph: TopologyGraph): boolean {
    const faceIds = new Set(graph.faces.map(f => f.id));
    return graph.halfEdges.every(he =>
        he.face !== null && faceIds.has(he.face.id) && he.twin.face !== null && faceIds.has(he.twin.face.id));
}

function signedArea(start: HalfEdge): number {
    const points: { x: number; y: number }[] = [];
    let current = start;
    do {
        points.push(...current.curve.sample(8));
        current = current.next;
    } while (current !== start);

    let area = 0;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        area += points[j].x * points[i].y - points[i].x * points[j].y;
    }
    return area / 2;
}

describe('assignHoles (run via buildDCEL)', () => {
    it.each([
        ['a free-floating circle', frameWithCircle],
        ['a two-circle Venn', frameWithVenn],
    ])('points every half-edge of %s at a face still in the graph because faces-to-pieces looks up the twin face', (_name, build) => {
        expect(everyHalfEdgeFaceIsInGraph(build())).toBe(true);
    });

    it.each([
        ['a free-floating circle', frameWithCircle],
        ['a two-circle Venn', frameWithVenn],
    ])('leaves only the four frame borders unmated for %s because an inner-boundary edge with matePieceId -1 would read as a border', (_name, build) => {
        const defs = facesToPieceDefinitions(build());
        const unmated = defs.flatMap(d => d.edges).filter(e => e.matePieceId < 0);
        expect(unmated).toHaveLength(4);
    });

    it('attaches a free-floating circle as an inner boundary on the frame face', () => {
        const graph = frameWithCircle();
        const innerFaces = graph.faces.filter(f => !f.isOuter);
        const facesWithHoles = innerFaces.filter(f =>
            f.innerBoundaries && f.innerBoundaries.length > 0,
        );
        expect(facesWithHoles).toHaveLength(1);
    });

    it('inner-boundary loop winds opposite the outer boundary', () => {
        const graph = frameWithCircle();
        const frame: Face = graph.faces.find(
            f => !f.isOuter && f.innerBoundaries.length > 0,
        )!;
        const outerSign = Math.sign(signedArea(frame.outerEdge));
        const innerSign = Math.sign(signedArea(frame.innerBoundaries[0]));
        expect(innerSign).not.toBe(0);
        expect(outerSign).not.toBe(0);
        expect(innerSign).toBe(-outerSign);
    });
});
