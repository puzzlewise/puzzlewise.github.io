# Multiplayer Rooms 1: One Path for Table Changes — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Route every change to group position, rotation, membership and stacking order through one module that can report each change and replay one, without changing how the game plays.

**Architecture:** A `TableEdits` object brackets every shared-state change as `hold`, `move` or `commit` and hands a listener a self-contained `TableEdit` describing it. A pure `applyTableEdit` applies such an edit to another `GameState`, rebuilding merged layouts from membership. The renderer exposes its stacking order so it can be read and restored.

**Tech Stack:** TypeScript, Vitest (jsdom where the existing neighbor tests use it), no new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-25-multiplayer-rooms-design.md` — this plan implements its "Prerequisite: one path for shared-state changes" and "Stacking order" paragraphs only. The room server and the client's room mode get their own plans after this lands.

## Global Constraints

- Behavior-preserving. No player-visible change, no new network use, no new storage key.
- No comments in any file under `src/` (`src/comment-ban.test.ts` enforces it).
- American English in identifiers.
- No new dependencies.
- A red geometry digest is a real signal. Never run `vitest -u`.
- New wiring goes in `src/app/bootstrap.ts`, with a test in `src/app/bootstrap.test.ts`.
- Do not edit the spec or this plan to match the code afterwards.
- Run single files with `npm test -- <path>`. The full gate is `npm run lint && npm run build && npm test`.
- After an interrupted test run, check for orphaned vitest workers (repo `CLAUDE.md`).
- Conventional commit messages, one commit per task.

## Deliberately outside the path

These change group state and stay as they are. Do not route them.

- `session.install` and everything before it (generation, a loaded save, a share link, the first `fitView` of a new puzzle): this replaces the table, it does not edit it.
- `zoomToFitCompletedPuzzle` in `src/app/viewport-fit.ts`: turning the finished puzzle upright is presentation.
- `solvePuzzle` in `src/app/dev-hooks.ts`: Debug Solve is hands-off.

## Review Focus

- A drag ended by `pointercancel` or a second pointer must still release: a `commit` with the restored transforms. (Task 6)
- A rotate-handle drag that is canceled must still release, with no merge detection. (Task 7)
- A multi-select drop where the dragged group merges and the other selected groups only move: the `commit` carries the surviving groups' transforms, the merges, and every dropped id as released. (Task 6)
- One drop that merges twice, and a merge between rotated groups, must replay to the same table from the edit alone. (Task 9)
- An edit that names a missing group, or a merge between groups with no mate between them, must return `false` and must not throw. (Tasks 3 and 4)

---

### Task 1: Renderer exposes its stacking order

**Files:**
- Modify: `src/renderer/types.ts`, `src/renderer/webgl/scene.ts`, `src/renderer/webgl/webgl-renderer.ts`, `src/test-helpers/fake-renderer.ts`
- Modify: any test-local `Renderer` literal the build flags (`src/interaction/setup-interaction.test.ts` has one)
- Test: `src/renderer/webgl/scene.test.ts`, `src/renderer/webgl/webgl-renderer.test.ts`

**Interfaces:**
- Produces on `Renderer`: `groupOrder(): readonly number[]` (bottom to top) and `setGroupOrder(order: readonly number[]): void`.
- Produces on `Scene`: `setOrder(order: readonly number[]): void`. `orderedGroupIds()` already exists.

- [ ] **Step 1: Write the failing scene tests**

Add beside the existing `bringToFront` test in `scene.test.ts`, building the scene the way that test does (groups 10 and 11 unless noted):

```ts
test('setOrder puts the listed groups on top in the given order', () => {
    scene.setOrder([11, 10]);
    expect(scene.orderedGroupIds()).toEqual([11, 10]);
});

test('setOrder keeps unlisted groups below, in their current order', () => {
    scene.setOrder([10]);
    expect(scene.orderedGroupIds()).toEqual([11, 10]);
});

test('setOrder ignores ids that are not in the scene and repeated ids', () => {
    scene.setOrder([99, 11, 11, 10]);
    expect(scene.orderedGroupIds()).toEqual([11, 10]);
});

test('setOrder reports an order change on the next sync', () => {
    scene.setOrder([11, 10]);
    expect(scene.sync(state).order).toBe(true);
});
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `npm test -- src/renderer/webgl/scene.test.ts`
Expected: FAIL, `scene.setOrder is not a function`.

- [ ] **Step 3: Implement `Scene.setOrder(order: readonly number[]): void`**

It sets the same three pending flags `bringToFront` sets, and does nothing when the resulting order equals the current one.

- [ ] **Step 4: Add both methods to `Renderer` and the WebGL renderer**

