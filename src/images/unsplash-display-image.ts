import type { PageDraw, UnsplashImageResult } from './unsplash.js';
import type { ImageAttribution } from '../model/types.js';

export interface DisplayImage {
    imageUrl: string;
    imageSize: { width: number; height: number };
    attribution: ImageAttribution;
    downloadLocation: string;
    pageDraw?: PageDraw;
    fromAlternativeProxy?: true;
    servedBy?: string;
}

export interface CandidateImage extends DisplayImage {
    thumbUrl: string;
    description?: string;
}

export type CandidateCause = 'none' | 'http-error' | 'blocked' | 'empty-page' | 'threw';

export interface CandidateFetchResult {
    candidates: CandidateImage[];
    cause: CandidateCause;
    source: 'unsplash' | 'stash' | 'none';
    draw?: PageDraw;
}

export const CANDIDATE_COUNT = 4;

export const UNSPLASH_REGULAR_WIDTH_PX = 1080;

export function toDisplayImage(result: UnsplashImageResult): DisplayImage {
    const aspectRatio = result.height / result.width;
    const image: DisplayImage = {
        imageUrl: result.imageUrl,
        imageSize: {
            width: UNSPLASH_REGULAR_WIDTH_PX,
            height: Math.round(UNSPLASH_REGULAR_WIDTH_PX * aspectRatio),
        },
        attribution: {
            photographerName: result.photographerName,
            photographerUrl: result.photographerUrl,
            photoUrl: result.photoUrl,
        },
        downloadLocation: result.downloadLocation,
    };
    if (result.fromAlternativeProxy) image.fromAlternativeProxy = true;
    if (result.credit !== undefined) image.attribution.credit = result.credit;
    if (result.servedBy !== undefined) image.servedBy = result.servedBy;
    return image;
}
