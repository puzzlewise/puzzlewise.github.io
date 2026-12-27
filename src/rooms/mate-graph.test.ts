import { describe, expect, it } from 'vitest';
import { digestMateGraph, indexMates, mateGraphOf, parseMateGraph } from './mate-graph.js';
import { MAX_PIECES, type MateGraph } from './protocol.js';
import { gridMates } from './testing/room-fixtures.js';
import { REAL_PUZZLES, realPuzzle } from './testing/real-puzzles.js';

describe('mateGraphOf', () => {
    it('lists each piece once in id order, with distinct mates and no border or self reference', () => {
        const pieces = [
            { id: 7, edges: [{ matePieceId: 3 }, { matePieceId: 12 }, { matePieceId: -1 }, { matePieceId: 3 }] },
            { id: 3, edges: [{ matePieceId: 7 }, { matePieceId: 3 }] },
            { id: 12, edges: [{ matePieceId: 7 }] },
        ];

        expect(mateGraphOf(pieces)).toEqual([[3, [7]], [7, [3, 12]], [12, [7]]]);
    });
});

describe('digestMateGraph', () => {
    const RECORDED: [string, MateGraph, string][] = [
        ['a 2 by 2 grid', gridMates(2, 2), '4a5b3380193c7b72'],
        ['a 3 by 2 grid', gridMates(3, 2), '2c9aafd63ada1283'],
        ['a 16 by 12 grid', gridMates(16, 12), '9d1ffb364f3fab07'],
        ['ids with gaps', [[3, [7]], [7, [3, 12]], [12, [7]]], '6bfe731d5cea0b9a'],
    ];

    it.each(RECORDED)('gives the recorded digest for %s', (_name, graph, digest) => {
        expect(digestMateGraph(graph)).toBe(digest);
    });

    it('changes when one mate relation is missing', () => {
        const graph: MateGraph = [[0, [1, 3]], [1, [0, 2]], [2, [1, 5]], [3, [0, 4]], [4, [3, 5]], [5, [2, 4]]];

        expect(digestMateGraph(graph)).toBe('d5b0247998f54552');
    });
});

describe('parseMateGraph', () => {
    it('returns a canonical graph unchanged', () => {
        expect(parseMateGraph(structuredClone(gridMates(3, 2)))).toEqual(gridMates(3, 2));
    });

    const REJECTED: [string, unknown][] = [
        ['a value that is not an array', {}],
        ['an empty graph', []],
        ['an entry of the wrong shape', [[0]]],
        ['piece ids out of order', [[1, []], [0, []]]],
        ['a repeated piece id', [[0, []], [0, []]]],
        ['a negative id', [[-1, []]]],
        ['a fractional id', [[0.5, []]]],
        ['an id above the bound', [[1_000_001, []]]],
        ['a mate that is not a piece', [[0, [5]]]],
        ['a piece mated to itself', [[0, [0]]]],
        ['mates out of order', [[0, [2, 1]], [1, [0]], [2, [0]]]],
        ['a one-way mate', [[0, [1]], [1, []]]],
        ['more pieces than the limit', Array.from({ length: MAX_PIECES + 1 }, (_, id) => [id, []])],
    ];

    it.each(REJECTED)('rejects %s', (_name, value) => {
        expect(parseMateGraph(value)).toBeNull();
    });
});

describe('indexMates', () => {
    it('answers who is mated to whom', () => {
        const index = indexMates(gridMates(3, 2));

        expect([...(index.get(4) ?? [])]).toEqual([1, 3, 5]);
        expect(index.has(6)).toBe(false);
    });
});

describe('real puzzles', () => {
    it.each(REAL_PUZZLES)('$name gives a valid mate graph within the limits', async ({ request }) => {
        const { pieces, mates } = await realPuzzle(request);

        expect(mates).toHaveLength(pieces.length);
        expect(parseMateGraph(structuredClone(mates))).toEqual(mates);
        expect(pieces.length).toBeLessThanOrEqual(MAX_PIECES);
    });

    it('still covers the structures the limits were chosen for', async () => {
        const wavy = await realPuzzle(REAL_PUZZLES[0].request);
        const fractal = await realPuzzle(REAL_PUZZLES[1].request);
        const largest = await realPuzzle(REAL_PUZZLES[2].request);

        expect(Math.max(...wavy.pieces.map((piece) => piece.id))).toBeGreaterThanOrEqual(wavy.pieces.length);
        expect(wavy.groups.length).toBeLessThan(wavy.pieces.length);
        expect(fractal.pieces.some((piece) => piece.edges.some((edge) => edge.matePieceId === piece.id))).toBe(true);
        expect(largest.pieces.length).toBeGreaterThan(192);
    });
});
