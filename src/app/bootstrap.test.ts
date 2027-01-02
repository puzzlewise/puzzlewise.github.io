/**
 * @vitest-environment jsdom
 */

import {
    describe, it, expect, beforeEach, afterEach, onTestFinished, vi, type Mock, type MockInstance,
} from 'vitest';
import type { GameState, PieceGroup } from '../model/types.js';
import type { MergeResult } from '../game/group-merging.js';
import { encodePayload, type SharePayload } from '../sharing/index.js';
import { makeGameState, makeSavedGameState, makeRectPiece } from '../test-helpers/fixtures.js';

vi.mock('../pwa/register.js', () => ({
    initPwaUpdates: vi.fn(() => ({
        attemptShareLinkRescue: vi.fn(async () => 'no-update' as const),
    })),
}));

vi.mock('./global-handlers.js', () => ({ installGlobalHandlers: vi.fn() }));
vi.mock('./boot-sequence.js', () => ({ runBootSequence: vi.fn(async () => {}) }));
vi.mock('./start-new-game.js', () => ({ startNewGame: vi.fn(async () => {}) }));
vi.mock('./load-shared-puzzle.js', () => ({ loadSharedPuzzle: vi.fn(async () => {}) }));
vi.mock('./new-game-flow.js', () => ({ openNewGameDialog: vi.fn() }));

vi.mock('./rotation-ui.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./rotation-ui.js')>();
    return {
        ...actual,
        createRotationUi: vi.fn((deps: Parameters<typeof actual.createRotationUi>[0]) => {
            const ui = actual.createRotationUi(deps);
            return { ...ui, syncVisibility: vi.fn(ui.syncVisibility) };
        }),
    };
});

vi.mock('./room-entry.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./room-entry.js')>();
    return { ...actual, createRoomEntry: vi.fn(actual.createRoomEntry) };
});

vi.mock('./own-slot.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./own-slot.js')>();
    return { ...actual, createOwnSlot: vi.fn(actual.createOwnSlot) };
});

vi.mock('./game-session.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./game-session.js')>();
    return { ...actual, createGameSession: vi.fn(actual.createGameSession) };
});

vi.mock('../interaction/table-edits.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../interaction/table-edits.js')>();
    return { ...actual, createTableEdits: vi.fn(actual.createTableEdits) };
});

vi.mock('./share-link-loader.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./share-link-loader.js')>();
    return {
        ...actual,
        createShareLinkLoader: vi.fn((deps: Parameters<typeof actual.createShareLinkLoader>[0]) => {
            const loader = actual.createShareLinkLoader(deps);
            return { ...loader, tryLoad: vi.fn(loader.tryLoad) };
        }),
    };
});

vi.mock('./viewport-fit.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./viewport-fit.js')>();
    return { ...actual, zoomToFitCompletedPuzzle: vi.fn() };
});

vi.mock('./completion-presenter.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./completion-presenter.js')>();
    return {
        ...actual,
        createCompletionPresenter: vi.fn(
            (deps: Parameters<typeof actual.createCompletionPresenter>[0]) => {
                const presenter = actual.createCompletionPresenter(deps);
                return { ...presenter, show: vi.fn(presenter.show) };
            },
        ),
    };
});

vi.mock('./install-background-color.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./install-background-color.js')>();
    return { ...actual, installBackgroundColor: vi.fn(actual.installBackgroundColor) };
});

vi.mock('./install-toolbar.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./install-toolbar.js')>();
    return { ...actual, installToolbar: vi.fn(actual.installToolbar) };
});

vi.mock('./renderer-appearance.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./renderer-appearance.js')>();
    return {
        ...actual,
        observeRendererAppearance: vi.fn(actual.observeRendererAppearance),
        createProbeResolver: () => () => 'rgb(8, 8, 8)',
    };
});

vi.mock('./dev-hooks.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./dev-hooks.js')>();
    return { ...actual, installDevHooks: vi.fn(actual.installDevHooks) };
});

vi.mock('../analytics/index.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../analytics/index.js')>();
    return { ...actual, track: vi.fn(), whenAnalyticsReady: vi.fn((send: () => void) => send()) };
});

const webgl = vi.hoisted(() => ({
    initError: null as Error | null,
    onInit: null as ((options: WebGlRendererOptions) => void) | null,
    options: undefined as WebGlRendererOptions | undefined,
}));

vi.mock('../renderer/webgl/gl-context.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../renderer/webgl/gl-context.js')>();
    const answers: Record<string, unknown> = {
        isContextLost: false,
        getExtension: null,
        getShaderParameter: true,
        getProgramParameter: true,
    };
    const gl = new Proxy({}, {
        get: (_target, name) => (typeof name === 'string' && /^[A-Z0-9_]+$/.test(name)
            ? 0
            : () => (name in answers ? answers[name as string] : {})),
    });
    return {
        ...actual,
        createGl: () => {
            if (webgl.initError) throw webgl.initError;
            return gl as WebGL2RenderingContext;
        },
    };
});

vi.mock('../renderer/index.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../renderer/index.js')>();
    class RecordingWebGlRenderer extends actual.WebGlRenderer {
        constructor(options: WebGlRendererOptions) {
            super(options);
            webgl.options = options;
        }

        override init(container: HTMLElement): void {
            super.init(container);
            webgl.onInit?.(webgl.options!);
        }
    }
    return { ...actual, WebGlRenderer: RecordingWebGlRenderer };
});

vi.mock('./idle-chunks.js', () => ({ runInIdleChunks: vi.fn(() => vi.fn()) }));

vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));

vi.mock('../move/move-receiver.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../move/move-receiver.js')>();
    return { ...actual, runMoveReceiver: vi.fn(async () => 'done' as const) };
});

import { installGlobalHandlers } from './global-handlers.js';
import { PUZZLE_TABLE_SELECTOR } from '../renderer/puzzle-table.js';
import { runBootSequence } from './boot-sequence.js';
import { startNewGame, type StartNewGameDeps } from './start-new-game.js';
import { loadSharedPuzzle } from './load-shared-puzzle.js';
import { openNewGameDialog } from './new-game-flow.js';
import { createRotationUi } from './rotation-ui.js';
import { createCompletionPresenter } from './completion-presenter.js';
import { zoomToFitCompletedPuzzle } from './viewport-fit.js';
import { createGameSession, type GameSession } from './game-session.js';
import { createRoomEntry, type RoomEntry } from './room-entry.js';
import { createOwnSlot, type OwnSlot } from './own-slot.js';
import { markShowing, readRoomRecord, rememberRoom, ROOM_RECORD_KEY } from './room-record.js';
import { SAVE_FAILED_TOAST } from './save-coordinator.js';
import { createTableEdits } from '../interaction/table-edits.js';
import type { TableEdit } from '../game/table-edit.js';
import { createShareLinkLoader } from './share-link-loader.js';
import { installBackgroundColor } from './install-background-color.js';
import { installToolbar } from './install-toolbar.js';
import { installDevHooks } from './dev-hooks.js';
import { observeRendererAppearance } from './renderer-appearance.js';
import { track, whenAnalyticsReady } from '../analytics/index.js';
import { runMoveReceiver } from '../move/move-receiver.js';
import { runInIdleChunks } from './idle-chunks.js';
import { warmEdgePathBounds } from '../game/index.js';
import { mergeGroups } from '../game/group-merging.js';
import { removeGroup } from '../model/helpers.js';
import type { NewGameData, PuzzleCompletedData } from '../analytics/index.js';
import { STORAGE_KEY, GEOMETRY_SEED_KEY, PROGRESS_KEY } from '../persistence/storage.js';
import { createNewGame } from '../game/index.js';
import { absorbGroup } from '../game/absorb-group.js';
import { loadSavedGame, saveNewPuzzle } from '../persistence/index.js';
import { createRequestOf } from '../room-client/room-game.js';
import { digestMateGraph } from '../rooms/mate-graph.js';
import type { CreateRequest, ServerMessage } from '../rooms/protocol.js';
import { FakeSocket } from '../test-helpers/fake-socket.js';
import { GAME_CONTEXT_KEY, loadGameContext, loadGameStartedAt, saveGameContext } from '../analytics/game-context.js';
import type { LoadSharedPuzzleDeps } from './load-shared-puzzle.js';
import { bootstrap } from './bootstrap.js';
import {
    WebGlRenderer, ShaderBuildError, WebGLUnsupportedError, type ContextEvent, type WebGlRendererOptions,
} from '../renderer/index.js';
import { initPwaUpdates } from '../pwa/register.js';
import { diagnostics } from '../diagnostics.js';
import { savePieceOutlinePreference } from '../ui/piece-outline.js';
import { saveOutlineInsidePreference } from '../ui/outline-inside.js';

const HOOK_NAMES = [
    '__solvePuzzle',
    '__startVennPuzzle',
    '__newComposableGame',
    '__reproPuzzle',
] as const;

const atImportTime = {
    globalHandlerCalls: vi.mocked(installGlobalHandlers).mock.calls.length,
    puzzleTables: document.querySelectorAll(PUZZLE_TABLE_SELECTOR).length,
};

function createdRotationUi(): { syncVisibility: Mock<(state: GameState | undefined) => void> } {
    const result = vi.mocked(createRotationUi).mock.results[0];
    expect(result.type, 'createRotationUi did not return').toBe('return');
    return result.value as unknown as {
        syncVisibility: Mock<(state: GameState | undefined) => void>;
    };
}

function createdCompletionPresenter(): { show: Mock<(state: GameState) => void> } {
    const result = vi.mocked(createCompletionPresenter).mock.results[0];
    expect(result.type, 'createCompletionPresenter did not return').toBe('return');
    return result.value as unknown as { show: Mock<(state: GameState) => void> };
}

function makeCompletedState(): GameState {
    const pieces = [
        makeRectPiece({ id: 0, width: 100, height: 100 }),
        makeRectPiece({ id: 1, width: 100, height: 100 }),
    ];
    const group: PieceGroup = {
        id: 0,
        pieces: new Map([[0, { x: 0, y: 0 }], [1, { x: 100, y: 0 }]]),
        position: { x: 0, y: 0 },
        rotation: 0,
    };
    return makeGameState({ pieces, groups: [group] });
}

function makeUnfinishedState(): GameState {
    const pieces = [
        makeRectPiece({ id: 0, width: 100, height: 100 }),
        makeRectPiece({ id: 1, width: 100, height: 100 }),
    ];
    const groups: PieceGroup[] = pieces.map((piece) => ({
        id: piece.id,
        pieces: new Map([[piece.id, { x: 0, y: 0 }]]),
        position: { x: 0, y: 0 },
        rotation: 0,
    }));
    return makeGameState({ pieces, groups });
}

function completeThroughSession(state: GameState): void {
    const { applyMerge, onCompleted } = vi.mocked(createGameSession).mock.calls[0][0];
    const result = { group: state.groups[0], merges: [] } satisfies MergeResult;
    if (applyMerge(state, result, [0])) onCompleted(state);
}

function failGeometrySaves(): void {
    const { setItem } = Storage.prototype;
    const writes = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
        this: Storage, key: string, value: string,
    ) {
        if (key === STORAGE_KEY) throw new DOMException('quota', 'QuotaExceededError');
        setItem.call(this, key, value);
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    onTestFinished(() => {
        writes.mockRestore();
        warn.mockRestore();
    });
}

function createdSession(): GameSession {
    const result = vi.mocked(createGameSession).mock.results[0];
    expect(result.type, 'createGameSession did not return').toBe('return');
    return result.value;
}

function createdShareLinks(): { tryLoad: Mock<() => Promise<boolean>> } {
    const result = vi.mocked(createShareLinkLoader).mock.results[0];
    expect(result.type, 'createShareLinkLoader did not return').toBe('return');
    return result.value as unknown as { tryLoad: Mock<() => Promise<boolean>> };
}

function windowListenerOrder(spy: MockInstance<typeof window.addEventListener>, type: string): number {
    const index = spy.mock.calls.findIndex((call) => call[0] === type);
    expect(index, `window.addEventListener('${type}', …) was never called`).toBeGreaterThanOrEqual(0);
    return spy.mock.invocationCallOrder[index];
}

