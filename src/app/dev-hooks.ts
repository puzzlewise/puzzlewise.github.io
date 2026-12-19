import type { GameState, GridSize, PieceGroup } from '../model/types.js';
import type { Renderer } from '../renderer/index.js';
import { buildGroupIndexes } from '../model/helpers.js';
import type { ComposableConfig } from '../puzzle/composable-generator.js';
import {
    type SharePayload,
    encodePayload,
    decodePayload,
    reproParamsToPayload,
    type ReproParams,
} from '../sharing/index.js';
import { loadState } from '../persistence/index.js';
import { loadImageSourcePreference } from '../game/image-source.js';
import {
    loadImageCategoryPreference,
    loadVibrantPreference,
} from '../game/image-categories.js';
import { runWithErrorReport } from './run-with-error-report.js';
import { track } from '../analytics/index.js';
import type { PuzzleSolvedData } from '../analytics/index.js';
import { gameProgress } from './game-progress.js';
import { elapsedMsSince } from './game-clock.js';
import type { StartNewGameOptions } from './start-new-game.js';
import type { GameSession } from './game-session.js';

export interface SolvePuzzleDeps {
    session: Pick<GameSession, 'current'>;
    renderer: Renderer;
    gameStartedAt: () => number | undefined;
    onSolved: (state: GameState, group: PieceGroup) => void;
}

export function solvePuzzle(deps: SolvePuzzleDeps): void {
    const state = deps.session.current();
    if (!state) return;
    if (!state.completed) reportSolve(state, deps.gameStartedAt());

    const solvedGroup: PieceGroup = {
        id: 0,
        pieces: new Map(),
        position: { x: 0, y: 0 },
        rotation: 0,
    };

    for (const piece of state.pieces) {
        solvedGroup.pieces.set(piece.id, {
            x: -piece.imageOffset.x,
            y: -piece.imageOffset.y,
        });
    }

    state.groups = [solvedGroup];
    const solvedIndexes = buildGroupIndexes(state.groups);
    state.groupsById = solvedIndexes.groupsById;
    state.pieceToGroup = solvedIndexes.pieceToGroup;
    state.completed = true;
    deps.renderer.renderState(state);

    deps.onSolved(state, solvedGroup);
}

function reportSolve(state: GameState, startedAt: number | undefined): void {
    const data: PuzzleSolvedData = {
        progress: gameProgress(state),
        pieceCount: state.pieces.length,
        cutStyle: state.cutStyle ?? 'classic',
    };
    const elapsedMs = elapsedMsSince(startedAt, Date.now());
    if (elapsedMs !== undefined) data.elapsedMs = elapsedMs;
    track('puzzle-solved', data);
}

export interface DevHooksDeps {
    start: (gridSize: GridSize, options: StartNewGameOptions) => Promise<void>;
    loadShared: (payload: SharePayload, savedState: GameState | undefined) => Promise<void>;
    solve: () => void;
}

export function installDevHooks(deps: DevHooksDeps): void {
    (window as { __solvePuzzle?: unknown }).__solvePuzzle = deps.solve;

    (window as { __startVennPuzzle?: unknown }).__startVennPuzzle = (overrides?: {
        leftCenter?: { x: number; y: number };
        leftRadius?: number;
        rightCenter?: { x: number; y: number };
        rightRadius?: number;
        tabs?: boolean;
    }) => {
        const baseCutConfig = {
            leftCenter: overrides?.leftCenter ?? { x: 432, y: 360 },
            leftRadius: overrides?.leftRadius ?? 240,
            rightCenter: overrides?.rightCenter ?? { x: 648, y: 360 },
            rightRadius: overrides?.rightRadius ?? 240,
        };
        void deps.start({ cols: 1, rows: 1 }, {
            cutStyle: 'composable',
            composableConfig: {
                baseCutGenerator: 'venn',
                baseCutConfig,
                tabGenerator: overrides?.tabs ? 'classic' : 'none',
                tabConfig: {},
            },
            imageSource: 'blank',
        });
    };

    (window as { __newComposableGame?: unknown }).__newComposableGame = (overrides?: {
        cols?: number;
        rows?: number;
        baseCutGenerator?: string;
        baseCutConfig?: Record<string, unknown>;
        tabGenerator?: string;
        tabConfig?: Record<string, unknown>;
        minPieceArea?: number;
        rotation?: 'none' | 'free';
        imageSource?: 'random' | 'blank';
        seed?: number;
    }) => {
        const cols = overrides?.cols ?? 8;
        const rows = overrides?.rows ?? 6;
        const baseCutConfig = overrides?.baseCutConfig ?? {
            cols, rows, ha: 0.15, hf: 1.5, va: 0.15, vf: 1.5,
        };
        const config: ComposableConfig = {
            baseCutGenerator: overrides?.baseCutGenerator ?? 'sine',
            baseCutConfig,
            tabGenerator: overrides?.tabGenerator ?? 'classic',
            tabConfig: overrides?.tabConfig ?? {},
        };
        if (overrides?.minPieceArea !== undefined) {
            config.minPieceArea = overrides.minPieceArea;
        }
        const rotation = overrides?.rotation ?? 'none';
        void deps.start({ cols, rows }, {
            cutStyle: 'composable',
            composableConfig: config,
            imageSource: overrides?.imageSource ?? loadImageSourcePreference(),
            imageCategory: loadImageCategoryPreference(),
            vibrant: loadVibrantPreference(),
            rotationEnabled: rotation !== 'none',
            seed: overrides?.seed,
        });
    };

    (window as { __reproPuzzle?: unknown }).__reproPuzzle = async (params: ReproParams): Promise<boolean> => {
        let payload: SharePayload;
        let decoded: SharePayload | null;
        try {
            payload = reproParamsToPayload(params);
            decoded = decodePayload(encodePayload(payload));
        } catch (err) {
            // eslint-disable-next-line no-console
            console.error('[__reproPuzzle]', err);
            return false;
        }
        if (!decoded) {
            // eslint-disable-next-line no-console
            console.error('[__reproPuzzle] params did not survive share-codec validation', payload);
            return false;
        }
        const validated = decoded;
        const savedState = loadState();
        return runWithErrorReport({
            run: async () => {
                await deps.loadShared(validated, savedState);
                return true;
            },
            warnMessage: 'Failed to load repro puzzle:',
            logInProduction: true,
            event: 'shared-load-failed',
            source: 'repro',
            toastMessage: "Couldn't load repro puzzle",
            fallback: false,
        });
    };
}
