import type { Size } from '../model/types.js';
import { createSeededRandom } from './seeded-random.js';
import { generateTopologyPuzzle } from './topology/generator.js';
import type { TopologyPuzzle } from './topology/generator.js';
import type { TabDebugSession } from './topology/tab-debug.js';

export interface ComposableConfig {
    baseCutGenerator?: string;
    baseCutConfig?: Record<string, unknown>;
    tabGenerator?: string;
    tabConfig?: Record<string, unknown>;
    minPieceArea?: number;
    borderless?: boolean;
    tabDebug?: TabDebugSession;
}

export const DEFAULT_MIN_PIECE_AREA = 4;

export function generateComposablePuzzle(
    cols: number,
    rows: number,
    imageSize: Size,
    seed: number,
    config?: ComposableConfig,
): TopologyPuzzle {
    const random = createSeededRandom(seed);
    return generateTopologyPuzzle(cols, rows, imageSize, random, {
        baseCutGeneratorId: config?.baseCutGenerator ?? 'sine',
        baseCutConfig: config?.baseCutConfig,
        tabGeneratorId: config?.tabGenerator ?? 'classic',
        tabConfig: config?.tabConfig,
        minPieceArea: config?.minPieceArea ?? DEFAULT_MIN_PIECE_AREA,
        tabDebug: config?.tabDebug,
        borderless: config?.borderless,
    });
}