`groupOrder()` returns `[]` when no game is installed. `setGroupOrder` follows `bringGroupToFront`: call the scene, then `markDirty(sceneDirt(game.scene.sync(game.state)))`. Add one test to `webgl-renderer.test.ts`, in the style of its `bringGroupToFront` coverage: after `setGroupOrder([b, a])`, `groupOrder()` equals `[b, a]`.

- [ ] **Step 5: Add the mocks to `createFakeRenderer`**

`groupOrder: vi.fn<Renderer['groupOrder']>(() => [])` and `setGroupOrder: vi.fn()`, with matching `Mock` fields on `FakeRenderer`.

- [ ] **Step 6: Run the build and the renderer tests**

Run: `npm run build && npm test -- src/renderer`
Expected: build clean (fix any test-local `Renderer` literal it flags by adding the two methods), tests PASS.

- [ ] **Step 7: Commit**

```bash
git commit -am "feat(renderer): expose the stacking order for reading and restoring"
```

---

### Task 2: `processDrop` reports which groups merged

**Files:**
- Modify: `src/game/group-merging.ts`
- Create: `src/game/table-edit.ts` (the `GroupMerge` type only, for now)
- Test: `src/game/group-merging.test.ts`

**Interfaces:**
- Produces: `export interface GroupMerge { from: number; into: number }` in `src/game/table-edit.ts`.
- Produces: `MergeResult.merges: GroupMerge[]`, one entry per merge in the order they happened. `from` is the absorbed group, `into` the survivor.

- [ ] **Step 1: Write the failing tests**

In `group-merging.test.ts`, next to an existing single-merge `processDrop` test and an existing cascade test (reuse their fixtures):

```ts
it('reports the merge as absorbed group into surviving group', () => {
    const result = processDrop(movedId, state, TEST_MERGE_TOLERANCE_PX, TEST_MERGE_ROTATION_TOLERANCE_DEG);
    expect(result?.merges).toEqual([{ from: movedId, into: targetId }]);
});

it('reports a cascade in order, the first survivor becoming the next absorbed group', () => {
    const result = processDrop(movedId, state, TEST_MERGE_TOLERANCE_PX, TEST_MERGE_ROTATION_TOLERANCE_DEG);
    expect(result?.merges).toHaveLength(2);
    expect(result?.merges[1].from).toBe(result?.merges[0].into);
    expect(result?.merges.at(-1)?.into).toBe(result?.group.id);
});
```

If the file has no cascade fixture, build one from three mated pieces in a row with the middle one dropped into the gap (Task 9 adds `makeMatedRow`; create it here instead if you need it first).

- [ ] **Step 2: Run and confirm they fail**

Run: `npm test -- src/game/group-merging.test.ts`
Expected: FAIL, `merges` is `undefined`.

- [ ] **Step 3: Implement**

Record `{ from: best.movedGroup.id, into: best.targetGroup.id }` in the cascade loop and return the list on `MergeResult`. Fix any `MergeResult` literal the build flags by adding `merges`.

- [ ] **Step 4: Run and confirm they pass**

