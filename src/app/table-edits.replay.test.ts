/**
 * @vitest-environment jsdom
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameState, Piece, Point } from '../model/types.js';
import { getGroup, localToWorld, moveGroup } from '../model/helpers.js';
import { applyTableEdit, type TableEdit } from '../game/table-edit.js';
import { rotateGroup } from '../game/rotate-group.js';
import { SelectionManager } from '../interaction/selection-manager.js';
import { RotationFocus, ViewportTransform, setupInteraction } from '../interaction/index.js';
import type { InteractionSetupOptions } from '../interaction/index.js';
import { createFakeRenderer } from '../test-helpers/fake-renderer.js';
import { makeGameState, makeMatedRow } from '../test-helpers/fixtures.js';
import { createGameSession } from './game-session.js';
import { applyMergeResult } from './merge-result.js';
import { createTableEdits } from '../interaction/table-edits.js';

vi.mock('../interaction/index.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../interaction/index.js')>();
    return {
        ...actual,
        setupInteraction: vi.fn(actual.setupInteraction),
    };
});

function lastInteractionOptions(): InteractionSetupOptions {
    const last = vi.mocked(setupInteraction).mock.calls.at(-1);
    if (!last) throw new Error('setupInteraction was never called');
    return last[0];
}

function makeTable(pieces: Piece[], rotation: number): GameState {
    return makeGameState({
        pieces,
        groups: pieces.map(({ id }) => ({
            id: 10 + id,
            pieces: new Map([[id, { x: 0, y: 0 }]]),
            position: { x: 40 + id * 1000, y: 60 },
            rotation,
        })),
        rotationMode: 'free',
    });
}

const ascending = (a: number, b: number): number => a - b;

function moveToTop(order: number[], groupId: number): void {
    const index = order.indexOf(groupId);
    if (index !== -1) order.splice(index, 1);
    order.push(groupId);
}

function makeTables(rotation: number) {
    const pieces = makeMatedRow(3);
    const live = makeTable(pieces, rotation);
    const mirror = makeTable(pieces, rotation);
    const liveOrder = [10, 11, 12];
    const mirrorOrder = [10, 11, 12];

    const renderer = createFakeRenderer();
    renderer.bringGroupToFront.mockImplementation((id) => moveToTop(liveOrder, id));

    const seen: TableEdit[] = [];
    const tableEdits = createTableEdits({ getState: () => live, renderer });
    tableEdits.setListener((edit) => {
        seen.push(edit);
        expect(applyTableEdit(mirror, edit)).toBe(true);
        if (edit.kind === 'move') return;
        for (const id of edit.raised) moveToTop(mirrorOrder, id);
    });

    const selectionManager = new SelectionManager();
    const rotationFocus = new RotationFocus();
    const session = createGameSession({
        container: document.createElement('div'),
        renderer,
        viewportTransform: new ViewportTransform(),
        selectionManager,
        rotationFocus,
        onInstalled: () => {},
        save: () => {},
        cancelPendingSave: () => {},
        applyMerge: (state, result, droppedGroupIds) => applyMergeResult(state, result, droppedGroupIds, {
            renderer,
            selectionManager,
            rotationFocus,
            currentGameAnalytics: () => null,
            isResumedGame: () => false,
            gameStartedAt: () => undefined,
            raiseGroup: (id) => tableEdits.raise(id),
            inRoom: () => false,
        }),
        onCompleted: () => {
            for (const table of [live, mirror]) {
                for (const group of table.groups) group.rotation = 0;
            }
        },
        applyTransform: () => {},
        onViewportChanged: () => {},
        tableEdits,
    });
    session.install(live);

    function holdAndMove(groupId: number, delta: Point): void {
        const ids = [...selectionManager.expandToSelectionIfActive(groupId)];
        tableEdits.hold(ids, { raise: true });
        tableEdits.move(ids, () => {
            for (const id of ids) moveGroup(getGroup(live, id), delta);
        });
        expectMirrorMatches();
    }

    function select(...groupIds: number[]): void {
        selectionManager.toolActive = true;
        for (const id of groupIds) selectionManager.select(id);
    }

    function lastCommit(): Extract<TableEdit, { kind: 'commit' }> {
        const commit = seen.findLast((edit) => edit.kind === 'commit');
        if (!commit) throw new Error('no commit was emitted');
        return commit;
    }

    function turn(groupId: number, degrees: number): void {
        tableEdits.commit([groupId], () => {
            rotateGroup(getGroup(live, groupId), live.piecesById, degrees);
            return [];
        });
    }

    function dropCovering(groupId: number, coveredGroupId: number, cellOffset: Point): void {
        const cell = localToWorld(cellOffset, getGroup(live, groupId));
        const covered = getGroup(live, coveredGroupId);
        holdAndMove(groupId, { x: covered.position.x - cell.x, y: covered.position.y - cell.y });
        lastInteractionOptions().onDrop(groupId);
    }

    function placeMated(groupId: number, besideGroupId: number, nudge: Point): void {
        const group = getGroup(live, groupId);
        const beside = getGroup(live, besideGroupId);
        const [pieceId] = group.pieces.keys();
        const [[neighborId, neighborOffset]] = beside.pieces;
        const mated = localToWorld(
            { x: neighborOffset.x + (pieceId - neighborId) * 100, y: neighborOffset.y },
            beside,
        );
        holdAndMove(groupId, {
            x: mated.x + nudge.x - group.position.x,
            y: mated.y + nudge.y - group.position.y,
        });
        lastInteractionOptions().onDrop(groupId);
    }

    function alignWithoutMerging(groupId: number, withGroupId: number): void {
        placeMated(groupId, withGroupId, { x: 0, y: 0 });
        expect(live.groups).toHaveLength(3);
    }

    function dragFarAway(groupId: number): void {
        holdAndMove(groupId, { x: 700, y: 900 });
        lastInteractionOptions().onDrop(groupId);
    }

    function holdMoveAndCancel(groupId: number): void {
        holdAndMove(groupId, { x: 30, y: -45 });
        tableEdits.commit([groupId]);
    }

    function expectMirrorMatches(): void {
        expect(mirror.groups.map((g) => g.id).sort(ascending)).toEqual(live.groups.map((g) => g.id).sort(ascending));
        for (const group of live.groups) {
            const twin = mirror.groupsById.get(group.id)!;
            expect(twin.position.x).toBeCloseTo(group.position.x, 6);
            expect(twin.position.y).toBeCloseTo(group.position.y, 6);
            expect(twin.rotation).toBeCloseTo(group.rotation, 6);
            expect([...twin.pieces.keys()].sort(ascending)).toEqual([...group.pieces.keys()].sort(ascending));
            for (const [pieceId, offset] of group.pieces) {
                expect(twin.pieces.get(pieceId)!.x).toBeCloseTo(offset.x, 6);
                expect(twin.pieces.get(pieceId)!.y).toBeCloseTo(offset.y, 6);
            }
        }
        const stillThere = (id: number): boolean => live.groupsById.has(id);
        expect(mirrorOrder.filter(stillThere)).toEqual(liveOrder.filter(stillThere));
    }

    return {
        live,
        liveOrder,
        select,
        lastCommit,
        turn,
        placeMated,
        dropCovering,
        alignWithoutMerging,
        dragFarAway,
        holdMoveAndCancel,
        expectMirrorMatches,
    };
}

beforeEach(() => {
    vi.mocked(setupInteraction).mockClear();
});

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

    it('matches after a drop that raises a smaller group it covers', () => {
        const t = makeTables(rotation);
        t.placeMated(11, 10, { x: 3, y: 2 });
        t.dropCovering(10, 12, { x: 100, y: 0 });
        t.expectMirrorMatches();
        expect(t.live.groups).toHaveLength(2);
        expect(t.liveOrder.at(-1)).toBe(12);
    });

    it('matches after a merge between groups turned differently', () => {
        const t = makeTables(rotation);
        t.turn(11, 4);
        t.placeMated(11, 10, { x: 1, y: 1 });
        t.expectMirrorMatches();
        expect(t.live.groups).toHaveLength(2);
    });

    it('keeps the completion straightening out of a multi-select drop\'s commit', () => {
        const t = makeTables(rotation);
        t.alignWithoutMerging(12, 10);
        t.select(10, 12);
        t.placeMated(10, 11, { x: 2, y: -2 });
        t.expectMirrorMatches();
        expect(t.live.groups).toHaveLength(1);
        expect(t.live.groups[0].rotation).toBe(0);
        expect(t.lastCommit().groups).toEqual([expect.objectContaining({ id: 12, rotation })]);
    });

    it('matches after a canceled hold', () => {
        const t = makeTables(rotation);
        t.holdMoveAndCancel(11);
        t.expectMirrorMatches();
    });
});
