import { describe, expect, it } from 'vitest';
import { buildGroupIndexes, buildPiecesById, removeGroup } from './helpers.js';
import type { GameState, PieceGroup } from './types.js';
import { deserializeState, recombine, serializeProgress, serializeState, serializeStatic } from '../persistence/serialization.js';
import { makeGameState, makeRectPiece } from '../test-helpers/fixtures.js';

function threeSoloGroupsState(): GameState {
    const pieces = [0, 1, 2].map((id) => makeRectPiece({ id }));
    const groups: PieceGroup[] = pieces.map((piece) => ({
        id: piece.id + 10,
        pieces: new Map([[piece.id, { x: 0, y: 0 }]]),
        position: { x: piece.id * 150, y: 0 },
        rotation: 0,
    }));
    return makeGameState({ pieces, groups });
}

function expectIndexesRebuiltFrom(state: GameState): void {
    const rebuilt = buildGroupIndexes(state.groups);
    expect([...state.groupsById.entries()]).toEqual([...rebuilt.groupsById.entries()]);
    expect([...state.pieceToGroup.entries()]).toEqual([...rebuilt.pieceToGroup.entries()]);
    expect([...state.piecesById.entries()]).toEqual([...buildPiecesById(state.pieces).entries()]);
    expect(state.groupsById.size).toBeGreaterThan(0);
}

describe('derived GameState indexes', () => {
    it('rebuilds piecesById, groupsById and pieceToGroup in deserializeState because they are derived indexes', () => {
        const state = threeSoloGroupsState();
        const blob = JSON.parse(JSON.stringify(serializeState(state)));

        expectIndexesRebuiltFrom(deserializeState(blob));
    });

    it('rebuilds piecesById, groupsById and pieceToGroup in recombine because they are derived indexes', () => {
        const state = threeSoloGroupsState();
        const staticBlob = JSON.parse(JSON.stringify(serializeStatic(state)));
        const progress = JSON.parse(JSON.stringify(serializeProgress(state)));

        expectIndexesRebuiltFrom(recombine(staticBlob, progress));
    });

    it('keeps the indexes equal to a rebuild after removeGroup', () => {
        const state = threeSoloGroupsState();

        removeGroup(state, 11);

        expectIndexesRebuiltFrom(state);
        expect(state.groupsById.has(11)).toBe(false);
        expect(state.pieceToGroup.has(1)).toBe(false);
    });
});
