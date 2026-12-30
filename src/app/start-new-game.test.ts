/**
 * @vitest-environment jsdom
 */

import { describe, it, expect, beforeEach, afterEach, vi, type Mock, type MockInstance } from 'vitest';
import type { GameState } from '../model/types.js';
import type { ReplacedGameData } from '../analytics/index.js';
import { makeGameState } from '../test-helpers/fixtures.js';
import { diagnostics } from '../diagnostics.js';

vi.mock('../ui/index.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../ui/index.js')>()),
    showLoadingOverlay: vi.fn(),
    hideLoadingOverlay: vi.fn(),
    yieldForPaint: vi.fn(async () => {}),
}));
vi.mock('../images/index.js', () => ({
    getImageProxyBaseUrl: vi.fn(),
    resolveImageProxy: vi.fn(),
    triggerPhotoDownload: vi.fn(async () => {}),
}));
vi.mock('../puzzle/topology/traced-tab-loader.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../puzzle/topology/traced-tab-loader.js')>();
    return { ...actual, preloadTracedTabGenerator: vi.fn(async () => {}) };
});
vi.mock('./resolve-image.js', () => ({ resolveUnsplashImage: vi.fn() }));
vi.mock('../game/index.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../game/index.js')>();
    return { ...actual, createNewGameAsync: vi.fn(actual.createNewGameAsync) };
});

import { showLoadingOverlay, hideLoadingOverlay, yieldForPaint } from '../ui/index.js';
import { getImageProxyBaseUrl, resolveImageProxy, triggerPhotoDownload } from '../images/index.js';

function useRegularProxy(): void {
    vi.mocked(getImageProxyBaseUrl).mockReturnValue('https://proxy.example');
    vi.mocked(resolveImageProxy).mockReturnValue({ baseUrl: 'https://proxy.example', alternative: false });
}
import { preloadTracedTabGenerator } from '../puzzle/topology/traced-tab-loader.js';
import { CURRENT_TRACE_SET_VERSION } from '../puzzle/composable/traces/trace-set-version.js';
import { resolveUnsplashImage } from './resolve-image.js';
import { createNewGameAsync, GenerationCanceledError } from '../game/index.js';
import { startNewGame, type StartNewGameDeps, type StartNewGameOptions } from './start-new-game.js';

const realCreateNewGameAsync = vi.mocked(createNewGameAsync).getMockImplementation()!;

function noTracedTabsOptions(overrides: Partial<StartNewGameOptions> = {}): StartNewGameOptions {
    return {
        cutStyle: 'composable',
        composableConfig: { tabGenerator: 'classic' },
        imageSource: 'blank',
        ...overrides,
    };
}