Run: `npm run build && npm test -- src/game src/app`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git commit -am "feat(game): report which groups merged on a drop"
```

---

### Task 3: Merge two groups from membership alone

**Files:**
- Create: `src/game/absorb-group.ts`
- Test: `src/game/absorb-group.test.ts`

**Interfaces:**
- Produces: `absorbGroup(state: GameState, fromId: number, intoId: number): boolean`.
  - Returns `false`, changing nothing, when either group is missing, the ids are equal, or no piece of `from` has a mate edge to a piece of `into`.
  - Otherwise moves every piece of `from` into `into` and removes `from`. `into` keeps its position and rotation.

The layout rule: take the first mate link found by walking `from`'s piece ids in ascending order and each piece's edges in array order. With `p` the `from` piece, `q` its mate in `into`, `pEdge`/`qEdge` the two edges, and offsets in each group's own unrotated frame:

```
pInInto = into.pieces.get(q.id) + qEdge.start - pEdge.end
delta   = pInInto - from.pieces.get(p.id)
```

Every piece of `from` gets `its offset + delta`. This is the same formula `computeMergedOffsets` walks with; sharing a helper with it is fine.

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, it, expect } from 'vitest';
import type { GameState, PieceGroup } from '../model/types.js';
import { localToWorld } from '../model/helpers.js';
import { makeGameState, makeMatedPiecePair } from '../test-helpers/fixtures.js';
import {
    TEST_MERGE_TOLERANCE_PX,
    TEST_MERGE_ROTATION_TOLERANCE_DEG,
} from '../test-helpers/merge-tolerances.js';
import { processDrop } from './group-merging.js';
import { absorbGroup } from './absorb-group.js';

function pairState(rotation: number, nudge = { x: 0, y: 0 }): GameState {
    const { piece0, piece1 } = makeMatedPiecePair();
    const into: PieceGroup = {
        id: 10, pieces: new Map([[0, { x: 0, y: 0 }]]), position: { x: 40, y: 60 }, rotation,
    };
    const mated = localToWorld({ x: 100, y: 0 }, into);
    const from: PieceGroup = {
        id: 11,
        pieces: new Map([[1, { x: 0, y: 0 }]]),
        position: { x: mated.x + nudge.x, y: mated.y + nudge.y },
        rotation,
    };
    return makeGameState({ pieces: [piece0, piece1], groups: [into, from], rotationMode: 'free' });
}

describe('absorbGroup', () => {
    it('places the absorbed piece by its mate edge and removes its group', () => {
        const state = pairState(0);
        expect(absorbGroup(state, 11, 10)).toBe(true);
        expect(state.groups.map((g) => g.id)).toEqual([10]);
        expect(state.groupsById.get(10)?.pieces.get(1)).toEqual({ x: 100, y: 0 });
        expect(state.pieceToGroup.get(1)?.id).toBe(10);
    });

    it('leaves the surviving group where it was', () => {
        const state = pairState(90, { x: 500, y: -300 });
        absorbGroup(state, 11, 10);
        const into = state.groupsById.get(10);
        expect(into?.position).toEqual({ x: 40, y: 60 });
        expect(into?.rotation).toBe(90);
    });

    it.each([0, 90, 37])('matches the layout a real drop produces at %i degrees', (rotation) => {
        const dropped = pairState(rotation, { x: 3, y: 2 });
        const result = processDrop(11, dropped, TEST_MERGE_TOLERANCE_PX, TEST_MERGE_ROTATION_TOLERANCE_DEG);
        expect(result?.merges).toEqual([{ from: 11, into: 10 }]);

        const absorbed = pairState(rotation, { x: 3, y: 2 });
        absorbGroup(absorbed, 11, 10);

        const a = dropped.groupsById.get(10)?.pieces.get(1);
        const b = absorbed.groupsById.get(10)?.pieces.get(1);
        expect(b?.x).toBeCloseTo(a?.x ?? NaN, 6);
        expect(b?.y).toBeCloseTo(a?.y ?? NaN, 6);
    });

    it.each([
        ['a missing absorbed group', 99, 10],
        ['a missing surviving group', 11, 99],
        ['a group absorbed into itself', 10, 10],
    ])('refuses %s without changing the table', (_label, fromId, intoId) => {
        const state = pairState(0);
        expect(absorbGroup(state, fromId, intoId)).toBe(false);
        expect(state.groups.map((g) => g.id)).toEqual([10, 11]);
    });

    it('refuses groups with no mate between them', () => {
        const state = pairState(0);
        for (const piece of state.pieces) {
            for (const edge of piece.edges) { edge.matePieceId = -1; edge.mateEdgeId = -1; }
        }
        expect(absorbGroup(state, 11, 10)).toBe(false);
        expect(state.groups).toHaveLength(2);
    });
});
```

- [ ] **Step 2: Run and confirm they fail**

Run: `npm test -- src/game/absorb-group.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `absorbGroup`**

After writing the offsets, point each moved piece at `into` in `state.pieceToGroup`, then `removeGroup(state, fromId)`, the same order `processDrop` uses.

- [ ] **Step 4: Run and confirm they pass**

Run: `npm test -- src/game/absorb-group.test.ts`
Expected: PASS. If the "matches a real drop" case fails by more than rounding, stop and report it: the design assumes a merged layout follows from membership.

- [ ] **Step 5: Commit**

```bash
git add src/game/absorb-group.ts src/game/absorb-group.test.ts
git commit -m "feat(game): merge two groups from their mate edges alone"
```

---

### Task 4: The `TableEdit` type and applying one

**Files:**
- Modify: `src/game/table-edit.ts`
- Test: `src/game/table-edit.test.ts`

**Interfaces:**
- Consumes: `absorbGroup` (Task 3), `GroupMerge` (Task 2).
- Produces:

```ts
export interface GroupTransform { id: number; x: number; y: number; rotation: number }

export type TableEdit =
    | { kind: 'hold'; groupIds: readonly number[]; raised: readonly number[] }
    | { kind: 'move'; groups: readonly GroupTransform[] }
    | {
        kind: 'commit';
        groups: readonly GroupTransform[];
        merges: readonly GroupMerge[];
        raised: readonly number[];
        released: readonly number[];
    };

