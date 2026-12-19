export interface Env {
    UNSPLASH_ACCESS_KEY?: string;
}

const UNSPLASH_API_ORIGIN = 'https://api.unsplash.com';

const UPSTREAM_TIMEOUT_MS = 10_000;

export const ALLOWED_ORIGINS: readonly string[] = [
    'https://adrianschmidt.github.io',
    'https://puzzlewise.github.io',
];

export const RANDOM_PARAMS: readonly string[] = [
    'query',
    'orientation',
    'count',
];

export const SEARCH_PARAMS: readonly string[] = [
    'query',
    'orientation',
    'page',
    'per_page',
];

export const FEED_PARAMS: readonly string[] = ['page', 'per_page'];

export const TOPIC_LIST_PARAMS: readonly string[] = ['page', 'per_page'];

export const TOPIC_PHOTOS_PARAMS: readonly string[] = ['page', 'per_page', 'orientation'];

const TOPIC_PHOTOS_PATH = /^\/topics\/([a-z0-9-]+)\/photos$/;

const FIXED_ROUTES: ReadonlyMap<string, { upstreamPath: string; params: readonly string[] }> =
    new Map([
        ['/random', { upstreamPath: '/photos/random', params: RANDOM_PARAMS }],
        ['/search', { upstreamPath: '/search/photos', params: SEARCH_PARAMS }],
        ['/photos', { upstreamPath: '/photos', params: FEED_PARAMS }],
        ['/topics', { upstreamPath: '/topics', params: TOPIC_LIST_PARAMS }],
    ]);

const DOWNLOAD_PATH = /^\/photos\/[\w-]+\/download$/;

const FORWARDED_HEADERS: readonly string[] = [
    'x-ratelimit-limit',
    'x-ratelimit-remaining',
    'link',
    'x-total',
    'x-per-page',
];

const NULL_BODY_STATUSES: ReadonlySet<number> = new Set([101, 204, 205, 304]);

const BASE_HEADERS: Readonly<Record<string, string>> = {
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    vary: 'Origin',
};

const DEV_HOSTNAME =
    /^(?:localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)$/;

function isAllowedOrigin(origin: string): boolean {
    if (ALLOWED_ORIGINS.includes(origin)) {
        return true;
    }

    let parsed: URL;
    try {
        parsed = new URL(origin);
    } catch {
        return false;
    }

    return parsed.protocol === 'http:' && DEV_HOSTNAME.test(parsed.hostname);
}

function corsHeaders(origin: string | null): Record<string, string> {
    if (origin === null || !isAllowedOrigin(origin)) {
        return { ...BASE_HEADERS };
    }

    return {
        ...BASE_HEADERS,
        'access-control-allow-origin': origin,
        'access-control-expose-headers': FORWARDED_HEADERS.join(', '),
    };
}

function errorResponse(
    status: number,
    message: string,
    origin: string | null,
): Response {
    return new Response(JSON.stringify({ error: message }), {
        status,
        headers: { 'content-type': 'application/json', ...corsHeaders(origin) },
    });
}

type Resolution =
    | { ok: true; url: string }
    | { ok: false; status: number; message: string };

function forwardParams(source: URL, target: URL, names: readonly string[]): void {
    for (const name of names) {
        const value = source.searchParams.get(name);
        if (value !== null) {
            target.searchParams.set(name, value);
        }
    }
}

export function resolveUpstream(url: URL): Resolution {
    const route = FIXED_ROUTES.get(url.pathname);

    if (route !== undefined) {
        const target = new URL(`${UNSPLASH_API_ORIGIN}${route.upstreamPath}`);
        forwardParams(url, target, route.params);

        return { ok: true, url: target.toString() };
    }

    const topic = TOPIC_PHOTOS_PATH.exec(url.pathname);

    if (topic !== null) {
        const target = new URL(`${UNSPLASH_API_ORIGIN}/topics/${topic[1]}/photos`);
        forwardParams(url, target, TOPIC_PHOTOS_PARAMS);

        return { ok: true, url: target.toString() };
    }

    if (url.pathname === '/download') {
        const raw = url.searchParams.get('url');

        if (raw === null) {
            return { ok: false, status: 400, message: 'Missing url parameter' };
        }

        let parsed: URL;
        try {
            parsed = new URL(raw);
        } catch {
            return { ok: false, status: 400, message: 'Malformed url parameter' };
        }

        if (
            parsed.origin !== UNSPLASH_API_ORIGIN
            || parsed.username !== ''
            || parsed.password !== ''
            || !DOWNLOAD_PATH.test(parsed.pathname)
        ) {
            return {
                ok: false,
                status: 400,
                message: 'url is not an Unsplash download location',
            };
        }

        parsed.searchParams.delete('client_id');

        return { ok: true, url: parsed.toString() };
    }

    return { ok: false, status: 404, message: 'Not found' };
}

