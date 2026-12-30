import type { GameState, Point } from '../model/types.js';
import { tryGetGroup } from '../model/helpers.js';
import {
    clamp01,
    selectStickyWinner,
    type ProximityContext,
} from './snap-proximity-context.js';

export const SNAP_EPSILON_PX = 1e-6;

export function computeSnapProximityTranslation(
    state: GameState,
    ctx: ProximityContext,
): Point | null {
    const group = tryGetGroup(state, ctx.groupId);
    if (!group) return null;

    const winner = selectStickyWinner(state, group, ctx);
    if (winner === null) return null;
    const { distance, rotationDelta, snapDelta } = winner.measurement;

    const cap = ctx.tolerancePx *
        clamp01(Math.abs(rotationDelta) / ctx.rotationToleranceDeg);
    const excess = distance - cap;
    if (excess <= SNAP_EPSILON_PX) return null;

    const factor = excess / distance;
    return { x: snapDelta.x * factor, y: snapDelta.y * factor };
}