export function readGroupTransforms(state: GameState, groupIds: readonly number[]): GroupTransform[];
export function applyTableEdit(state: GameState, edit: TableEdit): boolean;
```

- `readGroupTransforms` skips ids with no group and keeps the order given.
- `applyTableEdit` sets each listed group's position and rotation, then applies `merges` in order with `absorbGroup`. It returns `false` at the first transform for a missing group or the first merge `absorbGroup` refuses, leaving earlier parts applied. It never throws on such input. A `hold` edit changes nothing and returns `true`. Stacking order is not its concern.

- [ ] **Step 1: Write the failing tests**

Use `pairState` from Task 3 (move it to `src/test-helpers/fixtures.ts` as `makeMatedPairState(rotation, nudge?)` and import it in both test files).

```ts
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
```

- [ ] **Step 2: Run and confirm they fail**

Run: `npm test -- src/game/table-edit.test.ts`
Expected: FAIL, `applyTableEdit` is not exported.

- [ ] **Step 3: Implement both functions**

- [ ] **Step 4: Run and confirm they pass**

Run: `npm test -- src/game/table-edit.test.ts src/game/absorb-group.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/game/table-edit.ts src/game/table-edit.test.ts src/game/absorb-group.test.ts src/test-helpers/fixtures.ts
git commit -m "feat(game): describe a table change as an edit and apply one"
```

---

### Task 5: `createTableEdits`

**Files:**
- Create: `src/app/table-edits.ts`
- Test: `src/app/table-edits.test.ts`

**Interfaces:**
- Consumes: `TableEdit`, `readGroupTransforms`, `applyTableEdit` (Task 4); `Renderer.bringGroupToFront`.
- Produces:

```ts
export interface TableEdits {
    hold(groupIds: readonly number[], options: { raise: boolean }): void;
    move(groupIds: readonly number[], change: () => void): void;
    commit(groupIds: readonly number[], change?: () => readonly GroupMerge[] | void): void;
    raise(groupId: number): void;
    applyRemote(edit: TableEdit): boolean;
    setListener(listener: ((edit: TableEdit) => void) | null): void;
}

export function createTableEdits(deps: {
    getState: () => GameState | undefined;
    renderer: Pick<Renderer, 'bringGroupToFront'>;
}): TableEdits;
```

Rules:

- `hold`: with `raise`, bring the groups to the front from the last id to the first, so the first id ends on top (today's drag-start order). Emit `{ kind: 'hold', groupIds, raised }`, `raised` being the ids in the order they were raised, or `[]`.
- `move`: run `change`, then emit `{ kind: 'move', groups: readGroupTransforms(state, groupIds) }`.
- `commit`: run `change` if given; emit `{ kind: 'commit', groups, merges, raised, released }` where `groups` are the transforms of `groupIds` that still exist afterwards, `merges` is what `change` returned or `[]`, `raised` is every `raise` made during `change` in call order, and `released` is `groupIds`.
- `raise`: `renderer.bringGroupToFront(groupId)`. Inside a `commit` it is collected into that commit. Outside one it emits a `commit` with only `raised: [groupId]`.
- If `change` throws, the error propagates, no edit is emitted, and a later `commit` starts with an empty `raised`.
- `applyRemote`: `applyTableEdit` on the current state, then bring each id in `edit.raised` to the front. It never calls the listener. With no state it returns `false`.
- With no state, `hold`, `move` and `commit` do nothing and emit nothing. With no listener they still apply.

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, it, expect, beforeEach } from 'vitest';
import type { GameState } from '../model/types.js';
import { moveGroup } from '../model/helpers.js';
import type { TableEdit } from '../game/table-edit.js';
import { createFakeRenderer, type FakeRenderer } from '../test-helpers/fake-renderer.js';
import { makeMatedPairState } from '../test-helpers/fixtures.js';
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

    it('a raise outside a commit is its own commit', () => {
        edits.raise(10);
        expect(renderer.bringGroupToFront).toHaveBeenCalledWith(10);
        expect(seen).toEqual([{ kind: 'commit', groups: [], merges: [], raised: [10], released: [] }]);
    });

    it('a throwing change emits nothing and does not leak raises into the next commit', () => {
        expect(() => edits.commit([11], () => { edits.raise(10); throw new Error('boom'); })).toThrow('boom');
        edits.commit([11]);
        expect(seen).toHaveLength(1);
        expect(seen[0]).toMatchObject({ raised: [] });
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
```

Note the merge in the `commit` test is only reported, not performed: `change` returned it without merging, so group 11 still exists and its transform is listed.

