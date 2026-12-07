/**
 * @vitest-environment jsdom
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../images/index.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../images/index.js')>()),
    fetchRandomPhotos: vi.fn(),
}));

vi.mock('../images/offline-stash.js', () => ({
    stashCandidates: vi.fn(),
}));

import { fetchRandomPhotos } from '../images/index.js';
import { stashCandidates } from '../images/offline-stash.js';
import { fetchCandidateImages, CANDIDATE_IMAGE_COUNT } from './fetch-candidate-images.js';

const REGULAR = { baseUrl: 'https://proxy.example', alternative: false };
const ALT = { baseUrl: 'https://alt.example', alternative: true };

function makeResult(n: number) {
    return {
        imageUrl: `https://images.unsplash.com/photo-${n}?w=1080`,
        thumbUrl: `https://images.unsplash.com/photo-${n}?w=400`,
        width: 4000,
        height: 2667,
        photographerName: `Photographer ${n}`,
        photographerUrl: `https://unsplash.com/@p${n}`,
        photoUrl: `https://unsplash.com/photos/${n}`,
        downloadLocation: `https://api.unsplash.com/photos/${n}/download`,
        description: `photo ${n}`,
    };
}

describe('fetchCandidateImages', () => {
    let umamiTrack: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        vi.mocked(fetchRandomPhotos).mockReset();
        vi.mocked(stashCandidates).mockReset().mockResolvedValue([]);
        umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };
    });

    afterEach(() => {
        delete (window as unknown as { umami?: unknown }).umami;
    });

    it('maps results into candidates with 1080-scaled display size', async () => {
        vi.mocked(fetchRandomPhotos).mockResolvedValue([makeResult(1), makeResult(2)]);

        const { candidates, cause, source } = await fetchCandidateImages(REGULAR, 'nature', false, 'landscape');

        expect(candidates).toHaveLength(2);
        expect(cause).toBe('none');
        expect(source).toBe('unsplash');
        expect(candidates[0]).toEqual({
            imageUrl: 'https://images.unsplash.com/photo-1?w=1080',
            thumbUrl: 'https://images.unsplash.com/photo-1?w=400',
            imageSize: { width: 1080, height: Math.round(1080 * (2667 / 4000)) },
            attribution: {
                photographerName: 'Photographer 1',
                photographerUrl: 'https://unsplash.com/@p1',
                photoUrl: 'https://unsplash.com/photos/1',
            },
            downloadLocation: 'https://api.unsplash.com/photos/1/download',
            description: 'photo 1',
        });
    });

    it('keeps the page draw on each candidate', async () => {
        vi.mocked(fetchRandomPhotos).mockResolvedValue([{ ...makeResult(1), pageDraw: { page: 12, knownPages: 166, sourceKind: 'search', topic: '' } }]);

        const { candidates } = await fetchCandidateImages(REGULAR, 'nature', false, 'landscape');

        expect(candidates[0].pageDraw).toEqual({ page: 12, knownPages: 166, sourceKind: 'search', topic: '' });
    });

    it('passes the category query, count, and orientation through', async () => {
        vi.mocked(fetchRandomPhotos).mockResolvedValue([makeResult(1)]);

        await fetchCandidateImages(REGULAR, 'nature', true, 'portrait');

        expect(fetchRandomPhotos).toHaveBeenCalledWith(
            'https://proxy.example',
            CANDIDATE_IMAGE_COUNT,
            fetch,
            'nature vibrant colorful',
            'portrait',
            { caller: 'picker', imageCategory: 'nature', vibrant: true, custom: false },
            { onDraw: expect.any(Function), ignorePageCounts: false },
        );
    });

    it('uses the query override in place of the category query', async () => {
        vi.mocked(fetchRandomPhotos).mockResolvedValue([makeResult(1)]);

        await fetchCandidateImages(REGULAR, 'nature', false, 'landscape', 'red bicycles');

        expect(fetchRandomPhotos).toHaveBeenCalledWith(
            'https://proxy.example',
            CANDIDATE_IMAGE_COUNT,
            fetch,
            'red bicycles',
            'landscape',
            { caller: 'picker', imageCategory: 'nature', vibrant: false, custom: true },
            { onDraw: expect.any(Function), ignorePageCounts: false },
        );
    });

    it('appends the vibrant terms to the query override', async () => {
        vi.mocked(fetchRandomPhotos).mockResolvedValue([makeResult(1)]);

        await fetchCandidateImages(REGULAR, 'nature', true, 'portrait', 'red bicycles');

        expect(fetchRandomPhotos).toHaveBeenCalledWith(
            'https://proxy.example',
            CANDIDATE_IMAGE_COUNT,
            fetch,
            'red bicycles vibrant colorful',
            'portrait',
            { caller: 'picker', imageCategory: 'nature', vibrant: true, custom: true },
            { onDraw: expect.any(Function), ignorePageCounts: false },
        );
    });

    it('falls back to the category query when the override is blank', async () => {
        vi.mocked(fetchRandomPhotos).mockResolvedValue([makeResult(1)]);

        await fetchCandidateImages(REGULAR, 'nature', false, 'landscape', '   ');

        expect(fetchRandomPhotos).toHaveBeenCalledWith(
            'https://proxy.example',
            CANDIDATE_IMAGE_COUNT,
            fetch,
            'nature',
            'landscape',
            { caller: 'picker', imageCategory: 'nature', vibrant: false, custom: false },
            { onDraw: expect.any(Function), ignorePageCounts: false },
        );
    });

    it('carries the draw on a failed fetch', async () => {
        const draw = { page: 7, knownPages: 166, sourceKind: 'topic', topic: 'film' } as const;
        vi.mocked(fetchRandomPhotos).mockImplementation(async (...args) => {
            args[6]?.onDraw?.(draw);
            return undefined;
        });

        expect(await fetchCandidateImages(REGULAR, 'any', false, 'landscape'))
            .toEqual({ candidates: [], cause: 'http-error', source: 'none', draw });
    });

    it('reports an http-error cause when the fetch yields nothing', async () => {
        vi.mocked(fetchRandomPhotos).mockResolvedValue(undefined);

        expect(await fetchCandidateImages(REGULAR, 'any', false, 'landscape'))
            .toEqual({ candidates: [], cause: 'http-error', source: 'none' });
    });

    it('reports an empty-page cause when the fetch returns an empty array', async () => {
        vi.mocked(fetchRandomPhotos).mockResolvedValue([]);

        expect(await fetchCandidateImages(REGULAR, 'any', false, 'landscape'))
            .toEqual({ candidates: [], cause: 'empty-page', source: 'none' });
    });

    it("reports a blocked cause when the page's photos were all blocked", async () => {
        vi.mocked(fetchRandomPhotos).mockResolvedValue('blocked');

        expect(await fetchCandidateImages(REGULAR, 'any', false, 'landscape'))
            .toEqual({ candidates: [], cause: 'blocked', source: 'none' });
    });

    it('reports a threw cause and warns when the fetch throws', async () => {
        vi.mocked(fetchRandomPhotos).mockRejectedValue(new Error('network down'));

        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        expect(await fetchCandidateImages(REGULAR, 'any', false, 'landscape'))
            .toEqual({ candidates: [], cause: 'threw', source: 'none' });
        expect(warnSpy).toHaveBeenCalled();
        warnSpy.mockRestore();
    });

    const stashEntry = {
        imageUrl: 'https://images.unsplash.com/photo-stash?w=1080',
        thumbUrl: 'https://images.unsplash.com/photo-stash?w=400',
        imageSize: { width: 1080, height: 720 },
        attribution: {
            photographerName: 'Ada',
            photographerUrl: 'https://u.example/ada',
            photoUrl: 'https://p.example/1',
        },
        downloadLocation: 'https://api.unsplash.com/photos/stash/download',
        orientation: 'landscape' as const,
    };

    it('fetches through an alternative proxy without page counts and tags the results', async () => {
        vi.mocked(fetchRandomPhotos).mockResolvedValue([makeResult(1), makeResult(2)]);

        const { candidates } = await fetchCandidateImages(ALT, 'nature', false, 'landscape');

        expect(vi.mocked(fetchRandomPhotos).mock.calls[0][0]).toBe('https://alt.example');
        expect(vi.mocked(fetchRandomPhotos).mock.calls[0][6]).toMatchObject({ ignorePageCounts: true });
        expect(candidates.map((c) => c.fromAlternativeProxy)).toEqual([true, true]);
    });

    it('leaves results from the regular proxy untagged and using page counts', async () => {
        vi.mocked(fetchRandomPhotos).mockResolvedValue([makeResult(1)]);

        const { candidates } = await fetchCandidateImages(REGULAR, 'nature', false, 'landscape');

        expect(vi.mocked(fetchRandomPhotos).mock.calls[0][6]?.ignorePageCounts).toBeFalsy();
        expect(candidates[0]).not.toHaveProperty('fromAlternativeProxy');
    });

    it('leaves stash fallback candidates untagged when the alternative proxy fails', async () => {
        vi.mocked(fetchRandomPhotos).mockResolvedValue(undefined);
        vi.mocked(stashCandidates).mockResolvedValue([stashEntry]);

        const { candidates } = await fetchCandidateImages(ALT, 'nature', false, 'landscape');

        expect(candidates).toEqual([stashEntry]);
        expect(candidates[0]).not.toHaveProperty('fromAlternativeProxy');
    });

    it('serves stash candidates when the fetch throws', async () => {
        vi.mocked(fetchRandomPhotos).mockRejectedValue(new Error('network down'));
        vi.mocked(stashCandidates).mockResolvedValue([stashEntry]);
        vi.spyOn(console, 'warn').mockImplementation(() => {});

        const result = await fetchCandidateImages(REGULAR, 'nature', true, 'landscape');

        expect(result).toEqual({ candidates: [stashEntry], cause: 'threw', source: 'stash' });
        expect(vi.mocked(stashCandidates)).toHaveBeenCalledWith('landscape', CANDIDATE_IMAGE_COUNT);
        expect(umamiTrack).toHaveBeenCalledWith('image-stash-fallback', {
            imageCategory: 'nature',
            orientation: 'landscape',
            vibrant: true,
            hit: true,
            cause: 'fetch-failed',
        });
    });

    it('serves stash candidates when the fetch yields nothing', async () => {
        vi.mocked(fetchRandomPhotos).mockResolvedValue(undefined);
        vi.mocked(stashCandidates).mockResolvedValue([stashEntry]);

        expect(await fetchCandidateImages(REGULAR, 'any', false, 'landscape'))
            .toEqual({ candidates: [stashEntry], cause: 'http-error', source: 'stash' });
    });

    it('reports a stash miss when the fetch fails and the stash is empty', async () => {
        vi.mocked(fetchRandomPhotos).mockResolvedValue(undefined);

        expect(await fetchCandidateImages(REGULAR, 'any', false, 'portrait'))
            .toEqual({ candidates: [], cause: 'http-error', source: 'none' });
        expect(umamiTrack).toHaveBeenCalledWith('image-stash-fallback', {
            imageCategory: 'any',
            orientation: 'portrait',
            vibrant: false,
            hit: false,
            cause: 'no-candidates',
        });
    });

    it('does not consult the stash when the fetch succeeds', async () => {
        vi.mocked(fetchRandomPhotos).mockResolvedValue([makeResult(1)]);

        await fetchCandidateImages(REGULAR, 'any', false, 'landscape');

        expect(vi.mocked(stashCandidates)).not.toHaveBeenCalled();
    });
});
