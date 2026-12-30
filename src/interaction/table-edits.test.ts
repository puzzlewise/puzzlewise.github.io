import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach } from 'vitest';
import type { GameState } from '../model/types.js';
import { moveGroup } from '../model/helpers.js';
import type { TableEdit } from '../game/table-edit.js';
import { createFakeRenderer, type FakeRenderer } from '../test-helpers/fake-renderer.js';
import { makeMatedPairState } from '../test-helpers/fixtures.js';
import { listRepoFiles } from '../test-helpers/repo-files.js';
import { createTableEdits, type TableEdits } from './table-edits.js';

describe('createTableEdits', () => {
    let state: GameState | undefined;
    let renderer: FakeRenderer;
    let edits: TableEdits;
    let seen: TableEdit[];

    beforeEach(() => {
        state = makeMatedPairState(0, { x: 300, y: 0 });
        renderer = createFakeRenderer();
        edits = createTableEdits({ getState: () => state, renderer });
        seen = [];
        edits.setListener((edit) => seen.push(edit));
    });

    it('hold raises from the last id to the first and reports that order', () => {
        edits.hold([11, 10], { raise: true });
        expect(renderer.bringGroupToFront.mock.calls).toEqual([[10], [11]]);
        expect(seen).toEqual([{ kind: 'hold', groupIds: [11, 10], raised: [10, 11] }]);
    });

    it('hold without raise leaves the order alone', () => {
        edits.hold([11], { raise: false });
        expect(renderer.bringGroupToFront).not.toHaveBeenCalled();
        expect(seen).toEqual([{ kind: 'hold', groupIds: [11], raised: [] }]);
    });

    it('move reports the transforms after the change', () => {
        const group = state!.groupsById.get(11)!;
        edits.move([11], () => moveGroup(group, { x: 5, y: -5 }));
        expect(seen).toEqual([{
            kind: 'move',
            groups: [{ id: 11, x: group.position.x, y: group.position.y, rotation: 0 }],
        }]);
    });

    it('commit reports surviving transforms, merges, raises and releases', () => {
        edits.commit([11, 10], () => {
            edits.raise(10);
            return [{ from: 11, into: 10 }];
        });
        expect(seen).toEqual([{
            kind: 'commit',
            groups: [
                { id: 11, x: state!.groupsById.get(11)!.position.x, y: 60, rotation: 0 },
                { id: 10, x: 40, y: 60, rotation: 0 },
            ],
            merges: [{ from: 11, into: 10 }],
            raised: [10],
            released: [11, 10],
        }]);
    });

    it('commit with no change is a plain release', () => {
        edits.commit([11]);
        expect(seen).toHaveLength(1);
        expect(seen[0]).toMatchObject({ kind: 'commit', merges: [], raised: [], released: [11] });
    });

    it('commit leaves out a group that was merged away before it', () => {
        edits.commit([11, 99]);
        expect(seen[0]).toMatchObject({ kind: 'commit', groups: [{ id: 11 }], released: [11] });
    });

    it('a raise outside a commit is its own commit', () => {
        edits.raise(10);
        expect(renderer.bringGroupToFront).toHaveBeenCalledWith(10);
        expect(seen).toEqual([{ kind: 'commit', groups: [], merges: [], raised: [10], released: [] }]);
    });

    it('a throwing change emits nothing and stops collecting raises', () => {
        expect(() => edits.commit([11], () => { edits.raise(10); throw new Error('boom'); })).toThrow('boom');
        edits.raise(11);
        expect(seen).toEqual([{ kind: 'commit', groups: [], merges: [], raised: [11], released: [] }]);
    });

    it('applyRemote changes the table and the order without telling the listener', () => {
        const ok = edits.applyRemote({
            kind: 'commit', groups: [], merges: [{ from: 11, into: 10 }], raised: [10], released: [],
        });
        expect(ok).toBe(true);
        expect(state!.groups.map((g) => g.id)).toEqual([10]);
        expect(renderer.bringGroupToFront).toHaveBeenCalledWith(10);
        expect(seen).toEqual([]);
    });

    it('does nothing without a game', () => {
        state = undefined;
        edits.hold([11], { raise: true });
        edits.commit([11]);
        expect(edits.applyRemote({ kind: 'move', groups: [] })).toBe(false);
        expect(seen).toEqual([]);
        expect(renderer.bringGroupToFront).not.toHaveBeenCalled();
    });

    it('applies changes with no listener set', () => {
        edits.setListener(null);
        const group = state!.groupsById.get(11)!;
        const before = group.position.x;
        edits.move([11], () => moveGroup(group, { x: 5, y: 0 }));
        expect(group.position.x).toBe(before + 5);
    });
});

describe('table-edits tripwire', () => {
    it('is the only caller of the renderer\'s bringGroupToFront and setGroupOrder outside the renderer, except for the order a room dictates', () => {
        const offenders = listRepoFiles('src')
            .filter((path) => path.endsWith('.ts') && !path.endsWith('.test.ts'))
            .filter((path) => !path.startsWith('src/renderer/') && !path.startsWith('src/test-helpers/'))
            .filter((path) => path !== 'src/interaction/table-edits.ts')
            .flatMap((path) => [...readFileSync(path, 'utf8').matchAll(/\.(bringGroupToFront|setGroupOrder)\(/g)]
                .map(([, method]) => `${path} ${method}`));
        expect(new Set(offenders)).toEqual(new Set(['src/room-client/open-room.ts setGroupOrder']));
    });

    it('lets only known files import a function that moves, turns or regroups pieces', () => {
        const changers = [
            'moveGroup', 'rotateGroup', 'mergeGroups', 'processDrop', 'removeGroup',
            'replaceGroups', 'applyGatheredPositions', 'absorbGroup', 'applyTableEdit',
        ];
        const importsOne = new RegExp(`import\\s*\\{[^}]*\\b(?:${changers.join('|')})\\b[^}]*\\}\\s*from`);
        const importers = listRepoFiles('src')
            .filter((path) => path.endsWith('.ts') && !path.endsWith('.test.ts'))
            .filter((path) => !path.startsWith('src/test-helpers/'))
            .filter((path) => importsOne.test(readFileSync(path, 'utf8')));
        expect(
            new Set(importers),
            'a new importer must make its changes inside a TableEdits hold, move or commit before it is listed here',
        ).toEqual(new Set([
            'src/app/dev-hooks.ts',
            'src/app/game-session.ts',
            'src/app/rotation-ui.ts',
            'src/app/viewport-fit.ts',
            'src/game/absorb-group.ts',
            'src/game/group-merging.ts',
            'src/game/reconstruct-groups.ts',
            'src/game/table-edit.ts',
            'src/interaction/setup-interaction.ts',
            'src/interaction/snap-proximity-position-controller.ts',
            'src/interaction/snap-proximity-rotation-controller.ts',
            'src/interaction/table-edits.ts',
            'src/room-client/room-game.ts',
        ]));
    });
});
