export function isSafeHttpUrl(url: string): boolean {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return false;
    }
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
}

const IMAGE_MIME_PREFIX = 'image/';

export function isSafeImageUrl(url: string): boolean {
    if (url === 'blank') return true;
    if (url.trim() === '') return false;

    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return isSameOriginRelative(url);
    }
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return true;
    return parsed.protocol === 'data:'
        && parsed.pathname.slice(0, IMAGE_MIME_PREFIX.length).toLowerCase() === IMAGE_MIME_PREFIX;
}

export function isDataUrl(url: string): boolean {
    try {
        return new URL(url).protocol === 'data:';
    } catch {
        return false;
    }
}

function isSameOriginRelative(url: string): boolean {
    const base = 'https://relative.invalid';
    try {
        return new URL(url, `${base}/`).origin === base;
    } catch {
        return false;
    }
}
