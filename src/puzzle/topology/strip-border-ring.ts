import type { GeneratedPiece } from '../../model/types.js';
import type { AutoGroup } from './auto-group.js';

export interface StripResult {
    pieces: GeneratedPiece[];
    autoGroups: AutoGroup[];
}

function hasBorderEdge(piece: GeneratedPiece): boolean {
    return piece.edges.some((e) => e.matePieceId === -1);
}

export function stripBorderRing(
    pieces: GeneratedPiece[],
    autoGroups: AutoGroup[],
): StripResult {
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

    const reconciled: AutoGroup[] = [];
    for (const group of autoGroups) {
        const pieceIds = group.pieceIds.filter((id) => !removedIds.has(id));
        if (pieceIds.length >= 2) reconciled.push({ ...group, pieceIds });
    }

    return { pieces: survivors, autoGroups: reconciled };
}
