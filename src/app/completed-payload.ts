import type { GameState } from '../model/types.js';
import type { NewGameData, PuzzleCompletedData } from '../analytics/index.js';
import { classifyImageSource } from './classify-image-source.js';
import { traceSetVersionOf } from './trace-set-version.js';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function buildPuzzleCompletedData(
    state: GameState,
    cached: Partial<NewGameData> | null,
    resumed: boolean,
    elapsedMs: number | undefined,
): PuzzleCompletedData {
    const derived: PuzzleCompletedData = {
        resumed,
        cutStyle: state.cutStyle ?? 'classic',
        rotationMode: state.rotationMode ?? 'none',
        cols: state.gridSize.cols,
        rows: state.gridSize.rows,
        pieceCount: state.pieces.length,
        imageSource: classifyImageSource(state.imageUrl),
    };

    const traceSetVersion = traceSetVersionOf(state);
    if (traceSetVersion !== undefined) {
        derived.traceSetVersion = traceSetVersion;
    }

    if (elapsedMs !== undefined) {
        derived.elapsedMs = elapsedMs;
        derived.daysSinceStart = Math.floor(elapsedMs / MS_PER_DAY);
    }

    if (cached) {
        return { ...derived, ...cached };
    }

    return derived;
}
