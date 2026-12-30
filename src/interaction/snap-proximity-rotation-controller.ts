import type { GameState } from '../model/types.js';
import { tryGetGroup } from '../model/helpers.js';
import { rotateGroup } from '../game/rotate-group.js';
import { buildProximityContext } from '../game/snap-proximity-context.js';
import type { ProximityContext, SnapTolerances } from '../game/snap-proximity-context.js';
import { computeSnapProximityRotation } from '../game/snap-proximity-rotation.js';

export interface SnapProximityRotationOptions {
    getState: () => GameState;
    getTolerances: () => SnapTolerances;
    scheduleFrame?: (cb: () => void) => void;
    canSnapTo?: (groupId: number) => boolean;
}

export class SnapProximityRotationController {
    private ctx: ProximityContext | null = null;
    private gated = false;
    private readonly getState: () => GameState;
    private readonly getTolerances: SnapProximityRotationOptions['getTolerances'];
    private readonly scheduleFrame: (cb: () => void) => void;
    private readonly canSnapTo: SnapProximityRotationOptions['canSnapTo'];

    constructor(options: SnapProximityRotationOptions) {
        this.getState = options.getState;
        this.getTolerances = options.getTolerances;
        this.canSnapTo = options.canSnapTo;
        this.scheduleFrame = options.scheduleFrame
            ?? ((cb) => { requestAnimationFrame(() => cb()); });
    }

    start(groupId: number): void {
        this.ctx = buildProximityContext(
            this.getState(), groupId, this.getTolerances(), undefined, this.canSnapTo,
        );
        this.gated = false;
    }

    onGroupMoved(): void {
        if (!this.ctx || this.gated) return;
        this.gated = true;
        this.scheduleFrame(() => { this.gated = false; });

        const state = this.getState();
        const result = computeSnapProximityRotation(state, this.ctx);
        if (result === null) return;

        const group = tryGetGroup(state, this.ctx.groupId);
        if (group) {
            rotateGroup(group, state.piecesById, result.deltaDeg, result.pivotLocal);
        }
    }

    stop(): void {
        this.ctx = null;
    }
}
