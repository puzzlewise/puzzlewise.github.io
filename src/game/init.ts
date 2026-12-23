import type { GameState, PieceGroup, Piece, Point, Size, GridSize } from '../model/types.js';
import type { FractalConfig } from '../puzzle/fractal/index.js';
import type { ComposableConfig } from '../puzzle/composable-generator.js';
import type { AutoGroup } from '../puzzle/topology/auto-group.js';
import type { PieceCountMismatch } from '../puzzle/topology/generator.js';
import { buildGroupIndexes, buildPiecesById, solvedPiecePosition } from '../model/helpers.js';
import { generateSeed } from '../puzzle/seeded-random.js';
import type { CutStyle } from './cut-styles.js';
import { getCutStyleStrategy } from './cut-style-strategies.js';
import { runGeneration } from './generation-core.js';
import type { GenerationRequest, GenerationResult } from './generation-core.js';
import { generatePiecesOffThread } from './generate-async.js';
import type { OffThreadGeneration } from './generate-async.js';

function tabDebugEnabled(): boolean {
    if (typeof window === 'undefined' || !window.location) return false;
    const v = new URLSearchParams(window.location.search).get('tabDebug');
    return v !== null && v !== '0' && v !== 'false';
}

export const DEFAULT_COLS = 8;
export const DEFAULT_ROWS = 6;

export const VIEWPORT_MARGIN = 20;

export interface InitOptions {
    random?: () => number;
    seed?: number;
    cutStyle?: CutStyle;
    composableConfig?: ComposableConfig;
    fractalConfig?: FractalConfig;
    wavyConfig?: { borderless?: boolean; traceSetVersion?: number };
    trianglesConfig?: { traceSetVersion?: number };
    classicConfig?: { traceSetVersion?: number };
    rotationMode?: 'none' | 'quarter-turn' | 'free';
    onPieceCountMismatch?: (mismatch: PieceCountMismatch) => void;
}

export function createNewGame(
    imageUrl: string | null,
    imageSize: Size,
    viewport: Size,
    gridSize: GridSize = { cols: DEFAULT_COLS, rows: DEFAULT_ROWS },
    options: InitOptions = {},
): GameState {
    const seed = options.seed ?? generateSeed();
    const result = runGeneration(buildGenerationRequest(gridSize, imageSize, seed, options));
    return assembleGameState(imageUrl, viewport, gridSize, options, seed, result);
}

export type GenerationOutcome = Omit<OffThreadGeneration, 'result'> & { durationMs: number };

export interface CreateNewGameAsyncResult {
    state: GameState;
    generation: GenerationOutcome;
}

export async function createNewGameAsync(
    imageUrl: string | null,
    imageSize: Size,
    viewport: Size,
    gridSize: GridSize = { cols: DEFAULT_COLS, rows: DEFAULT_ROWS },
    options: InitOptions = {},
    signal?: AbortSignal,
): Promise<CreateNewGameAsyncResult> {
    const seed = options.seed ?? generateSeed();
    const startedAt = performance.now();
    const { result, ...ranAs } = await generatePiecesOffThread(
        buildGenerationRequest(gridSize, imageSize, seed, options),
        signal,
    );
    const durationMs = Math.round(performance.now() - startedAt);
    const state = assembleGameState(imageUrl, viewport, gridSize, options, seed, result);
    return { state, generation: { ...ranAs, durationMs } };
}

function buildGenerationRequest(
    gridSize: GridSize,
    imageSize: Size,
    seed: number,
    options: InitOptions,
): GenerationRequest {
    return {
        cutStyle: options.cutStyle ?? 'classic',
        gridSize,
        imageSize,
        seed,
        fractalConfig: options.fractalConfig,
        composableConfig: options.composableConfig,
        wavyConfig: options.wavyConfig,
        trianglesConfig: options.trianglesConfig,
        classicConfig: options.classicConfig,
        tabDebug: tabDebugEnabled(),
    };
}

