import type { GameState, Piece, PieceGroup, Point } from '../model/types.js';
import { getBorderEdges } from '../model/helpers.js';
import { measureEdgeAlignment } from './merge-detection.js';
import { pieceCenterLocal } from './group-bounds.js';

export interface ManualRotationPivot {
    pieceId: number;
    pivotLocal: Point;
}

export function pickManualRotationPivot(
    state: GameState,
    group: PieceGroup,
    tolerancePx: number,
    canSnapTo: (groupId: number) => boolean = () => true,
): ManualRotationPivot | null {
    if (state.rotationMode !== 'free') return null;
    if (!Number.isFinite(tolerancePx) || tolerancePx <= 0) return null;

    let bestDistance = Infinity;
    let bestPiece: Piece | null = null;
    for (const candidate of getBorderEdges(group, state)) {
        if (!canSnapTo(candidate.mateGroup.id)) continue;
        const m = measureEdgeAlignment(
            candidate.piece, candidate.edge, group,
            candidate.matePiece, candidate.mateEdge, candidate.mateGroup,
        );
        if (m.distance > tolerancePx) continue;
        if (m.distance < bestDistance) {
            bestDistance = m.distance;
            bestPiece = candidate.piece;
        }
    }
    if (bestPiece === null) return null;
    const pivotLocal = pieceCenterLocal(group, bestPiece);
    return Number.isFinite(pivotLocal.x) && Number.isFinite(pivotLocal.y)
        ? { pieceId: bestPiece.id, pivotLocal }
        : null;
}
