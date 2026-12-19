import type { GridSize, Orientation } from '../model/types.js';
import type { CutStyle } from '../game/cut-styles.js';
import { isDevDeploy, loadCutStylePreference, saveCutStylePreference } from '../game/cut-styles.js';
import {
    loadSizePreference,
    saveSizePreference,
    getSizeOption,
    toGridSize,
} from '../game/puzzle-sizes.js';
import {
    loadComposableConfigPreference,
    saveComposableConfigPreference,
    composableGeneratorConfigForNewGame,
} from '../game/composable-config.js';
import {
    loadFractalConfigPreference,
    saveFractalConfigPreference,
} from '../game/fractal-config.js';
import {
    loadWavyConfigPreference,
    saveWavyConfigPreference,
} from '../game/wavy-config.js';
import { saveImageSourcePreference } from '../game/image-source.js';
import {
    loadImageCategoryPreference,
    saveImageCategoryPreference,
    loadVibrantPreference,
    saveVibrantPreference,
    isCustomQuery,
} from '../game/image-categories.js';
import { getImageProxyBaseUrl, resolveImageProxy, type CandidateFetchResult } from '../images/index.js';
import { loadAltProxyPreference, saveAltProxyPreference } from '../images/alt-proxy-preference.js';
import { photoIdFromDownloadLocation } from '../images/photo-id.js';
import { isOfflineStashSupported, stashCount } from '../images/offline-stash.js';
import { getBaseCutGenerator } from '../puzzle/topology/generator-registry.js';
import {
    createNewGameDialog,
    loadRotationEnabledPreference,
    saveRotationEnabledPreference,
} from '../ui/index.js';
import { downloadOfflineImagesForCategory } from './download-offline-images.js';
import { fetchCandidateImages } from './fetch-candidate-images.js';
import { createNewGameDialogVisit, type BatchTrigger } from './new-game-dialog-visit.js';
import { orientationForViewport } from './orientation.js';
import { runWithErrorReport } from './run-with-error-report.js';
import type { StartNewGameOptions } from './start-new-game.js';

export interface OpenNewGameDialogDeps {
    container: HTMLElement;
    start: (gridSize: GridSize, options: StartNewGameOptions) => Promise<void>;
    currentGame?: () => { completed: boolean } | undefined;
}

