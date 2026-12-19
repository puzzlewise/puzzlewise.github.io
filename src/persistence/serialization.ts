import type {
    Edge,
    GameState,
    GridSize,
    ImageAttribution,
    Piece,
    PieceBounds,
    PieceGroup,
    Point,
    Size,
} from '../model/types.js';
import { buildGroupIndexes, buildPiecesById } from '../model/helpers.js';
import { getImageDimensions } from '../model/derive.js';
import { alignLegacyGroupOffsets, alignLegacyMates } from '../model/align-mates.js';
import { deriveMatePath } from '../model/edge-path.js';
import { sealPieceGeometry } from '../model/seal-geometry.js';
import { DEFAULT_COLS, DEFAULT_ROWS } from '../game/init.js';
import { legacyDisableTabsToTabGenerator } from '../game/composable-config.js';
import { isDataUrl } from '../sharing/safe-url.js';
import type { ViewportState } from '../interaction/viewport-transform.js';

export const STATE_VERSION = 14;

const SUPPORTED_VERSIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];

export type SerializedEdge = Omit<Edge, 'path'> & { path?: string; curvePoints?: Point[] };

export interface SerializedPiece {
    id: number;
    edges: SerializedEdge[];
    shape?: string;
    imageOffset: Point;
    bounds?: PieceBounds;
}

export interface SerializedPieceGroup {
    id: number;
    pieces: Array<[number, Point]>;
    position: Point;
    rotation?: number;
}

export interface SerializedGameState {
    version: number;
    pieces: SerializedPiece[];
    groups: SerializedPieceGroup[];
    imageUrl?: string;
    imageSize?: Size;
    gridSize?: GridSize;
    completed: boolean;
    attribution?: ImageAttribution;
    seed?: number;
    cutStyle?: string;
    rotationMode?: 'none' | 'quarter-turn' | 'free';
    composableConfig?: GameState['composableConfig'];
    fractalConfig?: GameState['fractalConfig'];
    wavyConfig?: GameState['wavyConfig'];
    trianglesConfig?: GameState['trianglesConfig'];
    classicConfig?: GameState['classicConfig'];
    generatorConfig?: Record<string, unknown>;
    selection?: number[];
}

export interface SerializedStaticState {
    version: number;
    pieces: SerializedPiece[];
    imageUrl?: string;
    imageSize?: Size;
    gridSize?: GridSize;
    attribution?: ImageAttribution;
    seed?: number;
    cutStyle?: string;
    rotationMode?: 'none' | 'quarter-turn' | 'free';
    composableConfig?: GameState['composableConfig'];
    fractalConfig?: GameState['fractalConfig'];
    wavyConfig?: GameState['wavyConfig'];
    trianglesConfig?: GameState['trianglesConfig'];
    classicConfig?: GameState['classicConfig'];
    generatorConfig?: Record<string, unknown>;
}

export interface SerializedProgress {
    version: number;
    seed?: number;
    groups: SerializedPieceGroup[];
    selection?: number[];
    completed: boolean;
    viewport?: SerializedViewport;
}

export interface SerializedViewport {
    scale: number;
    offset: Point;
}

declare function __assertViewportContract(
    toDisk: ViewportState extends SerializedViewport ? true : never,
    fromDisk: SerializedViewport extends ViewportState ? true : never,
): void;

export function serializeState(
    state: GameState,
    selection?: Iterable<number>,
): SerializedGameState {
    const serialized: SerializedGameState = {
        version: STATE_VERSION,
        pieces: serializePieces(state.pieces),
        groups: state.groups.map(serializeGroup),
        imageSize: state.imageSize,
        gridSize: state.gridSize,
        completed: state.completed,
    };

    if (state.imageUrl !== null) {
        serialized.imageUrl = state.imageUrl;
    }

    if (selection !== undefined) {
        const ids = [...selection];
        if (ids.length > 0) {
            serialized.selection = ids;
        }
    }

    if (state.attribution) {
        serialized.attribution = state.attribution;
    }

    if (state.seed !== undefined) {
        serialized.seed = state.seed;
    }

    if (state.cutStyle) {
        serialized.cutStyle = state.cutStyle;
    }

    if (state.rotationMode) {
        serialized.rotationMode = state.rotationMode;
    }

    if (state.composableConfig) {
        serialized.composableConfig = state.composableConfig;
    }

    if (state.fractalConfig) {
        serialized.fractalConfig = state.fractalConfig;
    }

    if (state.wavyConfig) {
        serialized.wavyConfig = state.wavyConfig;
    }

    if (state.trianglesConfig) {
        serialized.trianglesConfig = state.trianglesConfig;
    }

    if (state.classicConfig) {
        serialized.classicConfig = state.classicConfig;
    }

    return serialized;
}

