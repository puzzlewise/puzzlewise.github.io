import type { GameState, GridSize } from '../model/types.js';
import type { GameSession } from './game-session.js';
import type { ViewportTransform } from '../interaction/index.js';
import type { StartNewGameOptions } from './start-new-game.js';
import type { CutStyle } from '../game/cut-styles.js';
import { loadSavedGame } from '../persistence/index.js';
import {
    createCorruptSaveDialog,
    hideLoadingOverlay,
    loadRotationEnabledPreference,
} from '../ui/index.js';
import { startWithBootFallback } from './start-with-boot-fallback.js';
import { loadSizePreference, getSizeOption, toGridSize } from '../game/puzzle-sizes.js';
import { loadCutStylePreference } from '../game/cut-styles.js';
import {
    loadComposableConfigPreference,
    composableGeneratorConfigForNewGame,
} from '../game/composable-config.js';
import { loadFractalConfigPreference } from '../game/fractal-config.js';
import { loadWavyConfigPreference } from '../game/wavy-config.js';
import {
    loadImageSourcePreference,
    imageSourcePreferenceExists,
} from '../game/image-source.js';
import {
    loadImageCategoryPreference,
    loadVibrantPreference,
    imageCategoryPreferenceExists,
} from '../game/image-categories.js';
import { track } from '../analytics/index.js';
import { diagnostics } from '../diagnostics.js';

export interface BootSequenceDeps {
    container: HTMLElement;
    session: Pick<GameSession, 'install' | 'restoreSelection' | 'hasPlayableGame'>;
    viewportTransform: ViewportTransform;
    applyTransform: () => void;
    tryOpenRoom?: () => Promise<boolean>;
    tryLoadShared: () => Promise<boolean>;
    superseded?: AbortSignal;
    isRescueReloadPending: () => boolean;
    start: (gridSize: GridSize, options: StartNewGameOptions) => Promise<void>;
    onResumed: (state: GameState) => void;
}

export async function runBootSequence(deps: BootSequenceDeps): Promise<void> {
    if (await openedRoom(deps)) return;

    const isSuperseded = (): boolean => deps.superseded?.aborted ?? false;
    try {
        if (isSuperseded()) return;
        const loadedFromShare = await deps.tryLoadShared();
        if (loadedFromShare || isSuperseded()) return;

        const saved = loadSavedGame();
        if (saved.status === 'ok') {
            deps.session.install(saved.state);
            deps.onResumed(saved.state);
            if (saved.viewport) {
                deps.viewportTransform.setState(saved.viewport);
                deps.applyTransform();
            }
            deps.session.restoreSelection(saved.selection);
            return;
        }
        if (saved.status === 'unreadable') {
            track('save-unreadable', { reason: saved.reason });
            hideLoadingOverlay();
            await new Promise<void>((resolve) => {
                createCorruptSaveDialog({
                    container: deps.container,
                    raw: saved.raw,
                    onDismiss: ({ downloaded }) => {
                        track('save-recovery', { downloaded });
                        resolve();
                    },
                });
            });
            if (isSuperseded()) return;
        }

        const preferredSizeId = loadSizePreference();
        const option = getSizeOption(preferredSizeId);
        const preferredCutStyle = loadCutStylePreference() as CutStyle;
        const preferredComposable = loadComposableConfigPreference();
        const preferredFractalConfig = loadFractalConfigPreference();
        const preferredWavyConfig = loadWavyConfigPreference();
        const preferredRotationEnabled = loadRotationEnabledPreference();
        const firstRun = saved.status === 'empty'
            && !imageSourcePreferenceExists()
            && !imageCategoryPreferenceExists();
        const gridSize = toGridSize(option);
        const imageSource = firstRun ? 'first-run' : loadImageSourcePreference();
        const imageCategory = loadImageCategoryPreference();
        const vibrant = loadVibrantPreference();

        await startWithBootFallback({
            cutStyle: preferredCutStyle,
            start: () => deps.start(gridSize, {
                cutStyle: preferredCutStyle,
                composableConfig: preferredCutStyle === 'composable' && preferredComposable
                    ? composableGeneratorConfigForNewGame(preferredComposable)
                    : undefined,
                imageSource,
                imageCategory,
                fractalConfig: preferredFractalConfig,
                wavyConfig: preferredWavyConfig,
                vibrant,
                rotationEnabled: preferredRotationEnabled,
            }),
            startFallback: () => deps.start(gridSize, {
                bootFallback: true,
                imageSource,
                imageCategory,
                vibrant,
                rotationEnabled: preferredRotationEnabled,
            }),
            hasPlayableGame: () => deps.session.hasPlayableGame(),
            superseded: deps.superseded,
        });
    } finally {
        if (!isSuperseded() && !deps.isRescueReloadPending()) hideLoadingOverlay();
    }
}

async function openedRoom({ tryOpenRoom }: BootSequenceDeps): Promise<boolean> {
    try {
        return await tryOpenRoom?.() ?? false;
    } catch (error) {
        diagnostics.warn('[rooms] could not open the room at boot', error);
        return false;
    }
}
