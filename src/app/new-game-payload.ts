import type { GameState, GridSize, Orientation } from '../model/types.js';
import type { NewGameData } from '../analytics/index.js';
import type { GenerationOutcome } from '../game/index.js';
import type { CandidateImage, PageDraw } from '../images/index.js';
import { photoIdFromDownloadLocation } from '../images/photo-id.js';
import { classifyImageSource, resolveNewGameImageSource } from './classify-image-source.js';
import { traceSetVersionOf } from './trace-set-version.js';

export function buildFreshGameData(opts: {
    state: GameState;
    cutStyle: string;
    rotationMode: 'none' | 'quarter-turn' | 'free';
    orientation: Orientation;
    oriented: GridSize;
    imageSource?: string;
    imageCategory?: string;
    vibrant: boolean;
    pickedImage?: CandidateImage;
    pageDraw?: PageDraw;
    downloadLocation?: string;
    bootFallback: boolean;
    generation: GenerationOutcome;
}): NewGameData {
    const {
        state, cutStyle, rotationMode, orientation, oriented,
        imageSource, imageCategory, vibrant, pickedImage, pageDraw, downloadLocation, bootFallback, generation,
    } = opts;

    const data: NewGameData = {
        source: 'fresh',
        cutStyle,
        rotationMode,
        orientation,
        cols: oriented.cols,
        rows: oriented.rows,
        pieceCount: state.pieces.length,
        imageSource: resolveNewGameImageSource(imageSource, state.imageUrl),
        generationMode: generation.mode,
        generationMs: generation.durationMs,
    };
    if (generation.fallbackKind !== undefined) {
        data.generationFallbackKind = generation.fallbackKind;
    }
    if (generation.fallbackReason !== undefined) {
        data.generationFallbackReason = generation.fallbackReason;
    }
    const traceSetVersion = traceSetVersionOf(state);
    if (traceSetVersion !== undefined) {
        data.traceSetVersion = traceSetVersion;
    }
    if (bootFallback) {
        data.bootFallback = true;
    }
    if (data.imageSource === 'unsplash') {
        data.imageCategory = imageCategory ?? 'any';
        data.vibrant = vibrant;
        data.imagePicked = pickedImage !== undefined;
        if (pageDraw !== undefined) {
            data.imagePage = pageDraw.page;
            data.imagePagesKnown = pageDraw.knownPages;
        }
        const photoId = photoIdFromDownloadLocation(downloadLocation);
        if (photoId !== undefined) {
            data.imagePhotoId = photoId;
        }
    }

    return data;
}

export function buildSharedGameData(opts: {
    state: GameState;
    includesProgress: boolean;
    progressRefused?: NewGameData['progressRefused'];
    recipientHadSavedState: boolean;
    sharedColor: NonNullable<NewGameData['sharedColor']>;
    generation: GenerationOutcome;
}): NewGameData {
    const { state, includesProgress, progressRefused, recipientHadSavedState, sharedColor, generation } = opts;

    const data: NewGameData = {
        source: 'shared',
        cutStyle: state.cutStyle ?? 'classic',
        rotationMode: state.rotationMode ?? 'none',
        orientation:
            state.gridSize.rows > state.gridSize.cols ? 'portrait' : 'landscape',
        cols: state.gridSize.cols,
        rows: state.gridSize.rows,
        pieceCount: state.pieces.length,
        imageSource: classifyImageSource(state.imageUrl),
        includesProgress,
        recipientHadSavedState,
        sharedColor,
        generationMode: generation.mode,
        generationMs: generation.durationMs,
    };
    if (progressRefused !== undefined) {
        data.progressRefused = progressRefused;
    }
    if (generation.fallbackKind !== undefined) {
        data.generationFallbackKind = generation.fallbackKind;
    }
    if (generation.fallbackReason !== undefined) {
        data.generationFallbackReason = generation.fallbackReason;
    }
    const traceSetVersion = traceSetVersionOf(state);
    if (traceSetVersion !== undefined) {
        data.traceSetVersion = traceSetVersion;
    }

    return data;
}
