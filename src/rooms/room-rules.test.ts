import { describe, expect, it } from 'vitest';
import { indexMates } from './mate-graph.js';
import type { CommitMessage } from './protocol.js';
import { applyCommit, applyGrab, applyMove } from './room-rules.js';
import { parseTable, tableToWire } from './room-table.js';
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

function commit(over: Partial<CommitMessage>): CommitMessage {
    return { t: 'commit', n: 1, groups: [], merges: [], raised: [], ...over };
}

describe('applyCommit', () => {
    it('moves free groups and groups the sender holds', () => {
        const { table, mates } = singles();

        expect(applyCommit(table, mates, new Map([[1, 0]]), 0, commit({ groups: [[1, 5, 6, 90], [2, 7, 8, 0]] })))
            .toEqual({ groups: [[1, 5, 6, 90], [2, 7, 8, 0]], merges: [], raised: [], skipped: [] });
        expect(table.groups.get(1)).toEqual({ id: 1, x: 5, y: 6, rotation: 90, pieces: [1] });
        expect(table.groups.get(2)?.y).toBe(8);
    });

    it('skips a group someone else holds and reports where it is', () => {
        const { table, mates } = singles();

        expect(applyCommit(table, mates, new Map([[2, 1]]), 0, commit({ groups: [[2, 7, 8, 0], [3, 1, 1, 0]] })))
            .toEqual({ groups: [[3, 1, 1, 0]], merges: [], raised: [], skipped: [[2, 20, 0, 0]] });
        expect(table.groups.get(2)?.x).toBe(20);
    });

    it('merges a group into its neighbor, which keeps its place', () => {
        const { table, mates } = singles();

        expect(applyCommit(table, mates, new Map([[1, 0]]), 0, commit({ groups: [[1, 5, 6, 0]], merges: [[1, 0]], raised: [0] })))
            .toEqual({ groups: [[1, 5, 6, 0]], merges: [[1, 0]], raised: [0], skipped: [] });
        expect(tableToWire(table)).toEqual({
            groups: [[0, 0, 0, 0, [0, 1]], [2, 20, 0, 0, [2]], [3, 30, 0, 0, [3]], [4, 40, 0, 0, [4]], [5, 50, 0, 0, [5]]],
            order: [2, 3, 4, 5, 0],
        });
    });

    it('lets the survivor of one merge be absorbed by the next', () => {
        const { table, mates } = singles();

        expect(applyCommit(table, mates, FREE, 0, commit({ merges: [[1, 0], [0, 3]] }))).not.toBeNull();
        expect(table.groups.get(3)?.pieces).toEqual([0, 1, 3]);
        expect(table.order).toEqual([2, 3, 4, 5]);
    });

    it('lets a later merge rest on a piece the absorbed group gained earlier in the commit', () => {
        const { table, mates } = singles();

        expect(applyCommit(table, mates, FREE, 0, commit({ merges: [[1, 0], [0, 4]] }))).not.toBeNull();
        expect(table.groups.get(4)?.pieces).toEqual([0, 1, 4]);
    });

    it('lets a later merge rest on a piece the surviving group gained earlier in the commit', () => {
        const { table, mates } = singles();

        expect(applyCommit(table, mates, FREE, 0, commit({ merges: [[1, 0], [4, 0]] }))).not.toBeNull();
        expect(table.groups.get(0)?.pieces).toEqual([0, 1, 4]);
    });

    it('raises only groups that still exist, in the order given', () => {
        const { table, mates } = singles();

        expect(applyCommit(table, mates, FREE, 0, commit({ merges: [[1, 0]], raised: [1, 4, 99, 0] }))?.raised)
            .toEqual([4, 0]);
        expect(table.order).toEqual([2, 3, 5, 4, 0]);
    });

    it('does not raise a group someone else holds', () => {
        const { table, mates } = singles();

        expect(applyCommit(table, mates, new Map([[2, 1]]), 0, commit({ groups: [[3, 1, 1, 0]], raised: [2, 3] }))?.raised)
            .toEqual([3]);
        expect(table.order).toEqual([0, 1, 2, 4, 5, 3]);
    });

    const REFUSED: [string, Partial<CommitMessage>, [number, number][]][] = [
        ['a transform for an unknown group', { groups: [[99, 0, 0, 0]] }, []],
        ['a merge of groups that share no mate pair', { merges: [[0, 2]] }, []],
        ['a merge from an unknown group', { merges: [[99, 0]] }, []],
        ['a merge into an unknown group', { merges: [[0, 99]] }, []],
        ['a merge of a group into itself', { merges: [[1, 1]] }, []],
        ['a merge that absorbs a group someone else holds', { merges: [[1, 0]] }, [[1, 1]]],
        ['a merge into a group someone else holds', { merges: [[1, 0]] }, [[0, 1]]],
        ['a second merge that is invalid', { groups: [[1, 5, 6, 0]], merges: [[1, 0], [0, 5]] }, []],
        ['a merge naming a group absorbed earlier in the commit', { merges: [[1, 0], [1, 2]] }, []],
        ['a merge into a group absorbed earlier in the commit', { merges: [[1, 0], [2, 1]] }, []],
    ];

    it.each(REFUSED)('refuses %s and leaves the table untouched', (_name, over, held) => {
        const { table, mates } = singles();
        const before = structuredClone(tableToWire(table));

        expect(applyCommit(table, mates, new Map(held), 0, commit(over))).toBeNull();
        expect(tableToWire(table)).toEqual(before);
    });
});
