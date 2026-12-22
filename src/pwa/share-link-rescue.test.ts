import { describe, it, expect, vi } from 'vitest';
import {
    wasRescueAttempted,
    recordRescueAttempt,
    clearRescueAttempt,
    attemptShareLinkRescue,
    type ShareLinkRescueDeps,
    type RescueRegistration,
} from './share-link-rescue.js';

function fakeStorage(): Storage {
    const map = new Map<string, string>();
    return {
        get length() { return map.size; },
        clear: () => map.clear(),
        getItem: (k: string) => map.get(k) ?? null,
        key: (i: number) => [...map.keys()][i] ?? null,
        removeItem: (k: string) => { map.delete(k); },
        setItem: (k: string, v: string) => { map.set(k, v); },
    };
}

function throwingStorage(): Storage {
    const base = fakeStorage();
    return {
        get length() { return base.length; },
        clear: () => base.clear(),
        key: (i: number) => base.key(i),
        removeItem: (k: string) => { base.removeItem(k); },
        setItem: () => { throw new Error('quota'); },
        getItem: () => { throw new Error('quota'); },
    };
}

describe('share-link rescue guard', () => {
    it('reports no attempt for a link never recorded', () => {
        expect(wasRescueAttempted('abc', fakeStorage())).toBe(false);
    });

    it('reports an attempt only for the exact recorded link', () => {
        const storage = fakeStorage();
        expect(recordRescueAttempt('abc', storage)).toBe(true);
        expect(wasRescueAttempted('abc', storage)).toBe(true);
        expect(wasRescueAttempted('other', storage)).toBe(false);
    });

    it('recording a new link replaces the previous guard entry', () => {
        const storage = fakeStorage();
        recordRescueAttempt('abc', storage);
        recordRescueAttempt('other', storage);
        expect(wasRescueAttempted('abc', storage)).toBe(false);
        expect(wasRescueAttempted('other', storage)).toBe(true);
    });

    it('clearRescueAttempt removes the guard entry', () => {
        const storage = fakeStorage();
        recordRescueAttempt('abc', storage);
        clearRescueAttempt(storage);
        expect(wasRescueAttempted('abc', storage)).toBe(false);
    });

    it('returns false from recordRescueAttempt when storage throws (loop-proofing)', () => {
        expect(recordRescueAttempt('abc', throwingStorage())).toBe(false);
    });

    it('returns false when the write silently drops, since an unpersisted guard reload-loops forever', () => {
        const storage = fakeStorage();
        storage.setItem('share-link-rescue-attempt', 'older');
        storage.setItem = () => {};

        expect(recordRescueAttempt('abc', storage)).toBe(false);
    });

    it('treats a throwing storage as "not attempted" without throwing', () => {
        expect(wasRescueAttempted('abc', throwingStorage())).toBe(false);
        expect(() => clearRescueAttempt(throwingStorage())).not.toThrow();
    });

    it('keeps the guard in sessionStorage so a stale one cannot outlive the tab', () => {
        const session = fakeStorage();
        const local = fakeStorage();
        vi.stubGlobal('sessionStorage', session);
        vi.stubGlobal('localStorage', local);
        try {
            expect(recordRescueAttempt('abc')).toBe(true);
            expect(session.length).toBe(1);
            expect(local.length).toBe(0);
            expect(wasRescueAttempted('abc')).toBe(true);
            clearRescueAttempt();
            expect(session.length).toBe(0);
        } finally {
            vi.unstubAllGlobals();
        }
    });
});

function makeDeps(overrides: Partial<ShareLinkRescueDeps> = {}) {
    const applyUpdate = vi.fn();
    let readyHandler: (() => void) | null = null;
    let fireDeadline: (() => void) | null = null;
    const deps: ShareLinkRescueDeps = {
        getRegistration: () => new Promise<RescueRegistration | null>(() => {}),
        isUpdateReady: () => false,
        onUpdateReady: (handler) => {
            readyHandler = handler;
            return () => { readyHandler = null; };
        },
        applyUpdate,
        schedule: (handler) => {
            fireDeadline = handler;
            return () => { fireDeadline = null; };
        },
        ...overrides,
    };
    return {
        deps,
        applyUpdate,
        fireReady: () => readyHandler?.(),
        fireDeadline: () => fireDeadline?.(),
        isReadySubscribed: () => readyHandler !== null,
        isDeadlineScheduled: () => fireDeadline !== null,
    };
}

