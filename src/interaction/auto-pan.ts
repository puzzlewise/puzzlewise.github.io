import type { Point } from '../model/types.js';
import { ownFrame, type RequestFrame } from './frame-coalescer.js';

export const EDGE_ZONE_PX = 50;

export const MAX_PAN_SPEED_PX_PER_SEC = 600;

export function computeAutoPanVelocity(
    pointer: Point,
    viewportWidth: number,
    viewportHeight: number,
    edgeZone: number = EDGE_ZONE_PX,
    maxSpeed: number = MAX_PAN_SPEED_PX_PER_SEC,
): Point {
    let vx = 0;
    let vy = 0;

    if (pointer.x < edgeZone) {
        const depth = 1 - pointer.x / edgeZone;
        vx = -maxSpeed * depth;
    }
    else if (pointer.x > viewportWidth - edgeZone) {
        const depth = 1 - (viewportWidth - pointer.x) / edgeZone;
        vx = maxSpeed * depth;
    }

    if (pointer.y < edgeZone) {
        const depth = 1 - pointer.y / edgeZone;
        vy = -maxSpeed * depth;
    }
    else if (pointer.y > viewportHeight - edgeZone) {
        const depth = 1 - (viewportHeight - pointer.y) / edgeZone;
        vy = maxSpeed * depth;
    }

    return { x: vx, y: vy };
}

export interface AutoPanCallbacks {
    panViewport(screenDelta: Point): void;
    moveGroup(groupId: number, worldDelta: Point): void;
    screenDeltaToWorld(delta: Point): Point;
    requestRender(): void;
    getViewportSize(): { width: number; height: number };
}

export class AutoPanController {
    private callbacks: AutoPanCallbacks;
    private requestFrame: RequestFrame;
    private cancelFrame: (() => void) | null = null;
    private lastTimestamp: number | null = null;
    private currentPointer: Point | null = null;
    private activeGroupId: number | null = null;

    constructor(callbacks: AutoPanCallbacks, requestFrame: RequestFrame = ownFrame) {
        this.callbacks = callbacks;
        this.requestFrame = requestFrame;
    }

    start(groupId: number): void {
        this.activeGroupId = groupId;
        this.lastTimestamp = null;
    }

    updatePointer(pointer: Point): void {
        this.currentPointer = pointer;

        if (this.cancelFrame === null && this.activeGroupId !== null) {
            this.lastTimestamp = null;
            this.cancelFrame = this.requestFrame(this.tick);
        }
    }

    stop(): void {
        this.activeGroupId = null;
        this.currentPointer = null;
        this.lastTimestamp = null;

        this.cancelFrame?.();
        this.cancelFrame = null;
    }

    isActive(): boolean {
        return this.activeGroupId !== null;
    }

    private tick = (timestamp: number): void => {
        this.cancelFrame = null;

        if (this.activeGroupId === null || this.currentPointer === null) {
            return;
        }

        const vp = this.callbacks.getViewportSize();
        const velocity = computeAutoPanVelocity(
            this.currentPointer,
            vp.width,
            vp.height,
        );

        if (velocity.x === 0 && velocity.y === 0) {
            this.lastTimestamp = null;
            return;
        }

        const dt = this.lastTimestamp !== null
            ? Math.min((timestamp - this.lastTimestamp) / 1000, 0.1)
            : 0;

        if (dt > 0) {
            const screenDelta: Point = {
                x: -velocity.x * dt,
                y: -velocity.y * dt,
            };

            this.callbacks.panViewport(screenDelta);

            const worldDelta = this.callbacks.screenDeltaToWorld({
                x: -screenDelta.x,
                y: -screenDelta.y,
            });
            this.callbacks.moveGroup(this.activeGroupId, worldDelta);

            this.callbacks.requestRender();
        }

        this.lastTimestamp = timestamp;
        this.cancelFrame = this.requestFrame(this.tick);
    };
}
