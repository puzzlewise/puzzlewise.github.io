import type { Edge, GameState, Piece, PieceGroup, Point } from '../model/types.js';
import {
    getBorderEdges,
    getWorldPosition,
    localToWorld,
    normalizeDegrees,
    rotatePoint,
    signedAngularDelta,
    tryGetGroup,
} from '../model/helpers.js';
import { pieceCenterLocal } from './group-bounds.js';

export const MERGE_TOLERANCE_PX = 18;

export const MERGE_ROTATION_TOLERANCE_DEG = 10;

export const SNAP_EPSILON_DEG = 1e-9;

export interface MergeCandidate {
    movedGroup: PieceGroup;
    targetGroup: PieceGroup;
    movedPiece: Piece;
    movedEdge: Edge;
    targetPiece: Piece;
    targetEdge: Edge;
    snapDelta: Point;
}

interface RotationSnapContext {
    pivotLocal: Point;
    worldPivot: Point;
    newRotation: number;
}

function buildRotationSnapContext(
    group: PieceGroup,
    extraDeg: number,
    pivotLocal: Point,
): RotationSnapContext {
    return {
        pivotLocal,
        worldPivot: localToWorld(pivotLocal, group),
        newRotation: normalizeDegrees(group.rotation + extraDeg),
    };
}

function getWorldPositionAfterRotationSnap(
    pieceLocal: Point,
    pieceId: number,
    group: PieceGroup,
    snapCtx: RotationSnapContext | null,
): Point {
    if (snapCtx === null) {
        return getWorldPosition(pieceLocal, pieceId, group);
    }

    const offset = group.pieces.get(pieceId);
    if (!offset) throw new Error(`Piece ${pieceId} not in group ${group.id}`);
    const localInGroup = { x: offset.x + pieceLocal.x, y: offset.y + pieceLocal.y };

    const offsetFromPivot = {
        x: localInGroup.x - snapCtx.pivotLocal.x,
        y: localInGroup.y - snapCtx.pivotLocal.y,
    };
    const rotated = rotatePoint(offsetFromPivot, snapCtx.newRotation);
    return {
        x: snapCtx.worldPivot.x + rotated.x,
        y: snapCtx.worldPivot.y + rotated.y,
    };
}

function distance(a: Point, b: Point): number {
    const dx = a.x - b.x;
    const dy = a.y - b.y;

    return Math.sqrt(dx * dx + dy * dy);
}

export interface EdgeAlignmentMeasurement {
    rotationDelta: number;
    distance: number;
    snapDelta: Point;
}

export function measureEdgeAlignment(
    movedPiece: Piece,
    movedEdge: Edge,
    movedGroup: PieceGroup,
    targetPiece: Piece,
    targetEdge: Edge,
    targetGroup: PieceGroup,
): EdgeAlignmentMeasurement {
    const rotDelta = signedAngularDelta(targetGroup.rotation, movedGroup.rotation);

    const snapCtx = Math.abs(rotDelta) < SNAP_EPSILON_DEG
        ? null
        : buildRotationSnapContext(
            movedGroup, rotDelta, pieceCenterLocal(movedGroup, movedPiece),
        );
    const movedStart = getWorldPositionAfterRotationSnap(
        movedEdge.start, movedPiece.id, movedGroup, snapCtx,
    );
    const movedEnd = getWorldPositionAfterRotationSnap(
        movedEdge.end, movedPiece.id, movedGroup, snapCtx,
    );

    const targetStart = getWorldPosition(targetEdge.start, targetPiece.id, targetGroup);
    const targetEnd = getWorldPosition(targetEdge.end, targetPiece.id, targetGroup);

    const dist1 = distance(movedStart, targetEnd);
    const dist2 = distance(movedEnd, targetStart);

    return {
        rotationDelta: rotDelta,
        distance: (dist1 + dist2) / 2,
        snapDelta: {
            x: targetEnd.x - movedStart.x,
            y: targetEnd.y - movedStart.y,
        },
    };
}

export function checkEdgeAlignment(
    movedPiece: Piece,
    movedEdge: Edge,
    movedGroup: PieceGroup,
    targetPiece: Piece,
    targetEdge: Edge,
    targetGroup: PieceGroup,
    tolerancePx: number = MERGE_TOLERANCE_PX,
    rotationToleranceDeg: number = MERGE_ROTATION_TOLERANCE_DEG,
): { aligned: boolean; snapDelta: Point } {
    const m = measureEdgeAlignment(
        movedPiece, movedEdge, movedGroup,
        targetPiece, targetEdge, targetGroup,
    );

    if (Math.abs(m.rotationDelta) > rotationToleranceDeg) {
        return { aligned: false, snapDelta: { x: 0, y: 0 } };
    }
    if (m.distance > tolerancePx) {
        return { aligned: false, snapDelta: { x: 0, y: 0 } };
    }
    return { aligned: true, snapDelta: m.snapDelta };
}

export function detectMerges(
    movedGroupId: number,
    state: GameState,
    tolerancePx: number = MERGE_TOLERANCE_PX,
    rotationToleranceDeg: number = MERGE_ROTATION_TOLERANCE_DEG,
): MergeCandidate[] {
    const movedGroup = tryGetGroup(state, movedGroupId);
    if (!movedGroup) {
        return [];
    }

    const borderEdges = getBorderEdges(movedGroup, state);
    const candidates: MergeCandidate[] = [];

    for (const border of borderEdges) {
        const result = checkEdgeAlignment(
            border.piece,
            border.edge,
            movedGroup,
            border.matePiece,
            border.mateEdge,
            border.mateGroup,
            tolerancePx,
            rotationToleranceDeg,
        );

        if (result.aligned) {
            candidates.push({
                movedGroup,
                targetGroup: border.mateGroup,
                movedPiece: border.piece,
                movedEdge: border.edge,
                targetPiece: border.matePiece,
                targetEdge: border.mateEdge,
                snapDelta: result.snapDelta,
            });
        }
    }

    return candidates;
}
