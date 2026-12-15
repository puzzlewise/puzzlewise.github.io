/**
 * `auto=format` makes the CDN pick AVIF or WebP from the request's `Accept`
 * header. The URL's own `fm=jpg` stays as the fallback, which is what a plain
 * `fetch()` gets, so the offline stash stores JPEG.
 */
export function withAutoFormat(url: string): string {
    if (!isUnsplashImageHost(url)) return url;
    return `${url}${url.includes('?') ? '&' : '?'}auto=format`;
}

/** `auto=format` is an Unsplash CDN parameter; another host may reject or sign-check it. */
function isUnsplashImageHost(url: string): boolean {
    try {
        return new URL(url).host === 'images.unsplash.com';
    } catch {
        return false;
    }
}