describe('bootstrap', () => {
    let root: HTMLElement;
    let windowListeners: MockInstance<typeof window.addEventListener>;
    let documentListeners: MockInstance<typeof document.addEventListener>;

    beforeEach(() => {
        localStorage.clear();
        vi.clearAllMocks();
        root = document.createElement('div');
        document.body.replaceChildren(root);
        windowListeners = vi.spyOn(window, 'addEventListener');
        documentListeners = vi.spyOn(document, 'addEventListener');
    });

    afterEach(() => {
        window.dispatchEvent(new Event('pagehide'));
        for (const [type, listener, options] of windowListeners.mock.calls) {
            window.removeEventListener(type, listener, options as EventListenerOptions);
        }
        for (const [type, listener, options] of documentListeners.mock.calls) {
            document.removeEventListener(type, listener, options as EventListenerOptions);
        }
        windowListeners.mockRestore();
        documentListeners.mockRestore();
        for (const result of vi.mocked(observeRendererAppearance).mock.results) {
            if (result.type === 'return') result.value();
        }
        for (const name of HOOK_NAMES) {
            delete (window as unknown as Record<string, unknown>)[name];
        }
        localStorage.clear();
        document.body.replaceChildren();
    });

    it('exports a function and runs nothing on import', () => {
        expect(typeof bootstrap).toBe('function');
        expect(atImportTime.globalHandlerCalls, 'installGlobalHandlers ran at import time').toBe(0);
        expect(atImportTime.puzzleTables, 'the renderer initialized at import time').toBe(0);
    });

    it('installs global handlers before starting the boot sequence', () => {
        bootstrap(root);

        expect(installGlobalHandlers).toHaveBeenCalledWith(root);
        expect(vi.mocked(installGlobalHandlers).mock.invocationCallOrder[0]).toBeLessThan(
            vi.mocked(runBootSequence).mock.invocationCallOrder[0],
        );
    });

    it.each([
        ['the app boots', null],
        ['WebGL is unavailable', new WebGLUnsupportedError('no-webgl2')],
    ])('takes an invite out of the address bar before the global handlers can read it, when %s', (_name, initError) => {
        webgl.initError = initError;
        history.replaceState(null, '', '/?a=1#r=0123456789abcdef.fedcba9876543210fedcba9876543210');
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
        const seen: string[] = [];
        vi.mocked(installGlobalHandlers).mockImplementationOnce(() => { seen.push(location.href); });
        onTestFinished(() => {
            consoleError.mockRestore();
            webgl.initError = null;
            history.replaceState(null, '', '/');
        });

        bootstrap(root);

        expect(seen).toEqual([`${location.origin}/?a=1`]);
        expect(location.hash).toBe('');
        expect(vi.mocked(runBootSequence).mock.calls).toHaveLength(initError ? 0 : 1);
    });

    it('creates the rotation UI before the game session', () => {
        bootstrap(root);

        expect(vi.mocked(createRotationUi).mock.invocationCallOrder[0]).toBeLessThan(
            vi.mocked(createGameSession).mock.invocationCallOrder[0],
        );
    });

    it('hands one TableEdits, created before the rotation UI, to the session and to merges', () => {
        bootstrap(root);

        expect(createTableEdits).toHaveBeenCalledOnce();
        expect(vi.mocked(createTableEdits).mock.invocationCallOrder[0]).toBeLessThan(
            vi.mocked(createRotationUi).mock.invocationCallOrder[0],
        );
        const { tableEdits, applyMerge } = vi.mocked(createGameSession).mock.calls[0][0];
        expect(tableEdits).toBe(vi.mocked(createTableEdits).mock.results[0].value);

        const pieces = [0, 1, 2].map((id) => makeRectPiece({ id, width: 100, height: 100 }));
        const survivor: PieceGroup = {
            id: 0,
            pieces: new Map([[0, { x: 0, y: 0 }], [1, { x: 100, y: 0 }]]),
            position: { x: 0, y: 0 },
            rotation: 0,
        };
        const covered: PieceGroup = {
            id: 2, pieces: new Map([[2, { x: 0, y: 0 }]]), position: { x: 50, y: 0 }, rotation: 0,
        };
        const state = makeGameState({ pieces, groups: [survivor, covered] });
        createdSession().install(state);
        const seen: TableEdit[] = [];
        tableEdits.setListener((edit) => seen.push(edit));

        tableEdits.commit([0], () => {
            applyMerge(state, { group: survivor, merges: [] }, [0]);
            return [];
        });

        expect(seen).toEqual([expect.objectContaining({ kind: 'commit', raised: [2], released: [0] })]);
    });

    it('gives the session, the rotation UI and a room the same frame requester, so all draw in one frame', () => {
        bootstrap(root);

        const sessionDeps = vi.mocked(createGameSession).mock.calls[0][0];
        const { roomDeps } = vi.mocked(createRoomEntry).mock.calls[0][0];
        expect(sessionDeps.requestFrame).toBeTypeOf('function');
        expect(roomDeps.requestFrame).toBe(sessionDeps.requestFrame);
        expect(vi.mocked(createRotationUi).mock.calls[0][0].requestFrame).toBe(sessionDeps.requestFrame);
    });

    it('hands the rotation UI the same TableEdits as the session', () => {
        bootstrap(root);

        const sessionDeps = vi.mocked(createGameSession).mock.calls[0][0];
        const rotationDeps = vi.mocked(createRotationUi).mock.calls[0][0];
        expect(rotationDeps.tableEdits).toBe(sessionDeps.tableEdits);
    });

    it('hands the rotation UI the same completion callback as the session', () => {
        bootstrap(root);

        const sessionDeps = vi.mocked(createGameSession).mock.calls[0][0];
        const rotationDeps = vi.mocked(createRotationUi).mock.calls[0][0];
        expect(rotationDeps.onCompleted).toBe(sessionDeps.onCompleted);
    });

    it('leaves the completion zoom to onCompleted, so a merge inside a commit cannot start it', () => {
        bootstrap(root);
        const { applyMerge } = vi.mocked(createGameSession).mock.calls[0][0];
        const completed = makeCompletedState();

        const result = { group: completed.groups[0], merges: [] } satisfies MergeResult;
        expect(applyMerge(completed, result, [0])).toBe(true);

        expect(zoomToFitCompletedPuzzle).not.toHaveBeenCalled();
    });

    it('hands the toolbar the same TableEdits as the session', () => {
        bootstrap(root);

        const sessionDeps = vi.mocked(createGameSession).mock.calls[0][0];
        const toolbarDeps = vi.mocked(installToolbar).mock.calls[0][0];
        expect(toolbarDeps.tableEdits).toBe(sessionDeps.tableEdits);
    });

    it("hands the session's onInstalled the rotation UI's syncVisibility", () => {
        bootstrap(root);

        const { onInstalled } = vi.mocked(createGameSession).mock.calls[0][0];
        const state = makeGameState();
        onInstalled(state);

        expect(createdRotationUi().syncVisibility).toHaveBeenCalledWith(state);
    });

    it('registers the hashchange listener after kicking off the boot sequence', () => {
        bootstrap(root);

        expect(windowListenerOrder(windowListeners, 'hashchange')).toBeGreaterThan(
            vi.mocked(runBootSequence).mock.invocationCallOrder[0],
        );
    });

    it('routes a later hashchange through the share-link loader', () => {
        bootstrap(root);
        const { tryLoad } = createdShareLinks();
        vi.mocked(runBootSequence).mockClear();
        expect(tryLoad).not.toHaveBeenCalled();

        window.dispatchEvent(new Event('hashchange'));

        expect(tryLoad).toHaveBeenCalledTimes(1);
        expect(runBootSequence).not.toHaveBeenCalled();
    });

    it('reports a pending share-link rescue reload to the boot sequence so it keeps the overlay up', async () => {
        vi.mocked(initPwaUpdates).mockReturnValueOnce({
            attemptShareLinkRescue: vi.fn(async () => 'updated' as const),
        } as unknown as ReturnType<typeof initPwaUpdates>);
        history.replaceState(null, '', '/#p=not-a-real-payload');
        onTestFinished(() => {
            history.replaceState(null, '', '/');
            sessionStorage.clear();
        });
        bootstrap(root);
        const boot = vi.mocked(runBootSequence).mock.calls[0][0];

        expect(boot.isRescueReloadPending()).toBe(false);
        expect(await boot.tryLoadShared()).toBe(true);
        expect(boot.isRescueReloadPending()).toBe(true);
    });

    it('installs cross-tab invalidation of the geometry-ownership token', () => {
        bootstrap(root);
        localStorage.setItem(GEOMETRY_SEED_KEY, '5');

        window.dispatchEvent(
            new StorageEvent('storage', {
                key: STORAGE_KEY,
                newValue: '{}',
                storageArea: localStorage,
            }),
        );

        expect(localStorage.getItem(GEOMETRY_SEED_KEY)).toBeNull();
    });

    it('installs geometry-token invalidation before boot is kicked off', () => {
        bootstrap(root);

        expect(windowListenerOrder(windowListeners, 'storage')).toBeLessThan(
            vi.mocked(runBootSequence).mock.invocationCallOrder[0],
        );
    });

    it('passes one and the same solve reference to the dev hooks and the toolbar', () => {
        bootstrap(root);

        const devSolve = vi.mocked(installDevHooks).mock.calls[0][0].solve;
        const toolbarSolve = vi.mocked(installToolbar).mock.calls[0][0].solve;
        expect(typeof devSolve).toBe('function');
        expect(devSolve).toBe(toolbarSolve);
    });

    it("wires both start/share deps objects' hasPlayableGame to the session", () => {
        bootstrap(root);
        const session = createdSession();

        const { start, loadShared } = vi.mocked(installDevHooks).mock.calls[0][0];
        void start({ cols: 2, rows: 2 }, {});
        void loadShared({} as SharePayload, undefined);

        const startNewGameDeps = vi.mocked(startNewGame).mock.calls.at(-1)![2];
        const sharedDeps = vi.mocked(loadSharedPuzzle).mock.calls.at(-1)![2];

        expect(startNewGameDeps.hasPlayableGame(), 'startNewGameDeps: nothing installed yet').toBe(false);
        expect(sharedDeps.hasPlayableGame(), 'sharedDeps: nothing installed yet').toBe(false);

        session.install(makeGameState());

        expect(startNewGameDeps.hasPlayableGame(), 'startNewGameDeps: a game is now installed').toBe(true);
        expect(sharedDeps.hasPlayableGame(), 'sharedDeps: a game is now installed').toBe(true);

        expect(sharedDeps.hasPlayableGame).toBe(startNewGameDeps.hasPlayableGame);

        const hasPlayableGameSpy = vi.spyOn(session, 'hasPlayableGame');
        const currentSpy = vi.spyOn(session, 'current');
        try {
            startNewGameDeps.hasPlayableGame();
            expect(hasPlayableGameSpy).toHaveBeenCalled();
            expect(currentSpy).not.toHaveBeenCalled();
        } finally {
            hasPlayableGameSpy.mockRestore();
            currentSpy.mockRestore();
        }
    });

    it('gathers the groups a shared puzzle was reconstructed with apart, because progress places them all at the origin', () => {
        bootstrap(root);
        const { loadShared } = vi.mocked(createShareLinkLoader).mock.calls[0][0];
        void loadShared({} as SharePayload, undefined);
        const sharedDeps = vi.mocked(loadSharedPuzzle).mock.calls.at(-1)![2];
        const pieces = [makeRectPiece({ id: 0 }), makeRectPiece({ id: 1 }), makeRectPiece({ id: 2 })];
        const groups: PieceGroup[] = pieces.map((p) => ({
            id: p.id,
            pieces: new Map([[p.id, { x: 0, y: 0 }]]),
            position: { x: 0, y: 0 },
            rotation: 0,
        }));
        const state = makeGameState({ pieces, groups });

        sharedDeps.fitView(state);

        const positions = new Set(state.groups.map((g) => `${g.position.x},${g.position.y}`));
        expect(positions.size).toBe(state.groups.length);
    });

    it("reports the installed puzzle's photo load for a fresh, a shared and a resumed puzzle", async () => {
        const photoSettled = vi.spyOn(WebGlRenderer.prototype, 'photoSettled').mockResolvedValue('loaded');
        onTestFinished(() => photoSettled.mockRestore());
        bootstrap(root);
        const { start } = vi.mocked(installDevHooks).mock.calls[0][0];
        void start({ cols: 2, rows: 2 }, {});
        const startNewGameDeps = vi.mocked(startNewGame).mock.calls.at(-1)![2];
        const bootDeps = vi.mocked(runBootSequence).mock.calls[0][0];
        const state = { ...makeSavedGameState(), imageUrl: 'https://images.unsplash.com/photo-1' };
        createdSession().install(state);
        vi.mocked(track).mockClear();

        startNewGameDeps.onGameAnalytics({ source: 'fresh', imagePhotoId: 'abc123' } as NewGameData, state);
        await Promise.resolve();
        startNewGameDeps.onGameAnalytics({ source: 'shared' } as NewGameData, state);
        await Promise.resolve();
        bootDeps.onResumed(state);
        await Promise.resolve();
        await Promise.resolve();

        const calls = vi.mocked(track).mock.calls as unknown as Array<[string, Record<string, unknown>]>;
        expect(calls.filter(([name]) => name === 'puzzle-image-loaded').map(([, data]) => data)).toEqual([
            expect.objectContaining({ outcome: 'loaded', trigger: 'new', imagePhotoId: 'abc123' }),
            expect.objectContaining({ outcome: 'loaded', trigger: 'shared' }),
            expect.objectContaining({ outcome: 'loaded', trigger: 'resume' }),
        ]);
    });

    it("reports a puzzle credit tap with the game's in-memory photo id", () => {
        bootstrap(root);
        const { start } = vi.mocked(installDevHooks).mock.calls[0][0];
        void start({ cols: 2, rows: 2 }, {});
        const startNewGameDeps = vi.mocked(startNewGame).mock.calls.at(-1)![2];
        const state = makeGameState({
            attribution: { photographerName: 'Ada', photographerUrl: 'https://unsplash.com/@ada', photoUrl: 'https://unsplash.com/photos/abc123' },
        });
        createdSession().install(state);
        startNewGameDeps.onGameAnalytics({ source: 'fresh', imagePhotoId: 'abc123' } as NewGameData, state);
        vi.mocked(track).mockClear();

        root.querySelectorAll<HTMLAnchorElement>('.image-attribution a')[1]
            .dispatchEvent(new MouseEvent('click', { cancelable: true }));

        expect(vi.mocked(track)).toHaveBeenCalledWith('photo-credit-opened', { where: 'puzzle', link: 'photo', photoId: 'abc123' });
    });

    it("warms each installed puzzle's edge-bounds cache, cancelling the previous warm-up", () => {
        bootstrap(root);
        vi.mocked(runInIdleChunks).mockClear();
        const { onInstalled } = vi.mocked(createGameSession).mock.calls[0][0];
        onInstalled(makeGameState());
        const cancelFirst = vi.mocked(runInIdleChunks).mock.results[0].value as Mock;
        const second = makeGameState({ pieces: [makeRectPiece({ id: 0 }), makeRectPiece({ id: 1 })] });

        onInstalled(second);

        expect(cancelFirst).toHaveBeenCalledOnce();
        expect(runInIdleChunks).toHaveBeenLastCalledWith([...second.piecesById.values()], warmEdgePathBounds);
    });

    it("abandons the previous puzzle's pending photo when another puzzle installs", () => {
        bootstrap(root);
        const bootDeps = vi.mocked(runBootSequence).mock.calls[0][0];
        const { onInstalled } = vi.mocked(createGameSession).mock.calls[0][0];
        bootDeps.onResumed(makeGameState({ imageUrl: 'https://images.unsplash.com/photo-1' }));
        vi.mocked(track).mockClear();

        onInstalled(makeGameState());

        const calls = vi.mocked(track).mock.calls as unknown as Array<[string, { outcome?: string; trigger?: string }]>;
        expect(calls.filter(([name]) => name === 'puzzle-image-loaded').map(([, data]) => data))
            .toEqual([expect.objectContaining({ outcome: 'abandoned', trigger: 'resume' })]);
    });

    it.each([
        ['outline', true],
        ['shadow', false],
    ] as const)('pushes the saved %s preset, with draw-inside on, as the first appearance at boot', (style, innerOutline) => {
        savePieceOutlinePreference(style);
        saveOutlineInsidePreference(true);
        const setAppearance = vi.spyOn(WebGlRenderer.prototype, 'setAppearance');
        onTestFinished(() => setAppearance.mockRestore());

        bootstrap(root);

        expect(setAppearance.mock.calls[0][0]).toMatchObject({ outline: style, innerOutline });
        expect(setAppearance.mock.invocationCallOrder[0])
            .toBeGreaterThan(vi.mocked(installToolbar).mock.invocationCallOrder[0]);
        expect(setAppearance.mock.invocationCallOrder[0])
            .toBeLessThan(vi.mocked(runBootSequence).mock.invocationCallOrder[0]);
    });

    it('delivers a draw-inside change from the settings modal to the renderer appearance', async () => {
        savePieceOutlinePreference('outline');
        const setAppearance = vi.spyOn(WebGlRenderer.prototype, 'setAppearance');
        onTestFinished(() => setAppearance.mockRestore());
        bootstrap(root);
        expect(setAppearance).toHaveBeenLastCalledWith(expect.objectContaining({ innerOutline: false }));

        root.querySelector<HTMLButtonElement>('.settings-button')!.click();
        const toggle = root.querySelector<HTMLInputElement>('[data-testid="outline-inside-toggle"]')!;
        toggle.checked = true;
        toggle.dispatchEvent(new Event('change'));

        await vi.waitFor(() => {
            expect(setAppearance).toHaveBeenLastCalledWith(expect.objectContaining({ innerOutline: true }));
        });
    });

    it('puts the background-color control in the right-hand toolbar, between Gather and Help', () => {
        bootstrap(root);

        const children = [...root.querySelector('.right-toolbar')!.children];
        const gather = children.findIndex((el) => el.matches('.gather-pieces-button'));
        const picker = children.findIndex((el) => el.querySelector('.bg-color-button'));
        const help = children.findIndex((el) => el.matches('.help-button'));
        expect(gather, 'gather button').toBeGreaterThanOrEqual(0);
        expect(picker, 'background-color button').toBeGreaterThan(gather);
        expect(help, 'help button').toBeGreaterThan(picker);
    });

    it('hands the background-color handle to the share-link load path', () => {
        bootstrap(root);
        const installed = vi.mocked(installBackgroundColor).mock.results[0];
        expect(installed.type, 'installBackgroundColor did not return').toBe('return');
        const control = installed.value;
        expect(control, 'no background-color handle to hand over').toBeDefined();

        const { loadShared } = vi.mocked(installDevHooks).mock.calls[0][0];
        void loadShared({} as SharePayload, undefined);

        expect(loadSharedPuzzle).toHaveBeenCalledWith(
            {},
            undefined,
            expect.objectContaining({ backgroundColor: control }),
            'repro',
        );
    });

    it('leaves the real share-link binding at the default source', () => {
        bootstrap(root);
        const { loadShared } = vi.mocked(createShareLinkLoader).mock.calls[0][0];
        void loadShared({} as SharePayload, undefined);

        const call = vi.mocked(loadSharedPuzzle).mock.calls.at(-1);
        expect(call?.[0]).toEqual({});
        expect(call?.[1]).toBeUndefined();
        expect(call?.[3] ?? 'shared').toBe('shared');
    });

    it('labels the dev-hooks share binding as a repro replay so it does not pollute real-recipient analytics', () => {
        bootstrap(root);
        const { loadShared } = vi.mocked(installDevHooks).mock.calls[0][0];
        void loadShared({} as SharePayload, undefined);

        expect(vi.mocked(loadSharedPuzzle).mock.calls.at(-1)?.[3]).toBe('repro');
    });

    it('hands the saved game through the share-link binding so the replaced game can be reported', () => {
        bootstrap(root);
        const { loadShared } = vi.mocked(createShareLinkLoader).mock.calls[0][0];
        const saved = makeGameState();
        void loadShared({} as SharePayload, saved);

        expect(vi.mocked(loadSharedPuzzle).mock.calls.at(-1)?.[1]).toBe(saved);
    });

    it('hands the saved game through the dev-hooks share binding so the replaced game can be reported', () => {
        bootstrap(root);
        const { loadShared } = vi.mocked(installDevHooks).mock.calls[0][0];
        const saved = makeGameState();
        void loadShared({} as SharePayload, saved);

        expect(vi.mocked(loadSharedPuzzle).mock.calls.at(-1)?.[1]).toBe(saved);
    });

    it('labels the dev-hooks start binding as a dev-console start', () => {
        bootstrap(root);
        const { start } = vi.mocked(installDevHooks).mock.calls[0][0];
        void start({ cols: 2, rows: 2 }, {});

        const call = vi.mocked(startNewGame).mock.calls.at(-1);
        expect(call?.[3]).toBe('dev');
    });

    it('leaves the boot-path start binding at the default source', () => {
        bootstrap(root);
        const { start } = vi.mocked(runBootSequence).mock.calls[0][0];
        void start({ cols: 2, rows: 2 }, {});

        const call = vi.mocked(startNewGame).mock.calls.at(-1);
        expect(call).toBeDefined();
        expect(call?.[3] ?? 'fresh').toBe('fresh');
    });

    it('leaves the new-game-dialog start binding at the default source', () => {
        bootstrap(root);
        const { onNewGame } = vi.mocked(installToolbar).mock.calls[0][0];
        onNewGame();

        const { start } = vi.mocked(openNewGameDialog).mock.calls.at(-1)![0];
        void start({ cols: 2, rows: 2 }, {});

        const call = vi.mocked(startNewGame).mock.calls.at(-1);
        expect(call).toBeDefined();
        expect(call?.[3] ?? 'fresh').toBe('fresh');
    });

    it('reads the session late before showing the completion overlay', () => {
        bootstrap(root);
        const completed = makeCompletedState();

        completeThroughSession(completed);

        const [, , , onSettled] = vi.mocked(zoomToFitCompletedPuzzle).mock.calls[0];
        onSettled();

        expect(createdCompletionPresenter().show).not.toHaveBeenCalled();
    });

    it('shows the completion overlay for the game installed when the zoom settles', () => {
        bootstrap(root);
        const session = createdSession();
        const completed = makeCompletedState();
        session.install(completed);

        completeThroughSession(completed);

        const [, , , onSettled] = vi.mocked(zoomToFitCompletedPuzzle).mock.calls[0];
        onSettled();

        expect(session.current(), 'nothing installed to celebrate').toBe(completed);
        expect(createdCompletionPresenter().show).toHaveBeenCalledTimes(1);
        expect(createdCompletionPresenter().show).toHaveBeenCalledWith(session.current());
    });

    it('re-renders the game installed when the completion zoom settles, not the completed one it started from', () => {
        bootstrap(root);
        const session = createdSession();
        const completed = makeCompletedState();
        session.install(completed);
        completeThroughSession(completed);
        const { renderCurrent } = vi.mocked(zoomToFitCompletedPuzzle).mock.calls[0][2];

        const fresh = makeUnfinishedState();
        session.install(fresh);
        const renderState = vi.spyOn(WebGlRenderer.prototype, 'renderState').mockImplementation(() => {});
        onTestFinished(() => renderState.mockRestore());
        renderCurrent();

        expect(renderState).toHaveBeenCalledExactlyOnceWith(fresh);
    });

    it('skips the completion overlay when a fresh game is installed by the time the zoom settles', () => {
        bootstrap(root);
        const session = createdSession();
        const completed = makeCompletedState();
        session.install(completed);

        completeThroughSession(completed);

        const fresh = makeCompletedState();
        session.install(fresh);
        expect(fresh, 'a fresh game must be a different object').not.toBe(completed);
        expect(fresh.completed, 'the stand-in fresh game must be unfinished').toBe(false);

        const [, , , onSettled] = vi.mocked(zoomToFitCompletedPuzzle).mock.calls[0];
        onSettled();

        expect(createdCompletionPresenter().show).not.toHaveBeenCalled();
    });

    it('skips the completion overlay when the game installed at settle time is a different finished one', () => {
        bootstrap(root);
        const session = createdSession();
        const completed = makeCompletedState();
        session.install(completed);

        completeThroughSession(completed);

        const otherFinished = makeCompletedState();
        otherFinished.completed = true;
        session.install(otherFinished);

        const beforeSettle = createdCompletionPresenter().show.mock.calls.length;
        expect(beforeSettle, 'the installed finished game shows its own overlay').toBe(1);

        const [, , , onSettled] = vi.mocked(zoomToFitCompletedPuzzle).mock.calls[0];
        onSettled();

        expect(createdCompletionPresenter().show).toHaveBeenCalledTimes(beforeSettle);
    });

    it("removes the previous game's completion overlay when another finished game is installed", () => {
        bootstrap(root);
        const session = createdSession();
        const first = makeCompletedState();
        first.completed = true;
        session.install(first);
        const firstOverlay = root.querySelector('.completion-overlay');
        expect(firstOverlay, 'the first completed game shows its overlay').not.toBeNull();

        const second = makeCompletedState();
        second.completed = true;
        session.install(second);

        const overlays = Array.from(root.querySelectorAll('.completion-overlay'));
        expect(overlays.length).toBeGreaterThan(0);
        expect(overlays).not.toContain(firstOverlay);
    });

    it("removes the previous game's completion overlay when an unfinished game is installed", () => {
        bootstrap(root);
        const session = createdSession();
        const finished = makeCompletedState();
        finished.completed = true;
        session.install(finished);
        expect(root.querySelector('.completion-overlay'), 'the finished game shows its overlay').not.toBeNull();

        session.install(makeUnfinishedState());

        expect(root.querySelector('.completion-overlay')).toBeNull();
    });

    it('renders the gathered layout after gather-and-zoom-to-fit because install rendered the pre-gather positions', () => {
        bootstrap(root);
        const { start } = vi.mocked(installDevHooks).mock.calls[0][0];
        void start({ cols: 2, rows: 2 }, {});
        const { fitView } = vi.mocked(startNewGame).mock.calls.at(-1)![2];
        const state = makeUnfinishedState();
        const before = state.groups.map((g) => ({ ...g.position }));
        const rendered: Array<Array<{ x: number; y: number }>> = [];
        const renderState = vi.spyOn(WebGlRenderer.prototype, 'renderState').mockImplementation((s) => {
            rendered.push(s.groups.map((g) => ({ ...g.position })));
        });
        onTestFinished(() => renderState.mockRestore());

        fitView(state);

        const gathered = state.groups.map((g) => ({ ...g.position }));
        expect(gathered, 'gathering must move the groups for this test to mean anything').not.toEqual(before);
        expect(rendered.at(-1)).toEqual(gathered);
    });

    it('hands the session an applyTransform that pushes the view to the renderer without saving, because auto-pan calls it every frame of an edge drag', () => {
        bootstrap(root);
        createdSession().install(makeUnfinishedState());
        const { applyTransform, onViewportChanged, viewportTransform } = vi.mocked(createGameSession).mock.calls[0][0];
        const savedAfterFlush = (): string | null => {
            window.dispatchEvent(new Event('pagehide'));
            return localStorage.getItem(PROGRESS_KEY);
        };
        expect(savedAfterFlush()).toBeNull();
        const setViewportTransform = vi.spyOn(WebGlRenderer.prototype, 'setViewportTransform');
        onTestFinished(() => setViewportTransform.mockRestore());
        viewportTransform.pan({ x: 30, y: -20 });
        const panned = viewportTransform.getState();

        applyTransform();

        expect(setViewportTransform).toHaveBeenLastCalledWith(panned.scale, panned.offset.x, panned.offset.y);
        expect(savedAfterFlush()).toBeNull();
        onViewportChanged();
        expect(savedAfterFlush(), 'onViewportChanged is the persisting one').not.toBeNull();
    });

    it('drops the save that clearing the outgoing selection arms, because the new puzzle takes the save slot', () => {
        bootstrap(root);
        const session = createdSession();
        const { selectionManager } = vi.mocked(createGameSession).mock.calls[0][0];
        session.install(makeUnfinishedState());
        selectionManager.toolActive = true;
        selectionManager.select(0);

        session.install(makeUnfinishedState());
        window.dispatchEvent(new Event('pagehide'));

        expect(localStorage.getItem(PROGRESS_KEY)).toBeNull();
    });

    it('highlights the merged group when either of the two merged groups was selected', () => {
        const setGroupSelected = vi.spyOn(WebGlRenderer.prototype, 'setGroupSelected');
        onTestFinished(() => setGroupSelected.mockRestore());
        bootstrap(root);
        const session = createdSession();
        const { selectionManager, applyMerge } = vi.mocked(createGameSession).mock.calls[0][0];

        for (const selectedId of [0, 1]) {
            const state = makeUnfinishedState();
            session.install(state);
            selectionManager.toolActive = true;
            selectionManager.select(selectedId);
            const [survivor, absorbed] = state.groups;
            mergeGroups(state, {
                movedGroup: absorbed,
                targetGroup: survivor,
                movedPiece: state.pieces[1],
                snapDelta: { x: 100, y: 0 },
            });
            removeGroup(state, absorbed.id);

            applyMerge(state, { group: survivor, merges: [] }, [absorbed.id]);

            expect(survivor.pieces.size).toBe(2);
            expect([...selectionManager.selectedGroupIds]).toEqual([survivor.id]);
            const lastForSurvivor = setGroupSelected.mock.calls.findLast(([id]) => id === survivor.id);
            expect(lastForSurvivor, `with group ${selectedId} selected`).toEqual([survivor.id, true]);
        }
    });

    it('clears the cached new-game analytics when a game is installed (#507)', () => {
        bootstrap(root);
        const session = createdSession();

        const { start } = vi.mocked(installDevHooks).mock.calls[0][0];
        void start({ cols: 2, rows: 2 }, {});
        const startNewGameDeps = vi.mocked(startNewGame).mock.calls.at(-1)![2];
        const staleAnalytics: NewGameData = {
            source: 'fresh', cutStyle: 'wavy', rotationMode: 'none',
            orientation: 'landscape', cols: 9, rows: 9, pieceCount: 81,
            imageSource: 'unsplash', imageCategory: 'nature', vibrant: true,
            generationMode: 'worker', generationMs: 42,
        };
        startNewGameDeps.onGameAnalytics(staleAnalytics, makeGameState());

        const completed = makeCompletedState();
        session.install(completed);

        vi.mocked(track).mockClear();
        completeThroughSession(completed);

        const calls = vi.mocked(track).mock.calls as unknown as Array<[string, PuzzleCompletedData]>;
        const completedCall = calls.find(([name]) => name === 'puzzle-completed');
        expect(completedCall, 'no puzzle-completed event fired').toBeDefined();
        const payload = completedCall![1];
        expect(payload.cutStyle).toBe('classic');
        expect(payload).not.toHaveProperty('source');
        expect(payload).not.toHaveProperty('imageCategory');
        expect(payload).not.toHaveProperty('vibrant');
    });

    describe('moving to the new site', () => {
        afterEach(() => {
            Reflect.deleteProperty(window, 'opener');
            history.replaceState(null, '', '/');
        });

        it('receives a moved puzzle instead of booting when opened by the old site', () => {
            history.replaceState(null, '', '/?receive-move');
            Object.defineProperty(window, 'opener', { value: {}, configurable: true });

            bootstrap(root);

            expect(runMoveReceiver).toHaveBeenCalledWith({ container: root });
            expect(createGameSession).not.toHaveBeenCalled();
            expect(runBootSequence).not.toHaveBeenCalled();
        });

        it('installs the global handlers before handing over to the move receiver', () => {
            history.replaceState(null, '', '/?receive-move');
            Object.defineProperty(window, 'opener', { value: {}, configurable: true });

            bootstrap(root);

            expect(installGlobalHandlers).toHaveBeenCalledWith(root);
            expect(vi.mocked(installGlobalHandlers).mock.invocationCallOrder[0]).toBeLessThan(
                vi.mocked(runMoveReceiver).mock.invocationCallOrder[0],
            );
        });

        it('boots normally when ?receive-move has no opener', () => {
            history.replaceState(null, '', '/?receive-move');
            bootstrap(root);
            expect(runMoveReceiver).not.toHaveBeenCalled();
            expect(runBootSequence).toHaveBeenCalled();
            expect(location.search).toBe('');
        });
    });

    describe('game analytics across page loads (#601)', () => {
        const startedData: NewGameData = {
            source: 'fresh', cutStyle: 'classic', rotationMode: 'none',
            orientation: 'landscape', cols: 2, rows: 1, pieceCount: 2,
            imageSource: 'unsplash', imageCategory: 'nature', vibrant: true,
            generationMode: 'worker', generationMs: 42,
        };

        function completeAndReadPayload(state: GameState): PuzzleCompletedData {
            vi.mocked(track).mockClear();
            const { applyMerge } = vi.mocked(createGameSession).mock.calls[0][0];
            applyMerge(state, { group: state.groups[0], merges: [] } satisfies MergeResult, [0]);
            const calls = vi.mocked(track).mock.calls as unknown as Array<[string, PuzzleCompletedData]>;
            const completedCall = calls.find(([name]) => name === 'puzzle-completed');
            expect(completedCall, 'no puzzle-completed event fired').toBeDefined();
            return completedCall![1];
        }

        function resume(state: GameState): void {
            createdSession().install(state);
            vi.mocked(runBootSequence).mock.calls[0][0].onResumed(state);
        }

        function mockNow(now: number): MockInstance<typeof Date.now> {
            const spy = vi.spyOn(Date, 'now').mockReturnValue(now);
            onTestFinished(() => spy.mockRestore());
            return spy;
        }

        function sharedDeps(): LoadSharedPuzzleDeps {
            const { loadShared } = vi.mocked(installDevHooks).mock.calls[0][0];
            void loadShared({} as SharePayload, undefined);
            return vi.mocked(loadSharedPuzzle).mock.calls.at(-1)![2];
        }

        function startDeps(): StartNewGameDeps {
            const { start } = vi.mocked(installDevHooks).mock.calls[0][0];
            void start({ cols: 2, rows: 1 }, {});
            return vi.mocked(startNewGame).mock.calls.at(-1)![2];
        }

        it('persists a started game\'s analytics against its seed', () => {
            bootstrap(root);
            const deps = startDeps();
            const state = makeCompletedState();
            state.seed = 11;

            deps.persistNewPuzzle(state);
            deps.onGameAnalytics(startedData, state);

            expect(loadGameContext(11)).toEqual(startedData);
        });

        it('keeps the slot owner\'s analytics when the new puzzle fails to save', () => {
            saveGameContext(11, startedData, 1_000);
            bootstrap(root);
            const deps = startDeps();
            failGeometrySaves();
            const unsaved = makeCompletedState();
            unsaved.seed = 12;
            const unsavedData: NewGameData = { ...startedData, source: 'shared' };

            deps.persistNewPuzzle(unsaved);
            deps.onGameAnalytics(unsavedData, unsaved);

            expect(loadGameContext(11)).toEqual(startedData);
            expect(loadGameContext(12)).toBeNull();
            expect(completeAndReadPayload(unsaved).source).toBe('shared');
        });

        it('drops the previous analytics as soon as a new puzzle is saved', () => {
            saveGameContext(11, startedData, 1_000);
            bootstrap(root);
            const deps = startDeps();
            const state = makeCompletedState();
            state.seed = 11;

            deps.persistNewPuzzle(state);

            expect(loadGameContext(11)).toBeNull();
        });

        it('restores the saved game\'s analytics on resume and reports it resumed', () => {
            saveGameContext(11, startedData, 1_000);
            bootstrap(root);
            const state = makeCompletedState();
            state.seed = 11;

            resume(state);
            const payload = completeAndReadPayload(state);

            expect(payload).toMatchObject({
                resumed: true, source: 'fresh', imageCategory: 'nature', vibrant: true,
            });
        });

        it('reports a resumed game with no persisted analytics as resumed, without source', () => {
            bootstrap(root);
            const state = makeCompletedState();
            state.seed = 11;

            resume(state);
            const payload = completeAndReadPayload(state);

            expect(payload.resumed).toBe(true);
            expect(payload).not.toHaveProperty('source');
        });

        it('persists a started game\'s start time against its seed', () => {
            bootstrap(root);
            const deps = startDeps();
            const state = makeCompletedState();
            state.seed = 11;
            mockNow(1_000);

            deps.persistNewPuzzle(state);
            deps.onGameAnalytics(startedData, state);

            expect(loadGameStartedAt(11)).toBe(1_000);
        });

        it('reports the time from a game\'s start to its completion', () => {
            bootstrap(root);
            const deps = startDeps();
            const state = makeCompletedState();
            state.seed = 11;
            const now = mockNow(1_000);
            createdSession().install(state);
            deps.persistNewPuzzle(state);
            deps.onGameAnalytics(startedData, state);

            now.mockReturnValue(91_000);
            const payload = completeAndReadPayload(state);

            expect(payload.elapsedMs).toBe(90_000);
        });

        it('reports the time since its stored start for a resumed game', () => {
            saveGameContext(11, startedData, 1_000);
            bootstrap(root);
            const state = makeCompletedState();
            state.seed = 11;
            mockNow(91_000);

            resume(state);
            const payload = completeAndReadPayload(state);

            expect(payload.elapsedMs).toBe(90_000);
        });

        it('drops the previous game\'s start time when a game is installed', () => {
            bootstrap(root);
            const deps = startDeps();
            const previous = makeCompletedState();
            mockNow(1_000);
            createdSession().install(previous);
            deps.onGameAnalytics(startedData, previous);

            const next = makeCompletedState();
            createdSession().install(next);
            const payload = completeAndReadPayload(next);

            expect(payload).not.toHaveProperty('elapsedMs');
        });

        it('reports a game started after a resumed one as not resumed', () => {
            saveGameContext(11, startedData, 1_000);
            bootstrap(root);
            const resumed = makeCompletedState();
            resumed.seed = 11;
            resume(resumed);

            const fresh = makeCompletedState();
            fresh.seed = 12;
            createdSession().install(fresh);
            const payload = completeAndReadPayload(fresh);

            expect(payload.resumed).toBe(false);
            expect(payload).not.toHaveProperty('source');
        });

        it('reports the time since the game started when it is solved', () => {
            bootstrap(root);
            const deps = startDeps();
            const installed = makeUnfinishedState();
            const now = mockNow(1_000);
            createdSession().install(installed);
            deps.onGameAnalytics(startedData, installed);
            vi.mocked(track).mockClear();

            now.mockReturnValue(91_000);
            vi.mocked(installDevHooks).mock.calls[0][0].solve();

            expect(track).toHaveBeenCalledWith(
                'puzzle-solved',
                expect.objectContaining({ elapsedMs: 90_000 }),
            );
        });

        it('reports the installed game as replaced, with its time so far', () => {
            bootstrap(root);
            const deps = startDeps();
            const installed = makeUnfinishedState();
            const now = mockNow(1_000);
            createdSession().install(installed);
            deps.onGameAnalytics(startedData, installed);

            now.mockReturnValue(31_000);

            expect(deps.replacedGameAnalytics()).toEqual({
                replacedProgress: 0,
                replacedCompleted: false,
                replacedPieceCount: 2,
                replacedCutStyle: 'classic',
                replacedElapsedMs: 30_000,
            });
        });

        it('reports no replaced game when none is installed', () => {
            bootstrap(root);

            expect(startDeps().replacedGameAnalytics()).toBeUndefined();
            expect(sharedDeps().replacedGameAnalytics(undefined)).toBeUndefined();
        });

        it('reports no replaced game for one installed but never made playable', () => {
            bootstrap(root);
            const session = createdSession();
            session.install(makeUnfinishedState());
            vi.spyOn(session, 'hasPlayableGame').mockReturnValue(false);

            expect(startDeps().replacedGameAnalytics()).toBeUndefined();
        });

        it('reports the saved game as replaced when none is installed', () => {
            saveGameContext(11, startedData, 1_000);
            bootstrap(root);
            const saved = makeUnfinishedState();
            saved.seed = 11;
            mockNow(31_000);

            expect(sharedDeps().replacedGameAnalytics(saved)).toEqual({
                replacedProgress: 0,
                replacedCompleted: false,
                replacedPieceCount: 2,
                replacedCutStyle: 'classic',
                replacedElapsedMs: 30_000,
            });
        });

        it('reports the installed game as replaced over the saved one', () => {
            bootstrap(root);
            createdSession().install(makeCompletedState());

            const replaced = sharedDeps().replacedGameAnalytics(makeUnfinishedState());

            expect(replaced?.replacedProgress).toBe(1);
        });
    });

    describe('in a room', () => {
        const INVITE = { room: '0123456789abcdef', key: 'fedcba9876543210fedcba9876543210' };
        const INVITE_HASH = `#r=${INVITE.room}.${INVITE.key}`;
        const PHOTO_URL = 'https://images.unsplash.com/photo-1';
        const realWebSocket = globalThis.WebSocket;
        let request: CreateRequest;
        let sockets: FakeSocket[];
        let writes: MockInstance<typeof localStorage.setItem>;
        let removals: MockInstance<typeof localStorage.removeItem>;

        beforeEach(() => {
            const sender = createNewGame(
                PHOTO_URL, { width: 600, height: 400 }, { width: 800, height: 600 }, { cols: 2, rows: 1 },
                { cutStyle: 'classic', seed: 20261230, rotationMode: 'free' },
            );
            sender.attribution = {
                photographerName: 'A', photographerUrl: 'https://unsplash.com/@a', photoUrl: 'https://unsplash.com/photos/a',
            };
            request = createRequestOf(sender, [0, 1]);
            sockets = [];
            vi.stubEnv('VITE_ROOMS_URL', 'https://rooms.example/');
            vi.stubGlobal('WebSocket', function openFakeSocket() {
                const socket = new FakeSocket();
                sockets.push(socket);
                return socket;
            });
            writes = vi.spyOn(Storage.prototype, 'setItem');
            removals = vi.spyOn(Storage.prototype, 'removeItem');
        });

        afterEach(() => {
            writes.mockRestore();
            removals.mockRestore();
            vi.unstubAllEnvs();
            globalThis.WebSocket = realWebSocket;
            history.replaceState(null, '', '/');
        });

        function send(message: ServerMessage): void {
            sockets.at(-1)!.message(JSON.stringify(message));
        }

        function sendSnapshot(): void {
            send({ t: 'snapshot', acked: 0, groups: request.groups, order: [1, 0], holds: [], players: [0, 1], you: 1 });
        }

        async function answerJoin(joins = 1): Promise<GameState> {
            await vi.waitFor(() => expect(sockets).toHaveLength(joins));
            const before = createdSession().current();
            sockets.at(-1)!.open();
            send({ t: 'definition', definition: request.definition, digest: digestMateGraph(request.mates) });
            await vi.waitFor(() => expect(sockets.at(-1)!.sent).toEqual([JSON.stringify({ t: 'ready' })]), { interval: 1 });
            sendSnapshot();
            await vi.waitFor(() => {
                expect(createdSession().current()).toBeDefined();
                expect(createdSession().current()).not.toBe(before);
            });
            return createdSession().current()!;
        }

        function followInvite(): void {
            history.replaceState(null, '', `/${INVITE_HASH}`);
            window.dispatchEvent(new Event('hashchange'));
        }

        async function openRoom(): Promise<GameState> {
            bootstrap(root);
            followInvite();
            return answerJoin();
        }

        function remoteMerge(): void {
            const [, x, y, rotation] = request.groups[1];
            send({ t: 'commit', by: 0, groups: [[1, x, y, rotation]], merges: [[1, 0]], raised: [], released: [1] });
        }

        function mergeLocally(state: GameState): void {
            const { applyMerge, onCompleted, save, tableEdits } = vi.mocked(createGameSession).mock.calls[0][0];
            let completed = false;
            tableEdits.commit([1], () => {
                expect(absorbGroup(state, 1, 0)).toBe(true);
                const merges = [{ from: 1, into: 0 }];
                completed = applyMerge(state, { group: state.groups[0], merges }, [1]);
                return merges;
            });
            if (completed) onCompleted(state);
            save(state);
        }

        async function bootForReal(): Promise<void> {
            const actual = await vi.importActual<typeof import('./boot-sequence.js')>('./boot-sequence.js');
            vi.mocked(runBootSequence).mockImplementation(actual.runBootSequence);
            onTestFinished(() => {
                vi.mocked(runBootSequence).mockImplementation(async () => {});
            });
        }

        function createdRoomEntry(): RoomEntry {
            return vi.mocked(createRoomEntry).mock.results[0].value as RoomEntry;
        }

        async function loseConnection(): Promise<void> {
            const room = createdSession().current();
            sockets.at(-1)!.closeWith(1006);
            await vi.waitFor(() => {
                expect(createdSession().current()).toBeDefined();
                expect(createdSession().current()).not.toBe(room);
            });
        }

        async function bootFromSave(game = makeSavedGameState()): Promise<GameState> {
            await bootForReal();
            saveNewPuzzle(game);
            bootstrap(root);
            await vi.waitFor(() => expect(createdSession().current()).toBeDefined());
            return createdSession().current()!;
        }

        function settleSaves(): void {
            window.dispatchEvent(new Event('pagehide'));
        }

        it('asks the room entry before share links at boot and drops the invite from the address bar', async () => {
            history.replaceState(null, '', `/${INVITE_HASH}`);
            bootstrap(root);
            const { tryOpenRoom } = vi.mocked(runBootSequence).mock.calls[0][0];

            expect(location.hash).toBe('');
            const opening = tryOpenRoom!();
            await answerJoin();

            expect(await opening).toBe(true);
            expect(createdShareLinks().tryLoad).not.toHaveBeenCalled();
        });

        it('opens an invite pasted later without trying it as a share link', async () => {
            await openRoom();

            expect(createdShareLinks().tryLoad).not.toHaveBeenCalled();
        });

        it("shows the room's table where the room has it", async () => {
            const state = await openRoom();

            for (const [id, x, y] of request.groups) {
                expect(state.groupsById.get(id)!.position).toEqual({ x, y });
            }
        });

        it.each(['local', 'remote'])('saves nothing and reports nothing from joining to a %s completion', async (by) => {
            bootstrap(root);
            createdSession().install(makeUnfinishedState());
            vi.mocked(runBootSequence).mock.calls[0][0].onResumed(makeGameState({ imageUrl: PHOTO_URL }));
            settleSaves();
            writes.mockClear();
            removals.mockClear();
            vi.mocked(track).mockClear();

            followInvite();
            const state = await answerJoin();
            const { save, onViewportChanged, selectionManager, tableEdits } =
                vi.mocked(createGameSession).mock.calls[0][0];
            selectionManager.toolActive = true;
            selectionManager.select(1);
            onViewportChanged();
            tableEdits.move([1], () => { state.groupsById.get(1)!.position = { x: 3, y: 4 }; });
            save(state);
            vi.mocked(createRotationUi).mock.calls[0][0].save(state);
            vi.mocked(installToolbar).mock.calls[0][0].save(state);
            root.querySelector<HTMLAnchorElement>('.image-attribution a')!.click();
            if (by === 'local') mergeLocally(state);
            else remoteMerge();
            settleSaves();

            expect(state.completed).toBe(true);
            expect(zoomToFitCompletedPuzzle).toHaveBeenCalledOnce();
            expect(writes.mock.calls.map(([key]) => key)).toEqual([ROOM_RECORD_KEY]);
            expect(removals).not.toHaveBeenCalled();
            expect(track).not.toHaveBeenCalled();
        });

        it('keeps the selection and the rotation focus on a group another player merged away', async () => {
            await openRoom();
            const { selectionManager, rotationFocus } = vi.mocked(createGameSession).mock.calls[0][0];
            selectionManager.toolActive = true;
            selectionManager.select(1);
            rotationFocus.setFocus(1);
            vi.mocked(zoomToFitCompletedPuzzle).mockClear();

            const onFocus = vi.fn();
            rotationFocus.onChange(onFocus);
            remoteMerge();

            expect([...selectionManager.selectedGroupIds]).toEqual([0]);
            expect(onFocus.mock.calls[0]).toEqual([0]);
        });

        describe('when another player holds a piece', () => {
            const grabbedByOther = (id: number): void => send({ t: 'grab', by: 0, groups: [id], raised: [id] });
            const sentCount = (): number => sockets.at(-1)!.sent.length;
            const canGrabIn = () => [
                vi.mocked(createGameSession).mock.calls[0][0].canGrab!,
                vi.mocked(createRotationUi).mock.calls[0][0].canGrab!,
                vi.mocked(installToolbar).mock.calls[0][0].canGrab!,
            ];

            async function roomWithHeldPiece(id: number): Promise<GameState> {
                const state = await openRoom();
                grabbedByOther(id);
                await vi.waitFor(() => expect(canGrabIn()[0](id)).toBe(false));
                return state;
            }

            it('lets the player grab, turn and gather only the others, until it is released', async () => {
                const state = await roomWithHeldPiece(1);
                const held = { ...state.groupsById.get(1)!.position };

                expect(canGrabIn().map((canGrab) => [canGrab(0), canGrab(1)])).toEqual([[true, false], [true, false], [true, false]]);
                root.querySelector<HTMLButtonElement>('.gather-pieces-button')!.click();
                expect(state.groupsById.get(1)!.position).toEqual(held);
                const { groups } = JSON.parse(sockets.at(-1)!.sent.at(-1)!) as { groups: [number][] };
                expect(groups.map(([id]) => id)).toEqual([0]);

                send({ t: 'left', color: 0 });
                expect(canGrabIn().map((canGrab) => canGrab(1))).toEqual([true, true, true]);
            });

            it('deselects it, takes the rotation focus off it and outlines it', async () => {
                const outline = vi.spyOn(WebGlRenderer.prototype, 'setGroupHeld');
                onTestFinished(() => outline.mockRestore());
                await openRoom();
                const { selectionManager, rotationFocus } = vi.mocked(createGameSession).mock.calls[0][0];
                selectionManager.toolActive = true;
                selectionManager.selectMany([0, 1]);
                rotationFocus.setFocus(1);

                grabbedByOther(1);

                expect([...selectionManager.selectedGroupIds]).toEqual([0]);
                expect(rotationFocus.focusedGroupId).toBeNull();
                expect(outline).toHaveBeenLastCalledWith(1, expect.any(String));
            });

            it.each([[0, 0], [1, 1]])('raises group 1 from under a merged group only when it is free (held: %i)', async (held, blocked) => {
                const state = await roomWithHeldPiece(held);
                const { applyMerge } = vi.mocked(createGameSession).mock.calls[0][0];
                const raise = vi.spyOn(WebGlRenderer.prototype, 'bringGroupToFront');
                onTestFinished(() => raise.mockRestore());
                const [large, small] = [state.groupsById.get(0)!, state.groupsById.get(1)!];
                const [[, offset]] = small.pieces;
                large.pieces.set(1, { ...offset });
                Object.assign(small, { position: { ...large.position }, rotation: large.rotation });

                applyMerge(state, { group: large, merges: [] }, [0]);

                expect(raise.mock.calls).toEqual(blocked ? [] : [[1]]);
            });

            it('does not move the selection on to it when it absorbs a selected group', async () => {
                await roomWithHeldPiece(0);
                const { selectionManager } = vi.mocked(createGameSession).mock.calls[0][0];
                selectionManager.toolActive = true;
                selectionManager.select(1);

                remoteMerge();

                expect(selectionManager.hasSelection).toBe(false);
            });

            it('lets go of a group the room refuses, without another word to the room', async () => {
                await openRoom();
                const { selectionManager, rotationFocus, tableEdits } = vi.mocked(createGameSession).mock.calls[0][0];
                selectionManager.toolActive = true;
                selectionManager.select(1);
                rotationFocus.setFocus(1);
                tableEdits.hold([1], { raise: false });
                const sent = sentCount();

                send({ t: 'ack', n: 1, skipped: [[1, 11, 12, 0]] });

                expect(selectionManager.hasSelection).toBe(false);
                expect(rotationFocus.focusedGroupId).toBeNull();
                expect(sentCount()).toBe(sent);
            });
        });

        describe('when a remote change overtakes a drag', () => {
            const ALL = [0, 1, 2, 3];
            const APART = 5000;
            let state: GameState;
            let edits: TableEdit[];
            let dragging: Set<number>;
            let errors: unknown[];

            beforeEach(() => {
                const sender = createNewGame(
                    'blank', { width: 600, height: 400 }, { width: 800, height: 600 }, { cols: 2, rows: 2 },
                    { cutStyle: 'classic', seed: 20261230, rotationMode: 'free' },
                );
                request = createRequestOf(sender, ALL);
                request.groups = ALL.map((id) => [id, id * APART, 0, 0, [id]]);
                Object.assign(root, {
                    setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture: () => false,
                });
                edits = [];
                errors = [];
                dragging = new Set();
                const recordError = (event: ErrorEvent): void => { errors.push(event.error); };
                window.addEventListener('error', recordError);
                const hit = vi.spyOn(WebGlRenderer.prototype, 'pieceIdAtPoint').mockReturnValue(1);
                const shown = vi.spyOn(WebGlRenderer.prototype, 'setGroupDragging').mockImplementation((id, on) => {
                    if (on) dragging.add(id);
                    else dragging.delete(id);
                });
                onTestFinished(() => {
                    window.removeEventListener('error', recordError);
                    hit.mockRestore();
                    shown.mockRestore();
                });
            });

            async function dragPieceOne(selected: readonly number[] = []): Promise<void> {
                bootstrap(root);
                const { selectionManager, tableEdits } = vi.mocked(createGameSession).mock.calls[0][0];
                const { setListener } = tableEdits;
                tableEdits.setListener = (listener) => setListener(listener && ((edit) => {
                    edits.push(edit);
                    listener(edit);
                }));
                followInvite();
                state = await answerJoin();
                if (selected.length > 0) {
                    selectionManager.toolActive = true;
                    selectionManager.selectMany(selected);
                }
                pointer('pointerdown', 300);
                pointer('pointermove', 320);
                pointer('pointermove', 340);
                expect(numberedMessages()).toEqual([expect.objectContaining({ t: 'grab', n: 1 })]);
                expect(xOf(1)).toBeCloseTo(APART + worldLength(20));
            }

            function pointer(type: string, clientX: number): void {
                root.dispatchEvent(new PointerEvent(type, { pointerId: 1, clientX, clientY: 300 }));
            }

            function mergePieceOneIntoZero(): void {
                send({ t: 'commit', by: 0, groups: [[1, 0, 0, 0]], merges: [[1, 0]], raised: [], released: [] });
                expect(state.groupsById.has(1)).toBe(false);
            }

            function answerWithTable(overrides: Partial<Extract<ServerMessage, { t: 'snapshot' }>> = {}): void {
                send({
                    t: 'snapshot', acked: 1, groups: request.groups, order: ALL,
                    holds: [], players: [0, 1], you: 1, ...overrides,
                });
            }

            function answerWithMergedTable(): void {
                const [, , two, three] = request.groups;
                answerWithTable({ groups: [[0, 0, 0, 0, [0, 1]], two, three], order: [0, 2, 3] });
            }

            function worldLength(px: number): number {
                return px / vi.mocked(createGameSession).mock.calls[0][0].viewportTransform.getState().scale;
            }

            function xOf(id: number): number {
                return state.groupsById.get(id)!.position.x;
            }

            function numberedMessages(): { t: string; n: number; groups: unknown[] }[] {
                return sockets.at(-1)!.sent
                    .map((frame) => JSON.parse(frame) as { t: string; n: number; groups: unknown[] })
                    .filter(({ t }) => t === 'grab' || t === 'commit');
            }

            function idsIn(edit: TableEdit): number[] {
                if (edit.kind === 'hold') return [...edit.groupIds, ...edit.raised];
                const placed = edit.groups.map(({ id }) => id);
                if (edit.kind === 'move') return placed;
                return [...placed, ...edit.raised, ...edit.released, ...edit.merges.flatMap(({ from, into }) => [from, into])];
            }

            describe.each([
                ['alone', []],
                ['with the rest of a selection', [1, 2]],
            ])('and the dragged group, moved %s, is merged into another', (_name, selected) => {
                it.each(['before', 'after'])('ends the drag when the server answers %s the pointer goes up', async (when) => {
                    await dragPieceOne(selected);
                    const { selectionManager, rotationFocus } = vi.mocked(createGameSession).mock.calls[0][0];
                    rotationFocus.setFocus(1);
                    edits.length = 0;

                    mergePieceOneIntoZero();
                    pointer('pointermove', 360);
                    if (when === 'before') answerWithMergedTable();
                    pointer('pointermove', 380);
                    pointer('pointerup', 380);
                    if (when === 'after') answerWithMergedTable();

                    expect(errors).toEqual([]);
                    expect(edits.flatMap(idsIn)).not.toContain(1);
                    expect([...selectionManager.selectedGroupIds].filter((id) => !state.groupsById.has(id))).toEqual([]);
                    expect(rotationFocus.focusedGroupId).toBe(0);
                    expect([...dragging].filter((id) => state.groupsById.has(id))).toEqual([]);
                    expect(sockets.at(-1)!.closed).toBe(false);
                });
            });

            it('goes on with the drag through a new table that says the player holds the group', async () => {
                await dragPieceOne();
                const before = state.groupsById.get(1);

                answerWithTable({ holds: [[1, 1]] });
                expect(state.groupsById.get(1)).not.toBe(before);
                pointer('pointermove', 400);
                expect(xOf(1)).toBeCloseTo(APART + worldLength(80));
                pointer('pointerup', 400);

                expect(errors).toEqual([]);
                expect(numberedMessages().slice(1)).toEqual([
                    expect.objectContaining({ t: 'commit', n: 2, groups: [[1, xOf(1), 0, 0]] }),
                ]);
                expect(xOf(1)).toBeCloseTo(APART + worldLength(80));
                expect([...dragging]).toEqual([]);
            });

            it('stops the drag at a new table that says the player does not hold the group', async () => {
                await dragPieceOne();
                edits.length = 0;

                answerWithTable();
                pointer('pointermove', 400);
                pointer('pointerup', 400);

                expect(errors).toEqual([]);
                expect(xOf(1)).toBe(APART);
                expect(edits).toEqual([]);
                expect([...dragging]).toEqual([]);
            });
        });

        it('does not solve', async () => {
            const state = await openRoom();

            vi.mocked(installToolbar).mock.calls[0][0].solve();

            expect(state.groups).toHaveLength(2);
            expect(state.completed).toBe(false);
        });

        it('gives back the solo game as it was when the connection ends', async () => {
            const saved = await bootFromSave();
            const { save } = vi.mocked(createGameSession).mock.calls[0][0];
            saved.groups[0].position = { x: 123, y: 45 };
            save(saved);

            followInvite();
            await answerJoin();
            sockets[0].closeWith(1006);
            await vi.waitFor(() => expect(createdSession().current()).toBeDefined());

            const restored = createdSession().current()!;
            expect(restored.seed).toBe(saved.seed);
            expect(restored.groups[0].position).toEqual({ x: 123, y: 45 });
            expect(startNewGame).not.toHaveBeenCalled();
            expect(document.querySelector('.loading-overlay')).toBeNull();

            restored.groups[0].position = { x: 6, y: 7 };
            save(restored);
            settleSaves();
            const again = loadSavedGame();
            expect(again.status === 'ok' && again.state.groups[0].position).toEqual({ x: 6, y: 7 });
        });

        it('gives back an own game that could not be saved, as the player left it', async () => {
            const own = await bootFromSave({ ...makeSavedGameState(), seed: 77 });
            const { viewportTransform, selectionManager, save } = vi.mocked(createGameSession).mock.calls[0][0];
            const warn = vi.spyOn(diagnostics, 'warn').mockImplementation(() => {});
            onTestFinished(() => warn.mockRestore());
            localStorage.setItem(GEOMETRY_SEED_KEY, '78');
            const view = { scale: 2, offset: { x: 30, y: 40 } };
            viewportTransform.setState(view);
            selectionManager.toolActive = true;
            selectionManager.select(0);
            own.groups[0].position = { x: 123, y: 45 };
            save(own);

            followInvite();
            await answerJoin();
            expect(track).toHaveBeenCalledWith('progress-save-skipped', expect.anything());
            expect(viewportTransform.getState()).not.toEqual(view);
            await loseConnection();

            expect(createdSession().current()).toBe(own);
            expect(own.groups[0].position).toEqual({ x: 123, y: 45 });
            expect(viewportTransform.getState()).toEqual(view);
            expect([...selectionManager.selectedGroupIds]).toEqual([0]);
        });

        it('holds the own puzzle in memory only while the room is on screen', async () => {
            await bootFromSave();
            const ownSlot = vi.mocked(createOwnSlot).mock.results[0].value as OwnSlot;
            followInvite();
            await answerJoin();
            localStorage.clear();
            expect(ownSlot.isEmpty()).toBe(false);

            await loseConnection();

            expect(ownSlot.isEmpty()).toBe(true);
        });

        it('shows a saved game without a view in the default one after a reload into a room', async () => {
            await bootForReal();
            saveNewPuzzle(makeSavedGameState());
            rememberRoom(INVITE);
            bootstrap(root);
            await answerJoin();
            const { viewportTransform } = vi.mocked(createGameSession).mock.calls[0][0];
            const defaultView = { scale: 1, offset: { x: 0, y: 0 } };
            expect(viewportTransform.getState()).not.toEqual(defaultView);

            await loseConnection();

            expect(createdSession().current()!.imageUrl).toBe('test-image.jpg');
            expect(viewportTransform.getState()).toEqual(defaultView);
        });

        it('starts a new puzzle after a visit when the own one moved into the room', async () => {
            const own = await bootFromSave({ ...makeSavedGameState(), seed: 78 });
            localStorage.setItem(GAME_CONTEXT_KEY, '{}');
            followInvite();
            await answerJoin();

            vi.mocked(createRoomEntry).mock.calls[0][0].ownPuzzleMoved(own);

            for (const key of [STORAGE_KEY, PROGRESS_KEY, GEOMETRY_SEED_KEY, GAME_CONTEXT_KEY]) {
                expect(localStorage.getItem(key), key).toBeNull();
            }
            expect(startNewGame).not.toHaveBeenCalled();
            sockets[0].closeWith(1006);
            await vi.waitFor(() => expect(startNewGame).toHaveBeenCalledOnce());
        });

        it('leaves a different saved puzzle alone when the own one moved into the room', async () => {
            const own = await bootFromSave({ ...makeSavedGameState(), seed: 78 });
            followInvite();
            await answerJoin();
            saveNewPuzzle({ ...makeSavedGameState(), seed: 79 });

            vi.mocked(createRoomEntry).mock.calls[0][0].ownPuzzleMoved(own);

            expect(loadSavedGame()).toMatchObject({ status: 'ok', state: { seed: 79 } });
        });

        it('keeps the own puzzle on screen and saved when creating a room is canceled', async () => {
            const own = await bootFromSave();
            const saved = [STORAGE_KEY, PROGRESS_KEY].map((key) => localStorage.getItem(key));
            let answer = (): void => {};
            const fetchRoom = vi.fn(() => new Promise<Response>((resolve) => {
                answer = () => resolve(Response.json(INVITE, { status: 201 }));
            }));
            const realFetch = globalThis.fetch;
            vi.stubGlobal('fetch', fetchRoom);
            onTestFinished(() => { globalThis.fetch = realFetch; });
            const creating = createdRoomEntry().create();
            await vi.waitFor(() => expect(fetchRoom).toHaveBeenCalled());

            document.querySelector<HTMLButtonElement>('.loading-overlay__cancel')!.click();
            answer();

            expect(await creating).toBeNull();
            expect(createdSession().current()).toBe(own);
            expect(createdSession().hasPlayableGame()).toBe(true);
            expect([STORAGE_KEY, PROGRESS_KEY].map((key) => localStorage.getItem(key))).toEqual(saved);
            expect(readRoomRecord()).toBeNull();
            expect(sockets).toEqual([]);
        });

        it("keeps a copy of the room's puzzle as the own one, and saves it from then on", async () => {
            await bootFromSave();
            followInvite();
            const room = await answerJoin();

            createdRoomEntry().leaveRoom({ keepCopy: true });

            expect(sockets[0].closed).toBe(true);
            expect(createdSession().current()).toBe(room);
            const kept = loadSavedGame();
            expect(kept.status === 'ok' && kept.state.imageUrl).toBe(PHOTO_URL);

            room.groupsById.get(1)!.position = { x: 6, y: 7 };
            vi.mocked(createGameSession).mock.calls[0][0].save(room);
            settleSaves();
            const moved = loadSavedGame();
            expect(moved.status === 'ok' && moved.state.groupsById.get(1)!.position).toEqual({ x: 6, y: 7 });
        });

        it('still remembers the room when the copy of its puzzle cannot be saved', async () => {
            const room = await openRoom();
            const record = localStorage.getItem(ROOM_RECORD_KEY);
            writes.mockRestore();
            failGeometrySaves();

            createdRoomEntry().leaveRoom({ keepCopy: true });

            expect(record).not.toBeNull();
            expect(localStorage.getItem(ROOM_RECORD_KEY)).toBe(record);
            expect(createdRoomEntry().status()).toEqual({ kind: 'remembered' });
            expect(sockets[0].closed).toBe(true);
            expect(createdSession().current()).toBe(room);
            expect(createdSession().hasPlayableGame()).toBe(true);
            expect(document.querySelector('.app-toast')?.textContent).toBe(SAVE_FAILED_TOAST);
        });

        it('has a table to share only for an own puzzle that is not finished', async () => {
            bootstrap(root);
            const { ownTable } = vi.mocked(createRoomEntry).mock.calls[0][0];
            expect(ownTable()).toBeNull();

            const own = makeUnfinishedState();
            createdSession().install(own);
            expect(ownTable()).toEqual({ state: own, order: [0, 1] });
            expect(ownTable()!.state).toBe(own);

            createdSession().install({ ...makeCompletedState(), completed: true });
            expect(ownTable()).toBeNull();

            followInvite();
            await answerJoin();
            expect(ownTable()).toBeNull();
        });

        it('resumes a room only at the first boot', async () => {
            await openRoom();
            sockets[0].closeWith(1006);

            const boots = vi.mocked(runBootSequence).mock.calls.map(([deps]) => deps);
            expect(boots.map(({ tryResumeRoom }) => tryResumeRoom !== undefined)).toEqual([true, false]);
        });

        it.each(['a new game', 'a share link'])('leaves the room before starting %s, and saves again', async (what) => {
            await openRoom();
            vi.mocked(runBootSequence).mockClear();
            const fresh = makeSavedGameState();
            const start = async (): Promise<void> => {
                expect(sockets[0].closed).toBe(true);
                expect(createdSession().current()).toBeUndefined();
                createdSession().install(fresh);
            };

            if (what === 'a new game') {
                vi.mocked(startNewGame).mockImplementationOnce(start);
                vi.mocked(installToolbar).mock.calls[0][0].onNewGame();
                await vi.mocked(openNewGameDialog).mock.calls.at(-1)![0].start({ cols: 2, rows: 1 }, {});
            } else {
                vi.mocked(loadSharedPuzzle).mockImplementationOnce(start);
                await vi.mocked(createShareLinkLoader).mock.calls[0][0].loadShared({} as SharePayload, undefined);
            }

            expect(createdSession().current()).toBe(fresh);
            expect(document.querySelector('.app-toast')).toBeNull();
            expect(runBootSequence).not.toHaveBeenCalled();
            expect(readRoomRecord()?.showing).toBe('own');
            writes.mockClear();
            vi.mocked(createGameSession).mock.calls[0][0].save(fresh);
            settleSaves();
            expect(writes).toHaveBeenCalled();
        });

        it('brings the solo game back when the new game it left the room for fails', async () => {
            await openRoom();
            vi.mocked(runBootSequence).mockClear();
            vi.mocked(startNewGame).mockRejectedValueOnce(new Error('boom'));

            await expect(vi.mocked(installDevHooks).mock.calls[0][0].start({ cols: 2, rows: 1 }, {}))
                .rejects.toThrow('boom');

            expect(runBootSequence).toHaveBeenCalledOnce();
        });

        describe('while a solo start is under way', () => {
            let frames: FrameRequestCallback[];
            let heldFrames: MockInstance<typeof window.requestAnimationFrame>;

            beforeEach(async () => {
                const boot = await vi.importActual<typeof import('./boot-sequence.js')>('./boot-sequence.js');
                const start = await vi.importActual<typeof import('./start-new-game.js')>('./start-new-game.js');
                vi.mocked(runBootSequence).mockImplementation(boot.runBootSequence);
                vi.mocked(startNewGame).mockImplementation(start.startNewGame);
                frames = [];
                heldFrames = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => frames.push(callback));
            });

            afterEach(() => {
                vi.mocked(runBootSequence).mockImplementation(async () => {});
                vi.mocked(startNewGame).mockImplementation(async () => {});
                heldFrames.mockRestore();
                document.querySelector('.loading-overlay')?.remove();
            });

            async function soloStarts(count: number): Promise<void> {
                await vi.waitFor(() => expect(startNewGame).toHaveBeenCalledTimes(count));
            }

            async function finishSoloStarts(): Promise<void> {
                for (const frame of frames.splice(0)) frame(0);
                await Promise.all(vi.mocked(startNewGame).mock.results.map(({ value }) => value as Promise<void>));
                await Promise.all(vi.mocked(runBootSequence).mock.results.map(({ value }) => value as Promise<void>));
            }

            function expectInRoom(state: GameState, socket: number): void {
                expect(createdSession().current()).toBe(state);
                expect(sockets[socket].closed).toBe(false);
                expect(document.querySelector('.loading-overlay')).toBeNull();
            }

            it('stays in a room joined again while the puzzle after a lost connection was being made', async () => {
                history.replaceState(null, '', `/${INVITE_HASH}`);
                bootstrap(root);
                await answerJoin();
                sockets[0].closeWith(1006);
                await soloStarts(1);

                followInvite();
                const state = await answerJoin(2);
                await finishSoloStarts();

                expectInRoom(state, 1);
            });

            it('stays in a room joined during the first boot', async () => {
                bootstrap(root);
                await soloStarts(1);
                vi.mocked(track).mockClear();

                followInvite();
                const state = await answerJoin();
                await finishSoloStarts();

                expectInRoom(state, 0);
                expect(track).not.toHaveBeenCalled();
            });

            it('starts no solo game when a second invite takes over from the one the app booted with', async () => {
                history.replaceState(null, '', `/${INVITE_HASH}`);
                bootstrap(root);
                await vi.waitFor(() => expect(sockets).toHaveLength(1));

                followInvite();
                const state = await answerJoin(2);
                await finishSoloStarts();

                expect(startNewGame).not.toHaveBeenCalled();
                expectInRoom(state, 1);
            });

            it('keeps the joining overlay up when the solo start it replaced ends', async () => {
                bootstrap(root);
                await soloStarts(1);
                followInvite();
                await vi.waitFor(() => expect(sockets).toHaveLength(1));

                await finishSoloStarts();

                expect(createdSession().current()).toBeUndefined();
                expect(document.querySelector('.loading-overlay__cancel')).not.toBeNull();
            });

            it('makes a solo puzzle after all when the invite that stopped the first one is refused', async () => {
                bootstrap(root);
                await soloStarts(1);
                followInvite();
                await vi.waitFor(() => expect(sockets).toHaveLength(1));

                sockets[0].closeWith(4404);
                await soloStarts(2);
                await finishSoloStarts();

                expect(createdSession().hasPlayableGame()).toBe(true);
                expect(document.querySelector('.loading-overlay')).toBeNull();
            });

            it('makes a solo puzzle when the invite the app booted with is refused', async () => {
                history.replaceState(null, '', `/${INVITE_HASH}`);
                bootstrap(root);
                await vi.waitFor(() => expect(sockets).toHaveLength(1));

                sockets[0].closeWith(4404);
                await soloStarts(1);
                expect(document.querySelector('.loading-overlay')).not.toBeNull();
                await finishSoloStarts();

                expect(createdSession().hasPlayableGame()).toBe(true);
                expect(startNewGame).toHaveBeenCalledOnce();
            });

            it('lets a solo start go on when the invite cannot be read', async () => {
                bootstrap(root);
                await soloStarts(1);
                history.replaceState(null, '', '/#r=nonsense');
                window.dispatchEvent(new Event('hashchange'));
                await vi.waitFor(() => expect(document.querySelector('.app-toast')?.textContent).toBe('Invalid invite link'));

                await finishSoloStarts();

                expect(createdSession().hasPlayableGame()).toBe(true);
                expect(startNewGame).toHaveBeenCalledOnce();
            });
        });

        describe('the people button', () => {
            const peopleButton = () => root.querySelector<HTMLButtonElement>('.people-button');

            function choose(label: string): void {
                peopleButton()!.click();
                [...root.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
                    .find((item) => item.textContent === label)!
                    .click();
            }

            it('is the first control of the toolbar', () => {
                bootstrap(root);

                expect(root.querySelector('.right-toolbar')!.firstElementChild!.contains(peopleButton())).toBe(true);
            });

            it('is absent without a room server, and the room record is left alone', async () => {
                vi.stubEnv('VITE_ROOMS_URL', '');
                rememberRoom(INVITE);
                writes.mockClear();
                const reads = vi.spyOn(Storage.prototype, 'getItem');
                onTestFinished(() => reads.mockRestore());

                await bootFromSave();
                root.querySelector<HTMLButtonElement>('.new-game-button')!.click();

                expect(peopleButton()).toBeNull();
                expect(openNewGameDialog).toHaveBeenCalledOnce();
                const touched = [reads, writes, removals].flatMap((spy) => spy.mock.calls.map(([key]) => key));
                expect(touched).toContain(STORAGE_KEY);
                expect(touched).not.toContain(ROOM_RECORD_KEY);
            });

            it('offers to share only an own puzzle that is not finished', () => {
                bootstrap(root);
                const disabled = (): boolean => {
                    peopleButton()!.click();
                    const item = root.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
                    peopleButton()!.click();
                    return item.disabled;
                };
                expect(disabled()).toBe(true);

                createdSession().install(makeUnfinishedState());
                expect(disabled()).toBe(false);
            });

            it("goes back to the player's own puzzle", async () => {
                const own = await bootFromSave();
                followInvite();
                await answerJoin();

                choose('Go to my puzzle');

                await vi.waitFor(() => expect(createdSession().current()).toBe(own));
                expect(sockets[0].closed).toBe(true);
                expect(readRoomRecord()?.showing).toBe('own');
                expect(openNewGameDialog).not.toHaveBeenCalled();
                expect(startNewGame).not.toHaveBeenCalled();
            });

            it('opens the new-game dialog when there is no own puzzle, and stays in the room until one is chosen', async () => {
                const room = await openRoom();
                await vi.waitFor(() => expect(readRoomRecord()?.showing).toBe('room'));

                choose('Go to my puzzle');

                expect(openNewGameDialog).toHaveBeenCalledOnce();
                expect(createdSession().current()).toBe(room);
                expect(sockets[0].closed).toBe(false);
                expect(readRoomRecord()?.showing).toBe('room');

                const fresh = makeSavedGameState();
                vi.mocked(startNewGame).mockImplementationOnce(async () => createdSession().install(fresh));
                await vi.mocked(openNewGameDialog).mock.calls[0][0].start({ cols: 2, rows: 1 }, {});

                expect(createdSession().current()).toBe(fresh);
                expect(sockets[0].closed).toBe(true);
                expect(readRoomRecord()?.showing).toBe('own');
            });
        });

        it('starts no new game from the toolbar during a visit, and marks the app as in a room', async () => {
            await bootFromSave();
            const newGame = root.querySelector<HTMLButtonElement>('.new-game-button')!;
            expect(root.classList.contains('in-room')).toBe(false);
            followInvite();
            await answerJoin();
            await vi.waitFor(() => expect(root.classList.contains('in-room')).toBe(true));

            newGame.click();

            expect(openNewGameDialog).not.toHaveBeenCalled();
            expect(document.querySelector('.app-toast')?.textContent)
                .toBe('Go to your own puzzle first to start a new one');

            await loseConnection();
            expect(root.classList.contains('in-room')).toBe(false);
            newGame.click();
            expect(openNewGameDialog).toHaveBeenCalledOnce();
        });

        describe('when a share link is opened', () => {
            const payload: SharePayload = { v: 1, i: 'x', is: [1, 1], g: [2, 2], c: 'classic', s: 42, r: 'none' };

            async function openShareLinkInRoom(answer: boolean): Promise<GameState> {
                const confirm = vi.spyOn(window, 'confirm').mockReturnValue(answer);
                onTestFinished(() => confirm.mockRestore());
                await bootFromSave();
                followInvite();
                const room = await answerJoin();
                await vi.waitFor(() => expect(readRoomRecord()?.showing).toBe('room'));
                createdShareLinks().tryLoad.mockClear();

                history.replaceState(null, '', `/#p=${encodePayload(payload)}`);
                window.dispatchEvent(new Event('hashchange'));
                await createdShareLinks().tryLoad.mock.results[0].value;

                expect(confirm.mock.calls).toEqual([['Load shared puzzle? Your current progress will be lost.']]);
                return room;
            }

            it('moves from the room to the shared puzzle when the player agrees', async () => {
                const shared = makeSavedGameState();
                vi.mocked(loadSharedPuzzle).mockImplementationOnce(async () => createdSession().install(shared));

                await openShareLinkInRoom(true);

                expect(createdSession().current()).toBe(shared);
                expect(sockets[0].closed).toBe(true);
                expect(readRoomRecord()?.showing).toBe('own');
            });

            it('stays in the room when the player declines', async () => {
                const room = await openShareLinkInRoom(false);

                expect(loadSharedPuzzle).not.toHaveBeenCalled();
                expect(createdSession().current()).toBe(room);
                expect(sockets[0].closed).toBe(false);
                expect(readRoomRecord()?.showing).toBe('room');
            });
        });

        it("boots the player's own saved game without the room code when that was on screen", async () => {
            const actual = await vi.importActual<typeof import('./room-entry.js')>('./room-entry.js');
            const loadRoomCode = vi.fn(async () => { throw new Error('not expected'); });
            vi.mocked(createRoomEntry).mockImplementationOnce((deps) => actual.createRoomEntry({ ...deps, loadRoomCode }));
            rememberRoom(INVITE);
            markShowing('own', null);

            const own = await bootFromSave({ ...makeSavedGameState(), seed: 77 });

            expect(own.seed).toBe(77);
            expect(loadRoomCode).not.toHaveBeenCalled();
            expect(sockets).toEqual([]);
            expect(createdRoomEntry().status()).toEqual({ kind: 'remembered' });
        });

        it('does not resume the remembered room when the page was opened with an invite', async () => {
            const actual = await vi.importActual<typeof import('./room-entry.js')>('./room-entry.js');
            const loadRoomCode = vi.fn(async () => { throw new Error('not expected'); });
            vi.mocked(createRoomEntry).mockImplementationOnce((deps) => actual.createRoomEntry({ ...deps, loadRoomCode }));
            rememberRoom(INVITE);
            history.replaceState(null, '', `/${INVITE_HASH}`);
            bootstrap(root);
            const { tryResumeRoom } = vi.mocked(runBootSequence).mock.calls[0][0];

            expect(await tryResumeRoom!()).toBe(false);
            expect(loadRoomCode).not.toHaveBeenCalled();
        });

        it('closes the current room when another invite is opened', async () => {
            const first = await openRoom();

            followInvite();
            const second = await answerJoin(2);

            expect(sockets[0].closed).toBe(true);
            expect(second).not.toBe(first);
        });
    });

    describe('WebGL renderer', () => {
        const UNSUPPORTED = "Puzzlewise needs WebGL 2, which this browser doesn't support.";
        let consoleError: MockInstance<typeof console.error>;

        beforeEach(() => {
            consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
        });

        afterEach(() => {
            consoleError.mockRestore();
            webgl.initError = null;
            webgl.onInit = null;
            webgl.options = undefined;
        });

        function contextEvent(event: ContextEvent | 'lost' | 'gave-up'): void {
            expect(webgl.options?.onContextEvent, 'the WebGL renderer got no onContextEvent').toBeTypeOf('function');
            webgl.options!.onContextEvent(typeof event === 'string' ? { phase: event } : event);
        }

        it('builds the WebGL renderer with the idle-chunk scheduler', () => {
            bootstrap(root);

            expect(webgl.options?.runInIdle).toBe(runInIdleChunks);
            expect(runBootSequence).toHaveBeenCalled();
        });

        it('webgl init throwing WebGLUnsupportedError shows the unsupported message and does not boot the game', () => {
            webgl.initError = new WebGLUnsupportedError('no-webgl2');
            const loading = document.createElement('div');
            loading.className = 'loading-overlay';
            document.body.appendChild(loading);

            bootstrap(root);

            expect(root.querySelector('.renderer-failure-body')?.textContent).toBe(UNSUPPORTED);
            expect(loading.isConnected, 'the loading overlay is still up').toBe(false);
            expect(createGameSession).not.toHaveBeenCalled();
            expect(runBootSequence).not.toHaveBeenCalled();
            expect(startNewGame).not.toHaveBeenCalled();
            expect(installToolbar).not.toHaveBeenCalled();
            expect(windowListeners.mock.calls.some(([type]) => type === 'hashchange')).toBe(false);
            expect(localStorage.length).toBe(0);
            expect(consoleError).toHaveBeenCalledWith(expect.any(String), webgl.initError);
        });

        it('still registers PWA updates when WebGL is unsupported', () => {
            webgl.initError = new WebGLUnsupportedError('blocked');

            bootstrap(root);

            expect(initPwaUpdates).toHaveBeenCalledTimes(1);
        });

        it.each(['no-webgl2', 'blocked'] as const)(
            'an unsupported WebGL tracks renderer-failed with its cause as kind (%s)',
            (cause) => {
                webgl.initError = new WebGLUnsupportedError(cause);

                bootstrap(root);

                expect(track).toHaveBeenCalledWith('renderer-failed', { kind: cause });
            },
        );

        it('a ShaderBuildError at init shows the unsupported message, tracks renderer-failed with kind shader and console.errors its log', () => {
            const log = "ERROR: 0:12: 'vUv' : undeclared identifier";
            webgl.initError = new ShaderBuildError('Fragment shader failed to compile', log);

            bootstrap(root);

            expect(root.querySelector('.renderer-failure-body')?.textContent).toBe(UNSUPPORTED);
            expect(track).toHaveBeenCalledWith('renderer-failed', { kind: 'shader' });
            expect(consoleError).toHaveBeenCalledWith(expect.any(String), webgl.initError, log);
            expect(runBootSequence).not.toHaveBeenCalled();
        });

        it('has installed the global handlers by the time the renderer init throws, so analytics is up before anything can throw', () => {
            webgl.initError = new TypeError('boom');

            expect(() => bootstrap(root)).toThrow('boom');

            expect(installGlobalHandlers).toHaveBeenCalledWith(root);
        });

        it('lets any other init error propagate', () => {
            webgl.initError = new TypeError('boom');

            expect(() => bootstrap(root)).toThrow('boom');
            expect(track).not.toHaveBeenCalledWith('renderer-failed', expect.anything());
        });

        it('onContextEvent lost tracks renderer-context-lost with pieceCount and visibilityState', () => {
            bootstrap(root);
            createdSession().install(makeUnfinishedState());
            const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
            onTestFinished(() => visibility.mockRestore());
            vi.mocked(track).mockClear();

            contextEvent('lost');

            expect(track).toHaveBeenCalledWith('renderer-context-lost', { pieceCount: 2, visibilityState: 'hidden' });
            expect(track).toHaveBeenCalledTimes(1);
            expect(root.querySelector('.renderer-failure-overlay')).toBeNull();
        });

        it('reports the visibilityState at the loss, not when analytics becomes ready', () => {
            bootstrap(root);
            createdSession().install(makeUnfinishedState());
            let pendingSend: (() => void) | undefined;
            vi.mocked(whenAnalyticsReady).mockImplementationOnce((send) => {
                pendingSend = send;
            });
            const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
            onTestFinished(() => visibility.mockRestore());

            contextEvent('lost');
            visibility.mockReturnValue('visible');
            expect(pendingSend, 'the send was not deferred').toBeTypeOf('function');
            pendingSend!();

            expect(track).toHaveBeenCalledWith('renderer-context-lost', { pieceCount: 2, visibilityState: 'hidden' });
        });

        it('reports a context lost during init with no puzzle installed', () => {
            webgl.onInit = (options) => options.onContextEvent({ phase: 'lost' });

            expect(() => bootstrap(root)).not.toThrow();

            expect(track).toHaveBeenCalledWith('renderer-context-lost', {
                pieceCount: 0,
                visibilityState: document.visibilityState,
            });
            expect(runBootSequence).toHaveBeenCalled();
        });

        it('onContextEvent gave-up shows the lost message and tracks renderer-failed with kind lost', () => {
            bootstrap(root);
            vi.mocked(track).mockClear();

            contextEvent('gave-up');

            expect(root.querySelector('.renderer-failure-body')?.textContent).toBe('Graphics stopped working.');
            expect(root.querySelector('.renderer-failure-overlay button')?.textContent).toBe('Reload');
            expect(track).toHaveBeenCalledWith('renderer-failed', { kind: 'lost' });
            expect(track).toHaveBeenCalledTimes(1);
        });

        it('a shader failure on restore shows the unsupported message, tracks renderer-failed with kind shader and console.errors its log', () => {
            const log = "ERROR: 0:12: 'vUv' : undeclared identifier";
            const error = new ShaderBuildError('Fragment shader failed to compile', log);
            bootstrap(root);
            contextEvent('lost');
            vi.mocked(track).mockClear();
            expect(webgl.options?.onRestoreFailed, 'the WebGL renderer got no onRestoreFailed').toBeTypeOf('function');

            webgl.options!.onRestoreFailed!(error);

            expect(root.querySelector('.renderer-failure-body')?.textContent).toBe(UNSUPPORTED);
            expect(track).toHaveBeenCalledWith('renderer-failed', { kind: 'shader' });
            expect(track).toHaveBeenCalledTimes(1);
            expect(consoleError).toHaveBeenCalledWith(expect.any(String), error, log);
        });

        it('onContextEvent restored shows nothing and tracks renderer-context-restored with the rounded latency', () => {
            bootstrap(root);
            vi.mocked(track).mockClear();

            contextEvent({ phase: 'restored', latencyMs: 729.6 });

            expect(root.querySelector('.renderer-failure-overlay')).toBeNull();
            expect(vi.mocked(track).mock.calls).toEqual([['renderer-context-restored', { latencyMs: 730 }]]);
        });

        it('onContextEvent restored-late tracks renderer-context-restored flagged late', () => {
            bootstrap(root);
            contextEvent('gave-up');
            vi.mocked(track).mockClear();

            contextEvent({ phase: 'restored-late', latencyMs: 9000.2 });

            expect(vi.mocked(track).mock.calls).toEqual([['renderer-context-restored', { latencyMs: 9000, late: true }]]);
            expect(root.querySelector('.renderer-failure-body')?.textContent).toBe('Graphics stopped working.');
        });

        it.each(['halo-shader', 'halo-atlas'] as const)(
            'onHalosUnavailable tracks renderer-degraded with kind %s, once per page load',
            (kind) => {
                bootstrap(root);
                vi.mocked(track).mockClear();

                webgl.options!.onHalosUnavailable(kind);
                webgl.options!.onHalosUnavailable('halo-atlas');

                expect(vi.mocked(track).mock.calls).toEqual([['renderer-degraded', { kind }]]);
            },
        );

        it('onFillsOmitted tracks renderer-degraded with the counts and the sanitized reason, once per page load', () => {
            bootstrap(root);
            vi.mocked(track).mockClear();

            webgl.options!.onFillsOmitted({ skipped: 2, errored: 1, error: new Error('bad path at https://example.com/p') });
            webgl.options!.onFillsOmitted({ skipped: 7, errored: 0, budgetExhaustedAfter: 3 });

            const calls = vi.mocked(track).mock.calls as unknown as Array<[string, object]>;
            expect(calls).toEqual([
                ['renderer-degraded', { kind: 'fills', skipped: 2, errored: 1, reason: 'bad path at <url>' }],
            ]);
            expect(calls[0][1]).not.toHaveProperty('budgetExhaustedAfter');
        });

        it('onFillsOmitted with an exhausted budget and nothing thrown sends budgetExhaustedAfter and no reason', () => {
            bootstrap(root);
            vi.mocked(track).mockClear();

            webgl.options!.onFillsOmitted({ skipped: 7, errored: 0, budgetExhaustedAfter: 3 });

            const calls = vi.mocked(track).mock.calls as unknown as Array<[string, object]>;
            expect(calls).toEqual([
                ['renderer-degraded', { kind: 'fills', skipped: 7, errored: 0, budgetExhaustedAfter: 3 }],
            ]);
            expect(calls[0][1]).not.toHaveProperty('reason');
        });

        it('reports missing halos and omitted fills independently', () => {
            bootstrap(root);
            vi.mocked(track).mockClear();

            webgl.options!.onHalosUnavailable('halo-atlas');
            webgl.options!.onFillsOmitted({ skipped: 1, errored: 0 });

            expect(track).toHaveBeenCalledTimes(2);
        });
    });

    it('renders the toolbar into the given root', () => {
        bootstrap(root);

        expect(root.querySelector('.new-game-button')).not.toBeNull();
        expect(root.querySelector('.help-button')).not.toBeNull();
        expect(root.querySelector('.settings-button')).not.toBeNull();
    });

    it('falls back to #app when no root is given', () => {
        const app = document.createElement('div');
        app.id = 'app';
        document.body.replaceChildren(app);

        expect(() => bootstrap()).not.toThrow();

        expect(installGlobalHandlers).toHaveBeenCalledWith(app);
        expect(app.querySelector('.new-game-button')).not.toBeNull();
    });
});