export function serializeStatic(state: GameState): SerializedStaticState {
    const s: SerializedStaticState = {
        version: STATE_VERSION,
        pieces: serializePieces(state.pieces),
        imageSize: state.imageSize,
        gridSize: state.gridSize,
    };
    if (state.imageUrl !== null) {
        s.imageUrl = state.imageUrl;
    }
    if (state.attribution) s.attribution = state.attribution;
    if (state.seed !== undefined) s.seed = state.seed;
    if (state.cutStyle) s.cutStyle = state.cutStyle;
    if (state.rotationMode) s.rotationMode = state.rotationMode;
    if (state.composableConfig) s.composableConfig = state.composableConfig;
    if (state.fractalConfig) s.fractalConfig = state.fractalConfig;
    if (state.wavyConfig) s.wavyConfig = state.wavyConfig;
    if (state.trianglesConfig) s.trianglesConfig = state.trianglesConfig;
    if (state.classicConfig) s.classicConfig = state.classicConfig;
    return s;
}

export function serializeProgress(
    state: GameState,
    selection?: Iterable<number>,
    viewport?: SerializedViewport,
): SerializedProgress {
    const p: SerializedProgress = {
        version: STATE_VERSION,
        groups: state.groups.map(serializeGroup),
        completed: state.completed,
    };
    if (state.seed !== undefined) p.seed = state.seed;
    if (selection !== undefined) {
        const ids = [...selection];
        if (ids.length > 0) p.selection = ids;
    }
    if (viewport !== undefined) p.viewport = viewport;
    return p;
}

interface EdgeOwner<E> {
    edge: E;
    imageOffset: Point;
}

function edgeOwners<E extends { id: number }>(
    pieces: Array<{ edges: E[]; imageOffset: Point }>,
): Map<number, EdgeOwner<E>> {
    const owners = new Map<number, EdgeOwner<E>>();
    for (const piece of pieces) {
        if (!Array.isArray(piece.edges)) continue;
        for (const edge of piece.edges) owners.set(edge.id, { edge, imageOffset: piece.imageOffset });
    }
    return owners;
}

function pathFromMate(
    edge: SerializedEdge,
    imageOffset: Point,
    owners: Map<number, EdgeOwner<SerializedEdge>>,
): string | null {
    if (edge.mateEdgeId < 0 || edge.mateEdgeId >= edge.id) return null;
    const canon = owners.get(edge.mateEdgeId);
    if (canon?.edge.mateEdgeId !== edge.id || typeof canon.edge.path !== 'string') return null;
    return deriveMatePath(canon.edge.path, canon.edge.start, canon.imageOffset, imageOffset);
}

function serializePieces(pieces: Piece[]): SerializedPiece[] {
    const owners = edgeOwners<SerializedEdge>(pieces);
    return pieces.map((piece) => {
        const edges = piece.edges.map((edge): SerializedEdge => {
            if (pathFromMate(edge, piece.imageOffset, owners) !== edge.path) return edge;
            const { path: _omitted, ...rest } = edge;
            return rest;
        });
        return { ...piece, edges };
    });
}

function restoreEdgePaths(
    piece: SerializedPiece,
    i: number,
    owners: Map<number, EdgeOwner<SerializedEdge>>,
): Edge[] {
    return piece.edges.map((edge) => {
        if (edge.path === undefined) {
            const path = pathFromMate(edge, piece.imageOffset, owners);
            if (path === null) throw new Error(`Invalid state: piece ${i} edge ${edge.id} has no path`);
            return { ...edge, path };
        }
        if (typeof edge.path !== 'string') {
            throw new Error(`Invalid state: piece ${i} edge ${edge.id} has a non-string path`);
        }
        return edge as Edge;
    });
}

