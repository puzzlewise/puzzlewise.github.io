import { describe, it, expect } from 'vitest';
import { generateProceduralPuzzle } from '../puzzle/procedural-generator.js';
import { computeMergedOffsets, applyProgress, mateDigest } from './reconstruct-groups.js';
import { createNewGame } from './init.js';
import { getWorldPosition, replaceGroups } from '../model/helpers.js';
import { sealPieceGeometry } from '../model/seal-geometry.js';
import type { GameState, PieceGroup } from '../model/types.js';

function generatePieces(cols: number, rows: number, imageSize: { width: number; height: number }, seed: number) {
    return sealPieceGeometry(generateProceduralPuzzle(cols, rows, imageSize, seed));
}

describe('computeMergedOffsets', () => {
    it('computes offsets for a two-piece horizontal merge that match the generator layout', () => {
        const pieces = generatePieces(4, 3, { width: 400, height: 300 }, 123);
        const offsets = computeMergedOffsets(pieces, [0, 1]);
        expect(offsets).not.toBeNull();
        expect(offsets!.get(0)).toEqual({ x: 0, y: 0 });
        const off1 = offsets!.get(1)!;
        expect(off1.x).toBeCloseTo(100, 3);
        expect(off1.y).toBeCloseTo(0, 3);
    });

    it('computes offsets for a three-piece L-shape', () => {
        const pieces = generatePieces(4, 3, { width: 400, height: 300 }, 123);
        const offsets = computeMergedOffsets(pieces, [0, 1, 4]);
        expect(offsets).not.toBeNull();
        expect(offsets!.get(0)).toEqual({ x: 0, y: 0 });
        const off1 = offsets!.get(1)!;
        const off4 = offsets!.get(4)!;
        expect(off1.x).toBeCloseTo(100, 3);
        expect(off1.y).toBeCloseTo(0, 3);
        expect(off4.x).toBeCloseTo(0, 3);
        expect(off4.y).toBeCloseTo(100, 3);
    });

    it('traverses a three-piece horizontal chain via BFS', () => {
        const pieces = generatePieces(4, 3, { width: 400, height: 300 }, 123);
        const offsets = computeMergedOffsets(pieces, [0, 1, 2]);
        expect(offsets).not.toBeNull();
        expect(offsets!.get(0)).toEqual({ x: 0, y: 0 });
        expect(offsets!.get(1)!.x).toBeCloseTo(100, 3);
        expect(offsets!.get(1)!.y).toBeCloseTo(0, 3);
        expect(offsets!.get(2)!.x).toBeCloseTo(200, 3);
        expect(offsets!.get(2)!.y).toBeCloseTo(0, 3);
    });

    it('returns null for a disconnected piece set', () => {
        const pieces = generatePieces(4, 3, { width: 400, height: 300 }, 123);
        expect(computeMergedOffsets(pieces, [0, 2])).toBeNull();
    });

    it('returns null when a piece id is not in the puzzle', () => {
        const pieces = generatePieces(4, 3, { width: 400, height: 300 }, 123);
        expect(computeMergedOffsets(pieces, [0, 999])).toBeNull();
    });

    it('returns a single-entry map for a one-piece group', () => {
        const pieces = generatePieces(4, 3, { width: 400, height: 300 }, 123);
        const offsets = computeMergedOffsets(pieces, [5]);
        expect(offsets!.size).toBe(1);
        expect(offsets!.get(5)).toEqual({ x: 0, y: 0 });
    });
});

function fresh(seed: number, rotationMode: 'none' | 'quarter-turn' | 'free' = 'none'): GameState {
    return createNewGame(
        'blank',
        { width: 400, height: 300 },
        { width: 800, height: 600 },
        { cols: 4, rows: 3 },
        { cutStyle: 'classic', seed, rotationMode },
    );
}

