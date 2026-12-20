import { describe, it, expect, vi } from 'vitest';
import {
    ALLOWED_ORIGINS,
    addCredits,
    handleRequest,
    resolveUpstream,
    type Env,
} from './image-proxy.js';
import {
    DOWNLOAD_LOCATION,
    HOSTILE_DOWNLOAD_LOCATIONS,
    VALID_DOWNLOAD_LOCATIONS,
} from './download-location-samples.js';
import wranglerSrc from '../../wrangler.jsonc?raw';
import deployWorkerSrc from '../../.github/workflows/deploy-worker.yml?raw';

const ENV: Env = { UNSPLASH_ACCESS_KEY: 'test-key' };

const ALLOWED = 'https://adrianschmidt.github.io';


function get(path: string, origin?: string): Request {
    return new Request(`https://proxy.example${path}`, {
        headers: origin === undefined ? {} : { Origin: origin },
    });
}

function upstreamUrl(result: ReturnType<typeof resolveUpstream>): URL {
    expect(result.ok).toBe(true);

    return new URL((result as { url: string }).url);
}

function stubFetch(
    response: Response = new Response('{}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
    }),
) {
    return vi
        .fn<typeof fetch>()
        .mockImplementation(() => Promise.resolve(response.clone()));
}

function authHeader(call: Parameters<typeof fetch>): string | null {
    return new Headers(call[1]?.headers).get('authorization');
}

