/**
 * @vitest-environment jsdom
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { initAnalytics, track, whenAnalyticsReady } from './umami.js';

describe('initAnalytics', () => {
    beforeEach(() => {
        document.head.replaceChildren();
        localStorage.clear();
        history.replaceState(null, '', '/');
        vi.unstubAllEnvs();
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
    });

    it('does nothing when VITE_UMAMI_WEBSITE_ID is unset', () => {
        vi.stubEnv('VITE_UMAMI_WEBSITE_ID', '');

        initAnalytics();

        expect(document.head.querySelectorAll('script').length).toBe(0);
    });

    it('injects the Umami script with website id and default URL when env var is set', () => {
        vi.stubEnv('VITE_UMAMI_WEBSITE_ID', 'abc-123');
        vi.stubEnv('VITE_UMAMI_SCRIPT_URL', '');

        initAnalytics();

        const scripts = document.head.querySelectorAll('script');
        expect(scripts.length).toBe(1);
        expect(scripts[0].src).toBe('https://cloud.umami.is/script.js');
        expect(scripts[0].dataset.websiteId).toBe('abc-123');
        expect(scripts[0].defer).toBe(true);
    });

    it('opts into Umami Web Vitals collection via data-performance', () => {
        vi.stubEnv('VITE_UMAMI_WEBSITE_ID', 'abc-123');

        initAnalytics();

        const script = document.head.querySelector('script')!;
        expect(script.dataset.performance).toBe('true');
    });

    it('omits data-distinct-id when no device id is set', () => {
        vi.stubEnv('VITE_UMAMI_WEBSITE_ID', 'abc-123');

        initAnalytics();

        const script = document.head.querySelector('script')!;
        expect(script.hasAttribute('data-distinct-id')).toBe(false);
    });

    it('sets data-distinct-id on the injected script from ?userid=', () => {
        vi.stubEnv('VITE_UMAMI_WEBSITE_ID', 'abc-123');
        history.replaceState(null, '', '/puzzle/?userid=adrian-ipad');

        initAnalytics();

        const script = document.head.querySelector('script')!;
        expect(script.getAttribute('data-distinct-id')).toBe('adrian-ipad');
        expect(window.location.search).toBe('');
    });

    it('persists and strips ?userid= even when analytics is not configured', () => {
        vi.stubEnv('VITE_UMAMI_WEBSITE_ID', '');
        history.replaceState(null, '', '/puzzle/?userid=adrian');

        initAnalytics();

        expect(localStorage.getItem('puzzle-analytics-userid')).toBe('adrian');
        expect(window.location.search).toBe('');
    });

    it('honours VITE_UMAMI_SCRIPT_URL override when provided', () => {
        vi.stubEnv('VITE_UMAMI_WEBSITE_ID', 'abc-123');
        vi.stubEnv('VITE_UMAMI_SCRIPT_URL', 'https://my-proxy.example/script.js');

        initAnalytics();

        const script = document.head.querySelector('script')!;
        expect(script.src).toBe('https://my-proxy.example/script.js');
    });
});

describe('track', () => {
    beforeEach(() => {
        delete (window as unknown as { umami?: unknown }).umami;
    });

    it('calls window.umami.track with name and data when umami is defined', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = {
            track: umamiTrack,
        };

        track('new-game-started', {
            source: 'fresh',
            cutStyle: 'classic',
            rotationMode: 'none',
            orientation: 'landscape',
            cols: 8,
            rows: 6,
            pieceCount: 48,
            imageSource: 'unsplash',
            generationMode: 'worker',
            generationMs: 120,
        });

        expect(umamiTrack).toHaveBeenCalledOnce();
        expect(umamiTrack).toHaveBeenCalledWith('new-game-started', {
            source: 'fresh',
            cutStyle: 'classic',
            rotationMode: 'none',
            orientation: 'landscape',
            cols: 8,
            rows: 6,
            pieceCount: 48,
            imageSource: 'unsplash',
            generationMode: 'worker',
            generationMs: 120,
        });
    });

    it('forwards a Wavy traceSetVersion on new-game-started', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = {
            track: umamiTrack,
        };

        track('new-game-started', {
            source: 'fresh',
            cutStyle: 'wavy',
            traceSetVersion: 1,
            rotationMode: 'none',
            orientation: 'landscape',
            cols: 8,
            rows: 6,
            pieceCount: 48,
            generationMode: 'worker',
            generationMs: 120,
        });

        expect(umamiTrack).toHaveBeenCalledWith('new-game-started', {
            source: 'fresh',
            cutStyle: 'wavy',
            traceSetVersion: 1,
            rotationMode: 'none',
            orientation: 'landscape',
            cols: 8,
            rows: 6,
            pieceCount: 48,
            generationMode: 'worker',
            generationMs: 120,
        });
    });

    it('is silent when window.umami is undefined', () => {
        expect(() => {
            track('puzzle-shared', {
                source: 'completion-overlay',
                includesProgress: false,
            });
        }).not.toThrow();
    });

    it('forwards traced-chunk-preload-started with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = {
            track: umamiTrack,
        };

        track('traced-chunk-preload-started', { attempt: 1 });

        expect(umamiTrack).toHaveBeenCalledWith('traced-chunk-preload-started', { attempt: 1 });
    });

    it('forwards traced-chunk-loaded with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = {
            track: umamiTrack,
        };

        track('traced-chunk-loaded', { durationMs: 42, cacheState: 'warm', attempt: 1 });

        expect(umamiTrack).toHaveBeenCalledWith('traced-chunk-loaded', {
            durationMs: 42,
            cacheState: 'warm',
            attempt: 1,
        });
    });

    it('forwards traced-chunk-load-failed with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = {
            track: umamiTrack,
        };

        track('traced-chunk-load-failed', { reason: 'offline', kind: 'network', attempt: 2 });

        expect(umamiTrack).toHaveBeenCalledWith('traced-chunk-load-failed', {
            reason: 'offline',
            kind: 'network',
            attempt: 2,
        });
    });

    it('forwards unhandled-error with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = {
            track: umamiTrack,
        };

        track('unhandled-error', { source: 'rejection', name: 'Error', reason: 'boom' });

        expect(umamiTrack).toHaveBeenCalledWith('unhandled-error', {
            source: 'rejection',
            name: 'Error',
            reason: 'boom',
        });
    });

    it('forwards shared-load-failed with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };

        track('shared-load-failed', { reason: 'topology unsupported', source: 'shared' });

        expect(umamiTrack).toHaveBeenCalledWith('shared-load-failed', {
            reason: 'topology unsupported',
            source: 'shared',
        });
    });

    it('forwards share-link-rescue-attempted with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };

        track('share-link-rescue-attempted', { outcome: 'no-update' });

        expect(umamiTrack).toHaveBeenCalledWith('share-link-rescue-attempted', { outcome: 'no-update' });
    });

    it('forwards move events with their typed payloads', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };

        track('move-dialog-shown', { trigger: 'banner', variant: 'handoff' });
        track('move-started', { trigger: 'new-game' });
        track('move-result', { outcome: 'failed', reason: 'unloadable-save' });

        expect(umamiTrack).toHaveBeenCalledWith('move-dialog-shown', { trigger: 'banner', variant: 'handoff' });
        expect(umamiTrack).toHaveBeenCalledWith('move-started', { trigger: 'new-game' });
        expect(umamiTrack).toHaveBeenCalledWith('move-result', { outcome: 'failed', reason: 'unloadable-save' });
    });

    it('forwards share-link-rescue-result with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };

        track('share-link-rescue-result', { decoded: true });

        expect(umamiTrack).toHaveBeenCalledWith('share-link-rescue-result', { decoded: true });
    });

    it('forwards image-fetch-failed with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };

        track('image-fetch-failed', {
            alternativeProxy: false,
            reason: 'network down',
            orientation: 'portrait',
            imageCategory: 'nature',
        });

        expect(umamiTrack).toHaveBeenCalledWith('image-fetch-failed', {
            alternativeProxy: false,
            reason: 'network down',
            orientation: 'portrait',
            imageCategory: 'nature',
        });
    });

    it('forwards image-fetch-http-error with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };

        track('image-fetch-http-error', {
            alternativeProxy: false,
            status: 403,
            source: 'batch',
            sourceKind: 'topic',
            topic: 'nature',
        });

        expect(umamiTrack).toHaveBeenCalledWith('image-fetch-http-error', {
            alternativeProxy: false,
            status: 403,
            source: 'batch',
            sourceKind: 'topic',
            topic: 'nature',
        });
    });

    it('forwards image-pool-fallback with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };

        track('image-pool-fallback', {
            alternativeProxy: false,
            imageCategory: 'nature',
            orientation: 'landscape',
            vibrant: true,
            hit: true,
            cause: 'http-error',
        });

        expect(umamiTrack).toHaveBeenCalledWith('image-pool-fallback', {
            alternativeProxy: false,
            imageCategory: 'nature',
            orientation: 'landscape',
            vibrant: true,
            hit: true,
            cause: 'http-error',
        });
    });

    it('forwards new-game-dialog-opened with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };
        const data = { hasPuzzle: true, puzzleCompleted: false, imageCategory: 'face', vibrant: false, picker: true, offlineDownload: true } as const;

        track('new-game-dialog-opened', data);

        expect(umamiTrack).toHaveBeenCalledWith('new-game-dialog-opened', data);
    });

    it('forwards image-candidates-loaded with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };
        const data = { trigger: 'open', outcome: 'shown', cause: 'none', source: 'unsplash', count: 4, ms: 300, imageCategory: 'face', vibrant: false, custom: false, alternativeProxy: false, orientation: 'portrait', imagePage: 12, imagePagesKnown: 166, sourceKind: 'topic', topic: 'film', photoIds: 'a,b,c,d' } as const;

        track('image-candidates-loaded', data);

        expect(umamiTrack).toHaveBeenCalledWith('image-candidates-loaded', data);
    });

    it('forwards image-option-changed with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };
        const data = { setting: 'vibrant', from: 'false', to: 'true' } as const;

        track('image-option-changed', data);

        expect(umamiTrack).toHaveBeenCalledWith('image-option-changed', data);
    });

    it('forwards image-thumbnail-failed with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };
        const data = { slot: 1, photoId: 'b', imageCategory: 'face', alternativeProxy: false } as const;

        track('image-thumbnail-failed', data);

        expect(umamiTrack).toHaveBeenCalledWith('image-thumbnail-failed', data);
    });

    it('forwards new-game-dialog-closed with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };
        const data = { outcome: 'cancel', openMs: 900, firstThumbnailsMs: -1, firstThumbnailLoadedMs: -1, pickedSlot: -1, refreshes: 0, optionChanges: 0, batches: 1, thumbnailsOffered: 0, thumbnailsLoaded: 0, thumbnailsFailed: 0, offlineDownloadUsed: false, imageCategory: 'face', vibrant: false } as const;

        track('new-game-dialog-closed', data);

        expect(umamiTrack).toHaveBeenCalledWith('new-game-dialog-closed', data);
    });

    it('forwards photo-credit-opened with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };
        const data = { where: 'puzzle', link: 'photo', photoId: 'abc123' } as const;

        track('photo-credit-opened', data);

        expect(umamiTrack).toHaveBeenCalledWith('photo-credit-opened', data);
    });

    it('forwards puzzle-image-loaded with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };
        const data = { outcome: 'loaded', ms: 420, trigger: 'resume', imageSource: 'unsplash', imagePhotoId: 'abc123' } as const;

        track('puzzle-image-loaded', data);

        expect(umamiTrack).toHaveBeenCalledWith('puzzle-image-loaded', data);
    });

    it('forwards image-page-counts-unsaved with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };

        track('image-page-counts-unsaved', { errorName: 'QuotaExceededError' });

        expect(umamiTrack).toHaveBeenCalledWith('image-page-counts-unsaved', { errorName: 'QuotaExceededError' });
    });

    it('forwards image-page-empty with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };
        const data = {
            caller: 'surprise',
            imageCategory: 'nature',
            vibrant: false,
            custom: false,
            orientation: 'portrait',
            sourceKind: 'topic',
            topic: 'nature',
            page: 412,
            reportedPages: 597,
            loweredTo: 411,
            retry: 'ok',
        } as const;

        track('image-page-empty', data);

        expect(umamiTrack).toHaveBeenCalledWith('image-page-empty', data);
    });

    it('forwards new-game-failed with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };

        track('new-game-failed', { reason: 'chunk load failed', cutStyle: 'triangles' });

        expect(umamiTrack).toHaveBeenCalledWith('new-game-failed', {
            reason: 'chunk load failed',
            cutStyle: 'triangles',
        });
    });

    it('forwards renderer-failed with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };

        track('renderer-failed', { kind: 'shader' });

        expect(umamiTrack).toHaveBeenCalledWith('renderer-failed', { kind: 'shader' });
    });

    it('forwards renderer-context-lost with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };

        track('renderer-context-lost', { pieceCount: 192, visibilityState: 'hidden' });

        expect(umamiTrack).toHaveBeenCalledWith('renderer-context-lost', {
            pieceCount: 192,
            visibilityState: 'hidden',
        });
    });

    it('forwards renderer-context-restored with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };

        track('renderer-context-restored', { latencyMs: 730 });
        track('renderer-context-restored', { latencyMs: 9000, late: true });

        expect(umamiTrack.mock.calls).toEqual([
            ['renderer-context-restored', { latencyMs: 730 }],
            ['renderer-context-restored', { latencyMs: 9000, late: true }],
        ]);
    });

    it('forwards renderer-degraded with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };

        track('renderer-degraded', { kind: 'halo-atlas' });
        track('renderer-degraded', { kind: 'fills', skipped: 4, errored: 1, reason: 'boom', budgetExhaustedAfter: 20 });

        expect(umamiTrack.mock.calls).toEqual([
            ['renderer-degraded', { kind: 'halo-atlas' }],
            ['renderer-degraded', { kind: 'fills', skipped: 4, errored: 1, reason: 'boom', budgetExhaustedAfter: 20 }],
        ]);
    });

    it('forwards share-failed with source and reason', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };

        track('share-failed', { source: 'completion-overlay', reason: 'No share mechanism available' });

        expect(umamiTrack).toHaveBeenCalledWith('share-failed', {
            source: 'completion-overlay',
            reason: 'No share mechanism available',
        });
    });

    it('forwards generation-canceled with the typed payload', () => {
        const umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };

        // `'repro'` not `'fresh'`: the schema must express dev-console sources,
        // or the widening is decorative.
        track('generation-canceled', {
            source: 'repro',
            cutStyle: 'wavy',
            orientation: 'portrait',
            cols: 6,
            rows: 8,
            elapsedMs: 340,
        });

        expect(umamiTrack).toHaveBeenCalledWith('generation-canceled', {
            source: 'repro',
            cutStyle: 'wavy',
            orientation: 'portrait',
            cols: 6,
            rows: 8,
            elapsedMs: 340,
        });
    });
});

describe('whenAnalyticsReady', () => {
    beforeEach(() => {
        document.head.replaceChildren();
        delete (window as unknown as { umami?: unknown }).umami;
        vi.unstubAllEnvs();
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        delete (window as unknown as { umami?: unknown }).umami;
    });

    function loadUmami(): void {
        (window as unknown as { umami: { track: () => void } }).umami = { track: vi.fn() };
        document.head.querySelector('script')!.dispatchEvent(new Event('load'));
    }

    it('runs at once when the analytics script has already loaded', () => {
        (window as unknown as { umami: { track: () => void } }).umami = { track: vi.fn() };
        const send = vi.fn();

        whenAnalyticsReady(send);

        expect(send).toHaveBeenCalledTimes(1);
    });

    it('waits for the analytics script to load', () => {
        vi.stubEnv('VITE_UMAMI_WEBSITE_ID', 'abc-123');
        initAnalytics();
        const send = vi.fn();

        whenAnalyticsReady(send);
        expect(send).not.toHaveBeenCalled();

        loadUmami();
        expect(send).toHaveBeenCalledTimes(1);
    });

    it('drops the call when the analytics script fails to load', () => {
        vi.stubEnv('VITE_UMAMI_WEBSITE_ID', 'abc-123');
        initAnalytics();
        const send = vi.fn();

        whenAnalyticsReady(send);
        document.head.querySelector('script')!.dispatchEvent(new Event('error'));

        expect(send).not.toHaveBeenCalled();
    });

    it('drops the call when analytics is not configured', () => {
        vi.stubEnv('VITE_UMAMI_WEBSITE_ID', '');
        initAnalytics();
        const send = vi.fn();

        whenAnalyticsReady(send);

        expect(send).not.toHaveBeenCalled();
    });
});
