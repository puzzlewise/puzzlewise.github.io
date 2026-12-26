import { describe, it, expect } from 'vitest';
import { makeMatedPairState } from '../test-helpers/fixtures.js';
import { applyTableEdit, readGroupTransforms, type TableEdit } from './table-edit.js';

describe('readGroupTransforms', () => {
    it('reads position and rotation in the order asked, skipping missing groups', () => {
        const state = makeMatedPairState(90);
        expect(readGroupTransforms(state, [11, 99, 10])).toEqual([
            { id: 11, x: state.groupsById.get(11)!.position.x, y: state.groupsById.get(11)!.position.y, rotation: 90 },
            { id: 10, x: 40, y: 60, rotation: 90 },
        ]);
    });
});

describe('applyTableEdit', () => {
    it('applies a move', () => {
        const state = makeMatedPairState(0);
        const ok = applyTableEdit(state, { kind: 'move', groups: [{ id: 11, x: 7, y: 8, rotation: 45 }] });
        expect(ok).toBe(true);
        expect(readGroupTransforms(state, [11])).toEqual([{ id: 11, x: 7, y: 8, rotation: 45 }]);
    });

    it('applies a commit: transforms first, then merges in order', () => {
        const state = makeMatedPairState(0);
        const ok = applyTableEdit(state, {
            kind: 'commit',
            groups: [{ id: 10, x: 1, y: 2, rotation: 0 }],
            merges: [{ from: 11, into: 10 }],
            raised: [],
            released: [11],
        });
        expect(ok).toBe(true);
        expect(state.groups.map((g) => g.id)).toEqual([10]);
        expect(readGroupTransforms(state, [10])).toEqual([{ id: 10, x: 1, y: 2, rotation: 0 }]);
    });

    it('moves a group before a merge in the same commit absorbs it', () => {
        const state = makeMatedPairState(0);
        const ok = applyTableEdit(state, {
            kind: 'commit',
            groups: [{ id: 11, x: 500, y: 500, rotation: 0 }],
            merges: [{ from: 11, into: 10 }],
            raised: [],
            released: [11],
        });
        expect(ok).toBe(true);
        expect(state.groups.map((g) => g.id)).toEqual([10]);
    });

    it('treats a hold as nothing to apply', () => {
        const state = makeMatedPairState(0);
        expect(applyTableEdit(state, { kind: 'hold', groupIds: [11], raised: [11] })).toBe(true);
    });

    it.each<[string, TableEdit]>([
        ['a move of a missing group', { kind: 'move', groups: [{ id: 99, x: 0, y: 0, rotation: 0 }] }],
        ['a merge of a missing group', { kind: 'commit', groups: [], merges: [{ from: 99, into: 10 }], raised: [], released: [] }],
        ['a merge into itself', { kind: 'commit', groups: [], merges: [{ from: 10, into: 10 }], raised: [], released: [] }],
    ])('returns false for %s and does not throw', (_label, edit) => {
        const state = makeMatedPairState(0);
        expect(applyTableEdit(state, edit)).toBe(false);
    });
});
