import { describe, expect, it } from 'vitest';
import { edgePathD, fmt } from './path-format.js';
import { GEOMETRY_PRECISION_DECIMALS } from './quantize-geometry.js';
import type { Edge } from './types.js';

function edge(id: number, start: { x: number; y: number }, end: { x: number; y: number }, path: string): Edge {
    return { id, mateEdgeId: -1, matePieceId: -1, path, start, end };
}

describe('fmt', () => {
    it('emits integers without decimals and rounds others to 2 dp', () => {
        expect(fmt(5)).toBe('5');
        expect(fmt(-0)).toBe('0');
        expect(fmt(1.005)).toBe('1.00'); // toFixed rounds 1.005 to '1.00'
        expect(fmt(3.14159)).toBe('3.14');
    });

    /**
     * `GEOMETRY_PRECISION_DECIMALS` is derived from `fmt`'s precision. Pinning
     * it fails loudly if `fmt` is raised to a finer precision, which would
     * otherwise make storage the binding constraint on rendered geometry.
     */
    it('renders at the precision GEOMETRY_PRECISION_DECIMALS is anchored to', () => {
        const [, fraction] = fmt(1 / 3).split('.');

        expect(
            fraction,
            "fmt's precision changed: GEOMETRY_PRECISION_DECIMALS " +
            '(model/quantize-geometry.ts) is derived from it and has to move with ' +
            'it, or stored geometry becomes the binding constraint on rendered geometry',
        ).toHaveLength(GEOMETRY_PRECISION_DECIMALS);
    });
});

describe('edgePathD', () => {
    it('starts the edge path at its start point, formatted with fmt', () => {
        const e = edge(0, { x: 1.23456, y: 7 }, { x: 10, y: 0 }, 'L 10 0');
        expect(edgePathD(e)).toBe('M 1.23 7 L 10 0');
    });
});
