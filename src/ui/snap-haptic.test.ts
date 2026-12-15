/**
 * @vitest-environment jsdom
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
    SNAP_HAPTIC_KEY,
    SNAP_HAPTIC_MS,
    isSnapHapticSupported,
    loadSnapHapticPreference,
    playSnapHaptic,
    saveSnapHapticPreference,
} from './snap-haptic.js';

describe('snap-haptic', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    function stubPointer(coarse: boolean): void {
        vi.stubGlobal('matchMedia', (query: string) => ({
            matches: coarse && query === '(pointer: coarse)',
        }));
    }

    function stubVibrate(): ReturnType<typeof vi.fn> {
        const vibrate = vi.fn(() => true);
        vi.stubGlobal('navigator', { vibrate });
        stubPointer(true);
        return vibrate;
    }

    it('defaults to enabled when nothing is saved', () => {
        expect(loadSnapHapticPreference()).toBe(true);
    });

    it('saves and loads round-trip', () => {
        saveSnapHapticPreference(false);
        expect(localStorage.getItem(SNAP_HAPTIC_KEY)).toBe('false');
        expect(loadSnapHapticPreference()).toBe(false);
    });

    it('is unsupported without navigator.vibrate', () => {
        vi.stubGlobal('navigator', {});
        stubPointer(true);
        expect(isSnapHapticSupported()).toBe(false);
    });

    it('is unsupported with a fine primary pointer', () => {
        const vibrate = stubVibrate();
        stubPointer(false);

        expect(isSnapHapticSupported()).toBe(false);
        playSnapHaptic();
        expect(vibrate).not.toHaveBeenCalled();
    });

    it('vibrates once when enabled', () => {
        const vibrate = stubVibrate();

        playSnapHaptic();

        expect(vibrate).toHaveBeenCalledExactlyOnceWith(SNAP_HAPTIC_MS);
    });

    it('does not vibrate when disabled', () => {
        const vibrate = stubVibrate();
        saveSnapHapticPreference(false);

        playSnapHaptic();

        expect(vibrate).not.toHaveBeenCalled();
    });

    it('does nothing when enabled but unsupported', () => {
        vi.stubGlobal('navigator', {});

        expect(() => playSnapHaptic()).not.toThrow();
    });
});
