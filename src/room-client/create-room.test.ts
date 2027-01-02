import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { CreateFailure } from '../app/room-entry.js';
import { reportRoom } from '../app/room-report.js';
import { createNewGame } from '../game/index.js';
import type { GameState } from '../model/types.js';
import { createRoom } from './create-room.js';
import { createRequestOf } from './room-game.js';

vi.mock('../app/room-report.js', () => ({ reportRoom: vi.fn() }));

const BASE = new URL('https://rooms.example/');
const ROOM = '0123456789abcdef';
const KEY = 'fedcba9876543210fedcba9876543210';
const LIVE = new AbortController().signal;

describe('createRoom', () => {
    let state: GameState;
    let fetchMock: Mock<typeof fetch>;

    beforeEach(() => {
        vi.mocked(reportRoom).mockClear();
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

    it('posts the puzzle as plain text and resolves the invite', async () => {
        const order = state.groups.map(({ id }) => id).reverse();
        const before = structuredClone(state.groups);

        expect(await createRoom(state, order, BASE, LIVE)).toEqual({ invite: { room: ROOM, key: KEY } });

        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toEqual(new URL('https://rooms.example/rooms'));
        expect(init).toEqual({ method: 'POST', body: JSON.stringify(createRequestOf(state, order)), signal: LIVE });
        expect(new Request(url, init).headers.get('content-type')).toBe('text/plain;charset=UTF-8');
        expect(state.groups).toEqual(before);
        expect(reportRoom).not.toHaveBeenCalled();
    });

    it('answers unreachable when the request fails, and reports the error', async () => {
        const error = new TypeError('Failed to fetch');
        fetchMock.mockRejectedValue(error);

        expect(await createRoom(state, [], BASE, LIVE)).toEqual({ failed: 'unreachable' });

        expect(reportRoom).toHaveBeenCalledExactlyOnceWith('failed', 'create', error);
    });

    it('answers refused for a puzzle that cannot be encoded, and sends nothing', async () => {
        state.seed = Number.NaN;

        expect(await createRoom(state, [], BASE, LIVE)).toEqual({ failed: 'refused' });

        expect(reportRoom).toHaveBeenCalledExactlyOnceWith('failed', 'create', expect.any(Error));
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each<[string, () => Response, CreateFailure, number]>([
        ['rooms closed for the day', () => Response.json({ error: 'closed-today' }, { status: 503 }), 'closed-today', 503],
        ['too many rooms', () => Response.json({ error: 'too-many' }, { status: 429 }), 'too-many', 429],
        ['an outdated app', () => Response.json({ error: 'update' }, { status: 426 }), 'update', 426],
        ['a puzzle the server finds invalid', () => Response.json({ error: 'invalid' }, { status: 400 }), 'refused', 400],
        ['a puzzle that is too large', () => Response.json({ error: 'too-large' }, { status: 413 }), 'refused', 413],
        ['a site the server does not serve', () => Response.json({ error: 'origin' }, { status: 403 }), 'unknown', 403],
        ['a reason it does not know', () => Response.json({ error: 'toString' }, { status: 400 }), 'unknown', 400],
        ['a 503 that gives no reason', () => new Response('<html></html>', { status: 503 }), 'unknown', 503],
        ['a 429 that gives no reason', () => new Response(null, { status: 429 }), 'unknown', 429],
        ['a 426 whose reason is not text', () => Response.json({ error: 426 }, { status: 426 }), 'unknown', 426],
        ['a success that is not a 201', () => Response.json({ room: ROOM, key: KEY }), 'unknown', 200],
    ])('names the reason for %s, and reports only the status', async (_name, response, failed, status) => {
        fetchMock.mockResolvedValue(response());

        expect(await createRoom(state, [], BASE, LIVE)).toEqual({ failed });

        expect(reportRoom).toHaveBeenCalledExactlyOnceWith('failed', 'create', status);
    });

    it.each<[string, () => Response]>([
        ['a body that is not JSON', () => new Response(`${KEY} oops`, { status: 201 })],
        ['a body that is not an invite', () => Response.json({ room: 'x', key: KEY }, { status: 201 })],
        ['an empty JSON body', () => new Response('null', { status: 201 })],
    ])('reports a created room it cannot read the invite of, without its body: %s', async (_name, response) => {
        fetchMock.mockResolvedValue(response());

        expect(await createRoom(state, [], BASE, LIVE)).toEqual({ failed: 'unknown' });

        expect(reportRoom).toHaveBeenCalledExactlyOnceWith('failed', 'create', new Error('unreadable invite'));
    });

    it('stops the request when the create is canceled, and reports nothing', async () => {
        const canceling = new AbortController();
        fetchMock.mockImplementation((_url, init) => new Promise((_resolve, reject) => {
            init!.signal!.addEventListener('abort', () => reject(new DOMException('canceled', 'AbortError')));
        }));
        const creating = createRoom(state, [], BASE, canceling.signal);
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

        canceling.abort();

        expect(await creating).toBeNull();
        expect(reportRoom).not.toHaveBeenCalled();
    });

    it('reports nothing when the create is canceled while the answer is read', async () => {
        const canceling = new AbortController();
        fetchMock.mockResolvedValue({
            status: 201,
            async json() {
                canceling.abort();
                throw new DOMException('canceled', 'AbortError');
            },
        } as unknown as Response);

        expect(await createRoom(state, [], BASE, canceling.signal)).toBeNull();

        expect(reportRoom).not.toHaveBeenCalled();
    });
});
