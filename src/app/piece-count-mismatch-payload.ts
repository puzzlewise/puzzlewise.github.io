import type { GameState } from '../model/types.js';
import type { PieceCountMismatchData } from '../analytics/index.js';
import type { PieceCountMismatch } from '../puzzle/topology/generator.js';
import { buildReproParams, isCutStyle, type ReproParams } from '../sharing/index.js';
import type { CutStyle } from '../game/cut-styles.js';

function toUmamiPrecision(value: number): number {
    return Math.round(value * 10000) / 10000;
}

const UMAMI_STRING_LIMIT = 500;

const STYLE_CONFIG_READERS: Record<CutStyle, (r: ReproParams) => object | undefined> = {
    classic: (r) => r.classicConfig,
    wavy: (r) => r.wavyConfig,
    triangles: (r) => r.trianglesConfig,
    fractal: (r) => r.fractalConfig,
    composable: (r) => r.composableConfig,
};

Object.setPrototypeOf(STYLE_CONFIG_READERS, null);

function styleConfigOf(repro: ReproParams, cutStyle: string): object | undefined {
    if (!isCutStyle(cutStyle)) return undefined;
    return STYLE_CONFIG_READERS[cutStyle]?.(repro);
}

export function buildPieceCountMismatchData(
    state: GameState,
    mismatch: PieceCountMismatch,
    source: PieceCountMismatchData['source'],
): PieceCountMismatchData {
    const repro = buildReproParams(state);
    const cutStyle = repro.cutStyle ?? 'classic';
    const styleConfig = styleConfigOf(repro, cutStyle);

    const data: PieceCountMismatchData = {
        cutStyle,
        baseCut: mismatch.baseCutId,
        expected: mismatch.expected,
        actual: mismatch.actual,
        seed: repro.seed === undefined ? -1 : repro.seed >>> 0,
        cols: repro.gridSize?.cols ?? -1,
        rows: repro.gridSize?.rows ?? -1,
        imageWidth: toUmamiPrecision(repro.imageSize?.width ?? -1),
        imageHeight: toUmamiPrecision(repro.imageSize?.height ?? -1),
        rotationMode: repro.rotationMode ?? 'none',
        source,
    };

    if (styleConfig !== undefined) {
        const serialized = tryStringify(styleConfig);
        if (serialized !== undefined && serialized.length <= UMAMI_STRING_LIMIT) {
            data.styleConfig = serialized;
        } else {
            data.styleConfigOmitted = true;
        }
    }

    return data;
}

function tryStringify(value: object): string | undefined {
    try {
        return JSON.stringify(value);
    } catch {
        return undefined;
    }
}
