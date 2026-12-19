import type { GameState, Point } from '../model/types.js';
import { tryGetGroup } from '../model/helpers.js';
import { SNAP_EPSILON_DEG } from './merge-detection.js';
import { pieceCenterLocal } from './group-bounds.js';

import {
    buildProximityContext,
    clamp01,
    selectStickyWinner,
    type ProximityContext,
    type SnapTolerances,
} from './snap-proximity-context.js';

export { buildProximityContext, clamp01 };
export type { ProximityContext, SnapTolerances };

export const ROTATION_COMPLETE_AT_FRACTION = 0.2;

export interface SnapProximityRotationResult {
    deltaDeg: number;
    pivotLocal: Point;
}

export function computeSnapProximityRotation(
    state: GameState,
    ctx: ProximityContext,
): SnapProximityRotationResult | null {
    const group = tryGetGroup(state, ctx.groupId);
    if (!group) return null;

    const winner = selectStickyWinner(group, ctx);
    if (winner === null) return null;
    const chosen = winner.measurement;

    const ramp =
        (chosen.distance / ctx.tolerancePx - ROTATION_COMPLETE_AT_FRACTION) /
        (1 - ROTATION_COMPLETE_AT_FRACTION);
    const cap = ctx.rotationToleranceDeg * clamp01(ramp);
    const excess = Math.abs(chosen.rotationDelta) - cap;
    if (excess <= SNAP_EPSILON_DEG) return null;

    return {
        deltaDeg: Math.sign(chosen.rotationDelta) * excess,
        pivotLocal: pieceCenterLocal(group, winner.candidate.piece),
    };
}
