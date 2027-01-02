import { diagnostics } from '../diagnostics.js';
import type { GameState } from '../model/types.js';
import {
    serializeStatic,
    serializeProgress,
    deserializeState,
    recombine,
    readSelection,
    readViewport,
    type SerializedStaticState,
    type SerializedProgress,
    type SerializedGameState,
    type SerializedViewport,
} from './serialization.js';
import { compressForStorage, decompressFromStorage } from './compression.js';

export const STORAGE_KEY = 'puzzle-game-state';

export const PROGRESS_KEY = 'puzzle-progress';

export const GEOMETRY_SEED_KEY = 'puzzle-geometry-seed';

export const SAVE_DEBOUNCE_MS = 500;

export type SaveResult = 'ok' | 'ok-compressed' | 'failed' | 'skipped';

export interface CorruptSaveData {
    geometry: string | null;
    progress: string | null;
}

export type UnreadableReason = 'parse-error' | 'seed-mismatch' | 'torn-write';

export type LoadOutcome =
    | { status: 'ok'; state: GameState; selection: number[]; viewport?: SerializedViewport }
    | { status: 'empty' }
    | { status: 'unreadable'; reason: UnreadableReason; raw: CorruptSaveData };

function writeWithOverflow(key: string, json: string): SaveResult {
    try {
        localStorage.setItem(key, json);
        return 'ok';
    } catch {
        try {
            localStorage.setItem(key, compressForStorage(json));
            return 'ok-compressed';
        } catch (error) {
            diagnostics.warn(
                `Failed to save "${key}" (quota or other storage error, even after compression):`,
                error,
            );
            return 'failed';
        }
    }
}

let cachedGeometryRaw: string | null = null;
let cachedGeometrySeed: number | undefined;

function recordGeometrySeed(seed: number | undefined): void {
    try {
        if (seed === undefined) {
            localStorage.removeItem(GEOMETRY_SEED_KEY);
        } else {
            localStorage.setItem(GEOMETRY_SEED_KEY, String(seed));
        }
    } catch (error) {
        diagnostics.warn(
            `Could not ${seed === undefined ? 'clear' : 'update'} "${GEOMETRY_SEED_KEY}" ` +
                '(a storage problem, usually quota — look there, not at the puzzle ' +
                'state). Falling back to removing the key below. If that succeeds the ' +
                'cross-tab guard re-reads the whole geometry blob on every progress ' +
                'save — slow but correct, and it re-attempts this write each time it ' +
                'decodes, so it clears itself as soon as storage recovers. If the ' +
                'removal throws too, the next warning says what is left behind:',
            error,
        );
        try {
            localStorage.removeItem(GEOMETRY_SEED_KEY);
        } catch (removeError) {
            diagnostics.warn(
                `Could not clear "${GEOMETRY_SEED_KEY}" either, so a token we already ` +
                    'know not to trust is still in place. Either way it is wrong is ' +
                    'damaging: naming another puzzle, every progress save for this one ' +
                    'is skipped; naming this puzzle while another tab\'s geometry sits ' +
                    'in the slot, saves go through and tear the pair (#404):',
                removeError,
            );
        }
    }
}

export function installGeometryTokenInvalidation(): void {
    window.addEventListener('storage', onForeignGeometryWrite);
    window.addEventListener('pageshow', onPageShow);
}

function onForeignGeometryWrite(event: StorageEvent): void {
    if (event.storageArea === sessionStorage) return;
    if (event.key === STORAGE_KEY || event.key === null) {
        recordGeometrySeed(undefined);
    }
}

function onPageShow(event: PageTransitionEvent): void {
    if (event.persisted) recordGeometrySeed(undefined);
}

function currentGeometrySeed(): number | undefined {
    const token = localStorage.getItem(GEOMETRY_SEED_KEY);
    if (token !== null) {
        const seed = Number(token);
        if (Number.isFinite(seed) && String(seed) === token) return seed;
    }

    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) {
        cachedGeometryRaw = null;
        cachedGeometrySeed = undefined;
        return undefined;
    }
    if (raw !== cachedGeometryRaw) {
        cachedGeometryRaw = raw;
        try {
            const parsed = JSON.parse(decompressFromStorage(raw)) as { seed?: unknown };
            cachedGeometrySeed = typeof parsed.seed === 'number' ? parsed.seed : undefined;
        } catch {
            cachedGeometrySeed = undefined;
        }
    }
    if (cachedGeometrySeed !== undefined) recordGeometrySeed(cachedGeometrySeed);
    return cachedGeometrySeed;
}

export function saveGeometry(state: GameState): SaveResult {
    const result = writeWithOverflow(STORAGE_KEY, JSON.stringify(serializeStatic(state)));
    if (result === 'ok' || result === 'ok-compressed') recordGeometrySeed(state.seed);
    return result;
}

export function saveProgress(
    state: GameState,
    selection?: Iterable<number>,
    viewport?: SerializedViewport,
): SaveResult {
    const geometrySeed = currentGeometrySeed();
    if (
        geometrySeed !== undefined &&
        state.seed !== undefined &&
        geometrySeed !== state.seed
    ) {
        diagnostics.warn(
            `Skipping progress save: the recorded owner of the save slot (seed ` +
                `${geometrySeed}) is not the puzzle being saved (seed ${state.seed}); ` +
                'not overwriting it. Two causes are indistinguishable here: another ' +
                'tab started a puzzle over this one, or a geometry write from this ' +
                'tab failed on quota so the previous puzzle still owns the slot. See ' +
                '`ProgressSaveSkippedData` in analytics/umami.ts for how to tell them ' +
                'apart. Since #490 the deciding read is the token, not the blob.',
        );
        return 'skipped';
    }
    if (geometrySeed === undefined && restoreMissingGeometry(state) === 'failed') return 'failed';
    return writeWithOverflow(
        PROGRESS_KEY,
        JSON.stringify(serializeProgress(state, selection, viewport)),
    );
}

