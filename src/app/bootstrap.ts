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
import { runBootSequence } from './boot-sequence.js';
import { createPuzzleImageLoadTracker } from './puzzle-image-load.js';
import { reportPuzzleCreditOpened } from './puzzle-credit.js';
import { openNewGameDialog } from './new-game-flow.js';
import { createCompletionPresenter } from './completion-presenter.js';
import { gatherAndZoomToFit, zoomToFitCompletedPuzzle, type ViewportFitDeps } from './viewport-fit.js';
import { createSaveCoordinator } from './save-coordinator.js';
import { applyMergeResult } from './merge-result.js';
import { createGameSession } from './game-session.js';
import { createTableEdits } from '../interaction/table-edits.js';
import { createRotationUi, type RotationUi } from './rotation-ui.js';
import { installBackgroundColor } from './install-background-color.js';
import { installGlobalHandlers } from './global-handlers.js';
import { installToolbar } from './install-toolbar.js';
import { installDevHooks, solvePuzzle } from './dev-hooks.js';
import { warmEdgePathBounds } from '../game/index.js';
import { runInIdleChunks } from './idle-chunks.js';
import { startRenderer } from './start-renderer.js';
import { installGeometryTokenInvalidation } from '../persistence/index.js';
import { initPwaUpdates } from '../pwa/register.js';
import { isReceiveMode, runMoveReceiver } from '../move/move-receiver.js';

export function bootstrap(
    root: HTMLElement = document.querySelector<HTMLDivElement>('#app')!,
): void {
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
        if (state) saveCoordinator.autoSave(state);
    });

    const viewportTransform = new ViewportTransform();

    function applyViewportTransform(): void {
        const state = viewportTransform.getState();
        renderer.setViewportTransform(state.scale, state.offset.x, state.offset.y);
    }

    const viewportFitDeps: ViewportFitDeps = {
        container: root,
        renderer,
        viewportTransform,
        applyTransform: applyViewportTransform,
        renderCurrent: () => {
            const state = session.current();
            if (state) renderer.renderState(state);
        },
    };

    function onViewportChanged(): void {
        applyViewportTransform();
        const state = session.current();
        if (state) saveCoordinator.autoSave(state);
    }

    const saveCoordinator = createSaveCoordinator({ selectionManager, viewportTransform });

    const tableEdits = createTableEdits({ getState: () => session.current(), renderer });

    const applyMerge = (
        state: GameState,
        result: MergeResult,
        droppedGroupIds: readonly number[],
    ): void => {
        applyMergeResult(state, result, droppedGroupIds, {
            renderer,
            selectionManager,
            rotationFocus,
            currentGameAnalytics: () => currentGameAnalytics,
            isResumedGame: () => currentGameResumed,
            gameStartedAt: () => currentGameStartedAt,
            onCompleted: onPuzzleCompleted,
            raiseGroup: (id) => tableEdits.raise(id),
        });
    };

    const puzzleImageLoad = createPuzzleImageLoadTracker({ photoSettled: () => renderer.photoSettled() });
    let cancelBoundsWarmup = (): void => {};

    const rotationUi = createRotationUi({
        container: root,
        renderer,
        viewportTransform,
        rotationFocus,
        getState: () => session.current(),
        save: (state) => saveCoordinator.autoSave(state),
        applyMerge,
        tableEdits,
    });

    function createOnInstalled(
        syncRotationUi: RotationUi['syncVisibility'],
    ): (state: GameState) => void {
        return (state) => {
            puzzleImageLoad.abandon();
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
        save: (state) => saveCoordinator.autoSave(state),
        cancelPendingSave: () => saveCoordinator.cancel(),
        applyMerge,
        onViewportChanged,
        applyTransform: applyViewportTransform,
        tableEdits,
    });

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
                (link) => reportPuzzleCreditOpened(link, currentGameAnalytics?.imagePhotoId),
            );
            root.appendChild(el);
        }
    }

    let savedNewPuzzle: GameState | null = null;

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
        persistNewPuzzle: (state) => {
            if (saveCoordinator.persistNewPuzzle(state)) {
                savedNewPuzzle = state;
                clearGameContext();
            } else {
                savedNewPuzzle = null;
            }
        },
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

    const solve = (): void =>
        solvePuzzle({
            session,
            renderer,
            gameStartedAt: () => currentGameStartedAt,
            onSolved: celebrateCompletion,
        });

    installDevHooks({
        start: (gridSize, options) => startNewGame(gridSize, options, startNewGameDeps, 'dev'),
        loadShared: (payload, savedState) =>
            loadSharedPuzzle(payload, savedState, sharedDeps, 'repro'),
        solve,
    });

    const backgroundColor = installToolbar({
        container: root,
        session,
        selectionManager,
        fitView,
        save: (state) => saveCoordinator.autoSave(state),
        onNewGame: () => openNewGameDialog({
            container: root,
            start: (gridSize, options) => startNewGame(gridSize, options, startNewGameDeps),
            currentGame: () => session.current(),
        }),
        installBackgroundColorControl: (toolbar) => installBackgroundColor({ container: toolbar }),
        solve,
        tableEdits,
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
            loadSharedPuzzle(payload, savedState, sharedDeps),
        attemptRescue: () => pwaUpdates.attemptShareLinkRescue(),
    });

    void runBootSequence({
        container: root,
        session,
        viewportTransform,
        applyTransform: applyViewportTransform,
        tryLoadShared: () => shareLinks.tryLoad(),
        isRescueReloadPending: () => shareLinks.isRescueReloadPending(),
        start: (gridSize, options) => startNewGame(gridSize, options, startNewGameDeps),
        onResumed: (state) => {
            currentGameAnalytics = loadGameContext(state.seed);
            puzzleImageLoad.observe(state, 'resume', currentGameAnalytics?.imagePhotoId);
            currentGameResumed = true;
            currentGameStartedAt = loadGameStartedAt(state.seed);
        },
    });

    window.addEventListener('hashchange', () => {
        void shareLinks.tryLoad();
    });
}
