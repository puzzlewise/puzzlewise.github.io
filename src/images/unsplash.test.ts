/**
 * @vitest-environment jsdom
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
    parseUnsplashResponse,
    triggerPhotoDownload,
    getImageProxyBaseUrl,
    resolveImageProxy,
    PROXY_DOWNLOAD_PATH,
    fetchRandomPhotos,
    type UnsplashImageResult,
} from './unsplash.js';
import { getPageCount, setPageCount } from './page-count-cache.js';
import { isBlockedPhotographerUrl } from './blocked-photographers.js';
import { addCredits, handleRequest, resolveUpstream } from '../worker/image-proxy.js';
import { creditsEqual, fallbackCredit } from './credit.js';
import { diagnostics } from '../diagnostics.js';

const PROXY = 'https://proxy.example';
const REGULAR = { baseUrl: PROXY, alternative: false };
const ALT = { baseUrl: 'https://alt.example', alternative: true };
const PICKER_CTX = { caller: 'picker', imageCategory: 'nature', vibrant: false, custom: false } as const;

function makeUnsplashResponse() {
    return {
        urls: {
            regular: 'https://images.unsplash.com/photo-abc?w=1080',
            full: 'https://images.unsplash.com/photo-abc',
            small: 'https://images.unsplash.com/photo-abc?w=400',
        },
        width: 4000,
        height: 2667,
        user: {
            name: 'Test Photographer',
            links: {
                html: 'https://unsplash.com/@testphotographer',
            },
        },
        links: {
            html: 'https://unsplash.com/photos/abc123',
            download_location: 'https://api.unsplash.com/photos/abc123/download?ixid=xyz',
        },
        alt_description: 'a mountain lake at dawn',
    };
}

describe('parseUnsplashResponse with a proxy credit', () => {
    it('takes the photographer and photo URLs from the credit', () => {
        const r = parseUnsplashResponse({ ...makeUnsplashResponse(), credit: [
            { text: 'X', href: 'https://e.org/p', role: 'photographer' },
            { text: 'Y', href: 'https://e.org/ph', role: 'photo' },
        ] });
        expect(r.photographerUrl).toBe('https://e.org/p');
        expect(r.photoUrl).toBe('https://e.org/ph');
        expect(r.credit).toHaveLength(2);
    });

    it('uses raw URLs without referral when the credit lacks role links', () => {
        const raw = makeUnsplashResponse();
        const r = parseUnsplashResponse({ ...raw, credit: [{ text: 'Photo: Bo' }] });
        expect(r.photographerUrl).toBe(raw.user.links.html);
        expect(r.photoUrl).toBe(raw.links.html);
    });

    it('ignores an invalid credit and keeps the referral rule', () => {
        const raw = makeUnsplashResponse();
        const r = parseUnsplashResponse({ ...raw, credit: [{ text: 'a', href: 'javascript:x' }] });
        expect(r.credit).toBeUndefined();
        expect(r.photographerUrl).toBe(`${raw.user.links.html}?utm_source=puzzle&utm_medium=referral`);
    });

    it('warns when a proxy-sent credit is rejected, and only then', () => {
        const warn = vi.spyOn(diagnostics, 'warn').mockImplementation(() => {});
        parseUnsplashResponse(makeUnsplashResponse());
        parseUnsplashResponse({ ...makeUnsplashResponse(), credit: [{ text: 'ok' }] });
        expect(warn).not.toHaveBeenCalled();

        parseUnsplashResponse({ ...makeUnsplashResponse(), credit: [{ text: 'a', href: 'javascript:x' }] });
        expect(warn).toHaveBeenCalledOnce();
        warn.mockRestore();
    });

    it('parses a Worker-credited photo to the same URLs as before and an equal fallback', () => {
        const raw = makeUnsplashResponse();
        const [withCredit] = JSON.parse(addCredits('/photos', JSON.stringify([raw])));
        const before = parseUnsplashResponse(raw);
        const after = parseUnsplashResponse(withCredit);
        expect(after.photographerUrl).toBe(before.photographerUrl);
        expect(after.photoUrl).toBe(before.photoUrl);
        expect(creditsEqual(after.credit!, fallbackCredit(after))).toBe(true);
    });
});

describe('parseUnsplashResponse', () => {
    it('requests the regular image in a negotiated format', () => {
        const response = makeUnsplashResponse();
        const result = parseUnsplashResponse(response);

        expect(result.imageUrl).toBe(
            'https://images.unsplash.com/photo-abc?w=1080&auto=format',
        );
    });

    it('extracts original image dimensions', () => {
        const response = makeUnsplashResponse();
        const result = parseUnsplashResponse(response);

        expect(result.width).toBe(4000);
        expect(result.height).toBe(2667);
    });

    it('extracts photographer name', () => {
        const response = makeUnsplashResponse();
        const result = parseUnsplashResponse(response);

        expect(result.photographerName).toBe('Test Photographer');
    });

    it('adds UTM parameters to photographer URL', () => {
        const response = makeUnsplashResponse();
        const result = parseUnsplashResponse(response);

        expect(result.photographerUrl).toBe(
            'https://unsplash.com/@testphotographer?utm_source=puzzle&utm_medium=referral',
        );
    });

    it('adds UTM parameters to photo URL', () => {
        const response = makeUnsplashResponse();
        const result = parseUnsplashResponse(response);

        expect(result.photoUrl).toBe(
            'https://unsplash.com/photos/abc123?utm_source=puzzle&utm_medium=referral',
        );
    });

    it('leaves photographer and photo URLs untouched without referral params', () => {
        const result = parseUnsplashResponse(makeUnsplashResponse(), { referralParams: false });

        expect(result.photographerUrl).toBe('https://unsplash.com/@testphotographer');
        expect(result.photoUrl).toBe('https://unsplash.com/photos/abc123');
    });

    it('throws on null response', () => {
        expect(() => parseUnsplashResponse(null)).toThrow(
            'Invalid Unsplash API response',
        );
    });

    it('throws on non-object response', () => {
        expect(() => parseUnsplashResponse('string')).toThrow(
            'Invalid Unsplash API response',
        );
    });

    it('throws on response missing urls', () => {
        const response = { ...makeUnsplashResponse(), urls: undefined };

        expect(() => parseUnsplashResponse(response)).toThrow(
            'Invalid Unsplash API response',
        );
    });

    it('throws on response missing user', () => {
        const response = { ...makeUnsplashResponse(), user: undefined };

        expect(() => parseUnsplashResponse(response)).toThrow(
            'Invalid Unsplash API response',
        );
    });

    it('throws on response missing links', () => {
        const response = { ...makeUnsplashResponse(), links: undefined };

        expect(() => parseUnsplashResponse(response)).toThrow(
            'Invalid Unsplash API response',
        );
    });

    it('throws on response with non-number dimensions', () => {
        const response = { ...makeUnsplashResponse(), width: 'not-a-number' };

        expect(() => parseUnsplashResponse(response)).toThrow(
            'Invalid Unsplash API response',
        );
    });

    it('extracts thumb URL, download location and description', () => {
        const result = parseUnsplashResponse(makeUnsplashResponse());

        expect(result.thumbUrl).toBe('https://images.unsplash.com/photo-abc?w=400&auto=format');
        expect(result.downloadLocation).toBe(
            'https://api.unsplash.com/photos/abc123/download?ixid=xyz',
        );
        expect(result.description).toBe('a mountain lake at dawn');
    });

    it('omits description when alt_description is null', () => {
        const response = { ...makeUnsplashResponse(), alt_description: null };

        expect(parseUnsplashResponse(response).description).toBeUndefined();
    });

    it('throws on response missing download_location', () => {
        const response = makeUnsplashResponse();
        response.links = { html: response.links.html } as typeof response.links;

        expect(() => parseUnsplashResponse(response)).toThrow(
            'Invalid Unsplash API response',
        );
    });
});

describe('triggerPhotoDownload', () => {
    it('hands the download location to the proxy, intact', async () => {
        const mockFetch = vi.fn().mockResolvedValue({ ok: true });
        const location = 'https://api.unsplash.com/photos/abc123/download?ixid=xyz';

        await triggerPhotoDownload(
            location,
            PROXY,
            mockFetch as unknown as typeof fetch,
        );

        expect(mockFetch).toHaveBeenCalledOnce();
        const calledUrl = new URL(mockFetch.mock.calls[0][0] as string);
        expect(calledUrl.origin + calledUrl.pathname).toBe(
            `${PROXY}${PROXY_DOWNLOAD_PATH}`,
        );
        expect(calledUrl.searchParams.get('url')).toBe(location);
        expect(calledUrl.searchParams.get('client_id')).toBeNull();
    });

    it('warns but does not throw on HTTP error', async () => {
        const mockFetch = vi.fn().mockResolvedValue({ ok: false, status: 403, statusText: 'Forbidden' });

        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await expect(
            triggerPhotoDownload('https://api.unsplash.com/x/download', PROXY, mockFetch as unknown as typeof fetch),
        ).resolves.toBeUndefined();
        expect(warnSpy).toHaveBeenCalledOnce();
        warnSpy.mockRestore();
    });

    it('warns but does not throw when the request itself fails', async () => {
        const mockFetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));

        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await expect(
            triggerPhotoDownload('https://api.unsplash.com/x/download', PROXY, mockFetch as unknown as typeof fetch),
        ).resolves.toBeUndefined();
        expect(warnSpy).toHaveBeenCalledOnce();
        warnSpy.mockRestore();
    });
});

describe('image-fetch-http-error tracking', () => {
    let umamiTrack: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        delete (window as unknown as { umami?: unknown }).umami;
        vi.restoreAllMocks();
    });

    it('reports status and source batch when the picker fetch gets an error response', async () => {
        const mockFetch = vi.fn().mockResolvedValue({
            ok: false,
            status: 502,
            statusText: 'Bad Gateway',
        });

        await fetchRandomPhotos(REGULAR, 4, mockFetch as unknown as typeof fetch, 'q', 'landscape', PICKER_CTX);

        expect(umamiTrack).toHaveBeenCalledExactlyOnceWith('image-fetch-http-error', {
            alternativeProxy: false,
            status: 502,
            source: 'batch',
            sourceKind: 'search',
            topic: '',
        });
    });

    it('marks an alternative proxy\'s error responses', async () => {
        const mockFetch = vi.fn().mockResolvedValue({ ok: false, status: 404, statusText: 'Not Found' });

        await fetchRandomPhotos(ALT, 4, mockFetch as unknown as typeof fetch, 'q', 'landscape', PICKER_CTX);

        expect(umamiTrack).toHaveBeenCalledWith('image-fetch-http-error', expect.objectContaining({ alternativeProxy: true }));
    });

    it('names the failing proxy in the local warning', async () => {
        const mockFetch = vi.fn().mockResolvedValue({ ok: false, status: 404, statusText: 'Not Found' });

        await fetchRandomPhotos(ALT, 4, mockFetch as unknown as typeof fetch, 'q', 'landscape', PICKER_CTX);

        const warned = vi.mocked(console.warn).mock.calls.flat().join(' ');
        expect(warned).toContain('https://alt.example');
    });

    it('reports nothing on a successful fetch', async () => {
        const mockFetch = vi.fn().mockResolvedValue({
            ok: true,
            json: () => Promise.resolve({ total: 1, total_pages: 1, results: [makeUnsplashResponse()] }),
        });

        await fetchRandomPhotos(REGULAR, 4, mockFetch as unknown as typeof fetch, 'q', 'landscape', PICKER_CTX);

        expect(umamiTrack).not.toHaveBeenCalled();
    });

    it("reports nothing when the fetch itself throws — that is image-fetch-failed's case", async () => {
        const mockFetch = vi.fn().mockRejectedValue(new Error('Network error'));

        await expect(
            fetchRandomPhotos(REGULAR, 4, mockFetch as unknown as typeof fetch, 'q', 'landscape', PICKER_CTX),
        ).rejects.toThrow('Network error');

        expect(umamiTrack).not.toHaveBeenCalled();
    });

    it('reports nothing on a download-trigger error response', async () => {
        const mockFetch = vi.fn().mockResolvedValue({
            ok: false,
            status: 403,
            statusText: 'Forbidden',
        });

        await triggerPhotoDownload(
            'https://api.unsplash.com/photos/abc123/download?ixid=xyz',
            PROXY,
            mockFetch as unknown as typeof fetch,
        );

        expect(umamiTrack).not.toHaveBeenCalled();
    });
});

describe('getImageProxyBaseUrl', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('returns undefined when unset, which is the "no picker" gate', () => {
        vi.stubEnv('VITE_IMAGE_PROXY_URL', '');
        expect(getImageProxyBaseUrl()).toBeUndefined();
    });

    it('returns undefined for a whitespace-only value', () => {
        vi.stubEnv('VITE_IMAGE_PROXY_URL', '   ');
        expect(getImageProxyBaseUrl()).toBeUndefined();
    });

    it('strips a trailing slash so callers can append a rooted path', () => {
        vi.stubEnv('VITE_IMAGE_PROXY_URL', 'https://proxy.example/');
        expect(getImageProxyBaseUrl()).toBe('https://proxy.example');

        vi.stubEnv('VITE_IMAGE_PROXY_URL', 'https://proxy.example///');
        expect(getImageProxyBaseUrl()).toBe('https://proxy.example');
    });

    it('trims surrounding whitespace', () => {
        vi.stubEnv('VITE_IMAGE_PROXY_URL', '  https://proxy.example  ');
        expect(getImageProxyBaseUrl()).toBe('https://proxy.example');
    });
});

describe('resolveImageProxy', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('prefers a normalized alternative URL over the configured proxy', () => {
        vi.stubEnv('VITE_IMAGE_PROXY_URL', 'https://proxy.example/');
        expect(resolveImageProxy('  https://alt.example/api/  '))
            .toEqual({ baseUrl: 'https://alt.example/api', alternative: true });
    });

    it('falls back to the configured proxy for a blank or absent alternative', () => {
        vi.stubEnv('VITE_IMAGE_PROXY_URL', 'https://proxy.example/');
        expect(resolveImageProxy('   ')).toEqual({ baseUrl: 'https://proxy.example', alternative: false });
        expect(resolveImageProxy(undefined)).toEqual({ baseUrl: 'https://proxy.example', alternative: false });
    });

    it('returns undefined with neither an alternative nor a configured proxy', () => {
        vi.stubEnv('VITE_IMAGE_PROXY_URL', '');
        expect(resolveImageProxy(undefined)).toBeUndefined();
    });
});

describe('client/Worker route contract', () => {
    it('routes the URL the client builds for a download trigger', async () => {
        const location = 'https://api.unsplash.com/photos/abc123/download?ixid=xyz';
        const mockFetch = vi.fn().mockResolvedValue({ ok: true });

        await triggerPhotoDownload(
            location,
            PROXY,
            mockFetch as unknown as typeof fetch,
        );

        const resolved = resolveUpstream(
            new URL(mockFetch.mock.calls[0][0] as string),
        );

        expect(resolved.ok).toBe(true);
        const upstream = new URL((resolved as { url: string }).url);
        expect(upstream.pathname).toBe('/photos/abc123/download');
        expect(upstream.searchParams.get('ixid')).toBe('xyz');
    });

    it('sends the Worker only request headers its preflight reply allows, because any other header would fail every fetch', async () => {
        const preflight = await handleRequest(new Request(`${PROXY}/random`, { method: 'OPTIONS' }), {});
        const allowed = (preflight.headers.get('access-control-allow-headers') ?? '')
            .split(',')
            .map((name) => name.trim().toLowerCase())
            .filter((name) => name !== '');

        const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) =>
            new Response(JSON.stringify({ total: 30, total_pages: 1, results: [] }), {
                status: 200,
                headers: { 'content-type': 'application/json' },
            }));

        await fetchRandomPhotos(REGULAR, 4, fetchFn as unknown as typeof fetch, 'q', 'landscape', PICKER_CTX);
        await triggerPhotoDownload('https://api.unsplash.com/photos/abc123/download', PROXY, fetchFn as unknown as typeof fetch);

        expect(fetchFn.mock.calls.length).toBeGreaterThanOrEqual(2);
        for (const [, init] of fetchFn.mock.calls) {
            for (const name of new Headers(init?.headers).keys()) expect(allowed).toContain(name);
        }
    });

});

describe('fetchRandomPhotos', () => {
    const CTX = { caller: 'picker', imageCategory: 'nature', vibrant: false, custom: false } as const;
    let umamiTrack: ReturnType<typeof vi.fn>;

    function photo(n: number, blocked = false) {
        const base = makeUnsplashResponse();
        return {
            ...base,
            urls: {
                regular: `https://images.unsplash.com/photo-${n}?w=1080`,
                full: `https://images.unsplash.com/photo-${n}`,
                small: `https://images.unsplash.com/photo-${n}?w=400`,
            },
            user: {
                name: `Photographer ${n}`,
                links: { html: blocked ? 'https://unsplash.com/@silverkblack' : `https://unsplash.com/@p${n}` },
            },
        };
    }

    function photos(n: number, blocked = 0) {
        return Array.from({ length: n }, (_, i) => photo(i, i < blocked));
    }

    function searchBody(n: number, totalPages: number, opts: { blocked?: number } = {}) {
        return { total: totalPages * 30, total_pages: totalPages, results: photos(n, opts.blocked) };
    }

    type Reply = readonly [number, unknown, Record<string, string>?];

    function respondSequence(...replies: Reply[]) {
        const fn = vi.fn();
        for (const [status, body, headers] of replies) {
            fn.mockImplementationOnce(async () =>
                new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } }));
        }
        return fn as typeof fn & typeof fetch;
    }

    function respond(status: number, body: unknown, headers?: Record<string, string>) {
        return respondSequence([status, body, headers]);
    }

    function requestedUrl(fetchFn: ReturnType<typeof vi.fn>, call = 0): URL {
        return new URL(fetchFn.mock.calls[call][0] as string);
    }

    beforeEach(() => {
        localStorage.clear();
        umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        delete (window as unknown as { umami?: unknown }).umami;
        vi.restoreAllMocks();
    });

    it('fetches page 1 when the page count is unknown, and caches the usable count', async () => {
        const fetchFn = respond(200, searchBody(30, 334));

        await fetchRandomPhotos(REGULAR, 4, fetchFn, 'nature', 'landscape', CTX, { random: () => 0.5 });

        expect(requestedUrl(fetchFn).searchParams.get('page')).toBe('1');
        expect(getPageCount('search:nature|landscape')).toBe(166);
    });

    it('requests page 1 and leaves the page-count cache alone for an alternative proxy', async () => {
        setPageCount('search:cats|landscape', 100);
        const fetchFn = respond(200, searchBody(30, 5));

        await fetchRandomPhotos(ALT, 4, fetchFn, 'cats', 'landscape', CTX, {
            random: () => 0.5,
        });
        await fetchRandomPhotos(ALT, 4, respond(200, searchBody(30, 5)), 'dogs', 'landscape', CTX, {
            random: () => 0.5,
        });

        expect(requestedUrl(fetchFn).searchParams.get('page')).toBe('1');
        expect(getPageCount('search:cats|landscape')).toBe(100);
        expect(getPageCount('search:dogs|landscape')).toBeUndefined();
    });

    it('adds no referral params to photos from an alternative proxy', async () => {
        const fetchFn = respond(200, searchBody(30, 5));

        const result = await fetchRandomPhotos(ALT, 1, fetchFn, 'cats', 'landscape', CTX, {
            random: () => 0.5,
        });

        expect(Array.isArray(result) && result[0].photographerUrl).not.toContain('utm_');
        expect(Array.isArray(result) && result[0].photoUrl).not.toContain('utm_');
    });

    it('tags every photo with the proxy that served it', async () => {
        const alt = await fetchRandomPhotos(ALT, 2, respond(200, searchBody(30, 5)), 'cats', 'landscape', CTX, { random: () => 0.5 });
        const regular = await fetchRandomPhotos(REGULAR, 2, respond(200, searchBody(30, 5)), 'cats', 'landscape', CTX, { random: () => 0.5 });

        expect(Array.isArray(alt) && alt.map((p) => p.servedBy)).toEqual([ALT.baseUrl, ALT.baseUrl]);
        expect(Array.isArray(regular) && regular.map((p) => p.servedBy)).toEqual([PROXY, PROXY]);
    });

    it('tags every photo from an alternative proxy, and none from the regular one', async () => {
        const alt = await fetchRandomPhotos(ALT, 2, respond(200, searchBody(30, 5)), 'cats', 'landscape', CTX, { random: () => 0.5 });
        const regular = await fetchRandomPhotos(REGULAR, 2, respond(200, searchBody(30, 5)), 'cats', 'landscape', CTX, { random: () => 0.5 });

        expect(Array.isArray(alt) && alt.map((p) => p.fromAlternativeProxy)).toEqual([true, true]);
        expect(Array.isArray(regular) && regular.every((p) => !('fromAlternativeProxy' in p))).toBe(true);
    });

    it('draws a random page within the cached count', async () => {
        setPageCount('search:nature|landscape', 166);
        const fetchFn = respond(200, searchBody(30, 334));

        await fetchRandomPhotos(REGULAR, 4, fetchFn, 'nature', 'landscape', CTX, { random: () => 0.5 });

        expect(requestedUrl(fetchFn).searchParams.get('page')).toBe('84');
    });

    it('keeps a lowered count when a later page comes back full', async () => {
        setPageCount('search:nature|landscape', 83);
        const fetchFn = respond(200, searchBody(30, 334));

        await fetchRandomPhotos(REGULAR, 4, fetchFn, 'nature', 'landscape', CTX, { random: () => 0.5 });

        expect(getPageCount('search:nature|landscape')).toBe(83);
    });

    it('tags each photo with the page it came from and the count known before the draw', async () => {
        setPageCount('search:nature|landscape', 166);
        const fetchFn = respond(200, searchBody(30, 334));

        const result = await fetchRandomPhotos(REGULAR, 2, fetchFn, 'nature', 'landscape', CTX, { random: () => 0.5 });

        for (const drawn of result as UnsplashImageResult[]) {
            expect(drawn.pageDraw).toEqual({ page: 84, knownPages: 166, sourceKind: 'search', topic: '' });
        }
    });

    it('tags a first draw with knownPages 0', async () => {
        const fetchFn = respond(200, searchBody(30, 334));

        const result = await fetchRandomPhotos(REGULAR, 1, fetchFn, 'nature', 'landscape', CTX);

        expect((result as UnsplashImageResult[])[0].pageDraw).toEqual({ page: 1, knownPages: 0, sourceKind: 'search', topic: '' });
    });

    it('tags a topic draw with its slug', async () => {
        const fetchFn = respond(200, photos(30), { 'x-total': '17898' });

        const result = await fetchRandomPhotos(REGULAR, 1, fetchFn, undefined, 'portrait', CTX, { random: () => 0 });

        expect((result as UnsplashImageResult[])[0].pageDraw).toEqual({
            page: 1, knownPages: 0, sourceKind: 'topic', topic: 'nature',
        });
    });

    it('tags a retried draw with the retry page', async () => {
        setPageCount('search:q|landscape', 166);
        const fetchFn = respondSequence([200, searchBody(0, 334)], [200, searchBody(30, 334)]);

        const result = await fetchRandomPhotos(REGULAR, 1, fetchFn, 'q', 'landscape', CTX, { random: () => 0.5 });

        expect((result as UnsplashImageResult[])[0].pageDraw).toEqual({ page: 42, knownPages: 166, sourceKind: 'search', topic: '' });
    });

    it('returns count shuffled photos without blocked photographers', async () => {
        const fetchFn = respond(200, searchBody(30, 2, { blocked: 1 }));

        const result = await fetchRandomPhotos(REGULAR, 4, fetchFn, 'q', 'landscape', CTX);

        expect(result).toHaveLength(4);
        expect((result as UnsplashImageResult[]).some((p) => isBlockedPhotographerUrl(p.photographerUrl))).toBe(false);
    });

    it('skips a malformed photo instead of failing the draw', async () => {
        const fetchFn = respond(200, { total: 30, total_pages: 1, results: [{ id: 'odd' }, ...photos(29)] });

        const result = await fetchRandomPhotos(REGULAR, 4, fetchFn, 'q', 'landscape', CTX);

        expect(result).toHaveLength(4);
    });

    it('still throws when no photo on the page parses', async () => {
        const fetchFn = respond(200, { total: 2, total_pages: 1, results: [{ id: 'odd' }, { id: 'odder' }] });

        await expect(fetchRandomPhotos(REGULAR, 4, fetchFn, 'q', 'landscape', CTX)).rejects.toThrow(
            'Invalid Unsplash API response',
        );
    });

    it('rejects on a 200 body that is not JSON, so the caller treats it as a failed fetch rather than an error status', async () => {
        const fetchFn = vi.fn(async () => new Response('<html>', { status: 200 })) as unknown as typeof fetch;

        await expect(fetchRandomPhotos(REGULAR, 4, fetchFn, 'q', 'landscape', CTX)).rejects.toThrow(SyntaxError);
    });

    it("returns 'blocked' when every photo on the page is by a blocked photographer", async () => {
        const fetchFn = respond(200, searchBody(3, 2, { blocked: 3 }));

        expect(await fetchRandomPhotos(REGULAR, 1, fetchFn, 'q', 'landscape', CTX)).toBe('blocked');
    });

    it('blocks by the API profile URL even when the credit links the photographer elsewhere', async () => {
        const blocked = {
            ...photo(0, true),
            credit: [{ text: 'Photo by ' }, { text: 'X', href: 'https://elsewhere.example/x', role: 'photographer' }],
        };
        const fetchFn = respond(200, { total: 3, total_pages: 1, results: [blocked, blocked, blocked] });

        expect(await fetchRandomPhotos(REGULAR, 1, fetchFn, 'q', 'landscape', CTX)).toBe('blocked');
    });

    it('uses a topic for no query', async () => {
        const fetchFn = respond(200, photos(30), { 'x-total': '17898' });

        await fetchRandomPhotos(REGULAR, 4, fetchFn, undefined, 'portrait', CTX, { random: () => 0 });

        expect(requestedUrl(fetchFn).pathname).toBe('/topics/nature/photos');
        expect(getPageCount('topic:nature|portrait')).toBe(596);
    });

    it('lowers the count, retries once and reports an empty deep page', async () => {
        setPageCount('search:q|landscape', 166);
        const fetchFn = respondSequence([200, searchBody(0, 334)], [200, searchBody(30, 334)]);

        const result = await fetchRandomPhotos(REGULAR, 4, fetchFn, 'q', 'landscape', CTX, { random: () => 0.5 });

        expect(getPageCount('search:q|landscape')).toBe(83);
        expect(fetchFn).toHaveBeenCalledTimes(2);
        expect(Number(requestedUrl(fetchFn, 1).searchParams.get('page'))).toBeLessThanOrEqual(83);
        expect(result).toHaveLength(4);
        expect(umamiTrack).toHaveBeenCalledWith('image-page-empty', {
            caller: 'picker',
            imageCategory: 'nature',
            vibrant: false,
            custom: false,
            orientation: 'landscape',
            sourceKind: 'search',
            topic: '',
            page: 84,
            reportedPages: 334,
            loweredTo: 83,
            retry: 'ok',
        });
    });

    it.each([
        ['empty', [200, { total: 0, total_pages: 334, results: [] }]],
        ['http-error', [403, { errors: ['Forbidden'] }]],
    ] as const)("reports retry '%s' when the retry fails that way", async (retry, second) => {
        setPageCount('search:q|landscape', 166);
        const fetchFn = respondSequence([200, searchBody(0, 334)], second);

        await fetchRandomPhotos(REGULAR, 4, fetchFn, 'q', 'landscape', CTX, { random: () => 0.5 });

        expect(umamiTrack).toHaveBeenCalledWith('image-page-empty', expect.objectContaining({ retry }));
    });

    it('sends only the named context fields with image-page-empty', async () => {
        setPageCount('search:q|landscape', 166);
        const fetchFn = respondSequence([200, searchBody(0, 334)], [200, searchBody(30, 334)]);
        const context = { ...CTX, queryText: 'my secret search' } as typeof CTX;

        await fetchRandomPhotos(REGULAR, 4, fetchFn, 'q', 'landscape', context, { random: () => 0.5 });

        const payload = umamiTrack.mock.calls.find(([name]) => name === 'image-page-empty')![1];
        expect(payload).not.toHaveProperty('queryText');
    });

    it("reports retry 'threw' and rethrows when the retry fetch rejects", async () => {
        setPageCount('search:q|landscape', 166);
        const fetchFn = respondSequence([200, searchBody(0, 334)]);
        fetchFn.mockRejectedValueOnce(new TypeError('Failed to fetch'));

        await expect(
            fetchRandomPhotos(REGULAR, 4, fetchFn, 'q', 'landscape', CTX, { random: () => 0.5 }),
        ).rejects.toThrow('Failed to fetch');
        expect(umamiTrack).toHaveBeenCalledWith('image-page-empty', expect.objectContaining({ retry: 'threw' }));
    });

    it('reports a topic draw with its slug', async () => {
        setPageCount('topic:nature|landscape', 500);
        const fetchFn = respondSequence(
            [200, [], { 'x-total': '15000' }],
            [200, photos(30), { 'x-total': '15000' }],
        );

        const draws = [0, 0.5];
        await fetchRandomPhotos(REGULAR, 4, fetchFn, undefined, 'landscape', CTX, {
            random: () => draws.shift() ?? 0,
        });

        expect(umamiTrack).toHaveBeenCalledWith(
            'image-page-empty',
            expect.objectContaining({ sourceKind: 'topic', topic: 'nature', reportedPages: 500 }),
        );
    });

    it('does not retry or report an empty first page', async () => {
        const fetchFn = respond(200, searchBody(0, 0));

        expect(await fetchRandomPhotos(REGULAR, 4, fetchFn, 'zzqx', 'landscape', CTX)).toEqual([]);
        expect(fetchFn).toHaveBeenCalledTimes(1);
        expect(umamiTrack).not.toHaveBeenCalledWith('image-page-empty', expect.anything());
    });

    it('reports the draw even when the request fails', async () => {
        setPageCount('topic:nature|portrait', 500);
        const onDraw = vi.fn();
        const fetchFn = respond(403, { errors: ['Forbidden'] });

        await fetchRandomPhotos(REGULAR, 4, fetchFn, undefined, 'portrait', CTX, {
            random: (() => { const draws = [0, 0.5]; return () => draws.shift() ?? 0; })(),
            onDraw,
        });

        expect(onDraw).toHaveBeenLastCalledWith({ page: 251, knownPages: 500, sourceKind: 'topic', topic: 'nature' });
    });

    it('reports the draw before requesting the page, so a rejected fetch still names the page it asked for', async () => {
        setPageCount('topic:nature|portrait', 500);
        const onDraw = vi.fn();
        const fetchFn = vi.fn(async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch;

        await expect(fetchRandomPhotos(REGULAR, 4, fetchFn, undefined, 'portrait', CTX, {
            random: (() => { const draws = [0, 0.5]; return () => draws.shift() ?? 0; })(),
            onDraw,
        })).rejects.toThrow('Failed to fetch');

        expect(onDraw).toHaveBeenLastCalledWith({ page: 251, knownPages: 500, sourceKind: 'topic', topic: 'nature' });
    });

    it('reports the retry page as the last draw after an empty deep page', async () => {
        setPageCount('search:q|landscape', 166);
        const onDraw = vi.fn();
        const fetchFn = respondSequence([200, searchBody(0, 334)], [200, searchBody(0, 334)]);

        await fetchRandomPhotos(REGULAR, 4, fetchFn, 'q', 'landscape', CTX, { random: () => 0.5, onDraw });

        expect(onDraw.mock.calls.map(([d]) => (d as { page: number }).page)).toEqual([84, 42]);
    });

    it('leaves the cache alone on an error status, tagged by caller', async () => {
        setPageCount('search:q|landscape', 166);
        const fetchFn = respond(403, { errors: ['Forbidden'] });

        expect(
            await fetchRandomPhotos(REGULAR, 4, fetchFn, 'q', 'landscape', { ...CTX, caller: 'surprise' }),
        ).toBeUndefined();
        expect(getPageCount('search:q|landscape')).toBe(166);
        expect(umamiTrack).toHaveBeenCalledWith('image-fetch-http-error', {
            alternativeProxy: false,
            status: 403,
            source: 'single',
            sourceKind: 'search',
            topic: '',
        });
    });

    it('names the topic on an error status from a topic draw', async () => {
        const fetchFn = respond(404, { errors: ['Not found'] });

        await fetchRandomPhotos(REGULAR, 4, fetchFn, undefined, 'portrait', CTX, { random: () => 0 });

        expect(umamiTrack).toHaveBeenCalledWith('image-fetch-http-error', {
            alternativeProxy: false,
            status: 404,
            source: 'batch',
            sourceKind: 'topic',
            topic: 'nature',
        });
    });

    it('passes the abort signal to every fetch, including the retry', async () => {
        setPageCount('search:q|landscape', 166);
        const fetchFn = respondSequence([200, searchBody(0, 334)], [200, searchBody(30, 334)]);
        const controller = new AbortController();

        await fetchRandomPhotos(REGULAR, 1, fetchFn, 'q', 'landscape', CTX, {
            random: () => 0.5,
            signal: controller.signal,
        });

        expect(fetchFn).toHaveBeenCalledTimes(2);
        for (const call of fetchFn.mock.calls) {
            expect((call[1] as RequestInit).signal).toBe(controller.signal);
        }
    });

    it('still loads photos when localStorage throws', async () => {
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('denied');
        });
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('denied');
        });
        const fetchFn = respond(200, searchBody(30, 334));

        const result = await fetchRandomPhotos(REGULAR, 4, fetchFn, 'q', 'landscape', CTX);

        expect(requestedUrl(fetchFn).searchParams.get('page')).toBe('1');
        expect(result).toHaveLength(4);
    });
});

const clientSources = import.meta.glob<string>(
    ['../**/*.ts', '!../**/*.test.ts', '!../worker/**'],
    { query: '?raw', import: 'default', eager: true },
);

describe('Unsplash API key', () => {
    it('is referenced by no client source because a static site would inline it into the bundle for every visitor', () => {
        const offending = Object.entries(clientSources)
            .filter(([, source]) => /ACCESS_KEY|UNSPLASH_(?:API_)?KEY|Client[-_]ID/i.test(source))
            .map(([path]) => path);

        expect(Object.keys(clientSources).length).toBeGreaterThan(10);
        expect(offending).toEqual([]);
    });

    it('can only reach the client through the build-time env names listed here, so a key added under any name must be listed on purpose', () => {
        const names = new Set(Object.values(clientSources).flatMap((source) =>
            [...source.matchAll(/import\.meta\.env(?:\.(\w+))?/g)].map(([, name]) => name ?? 'import.meta.env')));

        expect(names).toEqual(new Set([
            'BASE_URL',
            'DEV',
            'VITE_APP_VERSION',
            'VITE_IMAGE_PROXY_URL',
            'VITE_MOVED_FROM',
            'VITE_ROOMS_URL',
            'VITE_UMAMI_SCRIPT_URL',
            'VITE_UMAMI_WEBSITE_ID',
        ]));
    });
});
