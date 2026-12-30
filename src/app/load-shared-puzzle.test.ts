/**
 * @vitest-environment jsdom
 */

import {
    describe, it, expect, beforeEach, afterEach, vi, type Mock, type MockInstance,
} from 'vitest';
import type { GameState } from '../model/types.js';
import type { SharePayload } from '../sharing/index.js';
import type { ReplacedGameData } from '../analytics/index.js';
import type { BackgroundColorControl } from './install-background-color.js';
import { makeGameState } from '../test-helpers/fixtures.js';
import { diagnostics } from '../diagnostics.js';
import { buildShape } from '../test-helpers/build-shape.js';

vi.mock('../ui/index.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../ui/index.js')>()),
    showLoadingOverlay: vi.fn(),
    hideLoadingOverlay: vi.fn(),
    yieldForPaint: vi.fn(async () => {}),
    showToast: vi.fn(),
}));
vi.mock('../puzzle/topology/traced-tab-loader.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../puzzle/topology/traced-tab-loader.js')>();
    return { ...actual, preloadTracedTabGenerator: vi.fn(async () => {}) };
});
vi.mock('../game/index.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../game/index.js')>();
    return { ...actual, createNewGameAsync: vi.fn(actual.createNewGameAsync) };
});

import { showLoadingOverlay, hideLoadingOverlay, showToast } from '../ui/index.js';
import { preloadTracedTabGenerator } from '../puzzle/topology/traced-tab-loader.js';
import { createNewGameAsync, GenerationCanceledError } from '../game/index.js';
import { loadSharedPuzzle, type LoadSharedPuzzleDeps } from './load-shared-puzzle.js';
import { digest } from '../test-helpers/digest.js';

const realCreateNewGameAsync = vi.mocked(createNewGameAsync).getMockImplementation()!;

function payload(overrides: Partial<SharePayload> = {}): SharePayload {
    return {
        v: 1,
        i: 'https://images.unsplash.com/photo-123?w=1080',
        is: [1080, 720],
        g: [8, 6],
        c: 'classic',
        s: 12345,
        r: 'none',
        ...overrides,
    };
}

