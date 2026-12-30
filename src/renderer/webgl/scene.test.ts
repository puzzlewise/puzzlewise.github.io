import { describe, test, expect } from 'vitest';
import { Scene, TRANSFORM_HELD_COLOR, TRANSFORM_STRIDE } from './scene.js';
import { buildPieceFill } from './piece-mesh.js';
import { mergeGroups } from '../../game/group-merging.js';
import { removeGroup, replaceGroups } from '../../model/helpers.js';
import { makeGameState, makeMatedPiecePair, makeRectPiece } from '../../test-helpers/fixtures.js';
import type { GameState, Piece, PieceGroup, Point } from '../../model/types.js';

function group(id: number, pieceIds: number[], position: Point, rotation = 0): PieceGroup {
    return {
        id,
        pieces: new Map(pieceIds.map((p) => [p, { x: 0, y: 0 }])),
        position,
        rotation,
    };
}

function meshesFor(pieces: Piece[]) {
    return pieces.map((p) => buildPieceFill(p, 0.05));
}

function pairState(): GameState {
    const { piece0, piece1 } = makeMatedPiecePair();
    return makeGameState({
        pieces: [piece0, piece1],
        groups: [group(10, [0], { x: 0, y: 0 }), group(11, [1], { x: 300, y: 0 })],
    });
}

function makeScene(state: GameState): Scene {
    return new Scene(meshesFor(state.pieces), state);
}

function slot(t: Float32Array, i: number): number[] {
    return Array.from(t.slice(i * 8, i * 8 + 8));
}

function worldOfLocal(t: Float32Array, slotIndex: number, imageOffset: Point, p: Point): Point {
    const [cos, sin, tx, ty] = slot(t, slotIndex);
    const hx = p.x - imageOffset.x;
    const hy = p.y - imageOffset.y;
    return { x: cos * hx - sin * hy + tx, y: sin * hx + cos * hy + ty };
}

function expectPointClose(actual: Point, expected: Point): void {
    expect(actual.x).toBeCloseTo(expected.x, 4);
    expect(actual.y).toBeCloseTo(expected.y, 4);
}

function mergePair(state: GameState): void {
    const [target, moved] = [state.groupsById.get(10)!, state.groupsById.get(11)!];
    mergeGroups(state, {
        movedGroup: moved,
        targetGroup: target,
        movedPiece: state.piecesById.get(1)!,
        snapDelta: { x: -200, y: 0 },
    });
    removeGroup(state, 11);
}

