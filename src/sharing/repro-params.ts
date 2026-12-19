import type { GameState, GridSize, Size } from '../model/types.js';
import type { SharePayload, StyleConfigSource } from './share-link.js';
import {
    applyStyleConfigs,
    isCutStyle,
    isRotationMode,
} from './share-link.js';

export interface ReproParams extends StyleConfigSource {
    seed?: number;
    cutStyle?: string;
    imageUrl?: string;
    imageSize?: Size;
    gridSize?: GridSize;
    rotationMode?: string;
}

export function buildReproParams(state: GameState): ReproParams {
    const params: ReproParams = {};
    if (state.seed !== undefined) params.seed = state.seed;
    if (state.cutStyle) params.cutStyle = state.cutStyle;
    if (state.imageUrl) params.imageUrl = state.imageUrl;
    if (state.imageSize) params.imageSize = state.imageSize;
    if (state.gridSize) params.gridSize = state.gridSize;
    if (state.rotationMode) params.rotationMode = state.rotationMode;
    if (state.composableConfig) params.composableConfig = state.composableConfig;
    if (state.fractalConfig) params.fractalConfig = state.fractalConfig;
    if (state.wavyConfig) params.wavyConfig = state.wavyConfig;
    if (state.trianglesConfig) params.trianglesConfig = state.trianglesConfig;
    if (state.classicConfig) params.classicConfig = state.classicConfig;
    return params;
}

export function reproParamsToPayload(params: ReproParams): SharePayload {
    function required<T>(value: T | undefined, name: string): T {
        if (value == null) {
            throw new Error(`Repro params missing required field: ${name}`);
        }
        return value;
    }

    const cutStyle = required(params.cutStyle, 'cutStyle');
    if (!isCutStyle(cutStyle)) {
        throw new Error(`Repro params has an unknown cutStyle: ${cutStyle}`);
    }
    const rotationMode = params.rotationMode ?? 'none';
    if (!isRotationMode(rotationMode)) {
        throw new Error(`Repro params has an unknown rotationMode: ${rotationMode}`);
    }
    const imageSize = required(params.imageSize, 'imageSize');
    const gridSize = required(params.gridSize, 'gridSize');
    const payload: SharePayload = {
        v: 1,
        i: params.imageUrl ?? 'blank',
        is: [imageSize.width, imageSize.height],
        g: [gridSize.cols, gridSize.rows],
        c: cutStyle,
        s: required(params.seed, 'seed'),
        r: rotationMode,
    };
    applyStyleConfigs(payload, params);
    return payload;
}