function registration(overrides: Partial<RescueRegistration> = {}): RescueRegistration {
    return { update: () => Promise.resolve(), installing: null, waiting: null, ...overrides };
}

describe('attemptShareLinkRescue', () => {
    it('applies immediately when an update is already waiting', async () => {
        const h = makeDeps({ isUpdateReady: () => true });
        await expect(attemptShareLinkRescue(h.deps)).resolves.toBe('updated');
        expect(h.applyUpdate).toHaveBeenCalledTimes(1);
    });

    it('resolves no-update when the check completes with no new worker', async () => {
        const h = makeDeps({ getRegistration: () => Promise.resolve(registration()) });
        await expect(attemptShareLinkRescue(h.deps)).resolves.toBe('no-update');
        expect(h.applyUpdate).not.toHaveBeenCalled();
    });

    it('applies when the update check finds a new worker that becomes ready', async () => {
        const h = makeDeps({
            getRegistration: () => Promise.resolve(registration({ installing: {} })),
        });
        const outcome = attemptShareLinkRescue(h.deps);
        await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
        h.fireReady();
        await expect(outcome).resolves.toBe('updated');
        expect(h.applyUpdate).toHaveBeenCalledTimes(1);
    });

    it('resolves unavailable when there is no registration', async () => {
        const h = makeDeps({ getRegistration: () => Promise.resolve(null) });
        await expect(attemptShareLinkRescue(h.deps)).resolves.toBe('unavailable');
        expect(h.applyUpdate).not.toHaveBeenCalled();
    });

    it('resolves unavailable when getRegistration rejects', async () => {
        const h = makeDeps({ getRegistration: () => Promise.reject(new Error('boom')) });
        await expect(attemptShareLinkRescue(h.deps)).resolves.toBe('unavailable');
        expect(h.applyUpdate).not.toHaveBeenCalled();
    });

    it('resolves unavailable when the update check rejects (offline)', async () => {
        const h = makeDeps({
            getRegistration: () =>
                Promise.resolve(registration({ update: () => Promise.reject(new Error('offline')) })),
        });
        await expect(attemptShareLinkRescue(h.deps)).resolves.toBe('unavailable');
    });

    it('reports a warn breadcrumb (with the error) on the getRegistration reject path', async () => {
        const warn = vi.fn();
        const err = new Error('boom');
        const h = makeDeps({ getRegistration: () => Promise.reject(err), warn });
        await expect(attemptShareLinkRescue(h.deps)).resolves.toBe('unavailable');
        expect(warn).toHaveBeenCalledWith(expect.any(String), err);
    });

    it('reports a warn breadcrumb (with the error) on the update() reject path', async () => {
        const warn = vi.fn();
        const err = new Error('offline');
        const h = makeDeps({
            getRegistration: () =>
                Promise.resolve(registration({ update: () => Promise.reject(err) })),
            warn,
        });
        await expect(attemptShareLinkRescue(h.deps)).resolves.toBe('unavailable');
        expect(warn).toHaveBeenCalledWith(expect.any(String), err);
    });

    it('resolves unavailable when the deadline fires first', async () => {
        const h = makeDeps();
        const outcome = attemptShareLinkRescue(h.deps);
        h.fireDeadline();
        await expect(outcome).resolves.toBe('unavailable');
        expect(h.applyUpdate).not.toHaveBeenCalled();
    });

    it('settles once: a late update-ready after the deadline does not apply', async () => {
        const h = makeDeps({
            getRegistration: () => Promise.resolve(registration({ installing: {} })),
        });
        const outcome = attemptShareLinkRescue(h.deps);
        await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
        h.fireDeadline();
        h.fireReady();
        await expect(outcome).resolves.toBe('unavailable');
        expect(h.applyUpdate).not.toHaveBeenCalled();
    });

    it('resolves unavailable at the default deadline when no registration ever arrives', async () => {
        vi.useFakeTimers();
        try {
            const h = makeDeps({ schedule: undefined });
            const settled = vi.fn();
            void attemptShareLinkRescue(h.deps).then(settled);

            await vi.advanceTimersByTimeAsync(7999);
            expect(settled).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(1);
            expect(settled).toHaveBeenCalledWith('unavailable');
        } finally {
            vi.useRealTimers();
        }
    });

    it('cancels the deadline and unsubscribes after settling', async () => {
        const h = makeDeps({ getRegistration: () => Promise.resolve(registration()) });
        await attemptShareLinkRescue(h.deps);
        expect(h.isDeadlineScheduled()).toBe(false);
        expect(h.isReadySubscribed()).toBe(false);
    });
});