function isUsableBounds(bounds: PieceBounds | undefined): bounds is PieceBounds {
    if (bounds == null) return false;
    const { minX, minY, maxX, maxY } = bounds;
    if (![minX, minY, maxX, maxY].every(Number.isFinite)) return false;
    return maxX >= minX && maxY >= minY;
}

type RestoredPiece = Omit<SerializedPiece, 'edges' | 'shape'> & { edges: Edge[] };

function restorePiecesAndGroups(
    serializedPieces: SerializedPiece[],
    serializedGroups: SerializedPieceGroup[],
    version: number,
): { pieces: Piece[]; groups: PieceGroup[] } {
    const restored: RestoredPiece[] =
        version >= 12 ? restoreV12Pieces(serializedPieces, version) : restoreV11Pieces(serializedPieces);
    restored.forEach((piece, i) => {
        const offset = piece.imageOffset as Partial<Point> | null | undefined;
        if (!Number.isFinite(offset?.x) || !Number.isFinite(offset?.y)) {
            throw new Error(`Invalid state: piece ${i} has no usable image offset`);
        }
    });
    const groups = serializedGroups.map(deserializeGroup);
    if (version >= 14) return { pieces: sealPieceGeometry(restored), groups };

    const pieces = sealPieceGeometry(alignLegacyMates(restored));
    return { pieces, groups: alignLegacyGroupOffsets(groups, buildPiecesById(pieces)) };
}

function restoreV12Pieces(pieces: SerializedPiece[], version: number) {
    const owners = version >= 14 ? edgeOwners(pieces) : null;
    return pieces.map((piece, i) => {
        const { bounds } = piece;
        if (!isUsableBounds(bounds)) {
            throw new Error(`Invalid state: piece ${i} has no usable bounds`);
        }
        if (!Array.isArray(piece.edges)) {
            throw new Error(`Invalid state: piece ${i} has no edges`);
        }
        const edges = owners ? restoreEdgePaths(piece, i, owners) : piece.edges as Edge[];
        const { shape: _ignored, ...rest } = piece;
        return { ...rest, edges, bounds };
    });
}

function restoreV11Pieces(pieces: SerializedPiece[]) {
    return pieces.map((piece, i) => {
        if (!Array.isArray(piece.edges)) {
            throw new Error(`Invalid state: piece ${i} has no edges`);
        }
        const { bounds: _ignoredBounds, shape: _ignoredShape, ...rest } = piece;
        return { ...rest, edges: piece.edges as Edge[] };
    });
}

export function deserializeState(data: SerializedGameState): GameState {
    if (!SUPPORTED_VERSIONS.includes(data.version)) {
        throw new Error(
            `Unsupported state version: ${data.version} (expected one of ${SUPPORTED_VERSIONS.join(', ')})`,
        );
    }

    validateSerializedState(data);

    const { pieces, groups } = restorePiecesAndGroups(data.pieces, data.groups, data.version);

    if (data.version <= 8) {
        for (const group of groups) {
            group.rotation = group.rotation * 90;
        }
    }

    const { groupsById, pieceToGroup } = buildGroupIndexes(groups);

    const imageSize = data.imageSize ?? deriveImageSize(pieces);

    const gridSize = data.gridSize ?? { cols: DEFAULT_COLS, rows: DEFAULT_ROWS };

    const state: GameState = {
        pieces,
        groups,
        piecesById: buildPiecesById(pieces),
        groupsById,
        pieceToGroup,
        imageUrl: readImageUrl(data.imageUrl),
        imageSize,
        gridSize,
        completed: data.completed,
    };

    if (data.attribution) {
        state.attribution = data.attribution;
    }

    if (data.seed !== undefined) {
        state.seed = data.seed;
    }

    if (data.cutStyle) {
        state.cutStyle = data.cutStyle;
    }

    state.rotationMode = resolveRotationMode(data, groups);

    const composableConfig = resolveComposableConfig(data);
    if (composableConfig) {
        state.composableConfig = composableConfig;
    }

    const fractalConfig = resolveFractalConfig(data);
    if (fractalConfig) {
        state.fractalConfig = fractalConfig;
    }

    if (data.wavyConfig) {
        state.wavyConfig = data.wavyConfig;
    }

    if (data.trianglesConfig) {
        state.trianglesConfig = data.trianglesConfig;
    }

    if (data.classicConfig) {
        state.classicConfig = data.classicConfig;
    }

    return state;
}