describe('startNewGame', () => {
    let umamiTrack: ReturnType<typeof vi.fn>;
    let install: Mock<(state: GameState) => void>;
    let resetViewport: Mock<() => void>;
    let fitView: Mock<(state: GameState) => void>;
    let persistNewPuzzle: Mock<(state: GameState) => void>;
    let onGameAnalytics: Mock<(data: unknown, state: GameState) => void>;
    let replacedGameAnalytics: Mock<() => ReplacedGameData | undefined>;
    let prefetchPhoto: Mock<(url: string) => void>;
    let deps: StartNewGameDeps;
    let warnSpy: MockInstance<typeof diagnostics.warn> | undefined;

    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(getImageProxyBaseUrl).mockReturnValue(undefined);
        vi.mocked(resolveImageProxy).mockReturnValue(undefined);
        vi.mocked(preloadTracedTabGenerator).mockResolvedValue(undefined);
        vi.mocked(resolveUnsplashImage).mockResolvedValue(null);
        vi.mocked(createNewGameAsync).mockImplementation(realCreateNewGameAsync);

        umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };

        install = vi.fn();
        resetViewport = vi.fn();
        fitView = vi.fn();
        persistNewPuzzle = vi.fn();
        onGameAnalytics = vi.fn();
        replacedGameAnalytics = vi.fn(() => undefined);
        prefetchPhoto = vi.fn();
        deps = {
            container: document.createElement('div'),
            session: { install },
            resetViewport,
            fitView,
            persistNewPuzzle,
            onGameAnalytics,
            replacedGameAnalytics,
            hasPlayableGame: () => false,
            prefetchPhoto,
        };
    });

    afterEach(() => {
        warnSpy?.mockRestore();
        warnSpy = undefined;
        delete (window as unknown as { umami?: unknown }).umami;
    });

    it('installs a blank puzzle with no image', async () => {
        await startNewGame({ cols: 2, rows: 2 }, noTracedTabsOptions(), deps);

        const state = install.mock.calls.at(-1)![0];
        expect(state.imageUrl).toBeNull();
        expect(state.imageSize).toEqual({ width: 1080, height: 720 });
    });

    it('installs a puzzle, fits the view and persists it', async () => {
        await startNewGame({ cols: 2, rows: 2 }, noTracedTabsOptions(), deps);

        expect(install).toHaveBeenCalledTimes(1);
        expect(fitView).toHaveBeenCalled();
        expect(persistNewPuzzle.mock.calls[0][0]).toBe(install.mock.calls[0][0]);
        expect(resetViewport).toHaveBeenCalled();
        const createOrder = vi.mocked(createNewGameAsync).mock.invocationCallOrder[0];
        const resetOrder = vi.mocked(resetViewport).mock.invocationCallOrder[0];
        const installOrder = vi.mocked(install).mock.invocationCallOrder[0];
        expect(createOrder).toBeLessThan(resetOrder);
        expect(resetOrder).toBeLessThan(installOrder);
    });

    it('forwards the requested seed to generation so __newComposableGame({ seed }) rebuilds the same puzzle', async () => {
        await startNewGame({ cols: 2, rows: 2 }, noTracedTabsOptions({ seed: 12345 }), deps);

        expect(install.mock.calls[0][0].seed).toBe(12345);
    });

    it('shows the loading overlay and always hides it', async () => {
        await startNewGame({ cols: 2, rows: 2 }, noTracedTabsOptions(), deps);
        expect(showLoadingOverlay).toHaveBeenCalled();
        expect(hideLoadingOverlay).toHaveBeenCalled();
    });

    it('hides the loading overlay even when generation throws', async () => {
        install.mockImplementation(() => {
            throw new Error('install boom');
        });

        await expect(
            startNewGame({ cols: 2, rows: 2 }, noTracedTabsOptions(), deps),
        ).rejects.toThrow('install boom');
        expect(hideLoadingOverlay).toHaveBeenCalled();
    });

    it('reports new-game-started with the fresh source, and records it as the current analytics', async () => {
        await startNewGame({ cols: 2, rows: 2 }, noTracedTabsOptions(), deps);
        expect(umamiTrack).toHaveBeenCalledWith(
            'new-game-started',
            expect.objectContaining({ source: 'fresh' }),
        );
        expect(onGameAnalytics).toHaveBeenCalledWith(
            expect.objectContaining({ source: 'fresh' }),
            expect.anything(),
        );
        expect(onGameAnalytics.mock.calls[0][1]).toBe(install.mock.calls[0][0]);
        expect(vi.mocked(install).mock.invocationCallOrder[0]).toBeLessThan(
            vi.mocked(onGameAnalytics).mock.invocationCallOrder[0],
        );
        expect(umamiTrack).toHaveBeenCalledTimes(1);
        expect(umamiTrack.mock.calls[0][1]).not.toHaveProperty('bootFallback');
    });

    it('reports the game it replaced on new-game-started only', async () => {
        const replaced: ReplacedGameData = {
            replacedProgress: 0.5,
            replacedCompleted: false,
            replacedPieceCount: 24,
            replacedCutStyle: 'triangles',
            replacedElapsedMs: 60_000,
        };
        replacedGameAnalytics.mockReturnValue(replaced);

        await startNewGame({ cols: 2, rows: 2 }, noTracedTabsOptions(), deps);

        expect(umamiTrack).toHaveBeenCalledWith(
            'new-game-started',
            expect.objectContaining({ source: 'fresh', ...replaced }),
        );
        expect(onGameAnalytics.mock.calls[0][0]).not.toHaveProperty('replacedProgress');
    });

    it('reads the replaced game before the new one is installed', async () => {
        await startNewGame({ cols: 2, rows: 2 }, noTracedTabsOptions(), deps);

        expect(replacedGameAnalytics.mock.invocationCallOrder[0])
            .toBeLessThan(install.mock.invocationCallOrder[0]);
    });

    it('reports no replaced game when there was none', async () => {
        await startNewGame({ cols: 2, rows: 2 }, noTracedTabsOptions(), deps);

        expect(umamiTrack.mock.calls[0][1]).not.toHaveProperty('replacedProgress');
    });

    it('never loads the traced chunk on the main thread', async () => {
        vi.mocked(createNewGameAsync).mockResolvedValue(makeAsyncGenerationResult());
        await startNewGame({ cols: 2, rows: 2 }, { cutStyle: 'classic', imageSource: 'blank' }, deps);
        expect(preloadTracedTabGenerator).not.toHaveBeenCalled();
    });

    it('asks for traced Classic on an ordinary start', async () => {
        vi.mocked(createNewGameAsync).mockResolvedValue(makeAsyncGenerationResult());
        await startNewGame({ cols: 2, rows: 2 }, { cutStyle: 'classic', imageSource: 'blank' }, deps);
        expect(vi.mocked(createNewGameAsync).mock.calls[0][4]).toMatchObject({
            cutStyle: 'classic',
            classicConfig: { traceSetVersion: CURRENT_TRACE_SET_VERSION },
        });
    });

    it('asks for legacy Classic on a boot-fallback start, whatever style was requested', async () => {
        await startNewGame({ cols: 2, rows: 2 }, { cutStyle: 'wavy', bootFallback: true, imageSource: 'blank' }, deps);
        const options = vi.mocked(createNewGameAsync).mock.calls[0][4]!;
        expect(options.cutStyle).toBe('classic');
        expect(options).not.toHaveProperty('classicConfig');
    });

    it('rejects a Classic start whose generation fails, installing nothing', async () => {
        const failure = new Error('chunk boom');
        vi.mocked(createNewGameAsync).mockRejectedValue(failure);
        await expect(
            startNewGame({ cols: 2, rows: 2 }, { cutStyle: 'classic', imageSource: 'blank' }, deps),
        ).rejects.toBe(failure);
        expect(install).not.toHaveBeenCalled();
        expect(umamiTrack).not.toHaveBeenCalledWith('new-game-started', expect.anything());
    });

    it('leaves the pan and zoom alone when generation fails, since the player keeps the puzzle they had', async () => {
        vi.mocked(createNewGameAsync).mockRejectedValue(new Error('chunk boom'));

        await expect(
            startNewGame({ cols: 2, rows: 2 }, { cutStyle: 'classic', imageSource: 'blank' }, deps),
        ).rejects.toThrow('chunk boom');

        expect(resetViewport).not.toHaveBeenCalled();
    });

    it('flags a boot-fallback game in analytics', async () => {
        await startNewGame({ cols: 2, rows: 2 }, { bootFallback: true, imageSource: 'blank' }, deps);
        expect(umamiTrack).toHaveBeenCalledWith(
            'new-game-started',
            expect.objectContaining({ bootFallback: true }),
        );
    });

    it('skips the proxy-URL lookup for a blank puzzle', async () => {
        await startNewGame({ cols: 2, rows: 2 }, noTracedTabsOptions(), deps);
        expect(getImageProxyBaseUrl).not.toHaveBeenCalled();
    });

    it('skips the proxy-URL lookup for the first-run puzzle', async () => {
        await startNewGame({ cols: 2, rows: 2 }, noTracedTabsOptions({ imageSource: 'first-run' }), deps);
        expect(getImageProxyBaseUrl).not.toHaveBeenCalled();
    });

    it("reports a first-run start as first-run on new-game-started, though its bundled image classifies by URL as bundled", async () => {
        await startNewGame({ cols: 2, rows: 2 }, noTracedTabsOptions({ imageSource: 'first-run' }), deps);

        expect(umamiTrack).toHaveBeenCalledWith(
            'new-game-started',
            expect.objectContaining({ imageSource: 'first-run' }),
        );
    });

    it('uses a player-picked photo directly, without a second Unsplash fetch', async () => {
        useRegularProxy();
        const picked = makeCandidateImage();

        await startNewGame(
            { cols: 2, rows: 2 },
            noTracedTabsOptions({ imageSource: undefined, pickedImage: picked }),
            deps,
        );

        expect(resolveUnsplashImage).not.toHaveBeenCalled();
        expect(triggerPhotoDownload).toHaveBeenCalledWith(
            picked.downloadLocation,
            'https://proxy.example',
        );
    });

    it('resolves through the alternative proxy and reports its photo to that proxy only', async () => {
        useRegularProxy();
        vi.mocked(resolveImageProxy).mockReturnValue({ baseUrl: 'https://alt.example', alternative: true });
        const resolved = { ...makeCandidateImage(), fromAlternativeProxy: true as const, servedBy: 'https://alt.example' };
        vi.mocked(resolveUnsplashImage).mockResolvedValue(resolved);

        await startNewGame(
            { cols: 2, rows: 2 },
            noTracedTabsOptions({ imageSource: undefined, altProxyUrl: 'https://alt.example' }),
            deps,
        );

        expect(resolveImageProxy).toHaveBeenCalledWith('https://alt.example');
        expect(vi.mocked(resolveUnsplashImage).mock.calls[0][0])
            .toEqual({ baseUrl: 'https://alt.example', alternative: true });
        expect(vi.mocked(triggerPhotoDownload).mock.calls).toEqual([[resolved.downloadLocation, 'https://alt.example']]);
    });

    it('reports a picked alternative-proxy photo to that proxy only', async () => {
        useRegularProxy();
        const picked = { ...makeCandidateImage(), fromAlternativeProxy: true as const, servedBy: 'https://alt.example' };

        await startNewGame(
            { cols: 2, rows: 2 },
            noTracedTabsOptions({ imageSource: undefined, pickedImage: picked }),
            deps,
        );

        expect(vi.mocked(triggerPhotoDownload).mock.calls).toEqual([[picked.downloadLocation, 'https://alt.example']]);
    });

    it('reports a picked regular-proxy photo to the proxy that served it', async () => {
        useRegularProxy();
        const picked = { ...makeCandidateImage(), servedBy: 'https://proxy.example' };

        await startNewGame(
            { cols: 2, rows: 2 },
            noTracedTabsOptions({ imageSource: undefined, pickedImage: picked, altProxyUrl: 'https://alt.example' }),
            deps,
        );

        expect(vi.mocked(triggerPhotoDownload).mock.calls).toEqual([[picked.downloadLocation, 'https://proxy.example']]);
    });

    it('never sends the serving proxy URL to analytics', async () => {
        useRegularProxy();
        const picked = { ...makeCandidateImage(), fromAlternativeProxy: true as const, servedBy: 'https://alt.example' };

        await startNewGame(
            { cols: 2, rows: 2 },
            noTracedTabsOptions({ imageSource: undefined, pickedImage: picked }),
            deps,
        );

        expect(JSON.stringify(onGameAnalytics.mock.calls)).not.toContain('alt.example');
        expect(JSON.stringify(umamiTrack.mock.calls)).not.toContain('alt.example');
    });

    it('reports an untagged fallback photo to the regular proxy while an alternative is set', async () => {
        useRegularProxy();
        const picked = makeCandidateImage();

        await startNewGame(
            { cols: 2, rows: 2 },
            noTracedTabsOptions({ imageSource: undefined, pickedImage: picked, altProxyUrl: 'https://alt.example' }),
            deps,
        );

        expect(triggerPhotoDownload).toHaveBeenCalledWith(picked.downloadLocation, 'https://proxy.example');
    });

    it("reports the picked photo's id on new-game-started", async () => {
        useRegularProxy();

        await startNewGame(
            { cols: 2, rows: 2 },
            noTracedTabsOptions({ imageSource: undefined, pickedImage: makeCandidateImage() }),
            deps,
        );

        expect(umamiTrack).toHaveBeenCalledWith('new-game-started', expect.objectContaining({
            imagePhotoId: 'abc123',
        }));
    });

    it("reports a picked photo's page draw on new-game-started", async () => {
        useRegularProxy();
        const picked = { ...makeCandidateImage(), pageDraw: { page: 9, knownPages: 166, sourceKind: 'search' as const, topic: '' } };

        await startNewGame(
            { cols: 2, rows: 2 },
            noTracedTabsOptions({ imageSource: undefined, pickedImage: picked }),
            deps,
        );

        expect(umamiTrack).toHaveBeenCalledWith('new-game-started', expect.objectContaining({
            imagePage: 9,
            imagePagesKnown: 166,
        }));
    });

    it("reports a Surprise me photo's page draw on new-game-started", async () => {
        useRegularProxy();
        vi.mocked(resolveUnsplashImage).mockResolvedValue({
            ...makeCandidateImage(),
            pageDraw: { page: 3, knownPages: 0, sourceKind: 'search', topic: '' },
        });

        await startNewGame({ cols: 2, rows: 2 }, noTracedTabsOptions({ imageSource: undefined }), deps);

        expect(umamiTrack).toHaveBeenCalledWith('new-game-started', expect.objectContaining({
            imagePage: 3,
            imagePagesKnown: 0,
        }));
    });

    describe.each(['picked', 'resolved'] as const)('with a %s photo', (origin) => {
        function startWith(photo: ReturnType<typeof makeCandidateImage> & { fromAlternativeProxy?: true }): Promise<void> {
            useRegularProxy();
            if (origin === 'resolved') vi.mocked(resolveUnsplashImage).mockResolvedValue(photo);
            return startNewGame(
                { cols: 2, rows: 2 },
                noTracedTabsOptions({
                    imageSource: undefined,
                    pickedImage: origin === 'picked' ? photo : undefined,
                }),
                deps,
            );
        }

        it('installs the photo with its size and credit', async () => {
            const photo = makeCandidateImage();

            await startWith(photo);

            expect(install.mock.calls[0][0]).toMatchObject({
                imageUrl: photo.imageUrl,
                imageSize: photo.imageSize,
                attribution: photo.attribution,
            });
        });

        it('reports no download when an alternative-proxy photo does not name its proxy', async () => {
            await startWith({ ...makeCandidateImage(), fromAlternativeProxy: true });

            expect(triggerPhotoDownload).not.toHaveBeenCalled();
        });
    });

    it('prefetches the photo before generation starts', async () => {
        vi.mocked(createNewGameAsync).mockResolvedValue(makeAsyncGenerationResult());
        const picked = makeCandidateImage();

        await startNewGame({ cols: 2, rows: 2 }, { cutStyle: 'wavy', pickedImage: picked }, deps);

        expect(prefetchPhoto).toHaveBeenCalledWith(picked.imageUrl);
        expect(prefetchPhoto.mock.invocationCallOrder[0])
            .toBeLessThan(vi.mocked(createNewGameAsync).mock.invocationCallOrder[0]);
    });

    it('prefetches the resolved Unsplash photo', async () => {
        useRegularProxy();
        vi.mocked(resolveUnsplashImage).mockResolvedValue({ ...makeCandidateImage(), imageUrl: 'https://images.example/resolved.jpg' });
        vi.mocked(createNewGameAsync).mockResolvedValue(makeAsyncGenerationResult());

        await startNewGame({ cols: 2, rows: 2 }, { cutStyle: 'wavy' }, deps);

        expect(prefetchPhoto).toHaveBeenCalledTimes(1);
        expect(prefetchPhoto).toHaveBeenCalledWith('https://images.example/resolved.jpg');
    });

    it('prefetches nothing for a blank puzzle', async () => {
        await startNewGame({ cols: 2, rows: 2 }, noTracedTabsOptions(), deps);

        expect(prefetchPhoto).not.toHaveBeenCalled();
    });

    it('passes the query override through to the Unsplash resolve', async () => {
        useRegularProxy();
        vi.mocked(createNewGameAsync).mockResolvedValue(makeAsyncGenerationResult());

        await startNewGame(
            { cols: 2, rows: 2 },
            { cutStyle: 'wavy', imageCategory: 'nature', vibrant: true, queryOverride: 'red bicycles' },
            deps,
        );

        expect(resolveUnsplashImage).toHaveBeenCalledWith(
            { baseUrl: 'https://proxy.example', alternative: false }, 'nature', true, expect.any(String), expect.anything(), 'red bicycles',
        );
    });

    it('yields for paint before generation starts', async () => {
        await startNewGame({ cols: 2, rows: 2 }, noTracedTabsOptions(), deps);

        const yieldOrder = vi.mocked(yieldForPaint).mock.invocationCallOrder[0];
        const createOrder = vi.mocked(createNewGameAsync).mock.invocationCallOrder[0];
        expect(yieldOrder).toBeLessThan(createOrder);
    });

    it('holds generation until the paint yield settles so the loading overlay shows before a synchronous fallback blocks the main thread', async () => {
        let releasePaint!: () => void;
        vi.mocked(yieldForPaint).mockImplementationOnce(
            () => new Promise<void>((resolve) => { releasePaint = resolve; }),
        );

        const started = startNewGame({ cols: 2, rows: 2 }, noTracedTabsOptions(), deps);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(yieldForPaint).toHaveBeenCalledTimes(1);
        expect(createNewGameAsync).not.toHaveBeenCalled();

        releasePaint();
        await started;
        expect(createNewGameAsync).toHaveBeenCalledTimes(1);
    });

    it('reports piece-count-mismatch with repro params when generation flags one', async () => {
        warnSpy = vi.spyOn(diagnostics, 'warn').mockImplementation(() => {});
        vi.mocked(createNewGameAsync).mockImplementation(async (imageUrl, imageSize, viewport, grid, options, signal) => {
            options?.onPieceCountMismatch?.({ expected: 4, actual: 2, baseCutId: 'sine' });
            return realCreateNewGameAsync(imageUrl, imageSize, viewport, grid, options, signal);
        });

        await startNewGame({ cols: 2, rows: 2 }, noTracedTabsOptions(), deps);

        expect(umamiTrack).toHaveBeenCalledWith('piece-count-mismatch', expect.objectContaining({
            source: 'fresh',
            expected: 4,
            actual: 2,
            baseCut: 'sine',
            cols: 2,
            rows: 2,
        }));
        const tracked = umamiTrack.mock.calls
            .find(([name]) => name === 'piece-count-mismatch')?.[1];
        expect(warnSpy).toHaveBeenCalledWith('[piece-count] repro params', tracked);
    });

    it('threads a non-default source through to the mismatch event', async () => {
        warnSpy = vi.spyOn(diagnostics, 'warn').mockImplementation(() => {});
        vi.mocked(createNewGameAsync).mockImplementation(async (imageUrl, imageSize, viewport, grid, options, signal) => {
            options?.onPieceCountMismatch?.({ expected: 4, actual: 2, baseCutId: 'sine' });
            return realCreateNewGameAsync(imageUrl, imageSize, viewport, grid, options, signal);
        });

        await startNewGame({ cols: 2, rows: 2 }, noTracedTabsOptions(), deps, 'dev');

        expect(umamiTrack).toHaveBeenCalledWith(
            'piece-count-mismatch',
            expect.objectContaining({ source: 'dev' }),
        );
    });

    it('never reports the image URL on the mismatch event', async () => {
        warnSpy = vi.spyOn(diagnostics, 'warn').mockImplementation(() => {});
        vi.mocked(createNewGameAsync).mockImplementation(async (imageUrl, imageSize, viewport, grid, options, signal) => {
            options?.onPieceCountMismatch?.({ expected: 4, actual: 2, baseCutId: 'sine' });
            return realCreateNewGameAsync(imageUrl, imageSize, viewport, grid, options, signal);
        });

        useRegularProxy();
        await startNewGame(
            { cols: 2, rows: 2 },
            noTracedTabsOptions({ imageSource: undefined, pickedImage: makeCandidateImage() }),
            deps,
        );
        expect(install.mock.calls.at(-1)?.[0].imageUrl).toContain('https://');

        const call = umamiTrack.mock.calls.find(([name]) => name === 'piece-count-mismatch');
        expect(call).toBeDefined();
        expect(JSON.stringify(call?.[1])).not.toContain('http');
    });

    it('reports nothing for a healthy puzzle', async () => {
        await startNewGame({ cols: 2, rows: 2 }, noTracedTabsOptions(), deps);
        const names = umamiTrack.mock.calls.map(([name]) => name);
        expect(names).not.toContain('piece-count-mismatch');
    });

    it('stamps generationMode and generationMs on new-game-started', async () => {
        await startNewGame({ cols: 2, rows: 2 }, noTracedTabsOptions(), deps);

        expect(umamiTrack).toHaveBeenCalledWith('new-game-started', expect.objectContaining({
            generationMode: 'sync-fallback',
            generationMs: expect.any(Number),
        }));
    });

    it('passes onCancel to the overlay only when a game is installed', async () => {
        await startNewGame(
            { cols: 2, rows: 2 },
            noTracedTabsOptions(),
            { ...deps, hasPlayableGame: () => true },
        );
        expect(vi.mocked(showLoadingOverlay).mock.calls[0][1]?.onCancel).toBeTypeOf('function');

        vi.mocked(showLoadingOverlay).mockClear();
        await startNewGame(
            { cols: 2, rows: 2 },
            noTracedTabsOptions(),
            { ...deps, hasPlayableGame: () => false },
        );
        expect(vi.mocked(showLoadingOverlay).mock.calls[0][1]?.onCancel).toBeUndefined();
    });

    it.each([
        ['while it generates', true],
        ['just after it generated', false],
    ])('stops without a trace when superseded %s', async (_name, rejects) => {
        const intent = new AbortController();
        vi.mocked(createNewGameAsync).mockImplementation(async (...args) => {
            const made = await realCreateNewGameAsync(...args);
            intent.abort();
            expect(args[5]!.aborted).toBe(true);
            if (rejects) throw new GenerationCanceledError();
            return made;
        });

        await startNewGame({ cols: 2, rows: 2 }, noTracedTabsOptions(), { ...deps, superseded: intent.signal });

        expect(createNewGameAsync).toHaveBeenCalledOnce();
        expect(install).not.toHaveBeenCalled();
        expect(umamiTrack).not.toHaveBeenCalled();
        expect(hideLoadingOverlay).not.toHaveBeenCalled();
    });

    it('does not begin when it is already superseded', async () => {
        await startNewGame({ cols: 2, rows: 2 }, noTracedTabsOptions(), { ...deps, superseded: AbortSignal.abort() });

        expect(showLoadingOverlay).not.toHaveBeenCalled();
        expect(createNewGameAsync).not.toHaveBeenCalled();
    });

    it('cancel unwinds silently: no install, no new-game-started, overlay hidden', async () => {
        vi.mocked(createNewGameAsync).mockImplementation(async (imageUrl, imageSize, viewport, grid, options, signal) => {
            await new Promise((resolve) => setTimeout(resolve, 0));
            if (signal?.aborted) throw new GenerationCanceledError();
            return realCreateNewGameAsync(imageUrl, imageSize, viewport, grid, options, signal);
        });

        const promise = startNewGame(
            { cols: 2, rows: 2 },
            noTracedTabsOptions(),
            { ...deps, hasPlayableGame: () => true },
        );
        const onCancel = vi.mocked(showLoadingOverlay).mock.calls[0][1]!.onCancel!;
        onCancel();

        await expect(promise).resolves.toBeUndefined();
        expect(install).not.toHaveBeenCalled();
        expect(resetViewport).not.toHaveBeenCalled();
        expect(umamiTrack).not.toHaveBeenCalledWith('new-game-started', expect.anything());
        expect(umamiTrack).toHaveBeenCalledWith('generation-canceled', expect.objectContaining({
            source: 'fresh',
            cutStyle: 'composable',
            cols: 2,
            rows: 2,
            elapsedMs: expect.any(Number),
        }));
        expect(hideLoadingOverlay).toHaveBeenCalled();
    });

    it('reports a cancel with the post-transpose grid, matching new-game-started', async () => {
        const container = document.createElement('div');
        Object.defineProperty(container, 'clientWidth', { value: 400 });
        Object.defineProperty(container, 'clientHeight', { value: 800 });

        await startNewGame(
            { cols: 4, rows: 3 },
            noTracedTabsOptions(),
            { ...deps, container, hasPlayableGame: () => true },
            'dev',
        );
        const started = umamiTrack.mock.calls
            .find(([name]) => name === 'new-game-started')![1] as
            { cols: number; rows: number; orientation: string };
        expect(started).toMatchObject({ cols: 3, rows: 4, orientation: 'portrait' });

        umamiTrack.mockClear();
        vi.mocked(showLoadingOverlay).mockClear();
        vi.mocked(createNewGameAsync).mockImplementation(async (_u, _s, _v, _g, _o, signal) => {
            await new Promise((resolve) => setTimeout(resolve, 0));
            if (signal?.aborted) throw new GenerationCanceledError();
            throw new Error('expected the cancel to win');
        });

        const promise = startNewGame(
            { cols: 4, rows: 3 },
            noTracedTabsOptions(),
            { ...deps, container, hasPlayableGame: () => true },
            'dev',
        );
        vi.mocked(showLoadingOverlay).mock.calls[0][1]!.onCancel!();
        await promise;

        expect(umamiTrack).toHaveBeenCalledWith('generation-canceled', expect.objectContaining({
            cols: 3,
            rows: 4,
            orientation: 'portrait',
            source: 'dev',
        }));
    });

    it('does not wait for the Unsplash download report, so a slow proxy cannot delay the install', async () => {
        useRegularProxy();
        vi.mocked(triggerPhotoDownload).mockReturnValueOnce(new Promise<void>(() => {}));
        vi.mocked(createNewGameAsync).mockResolvedValue(makeAsyncGenerationResult());

        const started = startNewGame(
            { cols: 2, rows: 2 },
            { cutStyle: 'wavy', pickedImage: makeCandidateImage() },
            deps,
        );
        const outcome = await Promise.race([
            started.then(() => 'settled'),
            new Promise((resolve) => setTimeout(() => resolve('waiting'), 50)),
        ]);

        expect(triggerPhotoDownload).toHaveBeenCalledTimes(1);
        expect(outcome).toBe('settled');
    });

    it('does not report an Unsplash download when generation fails', async () => {
        useRegularProxy();
        vi.mocked(createNewGameAsync).mockRejectedValue(new Error('generation boom'));

        await expect(
            startNewGame(
                { cols: 2, rows: 2 },
                { cutStyle: 'wavy', pickedImage: makeCandidateImage() },
                deps,
            ),
        ).rejects.toThrow('generation boom');

        expect(triggerPhotoDownload).not.toHaveBeenCalled();
    });

    it('does not report an Unsplash download when canceled during generation', async () => {
        useRegularProxy();
        vi.mocked(createNewGameAsync).mockImplementation((_u, _s, _v, _g, _o, signal) =>
            new Promise((_resolve, reject) => {
                signal!.addEventListener('abort', () => reject(new GenerationCanceledError()));
            }));

        const promise = startNewGame(
            { cols: 2, rows: 2 },
            { cutStyle: 'wavy', pickedImage: makeCandidateImage() },
            { ...deps, hasPlayableGame: () => true },
        );
        await vi.waitFor(() => expect(createNewGameAsync).toHaveBeenCalled());
        vi.mocked(showLoadingOverlay).mock.calls[0][1]!.onCancel!();
        await promise;

        expect(triggerPhotoDownload).not.toHaveBeenCalled();
        expect(umamiTrack).toHaveBeenCalledWith('generation-canceled', expect.anything());
    });

    it('does not report an Unsplash download when canceled before generation', async () => {
        useRegularProxy();
        vi.mocked(resolveUnsplashImage).mockImplementation(async () => {
            vi.mocked(showLoadingOverlay).mock.calls[0][1]!.onCancel!();
            return {
                imageUrl: 'https://images.unsplash.com/random.jpg',
                imageSize: { width: 400, height: 300 },
                attribution: {
                    photographerName: 'A Photographer',
                    photographerUrl: 'https://unsplash.com/@photographer',
                    photoUrl: 'https://unsplash.com/photos/random',
                },
                downloadLocation: 'https://api.unsplash.com/photos/random/download',
            };
        });

        await startNewGame(
            { cols: 2, rows: 2 },
            { cutStyle: 'wavy' },
            { ...deps, hasPlayableGame: () => true },
        );

        expect(triggerPhotoDownload).not.toHaveBeenCalled();
        expect(umamiTrack).toHaveBeenCalledWith('generation-canceled', expect.objectContaining({
            cutStyle: 'wavy',
        }));
    });

    it('aborts the signal it hands resolveUnsplashImage when Cancel is clicked', async () => {
        useRegularProxy();
        let capturedSignal: AbortSignal | undefined;
        vi.mocked(resolveUnsplashImage).mockImplementation(async (_proxy, _category, _vibrant, _orientation, signal) => {
            capturedSignal = signal;
            vi.mocked(showLoadingOverlay).mock.calls[0][1]!.onCancel!();
            return null;
        });

        await startNewGame(
            { cols: 2, rows: 2 },
            { cutStyle: 'wavy' },
            { ...deps, hasPlayableGame: () => true },
        );

        expect(capturedSignal?.aborted).toBe(true);
    });
});

function makeCandidateImage() {
    return {
        imageUrl: 'https://images.unsplash.com/picked.jpg',
        imageSize: { width: 400, height: 300 },
        attribution: {
            photographerName: 'A Photographer',
            photographerUrl: 'https://unsplash.com/@photographer',
            photoUrl: 'https://unsplash.com/photos/abc123',
        },
        downloadLocation: 'https://api.unsplash.com/photos/abc123/download',
        thumbUrl: 'https://images.unsplash.com/picked-thumb.jpg',
    };
}

function makeAsyncGenerationResult(state: GameState = makeGameState()) {
    return { state, generation: { mode: 'sync-fallback' as const, durationMs: 0 } };
}