describe('loadSharedPuzzle', () => {
    let umamiTrack: ReturnType<typeof vi.fn>;
    let install: Mock<(state: GameState) => void>;
    let uninstall: Mock<() => void>;
    let fitView: Mock<(state: GameState) => void>;
    let persistNewPuzzle: Mock<(state: GameState) => void>;
    let onGameAnalytics: Mock<(data: unknown, state: GameState) => void>;
    let replacedGameAnalytics: Mock<(savedState: GameState | undefined) => ReplacedGameData | undefined>;
    let adopt: Mock<BackgroundColorControl['adopt']>;
    let deps: LoadSharedPuzzleDeps;
    let warnSpy: MockInstance<typeof diagnostics.warn> | undefined;

    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(preloadTracedTabGenerator).mockResolvedValue(undefined);
        vi.mocked(createNewGameAsync).mockImplementation(realCreateNewGameAsync);

        umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };

        install = vi.fn();
        uninstall = vi.fn();
        fitView = vi.fn();
        persistNewPuzzle = vi.fn();
        onGameAnalytics = vi.fn();
        replacedGameAnalytics = vi.fn(() => undefined);
        adopt = vi.fn();
        deps = {
            container: document.createElement('div'),
            session: { install, uninstall },
            fitView,
            persistNewPuzzle,
            backgroundColor: { adopt },
            onGameAnalytics,
            replacedGameAnalytics,
            hasPlayableGame: () => false,
        };
    });

    afterEach(() => {
        warnSpy?.mockRestore();
        warnSpy = undefined;
        delete (window as unknown as { umami?: unknown }).umami;
    });

    it('installs the shared puzzle, fits the view and persists it', async () => {
        await loadSharedPuzzle(payload(), undefined, deps);

        expect(install).toHaveBeenCalledTimes(1);
        const installedState = install.mock.calls[0][0];
        expect(installedState.imageUrl).toBe(
            'https://images.unsplash.com/photo-123?w=1080',
        );
        expect(fitView).toHaveBeenCalledWith(installedState);
        expect(persistNewPuzzle.mock.calls[0][0]).toBe(installedState);
    });

    it('regenerates the exact geometry the link recorded, so a share link reproduces the same puzzle', async () => {
        await loadSharedPuzzle(payload({ s: 12345, g: [8, 6], is: [1080, 720] }), undefined, deps);

        const shapes = install.mock.calls[0][0].pieces.map((p) => buildShape(p.edges)).join('|');
        expect(digest(shapes)).toBe('d0c36051');
    });

    it('never loads the traced chunk on the main thread', async () => {
        vi.mocked(createNewGameAsync).mockResolvedValue(makeAsyncGenerationResult());
        await loadSharedPuzzle(payload({ c: 'triangles', tf: { tv: 3 } }), undefined, deps);
        expect(preloadTracedTabGenerator).not.toHaveBeenCalled();
    });

    it('installs nothing when generation of a traced link fails', async () => {
        const failure = new Error('chunk boom');
        vi.mocked(createNewGameAsync).mockRejectedValue(failure);
        await expect(
            loadSharedPuzzle(payload({ c: 'triangles', tf: { tv: 3 } }), undefined, deps),
        ).rejects.toBe(failure);
        expect(install).not.toHaveBeenCalled();
    });

    it('loads the blank sentinel as a puzzle with no image', async () => {
        await loadSharedPuzzle(payload({ i: 'blank' }), undefined, deps);

        expect(install.mock.calls.at(-1)![0].imageUrl).toBeNull();
    });

    it('loads a legacy data: URL as a puzzle with no image', async () => {
        const legacy = 'data:image/png;base64,' + 'A'.repeat(64);
        await loadSharedPuzzle(payload({ i: legacy }), undefined, deps);

        expect(install.mock.calls.at(-1)![0].imageUrl).toBeNull();
    });

    it('generates a blank puzzle at the dimensions the link recorded', async () => {
        await loadSharedPuzzle(payload({ i: 'blank', is: [777, 555] }), undefined, deps);

        expect(vi.mocked(createNewGameAsync).mock.calls.at(-1)![1]).toEqual({
            width: 777, height: 555,
        });
        expect(install.mock.calls.at(-1)![0].imageUrl).toBeNull();
    });

    it('loads a legacy data: URL with an uppercase scheme as a puzzle with no image', async () => {
        const legacy = 'DATA:image/png;base64,' + 'A'.repeat(64);
        await loadSharedPuzzle(payload({ i: legacy }), undefined, deps);

        expect(install.mock.calls.at(-1)![0].imageUrl).toBeNull();
    });

    it('loads a legacy data: URL with leading whitespace as a puzzle with no image', async () => {
        const legacy = ' data:image/png;base64,' + 'A'.repeat(64);
        await loadSharedPuzzle(payload({ i: legacy }), undefined, deps);

        expect(install.mock.calls.at(-1)![0].imageUrl).toBeNull();
    });

    it('applies the attribution the link carried', async () => {
        await loadSharedPuzzle(payload({
            a: { n: 'A Photographer', u: 'https://unsplash.com/@photographer', p: 'https://unsplash.com/photos/abc123' },
        }), undefined, deps);

        const installedState = install.mock.calls[0][0];
        expect(installedState.attribution).toEqual({
            photographerName: 'A Photographer',
            photographerUrl: 'https://unsplash.com/@photographer',
            photoUrl: 'https://unsplash.com/photos/abc123',
        });
    });

    it('applies a credit the link carried', async () => {
        await loadSharedPuzzle(payload({
            a: {
                n: 'Bo', u: 'https://e.org/bo', p: 'https://e.org/p',
                c: [{ t: 'Photo: ' }, { t: 'Bo', h: 'https://e.org/bo', r: 'g' }],
            },
        }), undefined, deps);

        expect(install.mock.calls[0][0].attribution?.credit).toEqual([
            { text: 'Photo: ' },
            { text: 'Bo', href: 'https://e.org/bo', role: 'photographer' },
        ]);
    });

    it('toasts when progress in the link could not be applied', async () => {
        await loadSharedPuzzle(payload({ pr: { m: [[1]] } }), undefined, deps);

        expect(showToast).toHaveBeenCalledWith("Couldn't load progress — starting from scratch");
        expect(install).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['made on a differently cut puzzle', { m: [[0, 1]], d: '0000000000000000' }, 'cut-differs'],
        ['joining pieces that cannot be joined', { m: [[1]] }, 'invalid-groups'],
    ])('reports why progress %s was refused', async (_name, pr, reason) => {
        await loadSharedPuzzle(payload({ pr }), undefined, deps);

        const expected = expect.objectContaining({ includesProgress: true, progressRefused: reason });
        expect(showToast).toHaveBeenCalledWith("Couldn't load progress — starting from scratch");
        expect(onGameAnalytics).toHaveBeenCalledWith(expected, expect.anything());
        expect(umamiTrack).toHaveBeenCalledWith('new-game-started', expected);
    });

    it('reports no refusal when the link\'s progress was applied', async () => {
        await loadSharedPuzzle(payload({ pr: { m: [[0, 1]] } }), undefined, deps);

        const started = umamiTrack.mock.calls.find(([name]) => name === 'new-game-started');
        expect(showToast).not.toHaveBeenCalled();
        expect(started![1]).toMatchObject({ includesProgress: true });
        expect(started![1]).not.toHaveProperty('progressRefused');
    });

    it('reports new-game-started with source shared and recipientHadSavedState', async () => {
        vi.mocked(createNewGameAsync).mockResolvedValue(makeAsyncGenerationResult());

        await loadSharedPuzzle(payload({ pr: { m: [] } }), makeGameState(), deps);

        const expected = expect.objectContaining({
            source: 'shared',
            recipientHadSavedState: true,
            includesProgress: true,
        });
        expect(onGameAnalytics).toHaveBeenCalledWith(expected, expect.anything());
        expect(onGameAnalytics.mock.calls[0][1]).toBe(install.mock.calls[0][0]);
        expect(umamiTrack).toHaveBeenCalledWith('new-game-started', expected);
        expect(vi.mocked(install).mock.invocationCallOrder[0]).toBeLessThan(
            vi.mocked(onGameAnalytics).mock.invocationCallOrder[0],
        );
    });

    it('reports recipientHadSavedState false without a saved game', async () => {
        await loadSharedPuzzle(payload(), undefined, deps);

        expect(umamiTrack).toHaveBeenCalledWith(
            'new-game-started',
            expect.objectContaining({ recipientHadSavedState: false }),
        );
    });

    it('reports the game it replaced on new-game-started only', async () => {
        const saved = makeGameState();
        const replaced: ReplacedGameData = {
            replacedProgress: 0.25,
            replacedCompleted: false,
            replacedPieceCount: 48,
            replacedCutStyle: 'wavy',
        };
        replacedGameAnalytics.mockReturnValue(replaced);

        await loadSharedPuzzle(payload(), saved, deps);

        expect(replacedGameAnalytics).toHaveBeenCalledWith(saved);
        expect(umamiTrack).toHaveBeenCalledWith(
            'new-game-started',
            expect.objectContaining({ source: 'shared', ...replaced }),
        );
        expect(onGameAnalytics.mock.calls[0][0]).not.toHaveProperty('replacedProgress');
    });

    it('reads the replaced game before the shared one is installed', async () => {
        await loadSharedPuzzle(payload(), undefined, deps);

        expect(replacedGameAnalytics.mock.invocationCallOrder[0])
            .toBeLessThan(install.mock.invocationCallOrder[0]);
    });

    it('reports sharedColor none when the link carried no color', async () => {
        vi.mocked(createNewGameAsync).mockResolvedValue(makeAsyncGenerationResult());

        await loadSharedPuzzle(payload(), undefined, deps);

        expect(adopt).not.toHaveBeenCalled();
        expect(onGameAnalytics).toHaveBeenCalledWith(
            expect.objectContaining({ sharedColor: 'none' }),
            expect.anything(),
        );
    });

    it('adopts a shared background color and reports the outcome', async () => {
        vi.mocked(createNewGameAsync).mockResolvedValue(makeAsyncGenerationResult());
        adopt.mockReturnValue('invalid');

        await loadSharedPuzzle(payload({ bgc: 'indigo-darker' }), undefined, deps);

        expect(adopt).toHaveBeenCalledWith('indigo-darker');
        expect(onGameAnalytics).toHaveBeenCalledWith(
            expect.objectContaining({ sharedColor: 'invalid' }),
            expect.anything(),
        );
    });

    it('hides the loading overlay even when generation throws', async () => {
        vi.mocked(createNewGameAsync).mockRejectedValue(new Error('generation boom'));

        await expect(loadSharedPuzzle(payload(), undefined, deps)).rejects.toThrow('generation boom');
        expect(hideLoadingOverlay).toHaveBeenCalled();
    });

    it('rolls the session back when fitView throws after install', async () => {
        vi.mocked(createNewGameAsync).mockResolvedValue(makeAsyncGenerationResult());
        fitView.mockImplementation(() => { throw new Error('fit boom'); });

        await expect(loadSharedPuzzle(payload(), undefined, deps)).rejects.toThrow('fit boom');

        expect(install).toHaveBeenCalledTimes(1);
        expect(uninstall).toHaveBeenCalledTimes(1);
        expect(uninstall.mock.invocationCallOrder[0])
            .toBeGreaterThan(install.mock.invocationCallOrder[0]);
    });

    it('rolls the session back when install itself throws', async () => {
        vi.mocked(createNewGameAsync).mockResolvedValue(makeAsyncGenerationResult());
        install.mockImplementation(() => { throw new Error('install boom'); });

        await expect(loadSharedPuzzle(payload(), undefined, deps)).rejects.toThrow('install boom');

        expect(uninstall).toHaveBeenCalledTimes(1);
    });

    it('rolls the session back when persisting the new puzzle throws', async () => {
        vi.mocked(createNewGameAsync).mockResolvedValue(makeAsyncGenerationResult());
        persistNewPuzzle.mockImplementation(() => { throw new Error('persist boom'); });

        await expect(loadSharedPuzzle(payload(), undefined, deps)).rejects.toThrow('persist boom');

        expect(uninstall).toHaveBeenCalledTimes(1);
    });

    it('does not roll back when a step after the puzzle is saved throws', async () => {
        vi.mocked(createNewGameAsync).mockResolvedValue(makeAsyncGenerationResult());
        onGameAnalytics.mockImplementation(() => { throw new Error('analytics boom'); });

        await expect(loadSharedPuzzle(payload(), undefined, deps)).rejects.toThrow('analytics boom');

        expect(persistNewPuzzle).toHaveBeenCalledTimes(1);
        expect(uninstall).not.toHaveBeenCalled();
    });

    it('reports piece-count-mismatch with repro params when generation flags one', async () => {
        warnSpy = vi.spyOn(diagnostics, 'warn').mockImplementation(() => {});
        vi.mocked(createNewGameAsync).mockImplementation(async (imageUrl, imageSize, viewport, grid, options, signal) => {
            options?.onPieceCountMismatch?.({ expected: 4, actual: 2, baseCutId: 'sine' });
            return realCreateNewGameAsync(imageUrl, imageSize, viewport, grid, options, signal);
        });

        await loadSharedPuzzle(payload(), undefined, deps);

        expect(umamiTrack).toHaveBeenCalledWith('piece-count-mismatch', expect.objectContaining({
            source: 'shared',
            expected: 4,
            actual: 2,
            baseCut: 'sine',
            cols: 8,
            rows: 6,
        }));
        const tracked = umamiTrack.mock.calls
            .find(([name]) => name === 'piece-count-mismatch')?.[1];
        expect(warnSpy).toHaveBeenCalledWith('[piece-count] repro params', tracked);
    });

    it('reports nothing for a healthy shared puzzle', async () => {
        await loadSharedPuzzle(payload(), undefined, deps);
        const names = umamiTrack.mock.calls.map(([name]) => name);
        expect(names).not.toContain('piece-count-mismatch');
    });

    it('reports source repro when the caller identifies the load as a repro replay', async () => {
        warnSpy = vi.spyOn(diagnostics, 'warn').mockImplementation(() => {});
        vi.mocked(createNewGameAsync).mockImplementation(async (imageUrl, imageSize, viewport, grid, options, signal) => {
            options?.onPieceCountMismatch?.({ expected: 4, actual: 2, baseCutId: 'sine' });
            return realCreateNewGameAsync(imageUrl, imageSize, viewport, grid, options, signal);
        });

        await loadSharedPuzzle(payload(), undefined, deps, 'repro');

        expect(umamiTrack).toHaveBeenCalledWith(
            'piece-count-mismatch',
            expect.objectContaining({ source: 'repro' }),
        );
    });

    it('stamps generationMode and generationMs on new-game-started', async () => {
        await loadSharedPuzzle(payload(), undefined, deps);

        expect(umamiTrack).toHaveBeenCalledWith('new-game-started', expect.objectContaining({
            generationMode: 'sync-fallback',
            generationMs: expect.any(Number),
        }));
    });

    it('passes onCancel to the overlay only when a game is installed', async () => {
        vi.mocked(createNewGameAsync).mockResolvedValue(makeAsyncGenerationResult());

        await loadSharedPuzzle(payload(), undefined, { ...deps, hasPlayableGame: () => true });
        expect(vi.mocked(showLoadingOverlay).mock.calls[0][1]?.onCancel).toBeTypeOf('function');

        vi.mocked(showLoadingOverlay).mockClear();
        await loadSharedPuzzle(payload(), undefined, { ...deps, hasPlayableGame: () => false });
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

        await loadSharedPuzzle(payload(), undefined, { ...deps, superseded: intent.signal });

        expect(createNewGameAsync).toHaveBeenCalledOnce();
        expect(install).not.toHaveBeenCalled();
        expect(umamiTrack).not.toHaveBeenCalled();
        expect(hideLoadingOverlay).not.toHaveBeenCalled();
    });

    it('does not begin when it is already superseded', async () => {
        await loadSharedPuzzle(payload(), undefined, { ...deps, superseded: AbortSignal.abort() });

        expect(showLoadingOverlay).not.toHaveBeenCalled();
        expect(createNewGameAsync).not.toHaveBeenCalled();
    });

    it('cancel unwinds silently: no install, no new-game-started, overlay hidden', async () => {
        vi.mocked(createNewGameAsync).mockImplementation(async (imageUrl, imageSize, viewport, grid, options, signal) => {
            await new Promise((resolve) => setTimeout(resolve, 0));
            if (signal?.aborted) throw new GenerationCanceledError();
            return realCreateNewGameAsync(imageUrl, imageSize, viewport, grid, options, signal);
        });

        const promise = loadSharedPuzzle(payload(), undefined, { ...deps, hasPlayableGame: () => true });
        const onCancel = vi.mocked(showLoadingOverlay).mock.calls[0][1]!.onCancel!;
        onCancel();

        await expect(promise).resolves.toBeUndefined();
        expect(install).not.toHaveBeenCalled();
        expect(umamiTrack).not.toHaveBeenCalledWith('new-game-started', expect.anything());
        expect(umamiTrack).toHaveBeenCalledWith('generation-canceled', expect.objectContaining({
            source: 'shared',
            cutStyle: 'classic',
            orientation: 'landscape',
            cols: 8,
            rows: 6,
            elapsedMs: expect.any(Number),
        }));
        expect(hideLoadingOverlay).toHaveBeenCalled();
    });

    it.each([
        { grid: [6, 8] as [number, number], orientation: 'portrait' },
        { grid: [7, 7] as [number, number], orientation: 'landscape' },
    ])('reports a canceled shared load of a $grid grid as $orientation, like the new-game-started payload', async ({ grid, orientation }) => {
        vi.mocked(createNewGameAsync).mockRejectedValue(new GenerationCanceledError());

        await loadSharedPuzzle(payload({ g: grid }), undefined, deps);

        expect(umamiTrack).toHaveBeenCalledWith('generation-canceled', expect.objectContaining({
            orientation,
            cols: grid[0],
            rows: grid[1],
        }));
    });

    it("reports a canceled __reproPuzzle replay as source 'repro', not 'shared'", async () => {
        vi.mocked(createNewGameAsync).mockImplementation(async (_u, _s, _v, _g, _o, signal) => {
            await new Promise((resolve) => setTimeout(resolve, 0));
            if (signal?.aborted) throw new GenerationCanceledError();
            throw new Error('expected the cancel to win');
        });

        const promise = loadSharedPuzzle(
            payload(), undefined, { ...deps, hasPlayableGame: () => true }, 'repro',
        );
        vi.mocked(showLoadingOverlay).mock.calls[0][1]!.onCancel!();
        await promise;

        expect(umamiTrack).toHaveBeenCalledWith('generation-canceled', expect.objectContaining({
            source: 'repro',
        }));
    });
});

function makeAsyncGenerationResult(state: GameState = makeGameState()) {
    return { state, generation: { mode: 'sync-fallback' as const, durationMs: 0 } };
}
