import { createBooleanPreference } from './preference-store.js';

export const SNAP_HAPTIC_KEY = 'puzzle-snap-haptic';

/** Short enough to read as a click rather than a buzz (#712). */
export const SNAP_HAPTIC_MS = 5;

const store = createBooleanPreference({
    key: SNAP_HAPTIC_KEY,
    defaultValue: true,
});

export const loadSnapHapticPreference = store.load;

export const saveSnapHapticPreference = store.save;

/** Desktop Chromium exposes a no-op `navigator.vibrate`, hence the pointer check. */
export function isSnapHapticSupported(): boolean {
    return typeof navigator !== 'undefined'
        && typeof navigator.vibrate === 'function'
        && typeof matchMedia === 'function'
        && matchMedia('(pointer: coarse)').matches;
}

export function playSnapHaptic(): void {
    if (isSnapHapticSupported() && loadSnapHapticPreference()) {
        navigator.vibrate(SNAP_HAPTIC_MS);
    }
}