const unwritableGeometry = new WeakSet<GameState>();

function restoreMissingGeometry(state: GameState): SaveResult {
    if (unwritableGeometry.has(state) || localStorage.getItem(STORAGE_KEY) !== null) return 'ok';
    const result = saveGeometry(state);
    if (result === 'failed') unwritableGeometry.add(state);
    return result;
}

export function saveNewPuzzle(
    state: GameState,
    selection?: Iterable<number>,
    viewport?: SerializedViewport,
): SaveResult {
    const g = saveGeometry(state);
    if (g === 'failed') {
        unwritableGeometry.add(state);
        return 'failed';
    }
    const p = saveProgress(state, selection, viewport);
    if (p === 'failed') return 'failed';
    if (g === 'ok-compressed' || p === 'ok-compressed') return 'ok-compressed';
    return 'ok';
}

export function loadSavedGame(): LoadOutcome {
    const staticRaw = localStorage.getItem(STORAGE_KEY);

    recordGeometrySeed(undefined);

    if (staticRaw === null) {
        return { status: 'empty' };
    }

    const progressRaw = localStorage.getItem(PROGRESS_KEY);
    const raw: CorruptSaveData = { geometry: staticRaw, progress: progressRaw };

    try {
        const staticData: SerializedStaticState & SerializedGameState = JSON.parse(
            decompressFromStorage(staticRaw),
        );

        recordGeometrySeed(typeof staticData.seed === 'number' ? staticData.seed : undefined);

        if (progressRaw !== null) {
            const progress: SerializedProgress = JSON.parse(decompressFromStorage(progressRaw));
            if (
                staticData.seed !== undefined &&
                progress.seed !== undefined &&
                staticData.seed !== progress.seed
            ) {
                diagnostics.warn(
                    'Discarding saved game: geometry/progress seeds do not match (torn or cross-puzzle write).',
                );
                return { status: 'unreadable', reason: 'seed-mismatch', raw };
            }
            const viewport = readViewport(progress);
            if (viewport === undefined && progress.viewport !== undefined) {
                diagnostics.warn(
                    'Saved game has a malformed viewport; restoring the default view.',
                );
            }
            return {
                status: 'ok',
                state: recombine(staticData, progress),
                selection: readSelection(progress),
                viewport,
            };
        }

        if (Array.isArray(staticData.groups) && staticData.groups.length > 0) {
            return {
                status: 'ok',
                state: deserializeState(staticData),
                selection: readSelection(staticData),
            };
        }

        diagnostics.warn(
            'Discarding saved game: geometry present but no progress (torn write).',
        );
        return { status: 'unreadable', reason: 'torn-write', raw };
    } catch (error) {
        diagnostics.warn('Failed to restore saved game state:', error);
        return { status: 'unreadable', reason: 'parse-error', raw };
    }
}

export function hasSavedGame(): boolean {
    return localStorage.getItem(STORAGE_KEY) !== null;
}

export function clearSavedGame(ownerSeed?: number): boolean {
    const geometrySeed = currentGeometrySeed();
    if (ownerSeed !== undefined && geometrySeed !== undefined && geometrySeed !== ownerSeed) return false;
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(PROGRESS_KEY);
    recordGeometrySeed(undefined);
    cachedGeometryRaw = null;
    cachedGeometrySeed = undefined;

    return true;
}

export function loadState(): GameState | undefined {
    const outcome = loadSavedGame();
    return outcome.status === 'ok' ? outcome.state : undefined;
}

export function createDebouncedSave(
    {
        onSaveFailed,
        onSaveSkipped,
    }: {
        onSaveFailed?: (state: GameState) => void;
        onSaveSkipped?: (state: GameState) => void;
    } = {},
): {
    save: (state: GameState, selection?: Iterable<number>, viewport?: SerializedViewport) => void;
    flush: () => void;
    cancel: () => void;
} {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let pendingState: GameState | null = null;
    let pendingSelection: number[] | null = null;
    let pendingViewport: SerializedViewport | undefined;

    function flushPending(): void {
        if (pendingState !== null) {
            const savedState = pendingState;
            const result = saveProgress(pendingState, pendingSelection ?? [], pendingViewport);
            pendingState = null;
            pendingSelection = null;
            pendingViewport = undefined;
            if (result === 'failed') {
                onSaveFailed?.(savedState);
            } else if (result === 'skipped') {
                onSaveSkipped?.(savedState);
            }
        }
    }

    function save(
        state: GameState,
        selection?: Iterable<number>,
        viewport?: SerializedViewport,
    ): void {
        pendingState = state;
        pendingSelection = selection === undefined ? [] : [...selection];
        pendingViewport = viewport;

        if (timer !== null) {
            clearTimeout(timer);
        }

        timer = setTimeout(() => {
            flushPending();
            timer = null;
        }, SAVE_DEBOUNCE_MS);
    }

    function flush(): void {
        if (timer !== null) {
            clearTimeout(timer);
            timer = null;
        }

        flushPending();
    }

    function cancel(): void {
        if (timer !== null) {
            clearTimeout(timer);
            timer = null;
        }

        pendingState = null;
        pendingSelection = null;
        pendingViewport = undefined;
    }

    return { save, flush, cancel };
}
