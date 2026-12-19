import type { Piece, PieceGroup, Point } from '../model/types.js';
import { normalizeDegrees, rotatePoint } from '../model/helpers.js';
import { getGroupLocalBounds } from './group-bounds.js';

export function rotateGroup(
    group: PieceGroup,
    piecesById: ReadonlyMap<number, Readonly<Piece>>,
    deltaDegrees: number,
    pivotLocal?: Point,
): PieceGroup {
    const oldRotation = group.rotation;
    const newRotation = normalizeDegrees(oldRotation + deltaDegrees);

    let pivot = pivotLocal;
    if (!pivot) {
        const bounds = getGroupLocalBounds(group, piecesById);
        pivot = {
            x: bounds.minX + bounds.width / 2,
            y: bounds.minY + bounds.height / 2,
        };
    }

    const rotatedOld = rotatePoint(pivot, oldRotation);
    const rotatedNew = rotatePoint(pivot, newRotation);
    group.position = {
        x: group.position.x + rotatedOld.x - rotatedNew.x,
        y: group.position.y + rotatedOld.y - rotatedNew.y,
    };
    group.rotation = newRotation;

    return group;
}