- [ ] **Step 2: Run and confirm they fail**

Run: `npm test -- src/app/table-edits.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `createTableEdits`**

- [ ] **Step 4: Run and confirm they pass**

Run: `npm test -- src/app/table-edits.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/app/table-edits.ts src/app/table-edits.test.ts
git commit -m "feat(app): add the single path for table changes"
```

---

### Task 6: Drags and drops go through `TableEdits`

**Files:**
- Modify: `src/interaction/setup-interaction.ts`, `src/app/game-session.ts`, `src/app/merge-result.ts`, `src/app/bootstrap.ts`
- Test: `src/interaction/setup-interaction.test.ts`, `src/app/game-session.test.ts`, `src/app/merge-result.test.ts`, `src/app/bootstrap.test.ts`

**Interfaces:**
- Consumes: `TableEdits` (Task 5), `MergeResult.merges` (Task 2).
- Produces:
  - `InteractionSetupOptions.tableEdits?: TableEdits`. When omitted, `setupInteraction` creates its own from `getState` and `renderer`, so every change still passes through one.
  - `createGameSession` takes a required `tableEdits: TableEdits` and passes it to `setupInteraction`.
  - `applyMergeResult`'s deps gain a required `raiseGroup: (groupId: number) => void`, used where it called `renderer.bringGroupToFront`.
  - `bootstrap` creates one `TableEdits` with `getState: () => session.current()`, before the rotation UI and the session, and in this task hands it to `createGameSession` and to `applyMergeResult` as `raiseGroup: (id) => tableEdits.raise(id)`. Tasks 7 and 8 hand the same object to the rotation UI and the toolbar.

Changes in `setupInteraction` (`ids` is `expandToSelection(groupId)`):

| Site | Becomes |
|---|---|
| Drag-start `bringToFront` | `tableEdits.hold(ids, { raise: true })`, then `renderer.setGroupDragging(id, true)` for each id |
| Drag and auto-pan `moveGroup` | `tableEdits.move(ids, …)` around the existing loop and `snapRotation?.onGroupMoved()` |
| `applyOffsetDragIfSingleGroup` | `tableEdits.move([groupId], …)` around its `moveGroup` |
| Drag `cancel` | after `dragController.cancel()`, `tableEdits.commit(ids)` |

Change in `game-session.ts` `onDrop`: the whole body from `processDrop` on runs inside `tableEdits.commit(droppedGroupIds, …)`. The change returns `result.merges` after `applyMerge`, or `[]` after `reorderGroupsAfterDrop(droppedGroupIds, current, (id) => tableEdits.raise(id))`. `save(current)` still runs only when there was a merge, after the commit.

- [ ] **Step 1: Write the failing tests**

In `setup-interaction.test.ts`, pass a real `createTableEdits` with a recording listener into the existing setup helper, and add:

```ts
it('reports a drag as hold, moves, then nothing until the drop', () => {
    startDragOnPiece(0);
    dragBy(10, 5);
    expect(edits.map((e) => e.kind)).toEqual(['hold', 'move']);
    expect(edits[0]).toMatchObject({ groupIds: [groupIdOfPiece0], raised: [groupIdOfPiece0] });
});

it('moves every selected group in one move edit', () => {
    selectGroups([groupA, groupB]);
    startDragOnPiece(pieceOfA);
    dragBy(10, 0);
    const move = edits.at(-1);
    expect(move?.kind).toBe('move');
    expect(move?.kind === 'move' && move.groups.map((g) => g.id).sort()).toEqual([groupA, groupB].sort());
});

it('releases a canceled drag at its starting transforms', () => {
    const before = readGroupTransforms(state, [groupIdOfPiece0]);
    startDragOnPiece(0);
    dragBy(40, 40);
    cancelDrag();
    const last = edits.at(-1);
    expect(last).toMatchObject({ kind: 'commit', merges: [], released: [groupIdOfPiece0] });
    expect(last?.kind === 'commit' && last.groups).toEqual(before);
});
```

`startDragOnPiece`, `dragBy`, `selectGroups` and `cancelDrag` stand for the pointer sequences the file's existing drag, multi-select and cancel tests already fire; reuse those sequences.

In `game-session.test.ts`, give `createGameSession` a real `createTableEdits({ getState: () => session.current(), renderer })` with a recording listener, and add:

```ts
it('commits a drop with no merge, releasing every dropped group', () => {
    session.install(state);
    lastInteractionOptions().onDrop(8);
    expect(edits).toEqual([expect.objectContaining({ kind: 'commit', merges: [], released: [8] })]);
});

