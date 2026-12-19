import type { GameState, PieceGroup } from '../model/types.js';
import { tryGetGroup } from '../model/helpers.js';
import { getGroupBounds, type BoundingRect } from './group-bounds.js';

export const PILE_OVERLAP_THRESHOLD = 3;

export const OVERLAP_PADDING_PX = 20;

function pileBounds(group: PieceGroup, state: GameState): BoundingRect {
    return getGroupBounds(group, state.piecesById, {
        space: 'world',
        includePathGeometry: false,
    });
}

export function rectsOverlap(a: BoundingRect, b: BoundingRect): boolean {
    return a.minX <= b.maxX && a.maxX >= b.minX &&
           a.minY <= b.maxY && a.maxY >= b.minY;
}

export function padRect(rect: BoundingRect, padding: number): BoundingRect {
    return {
        minX: rect.minX - padding,
        minY: rect.minY - padding,
        maxX: rect.maxX + padding,
        maxY: rect.maxY + padding,
    };
}

function getMateGroupIds(
    group: PieceGroup,
    state: GameState,
): Set<number> {
    const mateGroupIds = new Set<number>();

    for (const pieceId of group.pieces.keys()) {
        const piece = state.piecesById.get(pieceId);
        if (!piece) continue;

        for (const edge of piece.edges) {
            if (edge.matePieceId === -1) continue;

            const mateGroup = state.pieceToGroup.get(edge.matePieceId);
            if (mateGroup && mateGroup.id !== group.id) {
                mateGroupIds.add(mateGroup.id);
            }
        }
    }

    return mateGroupIds;
}

export function shouldSuppressMerge(
    movedGroupId: number,
    state: GameState,
): boolean {
    const movedGroup = tryGetGroup(state, movedGroupId);
    if (!movedGroup) return false;

    if (movedGroup.pieces.size > 1) return false;

    const movedBounds = padRect(
        pileBounds(movedGroup, state),
        OVERLAP_PADDING_PX,
    );

    const mateGroupIds = getMateGroupIds(movedGroup, state);

    let mateOverlapCount = 0;
    let nonMateOverlapCount = 0;

    for (const otherGroup of state.groups) {
        if (otherGroup.id === movedGroupId) continue;

        const otherBounds = pileBounds(otherGroup, state);
        if (!rectsOverlap(movedBounds, otherBounds)) continue;

        if (mateGroupIds.has(otherGroup.id)) {
            mateOverlapCount++;
        } else {
            nonMateOverlapCount++;
        }
    }

    return nonMateOverlapCount >= PILE_OVERLAP_THRESHOLD &&
           nonMateOverlapCount > mateOverlapCount;
}
