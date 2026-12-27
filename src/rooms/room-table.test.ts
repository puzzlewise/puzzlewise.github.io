import { describe, expect, it } from 'vitest';
import { indexMates } from './mate-graph.js';
import { parseTable, sharesMatePair, tableToWire, transformOf } from './room-table.js';
import { gridMates, singlesTable } from './testing/room-fixtures.js';
import { REAL_PUZZLES, realPuzzle } from './testing/real-puzzles.js';

const MATES = indexMates(gridMates(3, 2));

interface Loose {
    groups: unknown[];
    order: unknown[];
}

function valid(): Loose {
    return {
        groups: [[0, 0, 0, 0, [0, 1]], [2, 0, 0, 0, [2]], [3, 0, 0, 0, [3, 4, 5]]],
        order: [0, 2, 3],
    };
}

describe('parseTable', () => {
    it('accepts one group per piece', () => {
        const singles = singlesTable(gridMates(3, 2));
        const table = parseTable(singles.groups, singles.order, MATES);

        expect(table?.order).toEqual([0, 1, 2, 3, 4, 5]);
        expect(table?.groups.get(4)).toEqual({ id: 4, x: 40, y: 0, rotation: 0, pieces: [4] });
    });

    it('accepts merged groups, sorts their pieces and writes them back by group id', () => {
        const table = parseTable(
            [[9, 1.5, -2, 90, [4, 1, 0]], [2, 0, 0, 0, [5, 2]], [3, 0, 0, 0, [3]]],
            [3, 9, 2],
            MATES,
        );

        expect(table && tableToWire(table)).toEqual({
            groups: [[2, 0, 0, 0, [2, 5]], [3, 0, 0, 0, [3]], [9, 1.5, -2, 90, [0, 1, 4]]],
            order: [3, 9, 2],
        });
        expect(table && transformOf(table.groups.get(9)!)).toEqual([9, 1.5, -2, 90]);
    });

    const REJECTED: [string, (table: Loose) => void][] = [
        ['a piece in two groups', (t) => { t.groups[1] = [2, 0, 0, 0, [2, 1]]; }],
        ['a missing piece', (t) => { t.groups[2] = [3, 0, 0, 0, [3, 4]]; }],
        ['a piece the puzzle does not have', (t) => { t.groups[2] = [3, 0, 0, 0, [3, 4, 5, 6]]; }],
        ['a repeated piece inside a group', (t) => { t.groups[2] = [3, 0, 0, 0, [3, 4, 5, 5]]; }],
        ['an empty group', (t) => { t.groups.push([7, 0, 0, 0, []]); t.order.push(7); }],
        ['a repeated group id', (t) => { t.groups[1] = [0, 0, 0, 0, [2]]; t.order = [0, 0, 3]; }],
        ['a group whose pieces do not touch', (t) => { t.groups = [[0, 0, 0, 0, [0, 2]], [1, 0, 0, 0, [1]], [3, 0, 0, 0, [3, 4, 5]]]; t.order = [0, 1, 3]; }],
        ['a coordinate that is not finite', (t) => { t.groups[1] = [2, Number.POSITIVE_INFINITY, 0, 0, [2]]; }],
        ['a coordinate beyond the bound', (t) => { t.groups[1] = [2, 0, -1_000_001, 0, [2]]; }],
        ['a rotation that is not a number', (t) => { t.groups[1] = [2, 0, 0, '90', [2]]; }],
        ['a group entry of the wrong length', (t) => { t.groups[1] = [2, 0, 0, [2]]; }],
        ['a group id that is not an id', (t) => { t.groups[1] = [-2, 0, 0, 0, [2]]; t.order = [0, -2, 3]; }],
        ['an order that omits a group', (t) => { t.order = [0, 2]; }],
        ['an order that repeats a group', (t) => { t.order = [0, 2, 2, 3]; }],
        ['an order naming an unknown group', (t) => { t.order = [0, 2, 3, 8]; }],
        ['groups that are not an array', (t) => { (t as { groups: unknown }).groups = 'x'; }],
    ];

    it.each(REJECTED)('rejects %s', (_name, spoil) => {
        const table = valid();
        expect(parseTable(table.groups, table.order, MATES)).not.toBeNull();

        spoil(table);

        expect(parseTable(table.groups, table.order, MATES)).toBeNull();
    });

    it.each(REAL_PUZZLES)('accepts the starting groups of $name', async ({ request }) => {
        const { mates, groups, order } = await realPuzzle(request);

        expect(parseTable(groups, order, indexMates(mates))).not.toBeNull();
    });
});

describe('sharesMatePair', () => {
    it('is true only for groups with a pair of mated pieces between them', () => {
        const table = parseTable(valid().groups, valid().order, MATES)!;

        expect(sharesMatePair(table.groups.get(0)!, table.groups.get(2)!, MATES)).toBe(true);
        expect(sharesMatePair(table.groups.get(2)!, table.groups.get(3)!, MATES)).toBe(true);
        expect(sharesMatePair(
            { id: 8, x: 0, y: 0, rotation: 0, pieces: [0] },
            { id: 9, x: 0, y: 0, rotation: 0, pieces: [2] },
            MATES,
        )).toBe(false);
    });
});
