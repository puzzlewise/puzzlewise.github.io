import type { GameState, GridSize } from '../model/types.js';
import type { CutStyle } from '../game/cut-styles.js';
import { rotationModeForNewGame } from '../game/cut-styles.js';
import type { ComposableConfig } from '../puzzle/composable-generator.js';
import type { FractalDialogConfig, WavyDialogConfig } from '../ui/index.js';
import { showLoadingOverlay, hideLoadingOverlay, yieldForPaint } from '../ui/index.js';
import { getImageProxyBaseUrl, resolveImageProxy, triggerPhotoDownload, type CandidateImage, type PageDraw } from '../images/index.js';
import { createNewGameAsync, GenerationCanceledError } from '../game/index.js';
import { diagnostics } from '../diagnostics.js';
import { track } from '../analytics/index.js';
import type { NewGameData, ReplacedGameData } from '../analytics/index.js';
import { BOOT_FALLBACK_CUT_STYLE } from './start-with-boot-fallback.js';
import { generatorConfigsForNewGame } from './generator-configs.js';
import { buildFreshGameData } from './new-game-payload.js';
import { buildPieceCountMismatchData } from './piece-count-mismatch-payload.js';
import type { PieceCountMismatch } from '../puzzle/topology/generator.js';
import { pickBundledImage } from './bundled-image.js';
import { resolveUnsplashImage } from './resolve-image.js';
import {
    orientationForViewport,
    orientGridSize,
    blankSizeForOrientation,
} from './orientation.js';
import type { GameSession } from './game-session.js';

export interface StartNewGameOptions {
    cutStyle?: CutStyle;
    composableConfig?: ComposableConfig;
    imageSource?: string;
    imageCategory?: string;
    queryOverride?: string;
    altProxyUrl?: string;
    fractalConfig?: FractalDialogConfig;
    wavyConfig?: WavyDialogConfig;
    vibrant?: boolean;
    rotationEnabled?: boolean;
    seed?: number;
    pickedImage?: CandidateImage;
    bootFallback?: boolean;
}

export interface StartNewGameDeps {
    container: HTMLElement;
    session: Pick<GameSession, 'install'>;
    resetViewport: () => void;
    fitView: (state: GameState) => void;
    persistNewPuzzle: (state: GameState) => void;
    onGameAnalytics: (data: NewGameData, state: GameState) => void;
    replacedGameAnalytics: () => ReplacedGameData | undefined;
    hasCurrentGame: () => boolean;
    prefetchPhoto: (url: string) => void;
}

export async function startNewGame(
    gridSize: GridSize,
    options: StartNewGameOptions,
    deps: StartNewGameDeps,
    source: 'fresh' | 'dev' = 'fresh',
): Promise<void> {
    const {
        cutStyle: requestedCutStyle = 'classic',
        composableConfig,
        imageSource,
        imageCategory,
        queryOverride,
        altProxyUrl,
        fractalConfig,
        wavyConfig,
        vibrant = false,
        rotationEnabled = false,
        seed,
        pickedImage,
        bootFallback = false,
    } = options;
    const startedAt = performance.now();
    const controller = new AbortController();
    showLoadingOverlay(
        undefined,
        deps.hasCurrentGame() ? { onCancel: () => controller.abort() } : {},
    );

    const viewport = {
        width: deps.container.clientWidth || window.innerWidth,
        height: deps.container.clientHeight || window.innerHeight,
    };

    const orientation = orientationForViewport(viewport);
    const oriented = orientGridSize(gridSize, orientation);

    try {
        const cutStyle = bootFallback ? BOOT_FALLBACK_CUT_STYLE : requestedCutStyle;

        const bundled = pickBundledImage(orientation);
        let imageUrl: string | null = bundled.url;
        let imageSize = bundled.size;
        let attribution: GameState['attribution'] = bundled.attribution;

        if (imageSource === 'blank') {
            imageUrl = null;
            imageSize = blankSizeForOrientation(orientation);
            attribution = undefined;
        }

        const fetchesPhotos = imageSource !== 'blank' && imageSource !== 'first-run';
        const proxyBaseUrl = fetchesPhotos ? getImageProxyBaseUrl() : null;
        const fetchProxy = fetchesPhotos ? resolveImageProxy(altProxyUrl) : undefined;

        let downloadLocation: string | undefined;
        let pageDraw: PageDraw | undefined;
        let fromAlternativeProxy = false;
        let servedBy: string | undefined;

        if (imageSource !== 'blank' && pickedImage) {
            imageUrl = pickedImage.imageUrl;
            imageSize = pickedImage.imageSize;
            attribution = pickedImage.attribution;
            downloadLocation = pickedImage.downloadLocation;
            pageDraw = pickedImage.pageDraw;
            fromAlternativeProxy = pickedImage.fromAlternativeProxy === true;
            servedBy = pickedImage.servedBy;
        } else if (fetchProxy) {
            const resolved = await resolveUnsplashImage(fetchProxy, imageCategory ?? 'any', vibrant, orientation, controller.signal, queryOverride);
            if (resolved) {
                imageUrl = resolved.imageUrl;
                imageSize = resolved.imageSize;
                attribution = resolved.attribution;
                downloadLocation = resolved.downloadLocation;
                pageDraw = resolved.pageDraw;
                fromAlternativeProxy = resolved.fromAlternativeProxy === true;
                servedBy = resolved.servedBy;
            }
        }

        if (imageUrl !== null) deps.prefetchPhoto(imageUrl);

        const rotationMode = rotationModeForNewGame(cutStyle, rotationEnabled);

        const generatorConfigs = generatorConfigsForNewGame({
            cutStyle,
            fractalConfig,
            wavyConfig,
            forceLegacyClassic: bootFallback,
        });

        await yieldForPaint();

        let pieceCountMismatch: PieceCountMismatch | undefined;
        const { state, generation } = await createNewGameAsync(
            imageUrl, imageSize, viewport, oriented,
            {
                cutStyle,
                composableConfig,
                ...generatorConfigs,
                rotationMode,
                seed,
                onPieceCountMismatch: (m) => { pieceCountMismatch = m; },
            },
            controller.signal,
        );

        const reportTo = servedBy ?? (fromAlternativeProxy ? undefined : proxyBaseUrl);
        if (reportTo && downloadLocation) {
            triggerPhotoDownload(downloadLocation, reportTo).catch(() => {});
        }

        if (attribution) {
            state.attribution = attribution;
        }

        const replaced = deps.replacedGameAnalytics();

        deps.resetViewport();
        deps.session.install(state);
        deps.fitView(state);
        deps.persistNewPuzzle(state);

        const data = buildFreshGameData({
            state,
            cutStyle,
            rotationMode,
            orientation,
            oriented,
            imageSource,
            imageCategory,
            vibrant,
            pickedImage,
            pageDraw,
            downloadLocation,
            bootFallback,
            generation,
        });
        deps.onGameAnalytics(data, state);
        track('new-game-started', { ...data, ...replaced });

        if (pieceCountMismatch) {
            const mismatchData =
                buildPieceCountMismatchData(state, pieceCountMismatch, source);
            track('piece-count-mismatch', mismatchData);
            diagnostics.warn('[piece-count] repro params', mismatchData);
        }
    } catch (err) {
        if (err instanceof GenerationCanceledError) {
            track('generation-canceled', {
                source,
                cutStyle: requestedCutStyle,
                orientation,
                cols: oriented.cols,
                rows: oriented.rows,
                elapsedMs: Math.round(performance.now() - startedAt),
            });
            return;
        }
        throw err;
    } finally {
        hideLoadingOverlay();
    }
}
