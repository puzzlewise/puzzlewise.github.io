import { BUNDLED_IMAGE_URL, BUNDLED_PORTRAIT_IMAGE_URL } from '../images/bundled-image-urls.js';

export function createBundledPhotoRevalidation(base: string): {
    requestWillFetch: (options: { request: Request }) => Promise<Request>;
} {
    const photoPaths = new Set([
        `${base}${BUNDLED_IMAGE_URL}`,
        `${base}${BUNDLED_PORTRAIT_IMAGE_URL}`,
    ]);
    return {
        requestWillFetch: async ({ request }) => {
            if (!photoPaths.has(new URL(request.url).pathname)) return request;
            return new Request(request, { cache: 'no-cache' });
        },
    };
}