function assembleGameState(
    imageUrl: string | null,
    viewport: Size,
    gridSize: GridSize,
    options: InitOptions,
    seed: number,
    result: GenerationResult,
): GameState {
    const cutStyle = options.cutStyle ?? 'classic';
    const rotationMode = options.rotationMode ?? 'none';
    const { pieces, puzzleSize, autoGroups, tabDebugReport, pieceCountMismatch } = result;

    if (pieceCountMismatch) {
        options.onPieceCountMismatch?.(pieceCountMismatch);
    }

    if (tabDebugReport) {
        (globalThis as { __tabDebug?: unknown }).__tabDebug = tabDebugReport;
        // eslint-disable-next-line no-console
        console.info('[tabDebug] report attached to window.__tabDebug',
            { pieceCount: Object.keys(tabDebugReport).length });
    }

    const groups = createInitialGroups(
        pieces, puzzleSize, viewport, gridSize, options, autoGroups,
    );
    const { groupsById, pieceToGroup } = buildGroupIndexes(groups);

    const strategy = getCutStyleStrategy(cutStyle);
    return {
        pieces,
        groups,
        piecesById: buildPiecesById(pieces),
        groupsById,
        pieceToGroup,
        imageUrl,
        imageSize: puzzleSize,
        gridSize,
        completed: false,
        seed,
        cutStyle,
        rotationMode,
        composableConfig: strategy.configKey === 'composableConfig' ? options.composableConfig : undefined,
        fractalConfig: strategy.configKey === 'fractalConfig' ? options.fractalConfig : undefined,
        wavyConfig: strategy.configKey === 'wavyConfig' ? options.wavyConfig : undefined,
        trianglesConfig: strategy.configKey === 'trianglesConfig' ? options.trianglesConfig : undefined,
        classicConfig: strategy.configKey === 'classicConfig' ? options.classicConfig : undefined,
    };
}

export function createInitialGroups(
    pieces: Piece[],
    imageSize: Size,
    viewport: Size,
    gridSize: GridSize = { cols: DEFAULT_COLS, rows: DEFAULT_ROWS },
    options: InitOptions = {},
    autoGroups?: AutoGroup[],
): PieceGroup[] {
    const random = options.random ?? Math.random;
    const cols = gridSize.cols;
    const rows = gridSize.rows;

    const pieceWidth = imageSize.width / cols;
    const pieceHeight = imageSize.height / rows;

    const pickInitialRotation: () => number =
        options.rotationMode === 'quarter-turn'
            ? () => Math.floor(random() * 4) * 90
            : options.rotationMode === 'free'
            ? () => random() * 360
            : () => 0;

    const partition: AutoGroup[] = autoGroups && autoGroups.length > 0
        ? autoGroups
        : pieces.map(p => ({ id: p.id, pieceIds: [p.id] }));

    const positions = randomizePositions(
        partition.length,
        pieceWidth,
        pieceHeight,
        viewport,
        random,
    );

    const piecesById = new Map<number, Piece>();
    for (const p of pieces) piecesById.set(p.id, p);

    return partition.map((group, index) => ({
        id: group.id,
        pieces: buildGroupPieceMap(group, piecesById),
        position: positions[index],
        rotation: pickInitialRotation(),
    }));
}

function buildGroupPieceMap(
    group: AutoGroup,
    piecesById: Map<number, Piece>,
): Map<number, Point> {
    const out = new Map<number, Point>();
    if (group.pieceIds.length === 1) {
        out.set(group.pieceIds[0], { x: 0, y: 0 });
        return out;
    }

    const anchorId = group.pieceIds[0];
    const anchor = piecesById.get(anchorId);
    if (!anchor) {
        throw new Error(`Anchor piece ${anchorId} missing from piece map`);
    }
    out.set(anchorId, { x: 0, y: 0 });
    const solvedAnchor = solvedPiecePosition(anchor);

    for (let i = 1; i < group.pieceIds.length; i++) {
        const pieceId = group.pieceIds[i];
        const piece = piecesById.get(pieceId);
        if (!piece) {
            throw new Error(`Piece ${pieceId} missing from piece map`);
        }
        const solved = solvedPiecePosition(piece);
        out.set(pieceId, {
            x: solved.x - solvedAnchor.x,
            y: solved.y - solvedAnchor.y,
        });
    }
    return out;
}

export function randomizePositions(
    count: number,
    pieceWidth: number,
    pieceHeight: number,
    viewport: Size,
    random: () => number,
): Array<{ x: number; y: number }> {
    const minX = VIEWPORT_MARGIN;
    const minY = VIEWPORT_MARGIN;
    const maxX = Math.max(minX, viewport.width - pieceWidth - VIEWPORT_MARGIN);
    const maxY = Math.max(minY, viewport.height - pieceHeight - VIEWPORT_MARGIN);

    return Array.from({ length: count }, () => ({
        x: minX + random() * (maxX - minX),
        y: minY + random() * (maxY - minY),
    }));
}
