import { describe, expect, it } from 'vitest';
import { indexMates } from './mate-graph.js';
import { applyGrab, applyMove } from './room-rules.js';
import { parseTable } from './room-table.js';
import { gridMates, singlesTable } from './testing/room-fixtures.js';

function singles() {
    const graph = gridMates(3, 2);
    const mates = indexMates(graph);
    const { groups, order } = singlesTable(graph);
    return { mates, table: parseTable(groups, order, mates)! };
}

const FREE = new Map<number, number>();
const NOBODY = new Set<number>();

describe('applyGrab', () => {
    it('grants free groups and raises the ones asked for, the last one on top', () => {
        const { table } = singles();

        expect(applyGrab(table, FREE, NOBODY, 0, { t: 'grab', n: 1, groups: [1, 4], raised: [4, 1] }))
            .toEqual({ granted: [1, 4], taken: [], skipped: [], raised: [4, 1] });
        expect(table.order).toEqual([0, 2, 3, 5, 4, 1]);
    });

    it('leaves the order alone when no raise is asked for', () => {
        const { table } = singles();

        expect(applyGrab(table, FREE, NOBODY, 0, { t: 'grab', n: 1, groups: [1], raised: [] }))
            .toEqual({ granted: [1], taken: [], skipped: [], raised: [] });
        expect(table.order).toEqual([0, 1, 2, 3, 4, 5]);
    });

    it('grants a group the sender already holds', () => {
        const { table } = singles();

        expect(applyGrab(table, new Map([[1, 0]]), NOBODY, 0, { t: 'grab', n: 1, groups: [1], raised: [] })?.granted)
            .toEqual([1]);
    });

    it('skips a group another live player holds, reports where it is and does not raise it', () => {
        const { table } = singles();

        expect(applyGrab(table, new Map([[4, 1]]), NOBODY, 0, { t: 'grab', n: 1, groups: [1, 4], raised: [4, 1] }))
            .toEqual({ granted: [1], taken: [], skipped: [[4, 40, 0, 0]], raised: [1] });
        expect(table.order).toEqual([0, 2, 3, 4, 5, 1]);
    });

    it('takes a group whose holder is stale and says whom it was taken from', () => {
        const { table } = singles();

        expect(applyGrab(table, new Map([[4, 1]]), new Set([1]), 0, { t: 'grab', n: 1, groups: [4], raised: [] }))
            .toEqual({ granted: [4], taken: [[4, 1]], skipped: [], raised: [] });
    });

    it('refuses a grab naming an unknown group and leaves the order alone', () => {
        const { table } = singles();

        expect(applyGrab(table, FREE, NOBODY, 0, { t: 'grab', n: 1, groups: [1, 99], raised: [1] })).toBeNull();
        expect(table.order).toEqual([0, 1, 2, 3, 4, 5]);
    });
});

describe('applyMove', () => {
    it('moves the groups the sender holds and drops the rest', () => {
        const { table } = singles();
        const holds = new Map([[1, 0], [4, 1]]);

        expect(applyMove(table, holds, 0, { t: 'move', groups: [[1, 55, 66, 90], [4, 1, 1, 1], [99, 0, 0, 0]] }))
            .toEqual([[1, 55, 66, 90]]);
        expect(table.groups.get(1)).toEqual({ id: 1, x: 55, y: 66, rotation: 90, pieces: [1] });
        expect(table.groups.get(4)?.x).toBe(40);
    });

    it('accepts nothing from a sender that holds nothing', () => {
        const { table } = singles();

        expect(applyMove(table, FREE, 0, { t: 'move', groups: [[1, 55, 66, 90]] })).toEqual([]);
    });
});
