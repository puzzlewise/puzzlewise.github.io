import { clampGridDim } from './grid-dim.js';

export interface RipplesCutConfig {
    cols: number;
    rows: number;
    centers: number;
    /** Distance between centers in band widths. Odd, so the midpoint falls inside a band and not on a ring. */
    spacing: number;
    /** Piece length along a ring divided by the band width. */
    proportion: number;
    /** Area of a piece spanning a dividing line, in normal pieces. */
    seam: number;
}

export const RIPPLES_DEFAULTS = { centers: 2, spacing: 9, proportion: 1.875, seam: 1 } as const;

export const RIPPLES_LIMITS = {
    centers: { min: 1, max: 3 },
    spacing: { min: 3, max: 15 },
    proportion: { min: 1, max: 3 },
    seam: { min: 0.5, max: 2.5 },
} as const;

export function resolveRipplesConfig(config: unknown): RipplesCutConfig {
    const raw = (typeof config === 'object' && config !== null ? config : {}) as Record<string, unknown>;
    const gridDim = (value: unknown) => (typeof value === 'number' ? clampGridDim(value) : 1);
    return {
        cols: gridDim(raw.cols),
        rows: gridDim(raw.rows),
        centers: Math.round(clampTo('centers', raw.centers)),
        spacing: coerceRipplesSpacing(raw.spacing),
        proportion: clampTo('proportion', raw.proportion),
        seam: clampTo('seam', raw.seam),
    };
}

export function coerceRipplesSpacing(value: unknown): number {
    if (!isFiniteNumber(value)) return RIPPLES_DEFAULTS.spacing;
    const { min, max } = RIPPLES_LIMITS.spacing;
    const nearestOdd = 2 * Math.floor(value / 2) + 1;
    return Math.max(min, Math.min(max, nearestOdd));
}

function clampTo(key: 'centers' | 'proportion' | 'seam', value: unknown): number {
    if (!isFiniteNumber(value)) return RIPPLES_DEFAULTS[key];
    const { min, max } = RIPPLES_LIMITS[key];
    return Math.max(min, Math.min(max, value));
}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value);
}
