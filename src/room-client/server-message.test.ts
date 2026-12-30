import { describe, expect, it } from 'vitest';
import {
    COORDINATE_BOUND,
    MAX_DEFINITION_CHARS,
    MAX_MESSAGE_CHARS,
    MAX_PIECES,
    MAX_PLAYERS,
    type ServerMessage,
} from '../rooms/protocol.js';
import { parseServerMessage } from './server-message.js';

const definition = { t: 'definition', definition: 'definition-for-tests', digest: '0123456789abcdef' };
const snapshot = {
    t: 'snapshot',
    acked: 0,
    groups: [[0, 1.5, -2, 90, [0, 1]], [2, 0, 0, 0, [2]]],
    order: [2, 0],
    holds: [[2, 1]],
    players: [0, 1],
    you: 0,
};
const ack = { t: 'ack', n: 1, skipped: [[1, 5, 6, 0]] };
const grab = { t: 'grab', by: 1, groups: [1, 2], raised: [2] };
const move = { t: 'move', groups: [[1, 5, 6, 0]] };
const commit = { t: 'commit', by: 0, groups: [[1, 5, 6, 0]], merges: [[1, 0]], raised: [0], released: [] };
const joined = { t: 'joined', color: MAX_PLAYERS - 1 };
const left = { t: 'left', color: 0 };

const EXAMPLES = [definition, snapshot, ack, grab, move, commit, joined, left] as ServerMessage[];

function without(message: object, field: string): object {
    return Object.fromEntries(Object.entries(message).filter(([name]) => name !== field));
}

const tooMany = <T>(entry: T): T[] => Array.from({ length: MAX_PIECES + 1 }, () => entry);

describe('parseServerMessage', () => {
    it.each(EXAMPLES)('reads a $t message', (message) => {
        expect(parseServerMessage(JSON.stringify(message))).toEqual(message);
    });

    it.each(EXAMPLES)('drops unknown fields from a $t message', (message) => {
        expect(parseServerMessage(JSON.stringify({ ...message, extra: 1 }))).toStrictEqual(message);
    });

    const MISSING: [string, object][] = EXAMPLES.flatMap((message) =>
        Object.keys(message).map((field): [string, object] => [`${message.t} without ${field}`, without(message, field)]),
    );

    const REFUSED: [string, unknown][] = [
        ['null', null],
        ['an array', [joined]],
        ['an unknown type', { t: 'hello' }],
        ...MISSING,
        ['a definition that is not text', { ...definition, definition: 5 }],
        ['a definition that is too long', { ...definition, definition: 'x'.repeat(MAX_DEFINITION_CHARS + 1) }],
        ['a short digest', { ...definition, digest: '0123456789abcde' }],
        ['a digest that is not hex', { ...definition, digest: '0123456789abcdeg' }],
        ['a digest that is not text', { ...definition, digest: ['0123456789abcdef'] }],
        ['a negative acked count', { ...snapshot, acked: -1 }],
        ['a fractional acked count', { ...snapshot, acked: 0.5 }],
        ['a group without pieces', { ...snapshot, groups: [[0, 0, 0, 0]] }],
        ['a group with a bad piece id', { ...snapshot, groups: [[0, 0, 0, 0, [-1]]] }],
        ['a group with too many pieces', { ...snapshot, groups: [[0, 0, 0, 0, tooMany(0)]] }],
        ['a bad id in the order', { ...snapshot, order: [-1] }],
        ['a hold by a color out of range', { ...snapshot, holds: [[2, MAX_PLAYERS]] }],
        ['a hold with a bad group id', { ...snapshot, holds: [[-1, 0]] }],
        ['a player color out of range', { ...snapshot, players: [0, MAX_PLAYERS] }],
        ['a recipient who is not a player', { ...snapshot, you: 2 }],
        ['an ack of nothing', { ...ack, n: 0 }],
        ['a color out of range', { ...commit, by: MAX_PLAYERS }],
        ['a negative color', { ...joined, color: -1 }],
        ['a fractional color', { ...left, color: 0.5 }],
        ['a coordinate out of range', { ...move, groups: [[1, COORDINATE_BOUND * 10, 0, 0]] }],
        ['a rotation that is not a number', { ...move, groups: [[1, 0, 0, '0']] }],
        ['a transform that is too long', { ...move, groups: [[1, 0, 0, 0, 0]] }],
        ['a negative id', { ...grab, groups: [-1] }],
        ['a bad id in a merge', { ...commit, merges: [[1, -1]] }],
        ['a merge that is too short', { ...commit, merges: [[1]] }],
        ['too many moved groups', { ...move, groups: tooMany([1, 0, 0, 0]) }],
        ['too many snapshot groups', { ...snapshot, groups: tooMany([0, 0, 0, 0, [0]]) }],
        ['too many released ids', { ...commit, released: tooMany(1) }],
    ];

    it.each(REFUSED)('refuses %s', (_name, message) => {
        expect(parseServerMessage(JSON.stringify(message))).toBeNull();
    });

    it('refuses text that is not JSON', () => {
        expect(parseServerMessage('nope')).toBeNull();
    });

    it('refuses text longer than a message may be', () => {
        const text = JSON.stringify(joined);

        expect(parseServerMessage(text.padEnd(MAX_MESSAGE_CHARS))).toEqual(joined);
        expect(parseServerMessage(text.padEnd(MAX_MESSAGE_CHARS + 1))).toBeNull();
    });
});
