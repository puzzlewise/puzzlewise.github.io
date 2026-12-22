import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';

vi.mock('workbox-precaching', () => ({
    addPlugins: vi.fn(),
    precacheAndRoute: vi.fn(),
    cleanupOutdatedCaches: vi.fn(),
    createHandlerBoundToURL: vi.fn(() => vi.fn()),
}));
vi.mock('workbox-routing', () => ({
    NavigationRoute: vi.fn(function NavigationRoute() {}),
    registerRoute: vi.fn(),
}));

const takeovers = { skipWaiting: 0, claim: 0 };
const worker = Object.assign(new EventTarget(), {
    __WB_MANIFEST: [],
    caches: {},
    clients: { claim: async () => { takeovers.claim += 1; }, matchAll: async () => [] },
    skipWaiting: async () => { takeovers.skipWaiting += 1; },
});

function dispatch(type: string, data?: unknown): void {
    const event = Object.assign(new Event(type), { data, waitUntil: () => {} });
    worker.dispatchEvent(event);
    const handler = (worker as unknown as Record<string, unknown>)[`on${type}`];
    if (typeof handler === 'function') handler(event);
}

describe('service worker activation (registerType prompt)', () => {
    beforeAll(async () => {
        vi.stubGlobal('self', worker);
        const [load] = Object.values(import.meta.glob('./sw.ts'));
        await load();
    });

    beforeEach(() => {
        takeovers.skipWaiting = 0;
        takeovers.claim = 0;
    });

    afterAll(() => {
        vi.unstubAllGlobals();
    });

    it('never takes over on its own, so a waiting update cannot reload a puzzle in progress', async () => {
        dispatch('install');
        dispatch('activate');
        dispatch('message', null);
        dispatch('message', { type: 'other' });
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(takeovers).toEqual({ skipWaiting: 0, claim: 0 });
    });

    it('skips waiting once the page asks for it with SKIP_WAITING', () => {
        dispatch('message', { type: 'SKIP_WAITING' });

        expect(takeovers.skipWaiting).toBe(1);
    });

    it('is registered with registerType prompt, so the page does not apply updates unasked', () => {
        expect(readFileSync('vite.config.ts', 'utf8')).toMatch(/registerType:\s*'prompt'/);
    });
});
