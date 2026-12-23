import type { GeneratedEdge, GeneratedPiece, Point } from '../../model/types.js';
import type { PieceDefinition, EdgeDefinition } from './types.js';
import { fmt } from '../../model/path-format.js';

export function composePuzzle(pieceDefs: PieceDefinition[]): GeneratedPiece[] {
    return pieceDefs.map(pieceDef => ({
        id: pieceDef.id,
        edges: pieceDef.edges.map(edgeDef => buildEdge(edgeDef)),
        imageOffset: pieceDef.imageOffset,
    }));
}

function curvePointsToSvg(points: Point[]): string {
    return points.slice(1).map(p => `L ${fmt(p.x)} ${fmt(p.y)}`).join(' ');
}

function edgePath(edgeDef: EdgeDefinition): string {
    if (edgeDef.curvePoints && edgeDef.curvePoints.length > 2) {
        return curvePointsToSvg(edgeDef.curvePoints);
    }
    return `L ${fmt(edgeDef.end.x)} ${fmt(edgeDef.end.y)}`;
}

function buildEdge(edgeDef: EdgeDefinition): GeneratedEdge {
    const { id, start, end, mateEdgeId, matePieceId, sharedEdgeKey, curvePoints } = edgeDef;
    const hasMate = mateEdgeId !== -1 && !!sharedEdgeKey;

    return {
        id,
        mateEdgeId: hasMate ? mateEdgeId : -1,
        matePieceId: hasMate ? matePieceId : -1,
        path: edgePath(edgeDef),
        start,
        end,
        ...(curvePoints ? { curvePoints } : {}),
    };
}