describe('applyProgress', () => {
    it('merges the listed piece groups into one multi-piece group', () => {
        const state = fresh(123);
        const originalGroupCount = state.groups.length;

        const outcome = applyProgress(state, { m: [[0, 1]] });
        expect(outcome).toBe('applied');

        expect(state.groups.length).toBe(originalGroupCount - 1);
        const merged = state.groups.find((g) => g.pieces.size === 2);
        expect(merged).toBeDefined();
        expect([...merged!.pieces.keys()].sort((a, b) => a - b)).toEqual([0, 1]);
    });

    it('restores merged-group rotation when rotation mode is on', () => {
        const state = fresh(123, 'quarter-turn');
        const outcome = applyProgress(state, { m: [[0, 1]], mr: [2] });
        expect(outcome).toBe('applied');
        const merged = state.groups.find((g) => g.pieces.size === 2);
        expect(merged!.rotation).toBe(180);
    });

    it('restores solo-piece rotations from sr', () => {
        const state = fresh(123, 'quarter-turn');
        for (const g of state.groups) g.rotation = 0;

        const outcome = applyProgress(state, { m: [], sr: [2, 1, 5, 3] });
        expect(outcome).toBe('applied');
        const soloFor = (pid: number) =>
            state.groups.find((g) => g.pieces.size === 1 && g.pieces.has(pid))!;
        expect(soloFor(2).rotation).toBe(90);
        expect(soloFor(5).rotation).toBe(270);
    });

    it('restores merged-group rotation in free mode (wire value is degrees, not quarter-turns)', () => {
        const state = fresh(123, 'free');
        const outcome = applyProgress(state, { m: [[0, 1]], mr: [135] });
        expect(outcome).toBe('applied');
        const merged = state.groups.find((g) => g.pieces.size === 2);
        expect(merged!.rotation).toBe(135);
    });

    it('restores solo-piece rotations in free mode from sr', () => {
        const state = fresh(123, 'free');
        for (const g of state.groups) g.rotation = 0;

        const outcome = applyProgress(state, { m: [], sr: [2, 47, 5, 312] });
        expect(outcome).toBe('applied');
        const soloFor = (pid: number) =>
            state.groups.find((g) => g.pieces.size === 1 && g.pieces.has(pid))!;
        expect(soloFor(2).rotation).toBe(47);
        expect(soloFor(5).rotation).toBe(312);
    });

    it('normalizes out-of-range free-mode mr values into [0, 360)', () => {
        const state = fresh(123, 'free');
        const outcome = applyProgress(state, { m: [[0, 1]], mr: [-90] });
        expect(outcome).toBe('applied');
        const merged = state.groups.find((g) => g.pieces.size === 2);
        expect(merged!.rotation).toBe(270);
    });

    it('normalizes out-of-range free-mode sr values into [0, 360)', () => {
        const state = fresh(123, 'free');
        for (const g of state.groups) g.rotation = 0;

        const outcome = applyProgress(state, { m: [], sr: [2, 720, 5, -45] });
        expect(outcome).toBe('applied');
        const soloFor = (pid: number) =>
            state.groups.find((g) => g.pieces.size === 1 && g.pieces.has(pid))!;
        expect(soloFor(2).rotation).toBe(0);
        expect(soloFor(5).rotation).toBe(315);
    });

    it('opens a loose piece upright when sr does not list it, whatever rotation the new game gave it', () => {
        const state = fresh(123, 'quarter-turn');
        for (const g of state.groups) g.rotation = 90;

        const outcome = applyProgress(state, { m: [[0, 1]], mr: [2], sr: [2, 3] });

        expect(outcome).toBe('applied');
        expect(state.pieceToGroup.get(2)!.rotation).toBe(270);
        expect(state.pieceToGroup.get(5)!.rotation).toBe(0);
    });

    it('quarter-turn mode is unchanged: mr: [2] decodes to 180°', () => {
        const state = fresh(123, 'quarter-turn');
        const outcome = applyProgress(state, { m: [[0, 1]], mr: [2] });
        expect(outcome).toBe('applied');
        const merged = state.groups.find((g) => g.pieces.size === 2);
        expect(merged!.rotation).toBe(180);
    });

    it('refuses a group that references a missing piece id', () => {
        const state = fresh(123);
        const outcome = applyProgress(state, { m: [[0, 999]] });
        expect(outcome).toBe('invalid-groups');
    });

    it('refuses a group of pieces that are not connected', () => {
        const state = fresh(123);
        const outcome = applyProgress(state, { m: [[0, 2]] });
        expect(outcome).toBe('invalid-groups');
    });

    it('leaves the groups untouched when a later merge entry is invalid, so a rejected link starts from scratch', () => {
        const state = fresh(123);
        const groupsBefore = [...state.groups];
        const placementsBefore = state.groups.map((g) => ({ position: { ...g.position }, rotation: g.rotation }));
        const pieceToGroupBefore = new Map(state.pieceToGroup);

        const outcome = applyProgress(state, { m: [[0, 1], [0, 999]], sr: [2, 1] });

        expect(outcome).toBe('invalid-groups');
        expect(state.groups).toHaveLength(groupsBefore.length);
        state.groups.forEach((g, i) => { expect(g).toBe(groupsBefore[i]); });
        expect(state.groups.map((g) => ({ position: g.position, rotation: g.rotation }))).toEqual(placementsBefore);
        expect(state.pieceToGroup).toEqual(pieceToGroupBefore);
    });

    it('applies progress whose digest matches the puzzle', () => {
        const state = fresh(123);

        expect(applyProgress(state, { m: [[0, 1]], d: mateDigest(state.pieces) })).toBe('applied');
        expect(state.groups.filter((g) => g.pieces.size === 2)).toHaveLength(1);
    });

    it('refuses progress made on a puzzle whose pieces fit together differently, and leaves the groups untouched', () => {
        const state = fresh(123);
        const groupsBefore = [...state.groups];
        const cutDifferently = createNewGame(
            'blank',
            { width: 400, height: 300 },
            { width: 800, height: 600 },
            { cols: 3, rows: 4 },
            { cutStyle: 'classic', seed: 123, rotationMode: 'none' },
        );

        expect(applyProgress(state, { m: [[0, 1]], d: mateDigest(cutDifferently.pieces) })).toBe('cut-differs');
        expect(state.groups).toHaveLength(groupsBefore.length);
        state.groups.forEach((g, i) => { expect(g).toBe(groupsBefore[i]); });
    });
});