describe('the image-proxy Worker island', () => {
    const SOURCES = import.meta.glob('/src/**/*.ts', {
        query: '?raw',
        import: 'default',
        eager: true,
    }) as Record<string, string>;

    const WORKER_SOURCES = Object.entries(SOURCES).filter(
        ([path]) => path.startsWith('/src/worker/') && !path.endsWith('.test.ts'),
    );

    function specifiersIn(source: string): string[] {
        return [
            ...source.matchAll(
                /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g,
            ),
        ].map((match) => match[1]);
    }

    it('lives where deploy-worker.yml watches', () => {
        const main = (JSON.parse(
            wranglerSrc.replace(/^\s*\/\/.*$/gm, ''),
        ) as { main: string }).main;

        const watched = [
            ...deployWorkerSrc.matchAll(/^\s*-\s*'([^']+)'/gm),
        ].map((m) => m[1]);

        expect(watched).toContain('src/worker/**');
        expect(main.startsWith('src/worker/')).toBe(true);
    });

    it('has sources to scan', () => {
        expect(WORKER_SOURCES.length).toBeGreaterThan(0);
        expect(Object.keys(SOURCES).length).toBeGreaterThan(100);
        expect(SOURCES).toHaveProperty('/src/images/unsplash.ts');
    });

    it('imports nothing from outside its own directory', () => {
        const escaping = WORKER_SOURCES.flatMap(([path, source]) =>
            specifiersIn(source)
                .filter((s) => !s.startsWith('./') || s.includes('../'))
                .map((s) => `${path} -> ${s}`),
        );

        expect(escaping).toEqual([]);
    });

    it('reaches for no browser-only global', () => {
        const hits = WORKER_SOURCES.flatMap(([path, source]) =>
            (
                source.match(
                    /\b(?:document|window|localStorage|sessionStorage|navigator)\s*[.[]/g,
                ) ?? []
            ).map((hit) => `${path} -> ${hit}`),
        );

        expect(hits).toEqual([]);
    });

    it('is imported by no shipped module', () => {
        const offenders = Object.entries(SOURCES)
            .filter(
                ([path]) =>
                    !path.startsWith('/src/worker/')
                    && !path.endsWith('.test.ts'),
            )
            .filter(([, source]) =>
                specifiersIn(source).some((s) => /(^|\/)worker\//.test(s)),
            )
            .map(([path]) => path);

        expect(offenders).toEqual([]);
    });
});

describe('ALLOWED_ORIGINS', () => {
    it('includes the production origin', () => {
        expect(ALLOWED_ORIGINS).toContain(ALLOWED);
    });

    it('includes the puzzlewise origin', () => {
        expect(ALLOWED_ORIGINS).toContain('https://puzzlewise.github.io');
    });
});

describe('resolveUpstream', () => {
    it('routes /random to the Unsplash random endpoint', () => {
        const url = upstreamUrl(
            resolveUpstream(new URL('https://proxy.example/random')),
        );

        expect(url.origin).toBe('https://api.unsplash.com');
        expect(url.pathname).toBe('/photos/random');
    });

    it('forwards query, orientation and count', () => {
        const url = upstreamUrl(
            resolveUpstream(
                new URL(
                    'https://proxy.example/random?query=face&orientation=portrait&count=4',
                ),
            ),
        );

        expect(url.searchParams.get('query')).toBe('face');
        expect(url.searchParams.get('orientation')).toBe('portrait');
        expect(url.searchParams.get('count')).toBe('4');
    });

    it('drops parameters outside the allowlist', () => {
        const url = upstreamUrl(
            resolveUpstream(
                new URL(
                    'https://proxy.example/random?collections=123&topics=nature&username=someone',
                ),
            ),
        );

        expect(url.searchParams.get('collections')).toBeNull();
        expect(url.searchParams.get('topics')).toBeNull();
        expect(url.searchParams.get('username')).toBeNull();
    });

    it('does not let a caller nominate the key /random is billed to', () => {
        const url = upstreamUrl(
            resolveUpstream(
                new URL('https://proxy.example/random?client_id=attacker-key'),
            ),
        );

        expect(url.searchParams.get('client_id')).toBeNull();
    });

    it.each([
        ['/search', '/search/photos'],
        ['/photos', '/photos'],
        ['/topics', '/topics'],
    ])('routes %s to Unsplash %s', (path, upstreamPath) => {
        const url = upstreamUrl(resolveUpstream(new URL(`https://proxy.example${path}`)));

        expect(url.origin).toBe('https://api.unsplash.com');
        expect(url.pathname).toBe(upstreamPath);
    });

    it('forwards query, orientation, page and per_page on /search', () => {
        const url = upstreamUrl(resolveUpstream(new URL(
            'https://proxy.example/search?query=nature&orientation=portrait&page=7&per_page=30',
        )));

        expect(Object.fromEntries(url.searchParams)).toEqual({
            query: 'nature', orientation: 'portrait', page: '7', per_page: '30',
        });
    });

    it.each(['/photos', '/topics'])('forwards only page and per_page on %s', (path) => {
        const url = upstreamUrl(resolveUpstream(new URL(
            `https://proxy.example${path}?page=3&per_page=30&order_by=popular&query=x&orientation=portrait`,
        )));

        expect(Object.fromEntries(url.searchParams)).toEqual({ page: '3', per_page: '30' });
    });

    it.each(['/search', '/photos', '/topics'])('drops client_id and unlisted parameters on %s', (path) => {
        const url = upstreamUrl(resolveUpstream(new URL(
            `https://proxy.example${path}?client_id=attacker-key&collections=1&content_filter=high&username=x`,
        )));

        expect([...url.searchParams.keys()]).toEqual([]);
    });

    it('routes /topics/:slug/photos to the topic photo list', () => {
        const url = upstreamUrl(resolveUpstream(new URL(
            'https://proxy.example/topics/architecture-interior/photos?page=2&per_page=30&orientation=landscape&order_by=popular&client_id=k',
        )));

        expect(url.origin).toBe('https://api.unsplash.com');
        expect(url.pathname).toBe('/topics/architecture-interior/photos');
        expect(Object.fromEntries(url.searchParams)).toEqual({
            page: '2', per_page: '30', orientation: 'landscape',
        });
    });

    it.each([
        '/topics/Nature/photos',
        '/topics//photos',
        '/topics/a%2Fb/photos',
        '/topics/na_ture/photos',
        '/topics/nature',
        '/topics/nature/photos/extra',
        '/topics/nature/photos/',
    ])('404s %s', (path) => {
        expect(resolveUpstream(new URL(`https://proxy.example${path}`))).toEqual({
            ok: false, status: 404, message: 'Not found',
        });
    });

    it('lets no dot-segment slug reach a topic URL', () => {
        const url = upstreamUrl(resolveUpstream(new URL('https://proxy.example/topics/%2e%2e/photos')));

        expect(url.pathname).toBe('/photos');
    });

    it('404s a trailing-slash variant of a route', () => {
        expect(resolveUpstream(new URL('https://proxy.example/search/'))).toEqual({
            ok: false, status: 404, message: 'Not found',
        });
    });

    it('routes a valid /download URL', () => {
        const url = upstreamUrl(
            resolveUpstream(
                new URL(
                    `https://proxy.example/download?url=${encodeURIComponent(DOWNLOAD_LOCATION)}`,
                ),
            ),
        );

        expect(url.origin).toBe('https://api.unsplash.com');
        expect(url.pathname).toBe('/photos/mEZ3PoFGs_k/download');
        expect(url.searchParams.get('ixid')).toBe('abc123');
    });

    it.each(VALID_DOWNLOAD_LOCATIONS)('routes the sample download location %s', (location) => {
        const result = resolveUpstream(
            new URL(`https://proxy.example/download?url=${encodeURIComponent(location)}`),
        );

        expect(result.ok).toBe(true);
    });

    it('does not let a caller nominate the key /download is billed to', () => {
        const url = upstreamUrl(
            resolveUpstream(
                new URL(
                    `https://proxy.example/download?url=${encodeURIComponent(
                        `${DOWNLOAD_LOCATION}&client_id=attacker-key`,
                    )}`,
                ),
            ),
        );

        expect(url.searchParams.get('client_id')).toBeNull();
    });

    it('rejects a /download URL on another origin', () => {
        const result = resolveUpstream(
            new URL(
                `https://proxy.example/download?url=${encodeURIComponent('https://evil.example/photos/x/download')}`,
            ),
        );

        expect(result).toEqual({
            ok: false,
            status: 400,
            message: 'url is not an Unsplash download location',
        });
    });

    it.each(HOSTILE_DOWNLOAD_LOCATIONS)('rejects a /download URL that only looks like Unsplash (%s)', (_label, hostile) => {
        const result = resolveUpstream(
            new URL(
                `https://proxy.example/download?url=${encodeURIComponent(hostile)}`,
            ),
        );

        expect(result.ok).toBe(false);
    });

    it('rejects an Unsplash URL that is not a download location', () => {
        const result = resolveUpstream(
            new URL(
                `https://proxy.example/download?url=${encodeURIComponent('https://api.unsplash.com/users/someone')}`,
            ),
        );

        expect(result.ok).toBe(false);
    });

    it('rejects a missing url parameter', () => {
        const result = resolveUpstream(
            new URL('https://proxy.example/download'),
        );

        expect(result).toEqual({
            ok: false,
            status: 400,
            message: 'Missing url parameter',
        });
    });

    it('rejects a malformed url parameter', () => {
        const result = resolveUpstream(
            new URL('https://proxy.example/download?url=not-a-url'),
        );

        expect(result).toEqual({
            ok: false,
            status: 400,
            message: 'Malformed url parameter',
        });
    });

    it('404s an unknown path', () => {
        const result = resolveUpstream(
            new URL('https://proxy.example/photos/random'),
        );

        expect(result).toEqual({
            ok: false,
            status: 404,
            message: 'Not found',
        });
    });
});

describe('handleRequest', () => {
    it('forwards to Unsplash and returns the body', async () => {
        const fetchFn = stubFetch(
            new Response('{"id":"abc"}', {
                status: 200,
                headers: { 'content-type': 'application/json' },
            }),
        );

        const response = await handleRequest(get('/random'), ENV, fetchFn);

        expect(response.status).toBe(200);
        expect(await response.text()).toBe('{"id":"abc"}');
        expect(fetchFn).toHaveBeenCalledOnce();
    });

    it('authenticates with a header rather than a query parameter', async () => {
        const fetchFn = stubFetch();

        await handleRequest(get('/random'), ENV, fetchFn);

        expect(authHeader(fetchFn.mock.calls[0])).toBe('Client-ID test-key');
        expect(fetchFn.mock.calls[0][0]).not.toContain('test-key');
    });

    it('pins the Unsplash API version', async () => {
        const fetchFn = stubFetch();

        await handleRequest(get('/random'), ENV, fetchFn);

        expect(
            new Headers(fetchFn.mock.calls[0][1]?.headers).get(
                'accept-version',
            ),
        ).toBe('v1');
    });

    it('bounds how long it will wait on Unsplash', async () => {
        const timeout = vi.spyOn(AbortSignal, 'timeout');
        const fetchFn = stubFetch();

        await handleRequest(get('/random'), ENV, fetchFn);

        expect(fetchFn.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
        expect(timeout).toHaveBeenCalledWith(10_000);

        timeout.mockRestore();
    });

    it.each([400, 401, 403, 404, 429, 500, 503])('passes an upstream %i through unchanged because the client records the status it receives', async (status) => {
        const fetchFn = stubFetch(new Response('{}', { status }));

        const response = await handleRequest(get('/random'), ENV, fetchFn);

        expect(response.status).toBe(status);
    });

    it('forwards the rate-limit headers and exposes them to the browser', async () => {
        const fetchFn = stubFetch(
            new Response('{}', {
                status: 200,
                headers: {
                    'content-type': 'application/json',
                    'x-ratelimit-limit': '50',
                    'x-ratelimit-remaining': '11',
                },
            }),
        );

        const response = await handleRequest(
            get('/random', ALLOWED),
            ENV,
            fetchFn,
        );

        expect(response.headers.get('x-ratelimit-remaining')).toBe('11');
        expect(response.headers.get('access-control-expose-headers')).toContain(
            'x-ratelimit-remaining',
        );
    });

    it('forwards the pagination headers and exposes them to the browser', async () => {
        const link = '<https://api.unsplash.com/photos?page=346>; rel="last"';
        const fetchFn = stubFetch(
            new Response('[]', {
                status: 200,
                headers: {
                    'content-type': 'application/json',
                    link,
                    'x-total': '10380',
                    'x-per-page': '30',
                },
            }),
        );

        const response = await handleRequest(
            get('/photos?per_page=30', ALLOWED),
            ENV,
            fetchFn,
        );

        expect(response.headers.get('link')).toBe(link);
        expect(response.headers.get('x-total')).toBe('10380');
        expect(response.headers.get('x-per-page')).toBe('30');
        const exposed = response.headers.get('access-control-expose-headers') ?? '';
        expect(exposed.split(', ')).toEqual(expect.arrayContaining(['link', 'x-total', 'x-per-page']));
    });

    it('allows a known origin to read the response', async () => {
        const response = await handleRequest(
            get('/random', ALLOWED),
            ENV,
            stubFetch(),
        );

        expect(response.headers.get('access-control-allow-origin')).toBe(
            ALLOWED,
        );
        expect(response.headers.get('vary')).toBe('Origin');
    });

    it.each([
        'http://localhost:5173',
        'http://localhost:4173',
        'http://localhost:5174',
        'http://127.0.0.1:8080',
        'http://192.168.1.42:5173',
        'http://10.0.0.7:5173',
        'http://172.16.0.3:5173',
    ])('allows any port on the developer machine (%s)', async (origin) => {
        const response = await handleRequest(
            get('/random', origin),
            ENV,
            stubFetch(),
        );

        expect(response.headers.get('access-control-allow-origin')).toBe(
            origin,
        );
    });

    it.each([
        ['a hostname merely containing localhost', 'http://localhost.evil.example'],
        ['https on localhost, which is not what vite serves', 'https://localhost:5173'],
        ['a public IP that is not in a private range', 'http://8.8.8.8:5173'],
        ['a hostname merely starting like a private range', 'http://192.168.1.1.evil.example'],
        ['an unrelated origin', 'https://evil.example'],
        ['a non-URL Origin header', 'null'],
    ])('omits the CORS header for %s', async (_label, origin) => {
        const response = await handleRequest(
            get('/random', origin),
            ENV,
            stubFetch(),
        );

        expect(response.headers.get('access-control-allow-origin')).toBeNull();
    });

    it('varies on Origin even when the origin is not allowed', async () => {
        const response = await handleRequest(
            get('/random', 'https://evil.example'),
            ENV,
            stubFetch(),
        );

        expect(response.headers.get('vary')).toBe('Origin');
    });

    it.each([
        ['no Origin header', undefined],
        ['a disallowed origin', 'https://evil.example'],
        ['an allowed origin', ALLOWED],
    ])('marks every kind of response vary: Origin and no-store because the one without an allow-origin header is the one that would poison a shared cache (%s)', async (_label, origin) => {
        const init = origin === undefined ? {} : { headers: { Origin: origin } };
        const upstreamCaching = { 'content-type': 'application/json', 'cache-control': 'public, max-age=3600', vary: 'Accept-Encoding' };
        const kinds: ReadonlyArray<readonly [string, Promise<Response>]> = [
            ['success', handleRequest(get('/random', origin), ENV, stubFetch(new Response('{}', { status: 200, headers: upstreamCaching })))],
            ['upstream error', handleRequest(get('/random', origin), ENV, stubFetch(new Response('{}', { status: 403, headers: upstreamCaching })))],
            ['unrouted path', handleRequest(get('/nope', origin), ENV, stubFetch())],
            ['wrong method', handleRequest(new Request('https://proxy.example/random', { method: 'POST', ...init }), ENV, stubFetch())],
            ['unconfigured', handleRequest(get('/random', origin), {}, stubFetch())],
            ['unreachable upstream', handleRequest(get('/random', origin), ENV, vi.fn<typeof fetch>().mockRejectedValue(new Error('down')))],
            ['preflight', handleRequest(new Request('https://proxy.example/random', { method: 'OPTIONS', ...init }), ENV, stubFetch())],
        ];

        const seen = Object.fromEntries(
            await Promise.all(
                kinds.map(async ([kind, pending]) => {
                    const response = await pending;

                    return [kind, [response.headers.get('vary'), response.headers.get('cache-control')]];
                }),
            ),
        );

        expect(seen).toEqual(
            Object.fromEntries(kinds.map(([kind]) => [kind, ['Origin', 'no-store']])),
        );
    });

    it('states its own content type rather than reflecting upstream', async () => {
        const fetchFn = stubFetch(
            new Response('<html>Bad Gateway</html>', {
                status: 502,
                headers: { 'content-type': 'text/html; charset=utf-8' },
            }),
        );

        const response = await handleRequest(get('/random'), ENV, fetchFn);

        expect(response.headers.get('content-type')).toBe('application/json');
    });

    it('tells caches not to store a photo response', async () => {
        const response = await handleRequest(
            get('/random', ALLOWED),
            ENV,
            stubFetch(),
        );

        expect(response.headers.get('cache-control')).toBe('no-store');
        expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    });

    it('answers a preflight without calling upstream', async () => {
        const fetchFn = stubFetch();
        const request = new Request('https://proxy.example/random', {
            method: 'OPTIONS',
            headers: { Origin: ALLOWED },
        });

        const response = await handleRequest(request, ENV, fetchFn);

        expect(response.status).toBe(204);
        expect(response.headers.get('access-control-allow-methods')).toBe(
            'GET, OPTIONS',
        );
        expect(fetchFn).not.toHaveBeenCalled();
    });

    it('rejects a non-GET method without calling upstream', async () => {
        const fetchFn = stubFetch();
        const request = new Request('https://proxy.example/random', {
            method: 'POST',
        });

        const response = await handleRequest(request, ENV, fetchFn);

        expect(response.status).toBe(405);
        expect(fetchFn).not.toHaveBeenCalled();
    });

    it('does not call upstream when validation fails', async () => {
        const fetchFn = stubFetch();

        const response = await handleRequest(
            get('/download?url=https%3A%2F%2Fevil.example%2Fx'),
            ENV,
            fetchFn,
        );

        expect(response.status).toBe(400);
        expect(fetchFn).not.toHaveBeenCalled();
    });

    it('reports an unreachable upstream as a readable 502', async () => {
        const fetchFn = vi
            .fn<typeof fetch>()
            .mockRejectedValue(new Error('connection reset'));

        const response = await handleRequest(
            get('/random', ALLOWED),
            ENV,
            fetchFn,
        );

        expect(response.status).toBe(502);
        expect(response.headers.get('access-control-allow-origin')).toBe(
            ALLOWED,
        );
    });

    it('does not report the upstream failure back to the caller', async () => {
        const fetchFn = vi
            .fn<typeof fetch>()
            .mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.1:443'));

        const response = await handleRequest(get('/random'), ENV, fetchFn);

        expect(await response.text()).toBe(
            '{"error":"Upstream request failed"}',
        );
    });

    it.each([204, 205, 304])('passes an upstream %i through without throwing because the Response constructor refuses any body for it', async (status) => {
        const fetchFn = stubFetch(new Response(null, { status }));

        const response = await handleRequest(get('/random'), ENV, fetchFn);

        expect(response.status).toBe(status);
    });

    it('answers the deploy probe with 500 when no key is set', async () => {
        const fetchFn = stubFetch();

        const response = await handleRequest(get('/download'), {}, fetchFn);

        expect(response.status).toBe(500);
        expect(fetchFn).not.toHaveBeenCalled();
    });

    it('answers the deploy probe with 400 once configured', async () => {
        const fetchFn = stubFetch();

        const response = await handleRequest(get('/download'), ENV, fetchFn);

        expect(response.status).toBe(400);
        expect(fetchFn).not.toHaveBeenCalled();
    });

    it('reports an unrouted path as 404 once configured', async () => {
        const response = await handleRequest(get('/nope'), ENV, stubFetch());

        expect(response.status).toBe(404);
    });

    it('names missing configuration rather than forwarding an unauthorized request', async () => {
        const fetchFn = stubFetch();

        const response = await handleRequest(get('/random'), {}, fetchFn);

        expect(response.status).toBe(500);
        expect(fetchFn).not.toHaveBeenCalled();
    });
});

describe('addCredits', () => {
    interface Credited { credit?: unknown }
    const photo = {
        urls: {},
        user: { name: 'Ada', links: { html: 'https://unsplash.com/@ada' } },
        links: { html: 'https://unsplash.com/photos/x', download_location: DOWNLOAD_LOCATION },
    };
    const expected = [
        { text: 'Photo by ' },
        { text: 'Ada', href: 'https://unsplash.com/@ada?utm_source=puzzle&utm_medium=referral', role: 'photographer' },
        { text: ' on ' },
        { text: 'Unsplash', href: 'https://unsplash.com/photos/x?utm_source=puzzle&utm_medium=referral', role: 'photo' },
    ];

    it.each([
        ['/random single', '/random', photo, (o: unknown) => (o as Credited).credit],
        ['/random array', '/random', [photo], (o: unknown) => (o as Credited[])[0].credit],
        ['/search', '/search', { total: 1, total_pages: 1, results: [photo] }, (o: unknown) => (o as { results: Credited[] }).results[0].credit],
        ['/photos', '/photos', [photo], (o: unknown) => (o as Credited[])[0].credit],
        ['/topics/<slug>/photos', '/topics/nature/photos', [photo], (o: unknown) => (o as Credited[])[0].credit],
    ])('adds credit on %s', (_, path, body, pick) => {
        const out = JSON.parse(addCredits(path, JSON.stringify(body)));
        expect(pick(out)).toEqual(expected);
    });

    it('leaves the raw profile and photo links untouched', () => {
        const out = JSON.parse(addCredits('/photos', JSON.stringify([photo])));
        expect(out[0].user.links.html).toBe('https://unsplash.com/@ada');
        expect(out[0].links.html).toBe('https://unsplash.com/photos/x');
    });

    it('adds only the credit field and changes no other field because precached older clients keep reading the rest', () => {
        const full = { ...photo, id: 'x', width: 4000, height: 2667, alt_description: 'a cat', urls: { regular: 'https://images.unsplash.com/photo-x' } };

        const out = JSON.parse(addCredits('/photos', JSON.stringify([full])));

        expect(out).toEqual([{ ...full, credit: expected }]);
    });

    it.each([
        ['topic list', '/topics', JSON.stringify([{ slug: 'nature', user: photo.user, links: photo.links }])],
        ['download', '/download', JSON.stringify({ url: 'x' })],
        ['non-JSON', '/photos', '<html>oops</html>'],
        ['JSON null', '/photos', 'null'],
        ['photo missing user', '/photos', JSON.stringify([{ links: { html: 'h' } }])],
        ['search without results', '/search', JSON.stringify({ total: 0 })],
    ])('passes %s through unchanged', (_, path, body) => {
        expect(addCredits(path, body)).toBe(body);
    });

    it('does not touch an error body', async () => {
        const body = JSON.stringify([photo]);
        const response = await handleRequest(get('/photos'), ENV, stubFetch(new Response(body, { status: 403 })));
        expect(await response.text()).toBe(body);
    });

    it('adds credits to a 200 photo response', async () => {
        const response = await handleRequest(get('/photos'), ENV, stubFetch(new Response(JSON.stringify([photo]), { status: 200 })));
        expect((await response.json())[0].credit).toEqual(expected);
    });
});