describe('Scene', () => {
    test('piece transform maps local (0,0) to group.position + offset for rotation 0', () => {
        const pieces = [makeRectPiece({ id: 0, col: 3 }), makeRectPiece({ id: 1, col: 5 })];
        const state = makeGameState({
            pieces,
            groups: [group(10, [0], { x: 5, y: 7 }), group(11, [1], { x: 300, y: 0 })],
        });
        state.groups[0].pieces.set(0, { x: 2, y: 3 });
        const t = makeScene(state).pieceTransforms();
        expect(slot(t, 0).slice(0, 2)).toEqual([1, 0]);
        expect(worldOfLocal(t, 0, pieces[0].imageOffset, { x: 0, y: 0 })).toEqual({ x: 7, y: 10 });
        expect(worldOfLocal(t, 1, pieces[1].imageOffset, { x: 0, y: 0 })).toEqual({ x: 300, y: 0 });
        expect(slot(t, 1)[4]).toBe(1);
    });

    test('rotation 90 rotates about the group origin', () => {
        const pieces = [makeRectPiece({ id: 0, col: 2 })];
        const state = makeGameState({ pieces, groups: [group(10, [0], { x: 10, y: 20 }, 90)] });
        state.groups[0].pieces.set(0, { x: 4, y: 0 });
        const t = makeScene(state).pieceTransforms();
        expect(t[0]).toBeCloseTo(0, 5);
        expect(t[1]).toBeCloseTo(1, 5);
        expectPointClose(worldOfLocal(t, 0, pieces[0].imageOffset, { x: 0, y: 0 }), { x: 10, y: 24 });
        expectPointClose(worldOfLocal(t, 0, pieces[0].imageOffset, { x: 10, y: 0 }), { x: 10, y: 34 });
    });

    test('pieces of a home-aligned group share bit-identical transforms', () => {
        const pieces = [0, 1, 2].map((id) => makeRectPiece({ id }));
        const state = makeGameState({
            pieces,
            groups: [{
                id: 10,
                pieces: new Map([[0, { x: 0, y: 0 }], [1, { x: 100.0009, y: 0 }], [2, { x: 200, y: 0 }]]),
                position: { x: 37.3, y: -12.9 },
                rotation: 33,
            }],
        });
        const scene = makeScene(state);
        const shared = (): void => {
            const t = scene.pieceTransforms();
            expect(slot(t, 1).slice(0, 4)).toEqual(slot(t, 0).slice(0, 4));
            expect(slot(t, 2).slice(0, 4)).toEqual(slot(t, 0).slice(0, 4));
        };
        shared();
        scene.setRotationOverride(10, 50, { x: 10, y: 20 });
        shared();
    });

    test('a piece 0.0009 from its home offset in either axis shares the first piece\'s transform and one 0.0011 away keeps its own', () => {
        const offsets: Point[] = [
            { x: 0, y: 0 }, { x: 100.0009, y: 0 }, { x: 200, y: 0.0009 },
            { x: 300.0011, y: 0 }, { x: 400, y: 0.0011 }, { x: 500.0009, y: -0.0009 },
        ];
        const pieces = offsets.map((_, id) => makeRectPiece({ id }));
        const state = makeGameState({
            pieces,
            groups: [{ id: 10, pieces: new Map(offsets.map((o, id) => [id, o])), position: { x: 37.3, y: -12.9 }, rotation: 33 }],
        });
        const t = makeScene(state).pieceTransforms();
        const sharesFirst = offsets.map((_, i) => slot(t, i).slice(2, 4).join() === slot(t, 0).slice(2, 4).join());
        expect(sharesFirst).toEqual([true, true, true, false, false, true]);
    });

    test('a piece is compared with the group\'s first piece and not the previous one, so shared offsets cannot drift apart in steps', () => {
        const offsets: Point[] = [{ x: 0, y: 0 }, { x: 100.0009, y: 0 }, { x: 200.0018, y: 0 }];
        const pieces = offsets.map((_, id) => makeRectPiece({ id }));
        const state = makeGameState({
            pieces,
            groups: [{ id: 10, pieces: new Map(offsets.map((o, id) => [id, o])), position: { x: 37.3, y: -12.9 }, rotation: 33 }],
        });
        const t = makeScene(state).pieceTransforms();
        expect(slot(t, 1).slice(2, 4)).toEqual(slot(t, 0).slice(2, 4));
        expect(slot(t, 2).slice(2, 4)).not.toEqual(slot(t, 0).slice(2, 4));
    });

    test('a piece whose offset is not home-relative keeps its own transform', () => {
        const state = pairState();
        mergePair(state);
        const scene = makeScene(state);
        const t = scene.pieceTransforms();
        expect(slot(t, 1).slice(0, 4)).not.toEqual(slot(t, 0).slice(0, 4));
        expectPointClose(worldOfLocal(t, 1, state.pieces[1].imageOffset, { x: 0, y: 0 }), { x: 100, y: 0 });
        expectPointClose(worldOfLocal(t, 0, state.pieces[0].imageOffset, { x: 0, y: 0 }), { x: 0, y: 0 });
    });

    test('bringToFront moves the group last in orderedGroupIds', () => {
        const scene = makeScene(pairState());
        expect(scene.orderedGroupIds()).toEqual([10, 11]);
        scene.bringToFront(10);
        expect(scene.orderedGroupIds()).toEqual([11, 10]);
        expect(slot(scene.pieceTransforms(), 0)[4]).toBe(1);
    });

    test('setOrder puts the listed groups on top in the given order', () => {
        const state = pairState();
        const scene = makeScene(state);
        scene.setOrder([11, 10]);
        expect(scene.orderedGroupIds()).toEqual([11, 10]);
    });

    test('setOrder keeps unlisted groups below, in their current order', () => {
        const state = pairState();
        const scene = makeScene(state);
        scene.setOrder([10]);
        expect(scene.orderedGroupIds()).toEqual([11, 10]);
    });

    test('setOrder ignores ids that are not in the scene and repeated ids', () => {
        const state = pairState();
        const scene = makeScene(state);
        scene.setOrder([99, 11, 11, 10]);
        expect(scene.orderedGroupIds()).toEqual([11, 10]);
    });

    test('setOrder reports an order change on the next sync', () => {
        const state = pairState();
        const scene = makeScene(state);
        scene.setOrder([11, 10]);
        expect(scene.sync(state).order).toBe(true);
    });

    test('merge keeps the surviving group z-position and drops the absorbed group', () => {
        const build = (groupIds: number[]): GameState => {
            const { piece0, piece1 } = makeMatedPiecePair();
            const piece2 = { ...piece0, id: 2, edges: [] };
            const byId: Record<number, PieceGroup> = {
                10: group(10, [0], { x: 0, y: 0 }),
                11: group(11, [1], { x: 300, y: 0 }),
                12: group(12, [2], { x: 600, y: 0 }),
            };
            return makeGameState({
                pieces: [piece0, piece1, piece2],
                groups: groupIds.map((id) => byId[id]),
            });
        };

        const survivorLowest = build([10, 12, 11]);
        const lowScene = makeScene(survivorLowest);
        mergePair(survivorLowest);
        lowScene.sync(survivorLowest);
        expect(lowScene.orderedGroupIds()).toEqual([10, 12]);

        const survivorHighest = build([11, 12, 10]);
        const highScene = makeScene(survivorHighest);
        mergePair(survivorHighest);
        const changes = highScene.sync(survivorHighest);
        expect(highScene.orderedGroupIds()).toEqual([12, 10]);
        expect(changes.order).toBe(true);
        expect(changes.outerEdges).toBe(true);
        expect(changes.groupsChanged).toContain(11);
    });

    test('selection and dragging survive sync after a merge for the surviving group', () => {
        const state = pairState();
        const scene = makeScene(state);
        scene.setSelected(10, true);
        scene.setDragging(10, true);
        scene.setSelected(11, true);
        mergePair(state);
        scene.sync(state);
        expect(scene.groupState(10)).toEqual({ selected: true, dragging: true });
        expect(scene.groupState(11)).toEqual({ selected: false, dragging: false });
    });

    test('flags set on an unknown group id are ignored', () => {
        const state = pairState();
        const scene = makeScene(state);
        scene.setSelected(99, true);
        scene.setDragging(99, true);
        expect(scene.groupState(99)).toEqual({ selected: false, dragging: false });
        replaceGroups(state, [...state.groups, group(99, [], { x: 0, y: 0 })]);
        scene.sync(state);
        expect(scene.groupState(99)).toEqual({ selected: false, dragging: false });
    });

    test('isOuterEdge is false for edges whose mate joined the same group', () => {
        const state = pairState();
        const scene = makeScene(state);
        expect(scene.isOuterEdge(0)).toBe(true);
        expect(scene.isOuterEdge(1)).toBe(true);
        expect(scene.isOuterEdge(10)).toBe(true);
        mergePair(state);
        scene.sync(state);
        expect(scene.isOuterEdge(0)).toBe(false);
        expect(scene.isOuterEdge(1)).toBe(false);
        expect(scene.isOuterEdge(10)).toBe(true);
    });

    test('sync on unchanged state reports no changes', () => {
        const state = pairState();
        const scene = makeScene(state);
        expect(scene.sync(state)).toEqual({
            transforms: false, order: false, outerEdges: false, groupsChanged: [],
        });
        state.groups[1].position = { x: 301, y: 0 };
        expect(scene.sync(state)).toEqual({
            transforms: true, order: false, outerEdges: false, groupsChanged: [11],
        });
    });

    test('a move-only sync updates the group transform and settles', () => {
        const state = pairState();
        const scene = makeScene(state);
        state.groups[1].position = { x: 301, y: 5 };
        state.groups[1].rotation = 90;
        expect(scene.sync(state)).toEqual({
            transforms: true, order: false, outerEdges: false, groupsChanged: [11],
        });
        const [cos, sin, tx, ty] = slot(scene.pieceTransforms(), 1);
        expect(cos).toBeCloseTo(0, 6);
        expect(sin).toBeCloseTo(1, 6);
        expect([tx, ty]).toEqual([301, 5]);
        expect(scene.sync(state).groupsChanged).toEqual([]);
    });

    test('removing a group reports order and membership changes', () => {
        const state = pairState();
        const scene = makeScene(state);
        removeGroup(state, 10);
        const changes = scene.sync(state);
        expect(scene.orderedGroupIds()).toEqual([11]);
        expect(changes).toMatchObject({ transforms: true, order: true, outerEdges: true, groupsChanged: [10] });
    });

    test('a Scene built for a new game shares nothing with the previous one', () => {
        const first = pairState();
        const firstScene = makeScene(first);
        firstScene.setSelected(10, true);
        mergePair(first);
        firstScene.sync(first);

        const second = makeGameState({
            pieces: [makeRectPiece({ id: 0, width: 200 }), makeRectPiece({ id: 1 })],
            groups: [{
                id: 10,
                pieces: new Map([[0, { x: 0, y: 0 }], [1, { x: 100, y: 0 }]]),
                position: { x: 50, y: 60 },
                rotation: 0,
            }],
        });
        const secondScene = makeScene(second);
        const t = secondScene.pieceTransforms();
        expect(worldOfLocal(t, 0, second.pieces[0].imageOffset, { x: 0, y: 0 })).toEqual({ x: 50, y: 60 });
        expect(worldOfLocal(t, 1, second.pieces[1].imageOffset, { x: 0, y: 0 })).toEqual({ x: 150, y: 60 });
        expect(secondScene.isOuterEdge(0)).toBe(true);
        expect(secondScene.isOuterEdge(1)).toBe(true);
        expect(secondScene.meshFor(0)!.bounds.maxX).toBe(200);
        expect(secondScene.meshFor(2)).toBeUndefined();
        expect(secondScene.groupState(10).selected).toBe(false);
        expect(secondScene.orderedGroupIds()).toEqual([10]);
        expect(firstScene.isOuterEdge(0)).toBe(false);
        expect(firstScene.meshFor(0)!.bounds.maxX).not.toBe(200);
    });

    test('rotation override rotates about the pivot, pinned at the model position', () => {
        const state = pairState();
        state.groups[0].position = { x: 100, y: 100 };
        const scene = makeScene(state);
        scene.setRotationOverride(10, 90, { x: 10, y: 0 });
        const imageOffset = state.pieces[0].imageOffset;
        let t = scene.pieceTransforms();
        expect(t[1]).toBeCloseTo(1, 5);
        expectPointClose(worldOfLocal(t, 0, imageOffset, { x: 0, y: 0 }), { x: 110, y: 90 });
        expectPointClose(worldOfLocal(t, 0, imageOffset, { x: 10, y: 0 }), { x: 110, y: 100 });
        expect(scene.sync(state).transforms).toBe(true);
        scene.setRotationOverride(10, 0, null);
        t = scene.pieceTransforms();
        expect(worldOfLocal(t, 0, imageOffset, { x: 0, y: 0 })).toEqual({ x: 100, y: 100 });
    });

    test('groupOfPiece follows a piece into the group that absorbs it', () => {
        const state = pairState();
        const scene = makeScene(state);
        expect(scene.groupOfPiece(1)).toBe(11);
        mergePair(state);
        scene.sync(state);
        expect(scene.groupOfPiece(1)).toBe(10);
        expect(scene.groupOfPiece(42)).toBeUndefined();
    });

    test('groupLayout lists a group\'s pieces and slotOfPiece maps ids to state.pieces indexes', () => {
        const scene = makeScene(pairState());
        expect(scene.groupLayout(11).map((p) => p.id)).toEqual([1]);
        expect(scene.groupLayout(999)).toEqual([]);
        expect(scene.slotOfPiece(1)).toBe(1);
        expect(scene.slotOfPiece(42)).toBeUndefined();
    });

    test('a move-only sync keeps the group\'s layout snapshot', () => {
        const state = pairState();
        const scene = makeScene(state);
        const layout = scene.groupLayout(11);
        state.groups[1].position = { x: 400, y: 0 };
        scene.sync(state);
        expect(scene.groupLayout(11)).toBe(layout);
    });

    test('groupRotation reports the last synced rotation, undefined for unknown groups', () => {
        const state = pairState();
        const scene = makeScene(state);
        state.groups[1].rotation = 90;
        expect(scene.groupRotation(11)).toBe(0);
        scene.sync(state);
        expect(scene.groupRotation(11)).toBe(90);
        expect(scene.groupRotation(999)).toBeUndefined();
    });

    describe('groups another player holds', () => {
        const heldColorOf = (scene: Scene, state: GameState, pieceId: number): number[] => {
            const base = state.pieces.findIndex(({ id }) => id === pieceId) * TRANSFORM_STRIDE + TRANSFORM_HELD_COLOR;
            return [...scene.pieceTransforms().subarray(base, base + 3)];
        };

        test('carry their color to every piece until it is cleared', () => {
            const state = pairState();
            const scene = makeScene(state);
            expect(heldColorOf(scene, state, 0)[0]).toBeLessThan(0);

            expect(scene.setHeld(10, [1, 0.5, 0, 1])).toBe(true);
            expect(scene.isHeld(10)).toBe(true);
            expect(heldColorOf(scene, state, 0)).toEqual([1, 0.5, 0]);
            expect(heldColorOf(scene, state, 1)[0]).toBeLessThan(0);

            expect(scene.setHeld(10, null)).toBe(true);
            expect(scene.isHeld(10)).toBe(false);
            expect(heldColorOf(scene, state, 0)[0]).toBeLessThan(0);
        });

        test('report only real changes, and none for an unknown group', () => {
            const scene = makeScene(pairState());

            expect(scene.setHeld(10, null)).toBe(false);
            expect(scene.setHeld(10, [1, 0, 0, 1])).toBe(true);
            expect(scene.setHeld(10, [1, 0, 0, 1])).toBe(false);
            expect(scene.setHeld(10, [0, 1, 0, 1])).toBe(true);
            expect(scene.setHeld(99, [1, 0, 0, 1])).toBe(false);
            expect(scene.isHeld(99)).toBe(false);
        });

        test('are forgotten when the group is gone, even if its id comes back', () => {
            const state = pairState();
            const scene = makeScene(state);
            scene.setHeld(11, [1, 0, 0, 1]);
            const groups = state.groups;
            replaceGroups(state, groups.slice(0, 1));
            scene.sync(state);
            replaceGroups(state, groups);
            scene.sync(state);

            expect(scene.isHeld(11)).toBe(false);
        });
    });
});
