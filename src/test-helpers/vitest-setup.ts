import { beforeEach, expect } from 'vitest';
import { startHangWatchdog, type HangWatchdog } from './hang-watchdog.js';

const registry = globalThis as { __puzzleHangWatchdog?: HangWatchdog };
const watchdog = (registry.__puzzleHangWatchdog ??= startHangWatchdog({ maxBlockedMs: 180_000 }));

beforeEach(() => {
    const { testPath, currentTestName } = expect.getState();
    watchdog.beat(`${testPath} > ${currentTestName}`);
});
