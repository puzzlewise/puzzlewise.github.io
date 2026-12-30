/**
 * @vitest-environment jsdom
 */

import { describe, it, expect, beforeEach, afterEach, vi, type Mock, type MockInstance } from 'vitest';
import { createFakeRenderer, type FakeRenderer } from '../test-helpers/fake-renderer.js';
import { makeGameState, makeRectPiece, makeSavedGameState } from '../test-helpers/fixtures.js';
import { saveNewPuzzle, loadState } from '../persistence/index.js';
import type { GameState, GridSize, PieceGroup } from '../model/types.js';
import type { GameSession } from './game-session.js';
import type { StartNewGameOptions } from './start-new-game.js';
import type { SharePayload, ReproParams } from '../sharing/index.js';

vi.mock('../ui/toast.js', () => ({ showToast: vi.fn() }));

import { showToast } from '../ui/toast.js';
import {
    installDevHooks,
    solvePuzzle,
    type DevHooksDeps,
} from './dev-hooks.js';

const HOOK_NAMES = ['__solvePuzzle', '__startVennPuzzle', '__newComposableGame', '__reproPuzzle', '__createRoom'] as const;

type WindowHooks = {
    __solvePuzzle: () => void;
    __startVennPuzzle: (overrides?: Record<string, unknown>) => void;
    __newComposableGame: (overrides?: Record<string, unknown>) => void;
    __reproPuzzle: (params: ReproParams) => Promise<boolean>;
    __createRoom: () => Promise<string>;
};

function hooks(): WindowHooks {
    return window as unknown as WindowHooks;
}

function makeSession(state: GameState | undefined): Pick<GameSession, 'current'> {
    return { current: () => state };
}

function validReproParams(): ReproParams {
    return {
        seed: 42,
        cutStyle: 'classic',
        imageUrl: 'blank',
        imageSize: { width: 100, height: 100 },
        gridSize: { cols: 2, rows: 2 },
        rotationMode: 'none',
    };
}

describe('solvePuzzle', () => {
    let renderer: FakeRenderer;
    let onSolved: Mock<(state: GameState, group: PieceGroup) => void>;
    let umamiTrack: Mock<(eventName: string, eventData?: Record<string, unknown>) => void>;

    beforeEach(() => {
        renderer = createFakeRenderer();
        onSolved = vi.fn();
        umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };
    });

    afterEach(() => {
        delete (window as unknown as { umami?: unknown }).umami;
    });

    function makeUnsolvedState(overrides: Partial<GameState> = {}): GameState {
        const pieces = [makeRectPiece({ id: 0 }), makeRectPiece({ id: 1, col: 1 })];
        const groups: PieceGroup[] = [
            { id: 0, pieces: new Map([[0, { x: 0, y: 0 }]]), position: { x: 0, y: 0 }, rotation: 0 },
            { id: 1, pieces: new Map([[1, { x: 0, y: 0 }]]), position: { x: 5, y: 5 }, rotation: 0 },
        ];
        return makeGameState({ pieces, groups, ...overrides });
    }

    it('is a no-op with no game', () => {
        solvePuzzle({ session: makeSession(undefined), renderer, gameStartedAt: () => undefined, onSolved });
        expect(renderer.renderState).not.toHaveBeenCalled();
        expect(onSolved).not.toHaveBeenCalled();
        expect(umamiTrack).not.toHaveBeenCalled();
    });

    it('reports the puzzle as it stood before the solve', () => {
        const state = makeUnsolvedState({ cutStyle: 'wavy' });
        const now = vi.spyOn(Date, 'now').mockReturnValue(91_000);

        solvePuzzle({ session: makeSession(state), renderer, gameStartedAt: () => 1_000, onSolved });
        now.mockRestore();

        expect(umamiTrack).toHaveBeenCalledWith('puzzle-solved', {
            progress: 0,
            pieceCount: 2,
            cutStyle: 'wavy',
            elapsedMs: 90_000,
        });
    });

    it('omits the elapsed time when the start is unknown', () => {
        solvePuzzle({
            session: makeSession(makeUnsolvedState()),
            renderer,
            gameStartedAt: () => undefined,
            onSolved,
        });

        expect(umamiTrack.mock.calls[0][1]).not.toHaveProperty('elapsedMs');
    });

    it('does not report solving a puzzle that is already completed', () => {
        const state = makeUnsolvedState({ completed: true });

        solvePuzzle({ session: makeSession(state), renderer, gameStartedAt: () => undefined, onSolved });

        expect(umamiTrack).not.toHaveBeenCalled();
    });

    it('collapses every piece into a single completed group and celebrates', () => {
        const pieces = [makeRectPiece({ id: 0 }), makeRectPiece({ id: 1, col: 1 })];
        const groups: PieceGroup[] = [
            { id: 0, pieces: new Map([[0, { x: 0, y: 0 }]]), position: { x: 0, y: 0 }, rotation: 0 },
            { id: 1, pieces: new Map([[1, { x: 0, y: 0 }]]), position: { x: 5, y: 5 }, rotation: 0 },
        ];
        const state = makeGameState({ pieces, groups });

        solvePuzzle({ session: makeSession(state), renderer, gameStartedAt: () => undefined, onSolved });

        expect(state.groups).toHaveLength(1);
        expect(state.completed).toBe(true);
        expect(state.groupsById.size).toBe(1);
        expect(state.pieceToGroup.size).toBe(2);
        expect(renderer.renderState).toHaveBeenCalledWith(state);
        expect(onSolved).toHaveBeenCalledWith(state, state.groups[0]);
    });
});

