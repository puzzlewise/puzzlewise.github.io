import { createJsonPreference } from '../ui/preference-store.js';
import type { ComposableConfig } from '../puzzle/composable-generator.js';
import { CURRENT_TRACE_SET_VERSION } from '../puzzle/composable/traces/trace-set-version.js';
import { resolveRipplesConfig } from '../puzzle/topology/ripples-config.js';

export const COMPOSABLE_CONFIG_KEY = 'puzzle-composable-config';

export type ComposableTabGenerator = 'classic' | 'traced' | 'none';

export const DEFAULT_TAB_GENERATOR: ComposableTabGenerator = 'classic';

export type ComposableBaseCut = 'sine' | 'triangular' | 'ripples';

export const DEFAULT_BASE_CUT: ComposableBaseCut = 'sine';

export const DEFAULT_JITTER = 0.15;
export const JITTER_MAX = 0.5;
export const SINE_AMPLITUDE_MAX = 0.5;
export const SINE_FREQUENCY_MAX = 10;

export function legacyDisableTabsToTabGenerator(
    rawDisableTabs: unknown,
): ComposableTabGenerator {
    return rawDisableTabs === true ? 'none' : 'classic';
}

export interface ComposableSliderPreference {
    baseCut: ComposableBaseCut;
    horizontalAmplitude: number;
    horizontalFrequency: number;
    verticalAmplitude: number;
    verticalFrequency: number;
    tabGenerator: ComposableTabGenerator;
    borderless: boolean;
    jitter: number;
    smooth: boolean;
    ripplesCenters: number;
    ripplesSpacing: number;
    ripplesProportion: number;
    ripplesSeam: number;
}

function parseComposableConfig(
    raw: unknown,
): ComposableSliderPreference | undefined {
    if (
        typeof raw !== 'object' ||
        raw === null ||
        !('horizontalAmplitude' in raw) ||
        !('horizontalFrequency' in raw) ||
        !('verticalAmplitude' in raw) ||
        !('verticalFrequency' in raw)
    ) {
        return undefined;
    }

    const config = raw as Record<string, unknown>;

    let tabGenerator: ComposableTabGenerator;
    if (config.tabGenerator === 'classic' || config.tabGenerator === 'traced' || config.tabGenerator === 'none') {
        tabGenerator = config.tabGenerator;
    } else if ('disableTabs' in config) {
        tabGenerator = legacyDisableTabsToTabGenerator(config.disableTabs);
    } else {
        tabGenerator = DEFAULT_TAB_GENERATOR;
    }

    const baseCut: ComposableBaseCut =
        config.baseCut === 'triangular' || config.baseCut === 'ripples' ? config.baseCut : DEFAULT_BASE_CUT;
    const jitterRaw = Number(config.jitter);
    const jitter = Number.isFinite(jitterRaw)
        ? Math.min(JITTER_MAX, Math.max(0, jitterRaw))
        : DEFAULT_JITTER;
    const smooth = config.smooth === true;
    const ripples = resolveRipplesConfig({
        centers: config.ripplesCenters,
        spacing: config.ripplesSpacing,
        proportion: config.ripplesProportion,
        seam: config.ripplesSeam,
    });

    return {
        baseCut,
        horizontalAmplitude: Number(config.horizontalAmplitude),
        horizontalFrequency: Number(config.horizontalFrequency),
        verticalAmplitude: Number(config.verticalAmplitude),
        verticalFrequency: Number(config.verticalFrequency),
        tabGenerator,
        borderless: config.borderless === true,
        jitter,
        smooth,
        ripplesCenters: ripples.centers,
        ripplesSpacing: ripples.spacing,
        ripplesProportion: ripples.proportion,
        ripplesSeam: ripples.seam,
    };
}

const store = createJsonPreference<ComposableSliderPreference>({
    key: COMPOSABLE_CONFIG_KEY,
    parse: parseComposableConfig,
});

export const saveComposableConfigPreference = store.save;

export const loadComposableConfigPreference = store.load;

export function composableGeneratorConfigForNewGame(
    slider: ComposableSliderPreference,
): ComposableConfig {
    const tabConfig = slider.tabGenerator === 'traced'
        ? { traceSetVersion: CURRENT_TRACE_SET_VERSION }
        : {};
    if (slider.baseCut === 'triangular') {
        return {
            baseCutGenerator: 'triangular',
            baseCutConfig: { jitter: slider.jitter, smooth: slider.smooth },
            tabGenerator: slider.tabGenerator,
            tabConfig,
            borderless: false,
        };
    }
    if (slider.baseCut === 'ripples') {
        return {
            baseCutGenerator: 'ripples',
            baseCutConfig: {
                centers: slider.ripplesCenters,
                spacing: slider.ripplesSpacing,
                proportion: slider.ripplesProportion,
                seam: slider.ripplesSeam,
            },
            tabGenerator: slider.tabGenerator,
            tabConfig,
            borderless: false,
        };
    }
    return {
        baseCutGenerator: 'sine',
        baseCutConfig: {
            ha: slider.horizontalAmplitude,
            hf: slider.horizontalFrequency,
            va: slider.verticalAmplitude,
            vf: slider.verticalFrequency,
        },
        tabGenerator: slider.tabGenerator,
        tabConfig,
        borderless: slider.borderless,
    };
}