const REFERRAL = '?utm_source=puzzle&utm_medium=referral';

interface CreditSegment {
    text: string;
    href?: string;
    role?: 'photographer' | 'photo';
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

function creditFor(photo: unknown): CreditSegment[] | undefined {
    if (!isRecord(photo) || !isRecord(photo.user) || !isRecord(photo.user.links) || !isRecord(photo.links)) {
        return undefined;
    }
    const name = photo.user.name;
    const profile = photo.user.links.html;
    const page = photo.links.html;
    if (typeof name !== 'string' || typeof profile !== 'string' || typeof page !== 'string') {
        return undefined;
    }
    return [
        { text: 'Photo by ' },
        { text: name, href: `${profile}${REFERRAL}`, role: 'photographer' },
        { text: ' on ' },
        { text: 'Unsplash', href: `${page}${REFERRAL}`, role: 'photo' },
    ];
}

function isPhotoRoute(pathname: string): boolean {
    return pathname === '/random'
        || pathname === '/search'
        || pathname === '/photos'
        || TOPIC_PHOTOS_PATH.test(pathname);
}

export function addCredits(pathname: string, body: string): string {
    if (!isPhotoRoute(pathname)) return body;

    let data: unknown;
    try {
        data = JSON.parse(body);
    } catch {
        return body;
    }

    const photos: unknown[] = pathname === '/search'
        ? (isRecord(data) && Array.isArray(data.results) ? data.results : [])
        : Array.isArray(data) ? data : [data];

    let changed = false;
    for (const photo of photos) {
        const credit = creditFor(photo);
        if (credit !== undefined && isRecord(photo)) {
            photo.credit = credit;
            changed = true;
        }
    }

    return changed ? JSON.stringify(data) : body;
}

export async function handleRequest(
    request: Request,
    env: Env,
    fetchFn: typeof fetch = fetch,
): Promise<Response> {
    const origin = request.headers.get('Origin');

    if (request.method === 'OPTIONS') {
        return new Response(null, {
            status: 204,
            headers: {
                ...corsHeaders(origin),
                'access-control-allow-methods': 'GET, OPTIONS',
                'access-control-max-age': '86400',
            },
        });
    }

    if (request.method !== 'GET') {
        return errorResponse(405, 'Method not allowed', origin);
    }

    const accessKey = env.UNSPLASH_ACCESS_KEY;
    if (!accessKey) {
        return errorResponse(500, 'Proxy not configured', origin);
    }

    const resolved = resolveUpstream(new URL(request.url));

    if (!resolved.ok) {
        return errorResponse(resolved.status, resolved.message, origin);
    }

    let upstream: Response;
    let body: string;

    try {
        upstream = await fetchFn(resolved.url, {
            headers: {
                Authorization: `Client-ID ${accessKey}`,
                'Accept-Version': 'v1',
            },
            signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        });
        body = await upstream.text();
    } catch {
        return errorResponse(502, 'Upstream request failed', origin);
    }

    const headers: Record<string, string> = {
        'content-type': 'application/json',
        ...corsHeaders(origin),
    };

    for (const name of FORWARDED_HEADERS) {
        const value = upstream.headers.get(name);
        if (value !== null) {
            headers[name] = value;
        }
    }

    if (upstream.ok) {
        body = addCredits(new URL(request.url).pathname, body);
    }

    return new Response(
        NULL_BODY_STATUSES.has(upstream.status) ? null : body,
        { status: upstream.status, headers },
    );
}

export default {
    fetch(request: Request, env: Env): Promise<Response> {
        return handleRequest(request, env);
    },
};
