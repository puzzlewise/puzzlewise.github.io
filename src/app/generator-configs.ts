import type { CutStyle } from '../game/cut-styles.js';
import type { FractalDialogConfig, WavyDialogConfig } from '../ui/index.js';
import { CURRENT_TRACE_SET_VERSION } from '../puzzle/composable/traces/trace-set-version.js';

export interface GeneratorConfigs {
    fractalConfig?: { borderless: boolean };
    wavyConfig?: { borderless: boolean; traceSetVersion: number };
    trianglesConfig?: { traceSetVersion: number };
    classicConfig?: { traceSetVersion: number };
}

export function generatorConfigsForNewGame(opts: {
    cutStyle: CutStyle;
    fractalConfig?: FractalDialogConfig;
    wavyConfig?: WavyDialogConfig;
    forceLegacyClassic: boolean;
}): GeneratorConfigs {
    const configs: GeneratorConfigs = {};

    if (opts.fractalConfig) {
        configs.fractalConfig = { borderless: opts.fractalConfig.borderless };
    }

    if (opts.cutStyle === 'wavy') {
        configs.wavyConfig = {
            borderless: opts.wavyConfig?.borderless ?? false,
            traceSetVersion: CURRENT_TRACE_SET_VERSION,
        };
    }

    if (opts.cutStyle === 'triangles') {
        configs.trianglesConfig = { traceSetVersion: CURRENT_TRACE_SET_VERSION };
    }

    if (opts.cutStyle === 'classic' && !opts.forceLegacyClassic) {
        configs.classicConfig = { traceSetVersion: CURRENT_TRACE_SET_VERSION };
    }

    return configs;
}
