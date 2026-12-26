import type { GameState, PieceGroup, Point } from '../model/types.js';
import { getMateEdge, getPiece, removeGroup, tryGetGroup } from '../model/helpers.js';

export function absorbGroup(state: GameState, fromId: number, intoId: number): boolean {
    const from = tryGetGroup(state, fromId);
    const into = tryGetGroup(state, intoId);
    if (!from || !into || from === into) return false;

    const delta = mateDelta(state, from, into);
    if (!delta) return false;

    for (const [pieceId, offset] of from.pieces) {
        into.pieces.set(pieceId, { x: offset.x + delta.x, y: offset.y + delta.y });
        state.pieceToGroup.set(pieceId, into);
    }
    removeGroup(state, fromId);
    return true;
}

function mateDelta(state: GameState, from: PieceGroup, into: PieceGroup): Point | null {
    for (const [pieceId, offset] of [...from.pieces].sort(([a], [b]) => a - b)) {
        const piece = getPiece(state, pieceId);
        for (const edge of piece.edges) {
            const mate = getMateEdge(piece, edge, state);
            if (!mate) continue;
            const mateOffset = into.pieces.get(mate.piece.id);
            if (!mateOffset) continue;
            return {
                x: mateOffset.x + mate.edge.start.x - edge.end.x - offset.x,
                y: mateOffset.y + mate.edge.start.y - edge.end.y - offset.y,
            };
        }
    }
    return null;
}