function replaceWithAutoGroupPartition(state: GameState, mergedIds: number[]): void {
    const offsets = computeMergedOffsets(state.pieces, mergedIds);
    if (!offsets) throw new Error('Merged piece set is not connected');

    const newGroups: PieceGroup[] = [];
    let nextId = 0;
    const merged: PieceGroup = {
        id: nextId++,
        pieces: offsets,
        position: { x: 0, y: 0 },
        rotation: 0,
    };
    newGroups.push(merged);
    const absorbed = new Set(mergedIds);
    for (const piece of state.pieces) {
        if (absorbed.has(piece.id)) continue;
        newGroups.push({
            id: nextId++,
            pieces: new Map([[piece.id, { x: 0, y: 0 }]]),
            position: { x: 0, y: 0 },
            rotation: 0,
        });
    }
    replaceGroups(state, newGroups);
}

describe('applyProgress: starting auto-groups (Plan 3)', () => {
    it('does not duplicate a starting auto-group when its pieces appear in pr.m', () => {
        const state = fresh(123);
        replaceWithAutoGroupPartition(state, [0, 1]);
        const totalPieces = state.pieces.length;

        const outcome = applyProgress(state, { m: [[0, 1], [2, 3]] });
        expect(outcome).toBe('applied');

        const multiGroups = state.groups.filter((g) => g.pieces.size >= 2);
        expect(multiGroups.length).toBe(2);

        let countedPieces = 0;
        const seen = new Set<number>();
        for (const g of state.groups) {
            for (const pid of g.pieces.keys()) {
                expect(seen.has(pid)).toBe(false);
                seen.add(pid);
                countedPieces++;
            }
        }
        expect(countedPieces).toBe(totalPieces);

        for (const g of state.groups) {
            for (const pid of g.pieces.keys()) {
                expect(state.pieceToGroup.get(pid)).toBe(g);
            }
        }
    });

    it('replaces a starting auto-group with the reconstructed merged group', () => {
        const state = fresh(123);
        replaceWithAutoGroupPartition(state, [0, 1]);
        const startingAutoGroupId = state.pieceToGroup.get(0)!.id;

        const outcome = applyProgress(state, { m: [[0, 1]] });
        expect(outcome).toBe('applied');

        const groupContaining0 = state.pieceToGroup.get(0)!;
        expect(groupContaining0.id).not.toBe(startingAutoGroupId);
        expect(groupContaining0.pieces.size).toBe(2);
        expect(groupContaining0.pieces.has(1)).toBe(true);
    });

    it('restores progress that joins one piece of a starting auto-group and leaves the rest of that group single', () => {
        const state = fresh(123);
        replaceWithAutoGroupPartition(state, [0, 1]);

        const outcome = applyProgress(state, { m: [[1, 2]] });

        expect(outcome).toBe('applied');
        expect(pieceIdsGroupedWith(state, 1)).toEqual([1, 2]);
        expect(pieceIdsGroupedWith(state, 0)).toEqual([0]);
        expectEveryPieceInOneGroup(state);
    });

    it('splits a starting auto-group the progress does not list, because a link lists every joined group', () => {
        const state = fresh(123);
        replaceWithAutoGroupPartition(state, [0, 1]);

        const outcome = applyProgress(state, { m: [[2, 3]] });

        expect(outcome).toBe('applied');
        expect(pieceIdsGroupedWith(state, 0)).toEqual([0]);
        expect(pieceIdsGroupedWith(state, 1)).toEqual([1]);
        expectEveryPieceInOneGroup(state);
    });

    it('leaves each piece split off a starting auto-group where it lay in that group', () => {
        const state = fresh(123);
        replaceWithAutoGroupPartition(state, [0, 1]);
        const starting = state.pieceToGroup.get(0)!;
        starting.position = { x: 100, y: 50 };
        const lay = [0, 1].map((pid) => getWorldPosition({ x: 0, y: 0 }, pid, starting));

        const outcome = applyProgress(state, { m: [[2, 3]] });

        expect(outcome).toBe('applied');
        expect(state.pieceToGroup.get(0)!.position).toEqual(lay[0]);
        expect(state.pieceToGroup.get(1)!.position).toEqual(lay[1]);
        expect(lay[1]).not.toEqual(lay[0]);
    });

    it('opens a piece split off a starting auto-group upright unless sr lists it', () => {
        const state = fresh(123, 'quarter-turn');
        replaceWithAutoGroupPartition(state, [0, 1]);
        state.pieceToGroup.get(0)!.rotation = 180;

        const outcome = applyProgress(state, { m: [[2, 3]], sr: [1, 3] });

        expect(outcome).toBe('applied');
        expect(state.pieceToGroup.get(0)!.rotation).toBe(0);
        expect(state.pieceToGroup.get(1)!.rotation).toBe(270);
    });
});

function pieceIdsGroupedWith(state: GameState, pieceId: number): number[] {
    return [...state.pieceToGroup.get(pieceId)!.pieces.keys()].sort((a, b) => a - b);
}

function expectEveryPieceInOneGroup(state: GameState): void {
    const grouped = state.groups.flatMap((g) => [...g.pieces.keys()]).sort((a, b) => a - b);
    expect(grouped).toEqual(state.pieces.map((p) => p.id).sort((a, b) => a - b));
    expect(new Set(state.groups.map((g) => g.id)).size).toBe(state.groups.length);
}
