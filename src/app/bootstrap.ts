import type { GameState, PieceGroup } from '../model/types.js';
import type { MergeResult } from '../game/group-merging.js';
import { createProbeResolver, observeRendererAppearance, readRendererAppearance } from './renderer-appearance.js';
import { ViewportTransform, RotationFocus } from '../interaction/index.js';
import {
    createAttributionElement,
    removeAttribution,
} from '../ui/index.js';
import { SelectionManager } from '../interaction/selection-manager.js';
import type { NewGameData, ReplacedGameData } from '../analytics/index.js';
import {
    clearGameContext,
    loadGameContext,
    loadGameStartedAt,
    saveGameContext,
} from '../analytics/game-context.js';
import { elapsedMsSince } from './game-clock.js';
import { buildReplacedGameData } from './replaced-game-payload.js';
import { startNewGame, type StartNewGameDeps } from './start-new-game.js';
import { loadSharedPuzzle, type LoadSharedPuzzleDeps } from './load-shared-puzzle.js';
import { createShareLinkLoader } from './share-link-loader.js';
import { runBootSequence, type BootSequenceDeps } from './boot-sequence.js';
import { createOwnSlot } from './own-slot.js';
import { createRoomEntry } from './room-entry.js';
import { roomsBaseUrl } from './rooms-config.js';
import { takeInviteHash } from './invite-hash.js';
import { createPuzzleImageLoadTracker } from './puzzle-image-load.js';
import { reportPuzzleCreditOpened } from './puzzle-credit.js';
import { openNewGameDialog } from './new-game-flow.js';
import { createCompletionPresenter } from './completion-presenter.js';
import { gatherAndZoomToFit, zoomToFitCompletedPuzzle, zoomToFitTable, type ViewportFitDeps } from './viewport-fit.js';
import { createSaveCoordinator } from './save-coordinator.js';
import { applyMergeResult, followAbsorbedGroups } from './merge-result.js';
import { createGameSession } from './game-session.js';
import { createTableEdits } from '../interaction/table-edits.js';
import { createFrameBatch } from '../interaction/frame-coalescer.js';
import { createRotationUi, type RotationUi } from './rotation-ui.js';
import { installBackgroundColor } from './install-background-color.js';
import { installGlobalHandlers } from './global-handlers.js';
import { installPeopleButton } from './install-people-button.js';
import { installToolbar } from './install-toolbar.js';
import { installDevHooks, solvePuzzle } from './dev-hooks.js';
import { checkAndMarkWin, warmEdgePathBounds } from '../game/index.js';
import { runInIdleChunks } from './idle-chunks.js';
import { startRenderer } from './start-renderer.js';
import { installGeometryTokenInvalidation } from '../persistence/index.js';
import { initPwaUpdates } from '../pwa/register.js';
import { isReceiveMode, runMoveReceiver } from '../move/move-receiver.js';