it('commits a merging drop with the merges processDrop reported', () => {
    session.install(matedStateWithGroup11NextToGroup10);
    lastInteractionOptions().onDrop(11);
    expect(edits.at(-1)).toMatchObject({ kind: 'commit', merges: [{ from: 11, into: 10 }], released: [11] });
    expect(applyMerge).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledOnce();
});

it('a multi-select drop lists the surviving selected groups and releases all of them', () => {
    session.install(threeGroupState);
    selectionManager.toolActive = true;
    selectionManager.select(11);
    selectionManager.select(12);
    lastInteractionOptions().onDrop(11);
    const commit = edits.at(-1);
    expect(commit).toMatchObject({ kind: 'commit', merges: [{ from: 11, into: 10 }], released: [11, 12] });
    expect(commit?.kind === 'commit' && commit.groups.map((g) => g.id)).toEqual([12]);
});
```

`matedStateWithGroup11NextToGroup10` is `makeMatedPairState(0, { x: 3, y: 2 })`. `threeGroupState` adds an unmated `makeRectPiece({ id: 2 })` in group 12, far from the others. Because `applyMerge` is a mock here, the merging tests assert what `processDrop` did, which is real.

In `merge-result.test.ts`: the existing reorder assertions move from `renderer.bringGroupToFront` to the new `raiseGroup` mock.

In `bootstrap.test.ts`:

```ts
it('hands one TableEdits to the session', () => {
    const deps = vi.mocked(createGameSession).mock.calls[0][0];
    expect(deps.tableEdits).toBeDefined();
});
```

- [ ] **Step 2: Run and confirm they fail**

Run: `npm test -- src/interaction/setup-interaction.test.ts src/app/game-session.test.ts src/app/merge-result.test.ts src/app/bootstrap.test.ts`
Expected: FAIL on the new tests.

- [ ] **Step 3: Implement the four changes above and the bootstrap wiring**

- [ ] **Step 4: Run the touched suites**

Run: `npm run build && npm test -- src/interaction src/app`
Expected: PASS, including every pre-existing test in those files. A pre-existing test that fails means behavior changed; fix the code, not the test, unless the test asserted the interleaving of `bringGroupToFront` and `setGroupDragging` calls.

- [ ] **Step 5: Commit**

```bash
git commit -am "refactor(app): route drags and drops through the table-change path"
```

---

### Task 7: Rotation goes through `TableEdits`

**Files:**
- Modify: `src/app/rotation-ui.ts`, `src/app/bootstrap.ts`
- Test: `src/app/rotation-ui.test.ts`, `src/app/bootstrap.test.ts`

**Interfaces:**
- Consumes: `TableEdits` (Task 5).
- Produces: `createRotationUi` takes a required `tableEdits: TableEdits`.

| Site | Becomes |
|---|---|
| Rotate button `onRotate` | `tableEdits.commit([groupId], …)` around `rotateGroup`; render and save follow as today |
| Handle `onRotateStart` | once it has a pivot to return, `tableEdits.hold([groupId], { raise: false })` |
| Handle `onRotate` | `tableEdits.move([groupId], …)` around `rotateGroup` and `snapPosition.onGroupRotated()` |
| Handle `onCommit` | `tableEdits.commit([groupId], …)` around `processDrop` and `applyMerge`, returning `result.merges` when there was a merge; `save` follows as today |
| Handle `onRotateEnd` | if this rotation was held and `onCommit` did not run, `tableEdits.commit([groupId])` |

`onRotateEnd` runs after `onCommit` on a normal release and alone on a cancel (`finalizeDrag` in `src/ui/rotate-handle.ts`), so track whether the current hold has been committed.

- [ ] **Step 1: Write the failing tests**

In `rotation-ui.test.ts`, pass a real `createTableEdits` with a recording listener to the file's `createRotationUi` helper, and drive the handle and buttons the way the existing tests do. The focused group starts at rotation 0:

```ts
it('reports a rotate-button press as one commit of the rotated group', () => {
    pressRotateButton('cw');
    expect(edits).toEqual([
        expect.objectContaining({ kind: 'commit', merges: [], released: [focusedGroupId] }),
    ]);
    expect(edits[0].kind === 'commit' && edits[0].groups[0].rotation).toBe(90);
});

it('reports a handle rotation as hold without raise, moves, then one commit', () => {
    startHandleDrag();
    moveHandle();
    releaseHandle();
    expect(edits.map((e) => e.kind)).toEqual(['hold', 'move', 'commit']);
    expect(edits[0]).toMatchObject({ groupIds: [focusedGroupId], raised: [] });
});

