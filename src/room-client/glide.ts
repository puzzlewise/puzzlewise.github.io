import { signedAngularDelta } from '../model/helpers.js';
import type { WireTransform } from '../rooms/protocol.js';
import { MOVE_INTERVAL_MS } from './move-throttle.js';

export interface GlideDeps {
    now?: () => number;
    requestFrame?: (callback: () => void) => void;
    read(id: number): WireTransform | undefined;
    apply(id: number, x: number, y: number, rotation: number): boolean;
    render(): void;
}

export interface Glide {
    to(target: WireTransform): void;
    snap(id: number): void;
    drop(id: number): void;
    stop(): void;
}

interface Leg {
    from: WireTransform;
    target: WireTransform;
    startedAt: number;
}

export function createGlide({
    now = () => performance.now(),
    requestFrame = (callback) => { requestAnimationFrame(callback); },
    read,
    apply,
    render,
}: GlideDeps): Glide {
    const legs = new Map<number, Leg>();
    let frameRequested = false;

    function requestNext(): void {
        if (frameRequested || legs.size === 0) return;
        frameRequested = true;
        requestFrame(showFrame);
    }

    function showFrame(): void {
        frameRequested = false;
        if (legs.size === 0) return;
        const time = now();
        for (const [id, leg] of legs) {
            const progress = (time - leg.startedAt) / MOVE_INTERVAL_MS;
            const exists = apply(...transformAt(leg, progress));
            if (!exists || progress >= 1) legs.delete(id);
        }
        render();
        requestNext();
    }

    return {
        to(target) {
            const [id] = target;
            const from = read(id);
            if (!from) return;
            legs.set(id, { from, target, startedAt: now() });
            requestNext();
        },
        snap(id) {
            const leg = legs.get(id);
            if (!leg) return;
            legs.delete(id);
            apply(...leg.target);
            render();
        },
        drop(id) {
            legs.delete(id);
        },
        stop() {
            legs.clear();
        },
    };
}

function transformAt({ from, target }: Leg, progress: number): WireTransform {
    if (progress >= 1) return target;
    const [id, x, y, rotation] = from;
    const [, targetX, targetY, targetRotation] = target;

    return [
        id,
        x + (targetX - x) * progress,
        y + (targetY - y) * progress,
        rotation + signedAngularDelta(targetRotation, rotation) * progress,
    ];
}
