import { BUNDLED_IMAGE_URL, BUNDLED_PORTRAIT_IMAGE_URL } from './bundled-image.js';

export function classifyImageSource(
    imageUrl: string | null,
): 'unsplash' | 'remote' | 'blank' | 'bundled' | 'fallback' {
    if (imageUrl === null) {
        return 'blank';
    }
    if (imageUrl === BUNDLED_IMAGE_URL || imageUrl === BUNDLED_PORTRAIT_IMAGE_URL) {
        return 'bundled';
    }
    try {
        const url = new URL(imageUrl, window.location.href);
        if (url.host === 'images.unsplash.com') {
            return 'unsplash';
        }
        if ((url.protocol === 'https:' || url.protocol === 'http:') && url.host !== window.location.host) {
            return 'remote';
        }
    } catch {
    }
    return 'fallback';
}

export function resolveNewGameImageSource(
    imageSource: string | undefined,
    imageUrl: string | null,
): 'first-run' | ReturnType<typeof classifyImageSource> {
    return imageSource === 'first-run'
        ? 'first-run'
        : classifyImageSource(imageUrl);
}
