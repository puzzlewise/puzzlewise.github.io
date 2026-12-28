import type { GeneratedPiece } from '../../model/types.js';

function hasBorderEdge(piece: GeneratedPiece): boolean {
    return piece.edges.some((e) => e.matePieceId === -1);
}

export function stripBorderRing(pieces: GeneratedPiece[]): GeneratedPiece[] {
    const removedIds = new Set<number>();
    for (const piece of pieces) {
        if (hasBorderEdge(piece)) removedIds.add(piece.id);
    }

    const survivors: GeneratedPiece[] = [];
    for (const piece of pieces) {
        if (removedIds.has(piece.id)) continue;
        const edges = piece.edges.map((e) =>
            removedIds.has(e.matePieceId)
                ? { ...e, mateEdgeId: -1, matePieceId: -1 }
                : e,
        );
        survivors.push({ ...piece, edges });
    }

    return survivors;
}
