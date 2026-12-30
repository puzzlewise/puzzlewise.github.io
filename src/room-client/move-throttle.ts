import type { Timers } from './connection.js';

export const MOVE_INTERVAL_MS = 125;

export interface MoveThrottle {
    add(groupIds: readonly number[]): void;
    flushExcept(groupIds: readonly number[]): void;
    drop(groupIds: readonly number[]): void;
    stop(): void;
}

export function createMoveThrottle(send: (groupIds: readonly number[]) => void, timers: Timers): MoveThrottle {
    const waiting = new Set<number>();
    let timer: unknown = null;

    function sendWaiting(): void {
        if (waiting.size === 0) return;
        const groupIds = [...waiting];
        waiting.clear();
        send(groupIds);
    }

    function drop(groupIds: readonly number[]): void {
        for (const id of groupIds) waiting.delete(id);
    }

    function sendAndPause(): void {
        timer = timers.set(() => {
            timer = null;
            if (waiting.size > 0) sendAndPause();
        }, MOVE_INTERVAL_MS);
        sendWaiting();
    }

    return {
        add(groupIds) {
            for (const id of groupIds) waiting.add(id);
            if (timer === null && waiting.size > 0) sendAndPause();
        },
        flushExcept(groupIds) {
            drop(groupIds);
            sendWaiting();
        },
        drop,
        stop() {
            waiting.clear();
            if (timer !== null) timers.clear(timer);
            timer = null;
        },
    };
}
