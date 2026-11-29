import type { Edge } from './types.js';

/**
 * The 2-decimal cap is app-wide — every rendered path comes through here — and
 * the anchor for `GEOMETRY_PRECISION_DECIMALS` (`model/quantize-geometry.ts`),
 * which rounds stored coordinates to the precision that can reach the screen.
 * Raising it without raising that constant makes storage the binding
 * constraint on rendered geometry; a test pins the coupling.
 */
export function fmt(n: number): string {
    return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

export function edgePathD(edge: Edge): string {
    return `M ${fmt(edge.start.x)} ${fmt(edge.start.y)} ${edge.path}`;
}

/** Tolerance for matching consecutive edges' end→start in piece-local px. */
export const CHAIN_EPSILON = 0.5;
