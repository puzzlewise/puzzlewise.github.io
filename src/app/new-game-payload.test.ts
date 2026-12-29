/**
 * @vitest-environment jsdom
 */

import { describe, it, expect } from 'vitest';
import { makeGameState } from '../test-helpers/fixtures.js';
import { buildFreshGameData, buildSharedGameData } from './new-game-payload.js';

function freshOpts(overrides = {}) {
    return {
        state: makeGameState({ cutStyle: 'classic' }),
        cutStyle: 'classic',
        rotationMode: 'none' as const,
        orientation: 'landscape' as const,
        oriented: { cols: 8, rows: 6 },
        imageSource: 'random',
        imageCategory: 'any',
        vibrant: false,
        bootFallback: false,
        generation: { mode: 'worker' as const, durationMs: 120 },
        ...overrides,
    };
}

function sharedOpts(overrides = {}) {
    return {
        state: makeGameState({ gridSize: { cols: 4, rows: 7 } }),
        includesProgress: false,
        recipientHadSavedState: false,
        sharedColor: 'none' as const,
        generation: { mode: 'worker' as const, durationMs: 120 },
        ...overrides,
    };
}

describe('buildFreshGameData', () => {
    it('marks the source fresh and reports the oriented grid', () => {
        const data = buildFreshGameData(freshOpts({ oriented: { cols: 6, rows: 8 } }));
        expect(data.source).toBe('fresh');
        expect(data.cols).toBe(6);
        expect(data.rows).toBe(8);
    });

    it('flags a boot-fallback game', () => {
        expect(buildFreshGameData(freshOpts({ bootFallback: true })).bootFallback).toBe(true);
    });

    it('omits bootFallback rather than setting it false', () => {
        expect('bootFallback' in buildFreshGameData(freshOpts())).toBe(false);
    });

    it('adds image fields only for an Unsplash photo', () => {
        const unsplash = makeGameState({ imageUrl: 'https://images.unsplash.com/photo-1' });
        const data = buildFreshGameData(freshOpts({
            state: unsplash, imageCategory: 'nature', vibrant: true,
        }));
        expect(data.imageSource).toBe('unsplash');
        expect(data.imageCategory).toBe('nature');
        expect(data.vibrant).toBe(true);
        expect(data.imagePicked).toBe(false);
    });

    it('reports the page an Unsplash photo was drawn from', () => {
        const unsplash = makeGameState({ imageUrl: 'https://images.unsplash.com/photo-1' });
        const data = buildFreshGameData(freshOpts({
            state: unsplash, pageDraw: { page: 84, knownPages: 166, sourceKind: 'search', topic: '' },
        }));
        expect(data.imagePage).toBe(84);
        expect(data.imagePagesKnown).toBe(166);
    });

    it('omits the page fields when the photo came from no page draw', () => {
        const unsplash = makeGameState({ imageUrl: 'https://images.unsplash.com/photo-1' });
        const data = buildFreshGameData(freshOpts({ state: unsplash }));
        expect('imagePage' in data).toBe(false);
        expect('imagePagesKnown' in data).toBe(false);
    });

    it('reports the photo id for an Unsplash photo with a download location', () => {
        const data = buildFreshGameData(freshOpts({
            state: makeGameState({ imageUrl: 'https://images.unsplash.com/photo-1' }),
            downloadLocation: 'https://api.unsplash.com/photos/abc123/download',
        }));
        expect(data.imagePhotoId).toBe('abc123');
    });

    it('omits imagePhotoId without a download location or for non-Unsplash images', () => {
        expect('imagePhotoId' in buildFreshGameData(freshOpts({
            state: makeGameState({ imageUrl: 'https://images.unsplash.com/photo-1' }),
        }))).toBe(false);
        expect('imagePhotoId' in buildFreshGameData(freshOpts({
            downloadLocation: 'https://api.unsplash.com/photos/abc123/download',
        }))).toBe(false);
    });

    it('reports imagePicked when the player chose a candidate', () => {
        const unsplash = makeGameState({ imageUrl: 'https://images.unsplash.com/photo-1' });
        const data = buildFreshGameData(freshOpts({
            state: unsplash,
            pickedImage: { imageUrl: 'x', imageSize: { width: 1, height: 1 } } as never,
        }));
        expect(data.imagePicked).toBe(true);
    });

    it('omits imageCategory, vibrant, and imagePicked when the source is not Unsplash', () => {
        const data = buildFreshGameData(freshOpts());
        expect('imageCategory' in data).toBe(false);
        expect('vibrant' in data).toBe(false);
        expect('imagePicked' in data).toBe(false);
    });

    it('includes traceSetVersion when the generated state carries one', () => {
        const state = makeGameState({
            cutStyle: 'classic',
            classicConfig: { traceSetVersion: 4 },
        });
        expect(buildFreshGameData(freshOpts({ state })).traceSetVersion).toBe(4);
    });

    it('omits traceSetVersion when the generated state carries none', () => {
        expect('traceSetVersion' in buildFreshGameData(freshOpts())).toBe(false);
    });

    it('stamps generation mode and duration', () => {
        const data = buildFreshGameData(freshOpts({
            generation: { mode: 'worker', durationMs: 250 },
        }));
        expect(data.generationMode).toBe('worker');
        expect(data.generationMs).toBe(250);
        expect(data.generationFallbackReason).toBeUndefined();
    });

    it('stamps the fallback kind and reason only when falling back', () => {
        const data = buildFreshGameData(freshOpts({
            generation: {
                mode: 'sync-fallback',
                durationMs: 900,
                fallbackKind: 'worker-error',
                fallbackReason: 'Generation worker error',
            },
        }));
        expect(data.generationMode).toBe('sync-fallback');
        expect(data.generationFallbackKind).toBe('worker-error');
        expect(data.generationFallbackReason).toBe('Generation worker error');
    });

    it('omits the fallback fields rather than setting them undefined', () => {
        const data = buildFreshGameData(freshOpts({
            generation: { mode: 'worker', durationMs: 250 },
        }));
        expect('generationFallbackKind' in data).toBe(false);
        expect('generationFallbackReason' in data).toBe(false);
    });
});