it('releases a canceled handle rotation without looking for merges', () => {
    startHandleDrag();
    moveHandle();
    cancelHandle();
    expect(edits.map((e) => e.kind)).toEqual(['hold', 'move', 'commit']);
    expect(edits.at(-1)).toMatchObject({ merges: [], released: [focusedGroupId] });
    expect(applyMerge).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
});
```

In `bootstrap.test.ts`:

```ts
it('hands the rotation UI the same TableEdits as the session', () => {
    const sessionDeps = vi.mocked(createGameSession).mock.calls[0][0];
    const rotationDeps = vi.mocked(createRotationUi).mock.calls[0][0];
    expect(rotationDeps.tableEdits).toBe(sessionDeps.tableEdits);
});
```

- [ ] **Step 2: Run and confirm they fail**

Run: `npm test -- src/app/rotation-ui.test.ts src/app/bootstrap.test.ts`
Expected: FAIL on the new tests.

- [ ] **Step 3: Implement the five changes and the wiring**

- [ ] **Step 4: Run and confirm they pass**

Run: `npm run build && npm test -- src/app src/ui`
Expected: PASS, pre-existing tests included.

- [ ] **Step 5: Commit**

```bash
git commit -am "refactor(app): route rotation through the table-change path"
```

---

### Task 8: Gather goes through `TableEdits`, and nothing raises around it

**Files:**
- Modify: `src/app/install-toolbar.ts`, `src/app/bootstrap.ts`
- Test: `src/app/install-toolbar.test.ts`, `src/app/bootstrap.test.ts`, `src/app/table-edits.test.ts`

**Interfaces:**
- Consumes: `TableEdits` (Task 5).
- Produces: `InstallToolbarDeps.tableEdits: TableEdits`.

The gather handler becomes `tableEdits.commit(state.groups.map((g) => g.id), () => { fitView(state, selectionManager.selectedGroupIds); })`, followed by `save(state)` as today.

- [ ] **Step 1: Write the failing tests**

In `install-toolbar.test.ts`, with a real `createTableEdits` and recording listener in the file's `deps()` helper:

```ts
it('reports a gather as one commit of every group', () => {
    clickGather();
    expect(edits).toHaveLength(1);
    expect(edits[0]).toMatchObject({ kind: 'commit', merges: [] });
    expect(edits[0].kind === 'commit' && edits[0].groups.map((g) => g.id))
        .toEqual(state.groups.map((g) => g.id));
    expect(fitView).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledOnce();
});
```

In `bootstrap.test.ts`, the same identity assertion as Task 7 for `installToolbar`'s deps.

In `table-edits.test.ts`, the tripwire:

```ts
import { readFileSync } from 'node:fs';
import { listRepoFiles } from '../test-helpers/repo-files.js';

