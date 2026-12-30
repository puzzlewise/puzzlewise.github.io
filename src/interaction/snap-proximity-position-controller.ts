import type { GameState } from '../model/types.js';
import { moveGroup, tryGetGroup } from '../model/helpers.js';
import {
    buildProximityContext,
    type ProximityContext,
    type SnapTolerances,
} from '../game/snap-proximity-context.js';
import { computeSnapProximityTranslation } from '../game/snap-proximity-position.js';

export interface SnapProximityPositionOptions {
    getState: () => GameState | undefined;
    getTolerances: (state: GameState) => SnapTolerances;
    scheduleFrame?: (cb: () => void) => void;
    canSnapTo?: (groupId: number) => boolean;
}

export class SnapProximityPositionController {
    private ctx: ProximityContext | null = null;
    private gated = false;
    private readonly getState: SnapProximityPositionOptions['getState'];
    private readonly getTolerances: SnapProximityPositionOptions['getTolerances'];
    private readonly scheduleFrame: (cb: () => void) => void;
    private readonly canSnapTo: SnapProximityPositionOptions['canSnapTo'];

    constructor(options: SnapProximityPositionOptions) {
        this.getState = options.getState;
        this.getTolerances = options.getTolerances;
        this.canSnapTo = options.canSnapTo;
        this.scheduleFrame = options.scheduleFrame
            ?? ((cb) => { requestAnimationFrame(() => cb()); });
    }

    start(groupId: number, anchorPieceId?: number): void {
        const state = this.getState();
        this.ctx = state
            ? buildProximityContext(state, groupId, this.getTolerances(state), anchorPieceId, this.canSnapTo)
            : null;
        this.gated = false;
    }

    onGroupRotated(): void {
        const state = this.getState();
        if (!state || !this.ctx || this.gated) return;
        this.gated = true;
        this.scheduleFrame(() => { this.gated = false; });

        const delta = computeSnapProximityTranslation(state, this.ctx);
        if (delta === null) return;

        const group = tryGetGroup(state, this.ctx.groupId);
        if (group) moveGroup(group, delta);
    }

    stop(): void {
        this.ctx = null;
    }
}