export function bootstrap(
    root: HTMLElement = document.querySelector<HTMLDivElement>('#app')!,
): void {
    const bootInvite = takeInviteHash();

    installGlobalHandlers(root);

    if (isReceiveMode()) {
        void runMoveReceiver({ container: root });
        return;
    }

    installGeometryTokenInvalidation();

    let currentGameAnalytics: Partial<NewGameData> | null = null;
    let currentGameResumed = false;
    let currentGameStartedAt: number | undefined;

    let installedPieceCount = 0;
    const startedRenderer = startRenderer(root, () => installedPieceCount);
    if (!startedRenderer) {
        initPwaUpdates(() => {});
        return;
    }
    const renderer = startedRenderer;

    const selectionManager = new SelectionManager();

    const rotationFocus = new RotationFocus();

    const completionPresenter = createCompletionPresenter({ container: root, rotationFocus });

    selectionManager.onChange((selectedIds) => {
        const state = session.current();
        for (const group of state?.groups ?? []) {
            renderer.setGroupSelected(group.id, selectedIds.has(group.id));
        }
        if (state) saveSolo(state);
    });

    const viewportTransform = new ViewportTransform();

    function applyViewportTransform(): void {
        const state = viewportTransform.getState();
        renderer.setViewportTransform(state.scale, state.offset.x, state.offset.y);
    }

    const canGrab = (groupId: number): boolean => !roomEntry.heldByOthers(groupId);
    const requestFrame = createFrameBatch();

    const viewportFitDeps: ViewportFitDeps = {
        container: root,
        renderer,
        viewportTransform,
        applyTransform: applyViewportTransform,
        renderCurrent: () => {
            const state = session.current();
            if (state) renderer.renderState(state);
        },
        canGrab,
    };

    function onViewportChanged(): void {
        applyViewportTransform();
        const state = session.current();
        if (state) saveSolo(state);
    }

    const saveCoordinator = createSaveCoordinator({
        selectionManager,
        viewportTransform,
        paused: () => roomEntry.inRoom(),
    });

    const saveSolo = (state: GameState): void => saveCoordinator.autoSave(state);

    const tableEdits = createTableEdits({ getState: () => session.current(), renderer });

    const applyMerge = (
        state: GameState,
        result: MergeResult,
        droppedGroupIds: readonly number[],
    ): boolean => applyMergeResult(state, result, droppedGroupIds, {
        renderer,
        selectionManager,
        rotationFocus,
        currentGameAnalytics: () => currentGameAnalytics,
        isResumedGame: () => currentGameResumed,
        gameStartedAt: () => currentGameStartedAt,
        raiseGroup: (id) => {
            if (canGrab(id)) tableEdits.raise(id);
        },
        inRoom: () => roomEntry.inRoom(),
    });

    const puzzleImageLoad = createPuzzleImageLoadTracker({ photoSettled: () => renderer.photoSettled() });
    let cancelBoundsWarmup = (): void => {};

    const rotationUi = createRotationUi({
        container: root,
        renderer,
        viewportTransform,
        rotationFocus,
        getState: () => session.current(),
        save: saveSolo,
        applyMerge,
        onCompleted: onPuzzleCompleted,
        tableEdits,
        canGrab,
        requestFrame,
    });

    function createOnInstalled(
        syncRotationUi: RotationUi['syncVisibility'],
    ): (state: GameState) => void {
        return (state) => {
            if (roomEntry.inRoom()) {
                puzzleImageLoad.forget();
            } else {
                puzzleImageLoad.abandon();
                ownSlot.shown();
            }
            cancelBoundsWarmup();
            cancelBoundsWarmup = runInIdleChunks([...state.piecesById.values()], warmEdgePathBounds);
            currentGameAnalytics = null;
            currentGameResumed = false;
            currentGameStartedAt = undefined;
            installedPieceCount = state.pieces.length;
            completionPresenter.remove();
            updateAttribution(state);
            syncRotationUi(state);
            if (state.completed) {
                completionPresenter.show(state);
            }
        };
    }

    const session = createGameSession({
        container: root,
        renderer,
        viewportTransform,
        selectionManager,
        rotationFocus,
        onInstalled: createOnInstalled(rotationUi.syncVisibility),
        save: saveSolo,
        cancelPendingSave: () => saveCoordinator.cancel(),
        applyMerge,
        onCompleted: onPuzzleCompleted,
        onViewportChanged,
        applyTransform: applyViewportTransform,
        tableEdits,
        canGrab,
        requestFrame,
    });

    const ownSlot = createOwnSlot({
        session,
        inRoom: () => roomEntry.inRoom(),
        selectedGroupIds: () => selectionManager.selectedGroupIds,
        viewport: () => viewportTransform.getState(),
        flushSave: () => saveCoordinator.flush(),
    });

    let soloIntent = new AbortController();

    const loadRoomCode = () => import('../room-client/open-room.js');

    const roomsBase = roomsBaseUrl();

    const roomEntry = createRoomEntry({
        loadRoomCode,
        base: roomsBase,
        roomDeps: {
            container: root,
            session,
            tableEdits,
            renderer,
            parkOwnPuzzle: () => ownSlot.park(),
            requestFrame,
            fitView: (state) => zoomToFitTable(state, viewportFitDeps),
            onRemoteChange(state, { merged }) {
                if (merged) {
                    const survivorOf = (id: number): number | undefined => {
                        const survivor = state.pieceToGroup.get(id)?.id;
                        return survivor !== undefined && canGrab(survivor) ? survivor : undefined;
                    };
                    followAbsorbedGroups(state, survivorOf, {
                        selectionManager,
                        rotationFocus,
                    });
                }
                renderer.renderState(state);
                if (merged && checkAndMarkWin(state)) onPuzzleCompleted(state);
            },
            onHeldByOthers(groupIds) {
                session.deselectIdleGroups(groupIds);
                rotationUi.unfocusIdleGroups(groupIds);
            },
            onRefused(groupIds) {
                session.dropGroups(groupIds);
                rotationUi.dropGroups(groupIds);
            },
        },
        cancelSoloStarts() {
            soloIntent.abort();
            soloIntent = new AbortController();
        },
        ensureOwnPuzzle,
        ownTable,
        ownPuzzleMoved: (moved) => ownSlot.moved(moved.seed),
        keepRoomPuzzle() {
            const state = session.current();
            return state !== undefined && persistNewPuzzle(state);
        },
    });

    roomEntry.onChange(() => root.classList.toggle('in-room', roomEntry.inRoom()));

    function ownTable(): { state: GameState; order: readonly number[] } | null {
        const state = session.current();
        if (!state || state.completed || roomEntry.inRoom() || !session.hasPlayableGame()) return null;
        return { state, order: renderer.groupOrder() };
    }

    async function startOutsideRoom(start: (superseded: AbortSignal) => Promise<void>): Promise<void> {
        const leftRoom = roomEntry.showOwn();
        const superseded = soloIntent.signal;
        try {
            await start(superseded);
        } finally {
            if (leftRoom && !superseded.aborted) ensureOwnPuzzle();
        }
    }

    const pwaUpdates = initPwaUpdates(() => saveCoordinator.flush());

    function celebrateCompletion(state: GameState, group: PieceGroup): void {
        zoomToFitCompletedPuzzle(state, group, viewportFitDeps, () => {
            if (session.current() === state) completionPresenter.show(state);
        });
    }

    function onPuzzleCompleted(state: GameState): void {
        if (state.groups.length === 1) {
            celebrateCompletion(state, state.groups[0]);
        } else {
            completionPresenter.show(state);
        }
    }

    function updateAttribution(state: GameState): void {
        removeAttribution(root);

        if (state.attribution) {
            const el = createAttributionElement(
                state.attribution,
                (link) => {
                    if (!roomEntry.inRoom()) reportPuzzleCreditOpened(link, currentGameAnalytics?.imagePhotoId);
                },
            );
            root.appendChild(el);
        }
    }

    let savedNewPuzzle: GameState | null = null;

    function persistNewPuzzle(state: GameState): boolean {
        const saved = saveCoordinator.persistNewPuzzle(state);
        savedNewPuzzle = saved ? state : null;
        if (saved) clearGameContext();
        return saved;
    }

    function replacedGameAnalytics(savedState?: GameState): ReplacedGameData | undefined {
        const installed = session.hasPlayableGame() ? session.current() : undefined;
        if (installed) {
            return buildReplacedGameData(installed, elapsedMsSince(currentGameStartedAt, Date.now()));
        }
        if (savedState) {
            const savedStartedAt = loadGameStartedAt(savedState.seed);
            return buildReplacedGameData(savedState, elapsedMsSince(savedStartedAt, Date.now()));
        }
        return undefined;
    }

    function fitView(state: GameState, selectedGroupIds?: ReadonlySet<number>): void {
        gatherAndZoomToFit(state, viewportFitDeps, selectedGroupIds);
        renderer.renderState(state);
    }

    const startNewGameDeps: StartNewGameDeps = {
        container: root,
        session,
        resetViewport: () => {
            viewportTransform.reset();
            applyViewportTransform();
        },
        fitView,
        persistNewPuzzle,
        onGameAnalytics: (data, state) => {
            puzzleImageLoad.observe(state, data.source === 'shared' ? 'shared' : 'new', data.imagePhotoId);
            currentGameAnalytics = data;
            currentGameStartedAt = Date.now();
            if (state === savedNewPuzzle) saveGameContext(state.seed, data, currentGameStartedAt);
        },
        replacedGameAnalytics,
        hasPlayableGame: () => session.hasPlayableGame(),
        prefetchPhoto: (url) => renderer.prefetchPhoto(url),
    };

    const solve = (): void => {
        if (roomEntry.inRoom()) return;
        solvePuzzle({
            session,
            renderer,
            gameStartedAt: () => currentGameStartedAt,
            onSolved: celebrateCompletion,
        });
    };

    installDevHooks({
        start: (gridSize, options) =>
            startOutsideRoom((superseded) =>
                startNewGame(gridSize, options, { ...startNewGameDeps, superseded }, 'dev')),
        loadShared: (payload, savedState) =>
            startOutsideRoom((superseded) =>
                loadSharedPuzzle(payload, savedState, { ...sharedDeps, superseded }, 'repro')),
        solve,
    });

    function chooseNewGame(): void {
        openNewGameDialog({
            container: root,
            start: (gridSize, options) =>
                startOutsideRoom((superseded) =>
                    startNewGame(gridSize, options, { ...startNewGameDeps, superseded })),
            currentGame: () => session.current(),
        });
    }

    function goToOwnPuzzle(): void {
        if (ownSlot.isEmpty()) {
            chooseNewGame();
            return;
        }
        roomEntry.showOwn();
        ensureOwnPuzzle();
    }

    const backgroundColor = installToolbar({
        container: root,
        session,
        selectionManager,
        fitView,
        save: saveSolo,
        onNewGame: chooseNewGame,
        newGameBlocked: () => (roomEntry.inRoom() ? 'Go to your own puzzle first to start a new one' : null),
        installPeopleButton: roomsBase
            ? (toolbar) => installPeopleButton({
                container: root,
                toolbar,
                roomEntry,
                canCreate: () => ownTable() !== null,
                ownSlotEmpty: () => ownSlot.isEmpty(),
                goToOwnPuzzle,
            })
            : undefined,
        installBackgroundColorControl: (toolbar) => installBackgroundColor({ container: toolbar }),
        solve,
        tableEdits,
        canGrab,
    });

    const resolveRootColor = createProbeResolver(document.documentElement);
    renderer.setAppearance(readRendererAppearance(document.documentElement, resolveRootColor));
    observeRendererAppearance(document.documentElement, resolveRootColor, (appearance) => renderer.setAppearance(appearance));

    const sharedDeps: LoadSharedPuzzleDeps = {
        container: root,
        session,
        fitView: startNewGameDeps.fitView,
        persistNewPuzzle: startNewGameDeps.persistNewPuzzle,
        backgroundColor,
        onGameAnalytics: startNewGameDeps.onGameAnalytics,
        replacedGameAnalytics,
        hasPlayableGame: startNewGameDeps.hasPlayableGame,
    };

    const shareLinks = createShareLinkLoader({
        loadShared: (payload, savedState) =>
            startOutsideRoom((superseded) =>
                loadSharedPuzzle(payload, savedState, { ...sharedDeps, superseded })),
        attemptRescue: () => pwaUpdates.attemptShareLinkRescue(),
    });

    function boot(sources: Pick<BootSequenceDeps, 'tryOpenRoom' | 'tryLoadShared' | 'tryResumeRoom'>): void {
        const superseded = soloIntent.signal;
        void runBootSequence({
            ...sources,
            container: root,
            session,
            viewportTransform,
            applyTransform: applyViewportTransform,
            superseded,
            loadSaved: () => ownSlot.load(),
            isRescueReloadPending: () => shareLinks.isRescueReloadPending(),
            start: (gridSize, options) => startNewGame(gridSize, options, { ...startNewGameDeps, superseded }),
            onResumed: (state) => {
                currentGameAnalytics = loadGameContext(state.seed);
                puzzleImageLoad.observe(state, 'resume', currentGameAnalytics?.imagePhotoId);
                currentGameResumed = true;
                currentGameStartedAt = loadGameStartedAt(state.seed);
            },
        });
    }

    function ensureOwnPuzzle(): void {
        if (session.hasPlayableGame()) return;
        startNewGameDeps.resetViewport();
        boot({ tryLoadShared: async () => false });
    }

    boot({
        tryOpenRoom: async () => bootInvite !== null && roomEntry.tryOpen(bootInvite),
        tryLoadShared: () => shareLinks.tryLoad(),
        tryResumeRoom: async () => bootInvite === null && roomEntry.resumeAtBoot(),
    });

    window.addEventListener('hashchange', () => {
        const invite = takeInviteHash();
        void (invite === null ? shareLinks.tryLoad() : roomEntry.tryOpen(invite));
    });
}