export function recombine(
    staticData: SerializedStaticState,
    progress: SerializedProgress,
): GameState {
    if (!SUPPORTED_VERSIONS.includes(staticData.version)) {
        throw new Error(
            `Unsupported state version: ${staticData.version} (expected one of ${SUPPORTED_VERSIONS.join(', ')})`,
        );
    }
    if (!SUPPORTED_VERSIONS.includes(progress.version)) {
        throw new Error(
            `Unsupported progress version: ${progress.version} (expected one of ${SUPPORTED_VERSIONS.join(', ')})`,
        );
    }
    if (!Array.isArray(staticData.pieces) || staticData.pieces.length === 0) {
        throw new Error('Invalid state: pieces must be a non-empty array');
    }
    validateImageUrl(staticData.imageUrl, staticData.version);
    validateGroups(progress.groups);
    const { pieces, groups } = restorePiecesAndGroups(staticData.pieces, progress.groups, staticData.version);
    const { groupsById, pieceToGroup } = buildGroupIndexes(groups);
    const imageSize = staticData.imageSize ?? deriveImageSize(pieces);
    const gridSize = staticData.gridSize ?? { cols: DEFAULT_COLS, rows: DEFAULT_ROWS };

    const state: GameState = {
        pieces,
        groups,
        piecesById: buildPiecesById(pieces),
        groupsById,
        pieceToGroup,
        imageUrl: readImageUrl(staticData.imageUrl),
        imageSize,
        gridSize,
        completed: progress.completed,
    };
    if (staticData.attribution) state.attribution = staticData.attribution;
    if (staticData.seed !== undefined) state.seed = staticData.seed;
    if (staticData.cutStyle) state.cutStyle = staticData.cutStyle;
    state.rotationMode = resolveRotationMode(staticData, groups);
    const composableConfig = resolveComposableConfig(staticData);
    if (composableConfig) state.composableConfig = composableConfig;
    const fractalConfig = resolveFractalConfig(staticData);
    if (fractalConfig) state.fractalConfig = fractalConfig;
    if (staticData.wavyConfig) state.wavyConfig = staticData.wavyConfig;
    if (staticData.trianglesConfig) state.trianglesConfig = staticData.trianglesConfig;
    if (staticData.classicConfig) state.classicConfig = staticData.classicConfig;
    return state;
}

function resolveComposableConfig(
    data: SerializedStaticState,
): GameState['composableConfig'] | undefined {
    if (data.composableConfig) {
        const cfg = data.composableConfig as Record<string, unknown>;
        if (
            'baseCutGenerator' in cfg ||
            'baseCutConfig' in cfg ||
            'tabGenerator' in cfg ||
            'tabConfig' in cfg
        ) {
            return data.composableConfig;
        }
        return migrateLegacyComposableConfig(cfg);
    }

    if (data.cutStyle !== 'composable' || !data.generatorConfig) {
        return undefined;
    }

    return migrateLegacyComposableConfig(data.generatorConfig);
}

function migrateLegacyComposableConfig(
    legacy: Record<string, unknown>,
): NonNullable<GameState['composableConfig']> {
    const baseCutConfig: Record<string, unknown> = {};
    if (typeof legacy.horizontalAmplitude === 'number') {
        baseCutConfig.ha = legacy.horizontalAmplitude;
    }
    if (typeof legacy.horizontalFrequency === 'number') {
        baseCutConfig.hf = legacy.horizontalFrequency;
    }
    if (typeof legacy.verticalAmplitude === 'number') {
        baseCutConfig.va = legacy.verticalAmplitude;
    }
    if (typeof legacy.verticalFrequency === 'number') {
        baseCutConfig.vf = legacy.verticalFrequency;
    }

    const config: NonNullable<GameState['composableConfig']> = {
        baseCutGenerator: 'sine',
        baseCutConfig,
        tabGenerator: legacyDisableTabsToTabGenerator(legacy.disableTabs),
        tabConfig: {},
    };
    return config;
}

