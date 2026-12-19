import type { Curve } from './curve.js';
import { createTracedTabTemplate } from '../composable/tab-shapes-traced.js';
import { getTracedTemplates } from '../composable/traces/index.js';
import { normalizeTraceSetVersion } from '../composable/traces/trace-set-version.js';
import type { TabTemplate } from '../composable/tab-shapes.js';
import { scaleBezierPath } from '../composable/bezier-path.js';
import type { BezierPath } from '../composable/bezier-path.js';
import type { TabGenerator } from './plugin-types.js';
import {
    computeTabPlacement,
    spliceSmoothedFromPath,
    DEFAULT_TAB_PLACEMENT,
} from './tab-generator-helpers.js';

const SHRINK = 0.8;
const CENTER_PULL = 0.5;

const DEEP_SCALES = [1, SHRINK, SHRINK * SHRINK, SHRINK * SHRINK * SHRINK] as const;

type Rung = readonly [number, boolean, BezierPath];

function readDeepResolve(config: unknown): boolean {
    return (config as { deepResolve?: unknown } | null | undefined)?.deepResolve === true;
}

function defaultRungs(
    basePath: BezierPath,
    tCenter: number,
    tPulled: number,
    isTab: boolean,
): readonly Rung[] {
    const shrunk = scaleBezierPath(basePath, SHRINK, SHRINK);
    return [
        [tCenter, isTab, basePath],
        [tCenter, !isTab, basePath],
        [tCenter, isTab, shrunk],
        [tPulled, isTab, shrunk],
    ];
}

function deepRungs(
    basePath: BezierPath,
    tCenter: number,
    tPulled: number,
    isTab: boolean,
): readonly Rung[] {
    const s1 = scaleBezierPath(basePath, DEEP_SCALES[1], DEEP_SCALES[1]);
    const s2 = scaleBezierPath(basePath, DEEP_SCALES[2], DEEP_SCALES[2]);
    const s3 = scaleBezierPath(basePath, DEEP_SCALES[3], DEEP_SCALES[3]);
    return [
        [tCenter, isTab, basePath], [tCenter, !isTab, basePath],
        [tCenter, isTab, s1],       [tCenter, !isTab, s1],
        [tCenter, isTab, s2],       [tCenter, !isTab, s2],
        [tCenter, isTab, s3],       [tCenter, !isTab, s3],
        [tPulled, isTab, s3],       [tPulled, !isTab, s3],
    ];
}

const templatesByVersion = new Map<number, TabTemplate>();
function templateForVersion(version: number): TabTemplate {
    let t = templatesByVersion.get(version);
    if (!t) {
        t = createTracedTabTemplate(getTracedTemplates(version));
        templatesByVersion.set(version, t);
    }
    return t;
}

function readTraceSetVersion(config: unknown): number {
    const v = (config as { traceSetVersion?: unknown } | null | undefined)?.traceSetVersion;
    return normalizeTraceSetVersion(v) ?? 1;
}

function* tracedTabVariants(
    edge: Curve,
    random: () => number,
    version: number,
    deep: boolean,
): Generator<Curve | null> {
    const placement = computeTabPlacement(edge, DEFAULT_TAB_PLACEMENT, random);
    if (!placement) return;
    const basePath = templateForVersion(version).generate(random);

    const { tCenter, isTab } = placement;
    const tPulled = tCenter + (0.5 - tCenter) * CENTER_PULL;

    const rungs = deep
        ? deepRungs(basePath, tCenter, tPulled, isTab)
        : defaultRungs(basePath, tCenter, tPulled, isTab);

    for (const [tc, tab, path] of rungs) {
        yield spliceSmoothedFromPath(edge, tc, tab, path);
    }
}

export const tracedTabGenerator: TabGenerator = {
    id: 'traced',

    generate(edge: Curve, random: () => number, config: unknown): Curve | null {
        const version = readTraceSetVersion(config);
        const deep = readDeepResolve(config);
        for (const variant of tracedTabVariants(edge, random, version, deep)) {
            if (variant) return variant;
        }
        return null;
    },

    generateVariants(edge: Curve, random: () => number, config: unknown): Iterable<Curve | null> {
        return tracedTabVariants(
            edge,
            random,
            readTraceSetVersion(config),
            readDeepResolve(config),
        );
    },
};