describe('installDevHooks', () => {
    let start: Mock<(gridSize: GridSize, options: StartNewGameOptions) => Promise<void>>;
    let loadShared: Mock<(payload: SharePayload, savedState: GameState | undefined) => Promise<void>>;
    let solve: Mock<() => void>;
    let consoleErrorSpy: MockInstance<typeof console.error>;
    let umamiTrack: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        localStorage.clear();
        start = vi.fn(async () => {});
        loadShared = vi.fn(async () => {});
        solve = vi.fn();
        history.replaceState(null, '', '/');
        consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        umamiTrack = vi.fn();
        (window as unknown as { umami: { track: typeof umamiTrack } }).umami = { track: umamiTrack };
        vi.mocked(showToast).mockClear();
    });

    afterEach(() => {
        for (const name of HOOK_NAMES) {
            delete (window as unknown as Record<string, unknown>)[name];
        }
        vi.restoreAllMocks();
        delete (window as unknown as { umami?: unknown }).umami;
        localStorage.clear();
    });

    const createRoom = async (): Promise<string> => 'https://app.example/#r=room';

    function deps(): DevHooksDeps {
        return { start, loadShared, solve, createRoom };
    }

    it('installs every hook', () => {
        installDevHooks(deps());
        for (const name of HOOK_NAMES) {
            expect(typeof (window as unknown as Record<string, unknown>)[name], name).toBe('function');
        }
    });

    it('exposes the injected solve as __solvePuzzle, not a second binding', () => {
        installDevHooks(deps());
        expect(hooks().__solvePuzzle).toBe(solve);

        hooks().__solvePuzzle();
        expect(solve).toHaveBeenCalledTimes(1);
    });

    it('exposes room creation as __createRoom', async () => {
        installDevHooks(deps());

        expect(await hooks().__createRoom()).toBe('https://app.example/#r=room');
    });

    it('__reproPuzzle resolves false for params the share codec rejects', async () => {
        installDevHooks(deps());
        const result = await hooks().__reproPuzzle({ seed: 42 } as ReproParams);
        expect(result).toBe(false);
        expect(loadShared).not.toHaveBeenCalled();
        expect(consoleErrorSpy).toHaveBeenCalledWith('[__reproPuzzle]', expect.any(Error));
    });

    it('__reproPuzzle resolves true once the puzzle is on screen', async () => {
        installDevHooks(deps());
        const result = await hooks().__reproPuzzle(validReproParams());
        expect(result).toBe(true);
        expect(loadShared).toHaveBeenCalledTimes(1);
    });

    it('__reproPuzzle refuses an image URL the share codec rejects, as a share link would', async () => {
        installDevHooks(deps());

        const result = await hooks().__reproPuzzle({ ...validReproParams(), imageUrl: 'javascript:alert(1)' });

        expect(result).toBe(false);
        expect(loadShared).not.toHaveBeenCalled();
    });

    it('__reproPuzzle clamps an oversized imageSize through the share codec so a replay matches a share link', async () => {
        installDevHooks(deps());

        await hooks().__reproPuzzle({ ...validReproParams(), imageSize: { width: 100000, height: 100 } });

        expect(loadShared.mock.calls[0][0].is).toEqual([8192, 100]);
    });

    it('__reproPuzzle reports a generation failure as source=repro, loudly, and toasts', async () => {
        loadShared.mockRejectedValue(new Error('topology boom'));
        installDevHooks(deps());

        const result = await hooks().__reproPuzzle(validReproParams());

        expect(result).toBe(false);
        expect(umamiTrack).toHaveBeenCalledWith(
            'shared-load-failed',
            { reason: 'topology boom', source: 'repro' },
        );
        expect(consoleErrorSpy)
            .toHaveBeenCalledWith('Failed to load repro puzzle:', expect.any(Error));
        expect(showToast).toHaveBeenCalledWith("Couldn't load repro puzzle");
    });

    it('__reproPuzzle replaces the saved state on a successful replay, but leaves the address bar alone', async () => {
        saveNewPuzzle({ ...makeSavedGameState(), imageUrl: 'saved-puzzle.jpg' });
        expect(loadState()).not.toBeUndefined();
        history.replaceState(null, '', '/#p=something');
        loadShared.mockImplementation(async () => {
            saveNewPuzzle({ ...makeSavedGameState(), imageUrl: 'repro-puzzle.jpg' });
        });

        installDevHooks(deps());
        await hooks().__reproPuzzle(validReproParams());

        expect(window.location.hash).toBe('#p=something');
        expect(loadState()?.imageUrl).toBe('repro-puzzle.jpg');
        expect(loadShared.mock.calls[0][1]?.imageUrl).toBe('saved-puzzle.jpg');
    });

    it('__reproPuzzle leaves the previous save intact when the replay is canceled', async () => {
        saveNewPuzzle(makeSavedGameState());

        installDevHooks(deps());
        const result = await hooks().__reproPuzzle(validReproParams());

        expect(result).toBe(true);
        expect(loadState()?.imageUrl).toBe('test-image.jpg');
    });

    it('__startVennPuzzle starts a single-cell composable venn puzzle', () => {
        installDevHooks(deps());
        hooks().__startVennPuzzle();
        expect(start).toHaveBeenCalledWith(
            { cols: 1, rows: 1 },
            expect.objectContaining({ cutStyle: 'composable', imageSource: 'blank' }),
        );
    });

    it('__startVennPuzzle and __newComposableGame return undefined because the console prints what a hook returns', () => {
        installDevHooks(deps());

        expect(hooks().__startVennPuzzle()).toBeUndefined();
        expect(hooks().__newComposableGame()).toBeUndefined();
    });

    it('__startVennPuzzle honors each override key the console callers pass', () => {
        installDevHooks(deps());

        hooks().__startVennPuzzle({
            leftCenter: { x: 1, y: 2 },
            leftRadius: 3,
            rightCenter: { x: 4, y: 5 },
            rightRadius: 6,
            tabs: true,
        });

        expect(start).toHaveBeenCalledWith({ cols: 1, rows: 1 }, {
            cutStyle: 'composable',
            composableConfig: {
                baseCutGenerator: 'venn',
                baseCutConfig: {
                    leftCenter: { x: 1, y: 2 },
                    leftRadius: 3,
                    rightCenter: { x: 4, y: 5 },
                    rightRadius: 6,
                },
                tabGenerator: 'classic',
                tabConfig: {},
            },
            imageSource: 'blank',
        });
    });

    it('__newComposableGame honors each override key the console callers pass', () => {
        installDevHooks(deps());

        hooks().__newComposableGame({
            cols: 3,
            rows: 2,
            baseCutGenerator: 'custom-cut',
            baseCutConfig: { a: 1 },
            tabGenerator: 'custom-tab',
            tabConfig: { b: 2 },
            minPieceArea: 7,
            rotation: 'free',
            imageSource: 'blank',
            seed: 99,
        });

        expect(start).toHaveBeenCalledWith({ cols: 3, rows: 2 }, expect.objectContaining({
            cutStyle: 'composable',
            composableConfig: {
                baseCutGenerator: 'custom-cut',
                baseCutConfig: { a: 1 },
                tabGenerator: 'custom-tab',
                tabConfig: { b: 2 },
                minPieceArea: 7,
            },
            imageSource: 'blank',
            rotationEnabled: true,
            seed: 99,
        }));
    });

    it('__newComposableGame defaults to an 8x6 composable grid', () => {
        installDevHooks(deps());
        hooks().__newComposableGame();
        expect(start).toHaveBeenCalledWith(
            { cols: 8, rows: 6 },
            expect.objectContaining({ cutStyle: 'composable' }),
        );
    });
});