describe('buildSharedGameData', () => {
    it('marks the source shared and reads geometry off the generated state', () => {
        const data = buildSharedGameData(sharedOpts({
            state: makeGameState({ gridSize: { cols: 4, rows: 7 } }),
            includesProgress: true,
            recipientHadSavedState: false,
            sharedColor: 'adopted',
        }));
        expect(data.source).toBe('shared');
        expect(data.cols).toBe(4);
        expect(data.rows).toBe(7);
        expect(data.includesProgress).toBe(true);
        expect(data.sharedColor).toBe('adopted');
    });

    it('carries why the link\'s progress was refused', () => {
        const data = buildSharedGameData(sharedOpts({ includesProgress: true, progressRefused: 'cut-differs' }));

        expect(data.progressRefused).toBe('cut-differs');
    });

    it('leaves the refusal out when there was none', () => {
        expect('progressRefused' in buildSharedGameData(sharedOpts({ includesProgress: true }))).toBe(false);
    });

    it('derives orientation from the post-transpose grid, squares reading landscape', () => {
        expect(buildSharedGameData(sharedOpts({
            state: makeGameState({ gridSize: { cols: 4, rows: 9 } }),
        })).orientation).toBe('portrait');

        expect(buildSharedGameData(sharedOpts({
            state: makeGameState({ gridSize: { cols: 5, rows: 5 } }),
        })).orientation).toBe('landscape');
    });

    it('includes traceSetVersion when the generated state carries one', () => {
        const state = makeGameState({
            cutStyle: 'classic',
            classicConfig: { traceSetVersion: 5 },
        });
        const data = buildSharedGameData(sharedOpts({ state }));
        expect(data.traceSetVersion).toBe(5);
    });

    it('omits traceSetVersion when the generated state carries none', () => {
        const state = makeGameState({ gridSize: { cols: 4, rows: 7 } });
        const data = buildSharedGameData(sharedOpts({ state }));
        expect('traceSetVersion' in data).toBe(false);
    });

    it('stamps generation mode and duration', () => {
        const data = buildSharedGameData(sharedOpts({
            generation: { mode: 'worker', durationMs: 250 },
        }));
        expect(data.generationMode).toBe('worker');
        expect(data.generationMs).toBe(250);
        expect(data.generationFallbackReason).toBeUndefined();
    });

    it('stamps the fallback kind and reason only when falling back', () => {
        const data = buildSharedGameData(sharedOpts({
            generation: {
                mode: 'sync-fallback',
                durationMs: 900,
                fallbackKind: 'worker-error',
                fallbackReason: 'Generation worker error',
            },
        }));
        expect(data.generationMode).toBe('sync-fallback');
        expect(data.generationFallbackKind).toBe('worker-error');
        expect(data.generationFallbackReason).toBe('Generation worker error');
    });

    it('omits the fallback fields rather than setting them undefined', () => {
        const data = buildSharedGameData(sharedOpts({
            generation: { mode: 'worker', durationMs: 250 },
        }));
        expect('generationFallbackKind' in data).toBe(false);
        expect('generationFallbackReason' in data).toBe(false);
    });
});
