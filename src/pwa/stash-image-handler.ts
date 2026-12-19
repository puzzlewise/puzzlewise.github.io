import { OFFLINE_STASH_CACHE } from '../images/offline-stash-cache.js';

export function isStashImageRequest(url: URL): boolean {
    return url.hostname === 'images.unsplash.com';
}

export function createStashImageHandler(
    cacheStorage: CacheStorage,
    fetchFn: typeof fetch = fetch,
): (options: { request: Request }) => Promise<Response> {
    return async ({ request }) => {
        try {
            const cache = await cacheStorage.open(OFFLINE_STASH_CACHE);
            const cached = await cache.match(request.url);
            if (cached) return cached;
        } catch {
        }
        return fetchFn(request);
    };
}
