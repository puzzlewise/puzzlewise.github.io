import type { GameState, PieceGroup, Point } from '../model/types.js';
import {
    getGroup,
    moveGroup,
    normalizeDegrees,
    removeGroup,
    rotatePoint,
    signedAngularDelta,
} from '../model/helpers.js';
import {
    detectMerges,
    SNAP_EPSILON_DEG,
    type MergeCandidate,
} from './merge-detection.js';
import { pieceCenterLocal } from './group-bounds.js';
import { shouldSuppressMerge } from './pile-detection.js';
import { rotateGroup } from './rotate-group.js';
import type { GroupMerge } from './table-edit.js';

const MAX_CASCADE_DEPTH = 50;

export interface MergeResult {
    group: PieceGroup;
    merges: GroupMerge[];
}

export function mergeGroups(
    state: GameState,
    candidate: Pick<
        MergeCandidate,
        'movedGroup' | 'targetGroup' | 'movedPiece' | 'snapDelta'
    >,
): PieceGroup {
    const { movedGroup, targetGroup, movedPiece, snapDelta } = candidate;
    const rotDelta = signedAngularDelta(targetGroup.rotation, movedGroup.rotation);
    if (Math.abs(rotDelta) > SNAP_EPSILON_DEG) {
        rotateGroup(
            movedGroup, state.piecesById, rotDelta,
            pieceCenterLocal(movedGroup, movedPiece),
        );
    }

    moveGroup(movedGroup, snapDelta);

    const rawDiff: Point = {
        x: movedGroup.position.x - targetGroup.position.x,
        y: movedGroup.position.y - targetGroup.position.y,
    };
    const inverseDeg = normalizeDegrees(-targetGroup.rotation);
    const localDelta = rotatePoint(rawDiff, inverseDeg);

    for (const [pieceId, offset] of movedGroup.pieces) {
        targetGroup.pieces.set(pieceId, {
            x: offset.x + localDelta.x,
            y: offset.y + localDelta.y,
        });
        state.pieceToGroup.set(pieceId, targetGroup);
    }

    return targetGroup;
}

export function selectBestCandidate(candidates: MergeCandidate[]): MergeCandidate {
    if (candidates.length === 0) {
        throw new Error('No candidates to select from');
    }

    let best = candidates[0];
    let bestDist = Math.abs(best.snapDelta.x) + Math.abs(best.snapDelta.y);

    for (let i = 1; i < candidates.length; i++) {
        const dist =
            Math.abs(candidates[i].snapDelta.x) +
            Math.abs(candidates[i].snapDelta.y);

        if (dist < bestDist) {
            best = candidates[i];
            bestDist = dist;
        }
    }

    return best;
}

export function processDrop(
    movedGroupId: number,
    state: GameState,
    tolerancePx: number,
    rotationToleranceDeg: number,
    canMerge: (groupId: number) => boolean = () => true,
): MergeResult | null {
    if (!canMerge(movedGroupId) || shouldSuppressMerge(movedGroupId, state)) {
        return null;
    }

    let currentGroupId = movedGroupId;
    const merges: GroupMerge[] = [];

    for (let depth = 0; depth < MAX_CASCADE_DEPTH; depth++) {
        const candidates = detectMerges(currentGroupId, state, tolerancePx, rotationToleranceDeg)
            .filter(({ targetGroup }) => canMerge(targetGroup.id));

        if (candidates.length === 0) {
            break;
        }

        const best = selectBestCandidate(candidates);

        mergeGroups(state, best);
        removeGroup(state, best.movedGroup.id);
        merges.push({ from: best.movedGroup.id, into: best.targetGroup.id });

        currentGroupId = best.targetGroup.id;
    }

    if (merges.length === 0) {
        return null;
    }

    return {
        group: getGroup(state, currentGroupId),
        merges,
    };
}