function resolveFractalConfig(
    data: SerializedStaticState,
): GameState['fractalConfig'] | undefined {
    if (data.fractalConfig) {
        return data.fractalConfig;
    }

    if (data.cutStyle !== 'fractal' || !data.generatorConfig) {
        return undefined;
    }

    const gc = data.generatorConfig;
    if (typeof gc.borderless !== 'boolean') {
        return {};
    }
    return { borderless: gc.borderless };
}

function resolveRotationMode(
    data: SerializedStaticState,
    groups: PieceGroup[],
): 'none' | 'quarter-turn' | 'free' {
    if (
        data.rotationMode === 'quarter-turn' ||
        data.rotationMode === 'none' ||
        data.rotationMode === 'free'
    ) {
        return data.rotationMode;
    }

    if (groups.some((g) => g.rotation !== 0)) {
        return 'quarter-turn';
    }

    if (data.cutStyle === 'fractal') {
        return 'quarter-turn';
    }

    return 'none';
}

function deriveImageSize(pieces: Piece[]): Size {
    const tempState: GameState = {
        pieces,
        groups: [],
        piecesById: buildPiecesById(pieces),
        groupsById: new Map(),
        pieceToGroup: new Map(),
        imageUrl: null,
        imageSize: { width: 0, height: 0 },
        gridSize: { cols: DEFAULT_COLS, rows: DEFAULT_ROWS },
        completed: false,
    };

    return getImageDimensions(tempState);
}

function readImageUrl(imageUrl: string | undefined): string | null {
    return imageUrl === undefined || isDataUrl(imageUrl)
        ? null
        : imageUrl;
}

function validateImageUrl(imageUrl: unknown, version: number): void {
    if (version >= 13 && imageUrl === undefined) return;
    if (typeof imageUrl !== 'string' || imageUrl.length === 0) {
        throw new Error('Invalid state: imageUrl must be a non-empty string');
    }
}

export function readSelection(data: SerializedGameState | SerializedProgress): number[] {
    if (!Array.isArray(data.selection)) {
        return [];
    }
    return data.selection.filter(
        (id): id is number => typeof id === 'number' && Number.isFinite(id),
    );
}

export function readViewport(data: SerializedProgress): SerializedViewport | undefined {
    const vp = data.viewport as unknown;
    if (typeof vp !== 'object' || vp === null) {
        return undefined;
    }
    const { scale, offset } = vp as { scale?: unknown; offset?: unknown };
    if (typeof scale !== 'number' || !Number.isFinite(scale)) {
        return undefined;
    }
    if (typeof offset !== 'object' || offset === null) {
        return undefined;
    }
    const { x, y } = offset as { x?: unknown; y?: unknown };
    if (typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y)) {
        return undefined;
    }
    return { scale, offset: { x, y } };
}

function serializeGroup(group: PieceGroup): SerializedPieceGroup {
    return {
        id: group.id,
        pieces: Array.from(group.pieces.entries()),
        position: group.position,
        rotation: group.rotation,
    };
}

function deserializeGroup(group: SerializedPieceGroup): PieceGroup {
    return {
        id: group.id,
        pieces: new Map(group.pieces),
        position: group.position,
        rotation: normalizeStoredRotation(group.rotation),
    };
}

function normalizeStoredRotation(value: unknown): number {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value;
    }
    return 0;
}

function validateGroups(groups: SerializedPieceGroup[] | undefined): void {
    if (!Array.isArray(groups) || groups.length === 0) {
        throw new Error('Invalid state: groups must be a non-empty array');
    }
    for (const group of groups) {
        if (typeof group.id !== 'number') {
            throw new Error('Invalid state: group id must be a number');
        }
        if (!Array.isArray(group.pieces) || group.pieces.length === 0) {
            throw new Error(`Invalid state: group ${group.id} must have at least one piece`);
        }
        if (!Number.isFinite(group.position?.x) || !Number.isFinite(group.position?.y)) {
            throw new Error(`Invalid state: group ${group.id} must have a valid position`);
        }
    }
}

function validateSerializedState(data: SerializedGameState): void {
    if (!Array.isArray(data.pieces) || data.pieces.length === 0) {
        throw new Error('Invalid state: pieces must be a non-empty array');
    }

    validateImageUrl(data.imageUrl, data.version);

    if (typeof data.completed !== 'boolean') {
        throw new Error('Invalid state: completed must be a boolean');
    }

    validateGroups(data.groups);
}