export function openNewGameDialog(deps: OpenNewGameDialogDeps): void {
    const preferredSizeId = loadSizePreference();
    const preferredCutStyleId = loadCutStylePreference();
    const savedComposableConfig = loadComposableConfigPreference();
    const savedFractalConfig = loadFractalConfigPreference();
    const savedRotationEnabled = loadRotationEnabledPreference();
    const savedImageCategory = loadImageCategoryPreference();
    const savedVibrant = loadVibrantPreference();
    const proxyBaseUrl = getImageProxyBaseUrl();
    const devDeploy = isDevDeploy();
    const offlineAvailable = proxyBaseUrl !== undefined && isOfflineStashSupported();
    const orientation = (): Orientation => orientationForViewport({
        width: deps.container.clientWidth || window.innerWidth,
        height: deps.container.clientHeight || window.innerHeight,
    });

    const current = deps.currentGame?.();
    const visit = createNewGameDialogVisit({
        hasPuzzle: current !== undefined,
        puzzleCompleted: current?.completed ?? false,
        imageCategory: savedImageCategory,
        vibrant: savedVibrant,
        picker: proxyBaseUrl !== undefined,
        offlineDownload: offlineAvailable,
    });

    createNewGameDialog({
        container: deps.container,
        selectedSizeId: preferredSizeId,
        selectedCutStyleId: preferredCutStyleId,
        savedComposableConfig,
        savedFractalConfig,
        savedWavyConfig: loadWavyConfigPreference(),
        savedRotationEnabled,
        composableSupportsBorderless:
            getBaseCutGenerator('sine').supportsBorderless ?? false,
        savedImageCategory,
        savedVibrant,
        savedAltProxyUrl: devDeploy ? loadAltProxyPreference() : undefined,
        fetchImageCandidates: (() => {
            if (!proxyBaseUrl) return undefined;
            return async (
                imageCategory: string,
                vibrant: boolean,
                queryOverride: string | undefined,
                trigger: BatchTrigger,
                altProxyUrl: string | undefined,
            ): Promise<CandidateFetchResult> => {
                const batchOrientation = orientation();
                const proxy = resolveImageProxy(devDeploy ? altProxyUrl : undefined)!;
                const settle = visit.batchStarted(trigger, {
                    imageCategory,
                    vibrant,
                    custom: isCustomQuery(queryOverride),
                    alternativeProxy: proxy.alternative,
                    orientation: batchOrientation,
                });
                const result = await fetchCandidateImages(
                    proxy,
                    imageCategory,
                    vibrant,
                    batchOrientation,
                    queryOverride,
                );
                settle(result);
                return result;
            };
        })(),
        analytics: {
            optionChanged: (setting, from, to) => visit.optionChanged(setting, from, to),
            thumbnailLoaded: () => visit.thumbnailLoaded(),
            thumbnailFailed: (slot, candidate, imageCategory) => visit.thumbnailFailed(
                slot,
                photoIdFromDownloadLocation(candidate.downloadLocation) ?? '',
                imageCategory,
                candidate.fromAlternativeProxy === true,
            ),
            creditOpened: (candidate) => visit.creditOpened(
                photoIdFromDownloadLocation(candidate.downloadLocation) ?? '',
            ),
            offlineDownloadUsed: () => visit.offlineDownloadUsed(),
        },
        onCancel: (values) => visit.closed('cancel', -1, values),
        offlineImages: (() => {
            if (!proxyBaseUrl || !offlineAvailable) return undefined;
            return {
                count: stashCount,
                download: (
                    imageCategory: string,
                    vibrant: boolean,
                    onProgress: (done: number, total: number) => void,
                    queryOverride?: string,
                ) =>
                    downloadOfflineImagesForCategory(
                        proxyBaseUrl,
                        imageCategory,
                        vibrant,
                        orientation(),
                        onProgress,
                        queryOverride,
                    ),
            };
        })(),
        onSelect: ({ sizeId, cutStyleId, composableConfig, fractalConfig, wavyConfig, rotationEnabled, imageChoice, imageCategory, vibrant, queryOverride, altProxyUrl }) => {
            visit.closed(imageChoice.kind, imageChoice.kind === 'photo' ? imageChoice.slot : -1, { imageCategory, vibrant });
            saveSizePreference(sizeId);
            saveCutStylePreference(cutStyleId);
            if (composableConfig) {
                saveComposableConfigPreference(composableConfig);
            }
            if (fractalConfig) {
                saveFractalConfigPreference(fractalConfig);
            }
            if (wavyConfig) {
                saveWavyConfigPreference(wavyConfig);
            }
            saveRotationEnabledPreference(rotationEnabled);
            saveImageSourcePreference(imageChoice.kind === 'blank' ? 'blank' : 'random');
            saveImageCategoryPreference(imageCategory);
            saveVibrantPreference(vibrant);
            if (devDeploy) saveAltProxyPreference(altProxyUrl ?? '');

            const option = getSizeOption(sizeId);
            const cutStyle = cutStyleId as CutStyle;
            const newGame = deps.start(toGridSize(option), {
                cutStyle,
                composableConfig: composableConfig
                    ? composableGeneratorConfigForNewGame(composableConfig)
                    : undefined,
                imageSource: imageChoice.kind === 'blank' ? 'blank' : 'random',
                imageCategory,
                queryOverride,
                altProxyUrl: devDeploy ? altProxyUrl : undefined,
                fractalConfig,
                wavyConfig,
                vibrant,
                rotationEnabled,
                pickedImage: imageChoice.kind === 'photo' ? imageChoice.photo : undefined,
            });
            void runWithErrorReport({
                run: () => newGame,
                warnMessage: 'Failed to start new game:',
                event: 'new-game-failed',
                cutStyle,
                toastMessage: "Couldn't start new game",
                fallback: undefined,
            });
        },
    });
}
