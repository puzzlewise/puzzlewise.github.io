export function withAutoFormat(url: string): string {
    if (!isUnsplashImageHost(url)) return url;
    return `${url}${url.includes('?') ? '&' : '?'}auto=format`;
}

function isUnsplashImageHost(url: string): boolean {
    try {
        return new URL(url).host === 'images.unsplash.com';
    } catch {
        return false;
    }
}