it('is the only caller of the renderer\'s bringGroupToFront outside the renderer', () => {
    const offenders = listRepoFiles('src')
        .filter((path) => path.endsWith('.ts') && !path.endsWith('.test.ts'))
        .filter((path) => !path.startsWith('src/renderer/') && !path.startsWith('src/test-helpers/'))
        .filter((path) => path !== 'src/app/table-edits.ts')
        .filter((path) => /\.bringGroupToFront\(/.test(readFileSync(path, 'utf8')));
    expect(offenders).toEqual([]);
});
```

- [ ] **Step 2: Run and confirm they fail**

Run: `npm test -- src/app/install-toolbar.test.ts src/app/bootstrap.test.ts src/app/table-edits.test.ts`
Expected: the gather and wiring tests FAIL. The tripwire fails only if Tasks 6 and 7 left a direct caller; if it does, route that caller through `tableEdits.raise`.

- [ ] **Step 3: Implement the gather change and the wiring**

- [ ] **Step 4: Run and confirm they pass**

Run: `npm run build && npm test -- src/app`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git commit -am "refactor(app): route gather through the table-change path"
```

---

### Task 9: A table replayed from its edits matches the original

**Files:**
- Modify: `src/test-helpers/fixtures.ts`
- Create: `src/app/table-edits.replay.test.ts`

**Interfaces:**
- Consumes: `createTableEdits`, `applyTableEdit`, `createGameSession`, `applyMergeResult`, `readGroupTransforms`.
- Produces: `makeMatedRow(count: number): Piece[]` in fixtures: `count` 100×100 pieces, ids `0..count-1`, each piece's right edge mated to the next piece's left edge. Edge ids for piece `i`: top `i*10`, right `i*10+1`, bottom `i*10+2`, left `i*10+3`, with the same start and end points `makeMatedPiecePair` uses.

This is the test that proves the path is complete: a second table that sees only the emitted edits ends up equal to the first.

- [ ] **Step 1: Write the harness and the tests**

The harness, in the test file:

- Builds two `GameState`s, `live` and `mirror`, from the same `makeMatedRow(3)` and the same starting groups: one single-piece group per piece, ids 10, 11, 12, all at `rotation`, far apart, with `rotationMode: 'free'`.
- Creates a `createFakeRenderer()` whose `bringGroupToFront` maintains a `liveOrder` array, starting `[10, 11, 12]`.
- Creates `tableEdits` over `live`, with a listener that calls `applyTableEdit(mirror, edit)`, expects it to return `true`, and applies `edit.raised` (for `hold` and `commit`) to a `mirrorOrder` array the same way.
- Creates a real `createGameSession` (with `setupInteraction` mocked as `game-session.test.ts` does) whose `applyMerge` is the real `applyMergeResult` with `raiseGroup: (id) => tableEdits.raise(id)`, a fresh `SelectionManager` and `RotationFocus`, and inert analytics deps.
- Offers `placeMated(groupId, besideGroupId, nudge)`: holds `groupId` with raise, moves it inside `tableEdits.move` so its piece sits exactly mated to its neighbor in `besideGroupId` (use `localToWorld` on the neighbor's group, as `makeMatedPairState` does) plus `nudge`, then calls `lastInteractionOptions().onDrop(groupId)`.
- Offers `expectMirrorMatches()`:

```ts
function expectMirrorMatches(): void {
    expect(mirror.groups.map((g) => g.id).sort()).toEqual(live.groups.map((g) => g.id).sort());
    for (const group of live.groups) {
        const twin = mirror.groupsById.get(group.id)!;
        expect(twin.position.x).toBeCloseTo(group.position.x, 6);
        expect(twin.position.y).toBeCloseTo(group.position.y, 6);
        expect(twin.rotation).toBeCloseTo(group.rotation, 6);
        expect([...twin.pieces.keys()].sort()).toEqual([...group.pieces.keys()].sort());
        for (const [pieceId, offset] of group.pieces) {
            expect(twin.pieces.get(pieceId)!.x).toBeCloseTo(offset.x, 6);
            expect(twin.pieces.get(pieceId)!.y).toBeCloseTo(offset.y, 6);
        }
    }
    const stillThere = (id: number): boolean => live.groupsById.has(id);
    expect(mirrorOrder.filter(stillThere)).toEqual(liveOrder.filter(stillThere));
}
```

The tests:

```ts
describe.each([0, 90, 37])('replaying edits at %i degrees', (rotation) => {
    it('matches after a drop that does not merge', () => {
        const t = makeTables(rotation);
        t.dragFarAway(12);
        t.expectMirrorMatches();
        expect(t.live.groups).toHaveLength(3);
    });

    it('matches after a merge', () => {
        const t = makeTables(rotation);
        t.placeMated(11, 10, { x: 3, y: 2 });
        t.expectMirrorMatches();
        expect(t.live.groups).toHaveLength(2);
    });

    it('matches after one drop that merges twice', () => {
        const t = makeTables(rotation);
        t.alignWithoutMerging(12, 10);
        t.placeMated(11, 10, { x: 2, y: -2 });
        t.expectMirrorMatches();
        expect(t.live.groups).toHaveLength(1);
        expect(t.live.completed).toBe(true);
    });

    it('matches after a canceled hold', () => {
        const t = makeTables(rotation);
        t.holdMoveAndCancel(11);
        t.expectMirrorMatches();
    });
});
```

`alignWithoutMerging(12, 10)` puts group 12 exactly two pieces to the right of group 10 in group 10's frame, through `hold`, `move` and `onDrop`; pieces 0 and 2 share no mate, so nothing merges until piece 1 lands between them. `dragFarAway` and `holdMoveAndCancel` use `hold`, `move` and `onDrop` or `commit` the same way.

- [ ] **Step 2: Run**

Run: `npm test -- src/app/table-edits.replay.test.ts`
Expected: PASS once the harness is right, since Tasks 1–8 are done. To prove the test can fail, temporarily make `game-session.ts` return `[]` instead of `result.merges`, confirm the merge cases FAIL, and restore it.

If the twice-merging case leaves two groups, the cascade did not fire. Check the fixture before the code: group 12 must be aligned within the merge tolerance, and `shouldSuppressMerge` (`src/game/pile-detection.ts`) must not be treating the row as a pile.

- [ ] **Step 3: Run the full gate**

Run: `npm run lint && npm run build && npm test`
Expected: all green, no digest changes.

- [ ] **Step 4: Commit**

```bash
git add src/test-helpers/fixtures.ts src/app/table-edits.replay.test.ts
git commit -m "test(app): replay a table from its edits and compare"
```
