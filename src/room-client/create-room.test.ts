/**
 * @vitest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { createNewGame } from '../game/index.js';
import type { GameState } from '../model/types.js';
import { createRoom } from './create-room.js';
import { createRequestOf } from './room-game.js';

const BASE = new URL('https://rooms.example/');
const ROOM = '0123456789abcdef';
const KEY = 'fedcba9876543210fedcba9876543210';

describe('createRoom', () => {
    let state: GameState;
    let fetchMock: Mock<typeof fetch>;

    beforeEach(() => {
        state = createNewGame(
            'blank', { width: 600, height: 400 }, { width: 800, height: 600 }, { cols: 3, rows: 2 },
            { cutStyle: 'classic', seed: 20261230 },
        );
        fetchMock = vi.fn<typeof fetch>(async () => Response.json({ room: ROOM, key: KEY }, { status: 201 }));
        vi.stubGlobal('fetch', fetchMock);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('posts the puzzle as plain text and resolves the invite link', async () => {
        const order = state.groups.map(({ id }) => id).reverse();
        const before = structuredClone(state.groups);

        expect(await createRoom(state, order, BASE))
            .toBe(`${location.origin}${location.pathname}#r=${ROOM}.${KEY}`);

        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toEqual(new URL('https://rooms.example/rooms'));
        expect(init).toEqual({ method: 'POST', body: JSON.stringify(createRequestOf(state, order)) });
        expect(new Request(url, init).headers.get('content-type')).toBe('text/plain;charset=UTF-8');
        expect(state.groups).toEqual(before);
    });

    it('rejects without a room server address or a puzzle, sending nothing', async () => {
        await expect(createRoom(state, [], null)).rejects.toThrow('This version cannot open rooms');
        await expect(createRoom(undefined, [], BASE)).rejects.toThrow('There is no puzzle to share');

        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("keeps the browser's own error out of a network failure", async () => {
        fetchMock.mockRejectedValue(new TypeError('Failed to fetch https://rooms.example/rooms'));

        const error = await createRoom(state, [], BASE).catch((thrown: unknown) => thrown);

        expect((error as Error).message).toBe('The room server could not be reached');
        expect((error as Error).cause).toBeUndefined();
    });

    it.each([
        ['a refusal', () => Response.json({ room: ROOM, key: KEY }, { status: 503 }), 503],
        ['a body that is not JSON', () => new Response(`${KEY} oops`, { status: 201 }), 201],
        ['a body that is not an invite', () => Response.json({ room: 'x', key: KEY }, { status: 201 }), 201],
        ['an empty JSON body', () => new Response('null', { status: 201 }), 201],
    ])('names only the status for %s', async (_name, response, status) => {
        fetchMock.mockResolvedValue(response());

        const error = await createRoom(state, [], BASE).catch((thrown: unknown) => thrown);

        expect((error as Error).message).toBe(`The room server did not create a room (${status})`);
        expect((error as Error).cause).toBeUndefined();
    });
});
