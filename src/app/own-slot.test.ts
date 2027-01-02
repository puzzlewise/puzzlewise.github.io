/**
 * @vitest-environment jsdom
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createOwnSlot } from './own-slot.js';
import { loadSavedGame, saveNewPuzzle } from '../persistence/index.js';
import { GAME_CONTEXT_KEY } from '../analytics/game-context.js';
import { makeSavedGameState } from '../test-helpers/fixtures.js';
import type { SerializedViewport } from '../persistence/index.js';
import type { GameState } from '../model/types.js';

describe('createOwnSlot', () => {
    let current: GameState | undefined;
    let playable: boolean;
    let inRoom: boolean;
    let selection: Set<number>;
    let viewport: SerializedViewport;
    let flushSave: ReturnType<typeof vi.fn<() => void>>;

    beforeEach(() => {
        localStorage.clear();
        current = makeSavedGameState();
        playable = true;
        inRoom = false;
        selection = new Set([0]);
        viewport = { scale: 2, offset: { x: 10, y: 20 } };
        flushSave = vi.fn();
    });

    function slot(readCurrent: () => GameState | undefined = () => current) {
        return createOwnSlot({
            session: { current: readCurrent, hasPlayableGame: () => playable },
            inRoom: () => inRoom,
            selectedGroupIds: () => selection,
            viewport: () => viewport,
            flushSave,
        });
    }

    function storeOtherPuzzle(): void {
        saveNewPuzzle({ ...makeSavedGameState(), imageUrl: 'stored.jpg' }, []);
    }

    it('flushes the pending save before reading the state', () => {
        const readCurrent = vi.fn(() => current);
        slot(readCurrent).park();
        expect(flushSave).toHaveBeenCalledOnce();
        expect(flushSave.mock.invocationCallOrder[0]).toBeLessThan(readCurrent.mock.invocationCallOrder[0]);
    });

    it('returns the parked game as it was, even when storage holds a different puzzle', () => {
        const own = current;
        const parked = slot();
        parked.park();
        storeOtherPuzzle();
        current = makeSavedGameState();
        selection.clear();
        viewport.scale = 5;
        viewport.offset.x = 99;

        const outcome = parked.load();

        expect(outcome).toEqual({
            status: 'ok',
            state: own,
            selection: [0],
            viewport: { scale: 2, offset: { x: 10, y: 20 } },
        });
        expect(outcome.status === 'ok' && outcome.state).toBe(own);
    });

    it('returns the parked game when storage holds nothing', () => {
        const parked = slot();
        parked.park();
        expect(parked.load()).toMatchObject({ status: 'ok', state: current });
        expect(parked.isEmpty()).toBe(false);
    });

    it('keeps the earlier parked game when there is nothing playable to park', () => {
        const own = current;
        const parked = slot();
        parked.park();
        playable = false;
        current = undefined;
        parked.park();
        const outcome = parked.load();
        expect(outcome.status === 'ok' && outcome.state).toBe(own);
        expect(flushSave).toHaveBeenCalledOnce();
    });

    it('parks nothing while a room is on screen', () => {
        inRoom = true;
        const parked = slot();
        parked.park();
        expect(parked.load()).toEqual({ status: 'empty' });
        expect(flushSave).not.toHaveBeenCalled();
    });

    it('reads storage again once an own puzzle is shown', () => {
        const parked = slot();
        parked.park();
        storeOtherPuzzle();
        parked.shown();
        const outcome = parked.load();
        expect(outcome.status === 'ok' && outcome.state.imageUrl).toBe('stored.jpg');
    });

    it('empties the slot, the saved game and its game context once the puzzle moved', () => {
        storeOtherPuzzle();
        localStorage.setItem(GAME_CONTEXT_KEY, '{}');
        const parked = slot();
        parked.park();

        parked.moved(current!.seed);

        expect(parked.load()).toEqual({ status: 'empty' });
        expect(loadSavedGame()).toEqual({ status: 'empty' });
        expect(localStorage.getItem(GAME_CONTEXT_KEY)).toBeNull();
        expect(parked.isEmpty()).toBe(true);
    });

    it('leaves a saved game that belongs to another puzzle, and its game context, once the puzzle moved', () => {
        saveNewPuzzle({ ...makeSavedGameState(), seed: 2, imageUrl: 'stored.jpg' }, []);
        localStorage.setItem(GAME_CONTEXT_KEY, '{}');
        const parked = slot();
        parked.park();

        parked.moved(1);

        const outcome = parked.load();
        expect(outcome.status === 'ok' && outcome.state.imageUrl).toBe('stored.jpg');
        expect(localStorage.getItem(GAME_CONTEXT_KEY)).toBe('{}');
        expect(parked.isEmpty()).toBe(false);
    });

    it('is not empty with only a saved game', () => {
        expect(slot().isEmpty()).toBe(true);
        storeOtherPuzzle();
        expect(slot().isEmpty()).toBe(false);
    });
});
