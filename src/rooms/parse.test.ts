import { describe, expect, it } from 'vitest';
import { parseClientMessage, parseCreateRequest } from './parse.js';
import { MAX_DEFINITION_CHARS, MAX_MESSAGE_CHARS } from './protocol.js';
import { createRequest, gridMates } from './testing/room-fixtures.js';

describe('parseClientMessage', () => {
    const ACCEPTED: [string, unknown][] = [
        ['ready', { t: 'ready' }],
        ['grab', { t: 'grab', n: 1, groups: [3, 1], raised: [1] }],
        ['move', { t: 'move', groups: [[3, 1.5, -2, 370]] }],
        ['a commit with everything', { t: 'commit', n: 2, groups: [[3, 1, 2, 0]], merges: [[3, 1], [1, 4]], raised: [4] }],
        ['a commit that only raises', { t: 'commit', n: 3, groups: [], merges: [], raised: [2] }],
    ];

    it.each(ACCEPTED)('accepts %s', (_name, message) => {
        expect(parseClientMessage(JSON.stringify(message))).toEqual(message);
    });

    it('keeps only the fields it knows', () => {
        expect(parseClientMessage('{"t":"ready","extra":1}')).toEqual({ t: 'ready' });
    });

    const REJECTED: [string, string][] = [
        ['text that is not JSON', '{'],
        ['null', 'null'],
        ['an array', '[]'],
        ['an unknown type', '{"t":"keepalive"}'],
        ['a grab without a number', '{"t":"grab","groups":[1],"raised":[]}'],
        ['a number of zero', '{"t":"grab","n":0,"groups":[1],"raised":[]}'],
        ['a fractional number', '{"t":"grab","n":1.5,"groups":[1],"raised":[]}'],
        ['a grab of nothing', '{"t":"grab","n":1,"groups":[],"raised":[]}'],
        ['a repeated group', '{"t":"grab","n":1,"groups":[1,1],"raised":[]}'],
        ['a negative group id', '{"t":"grab","n":1,"groups":[-1],"raised":[]}'],
        ['raised that is not a list', '{"t":"grab","n":1,"groups":[1],"raised":1}'],
        ['a move of nothing', '{"t":"move","groups":[]}'],
        ['a transform that is too short', '{"t":"move","groups":[[1,2,3]]}'],
        ['a transform with a string', '{"t":"move","groups":[[1,"2",3,0]]}'],
        ['a number too large to be finite', '{"t":"move","groups":[[1,1e400,0,0]]}'],
        ['a coordinate beyond the bound', '{"t":"move","groups":[[1,1000001,0,0]]}'],
        ['two transforms for one group', '{"t":"move","groups":[[1,0,0,0],[1,5,5,0]]}'],
        ['a merge of a group into itself', '{"t":"commit","n":1,"groups":[],"merges":[[2,2]],"raised":[]}'],
        ['a merge that is not a pair', '{"t":"commit","n":1,"groups":[],"merges":[[2]],"raised":[]}'],
        ['a commit without merges', '{"t":"commit","n":1,"groups":[],"raised":[]}'],
        ['text longer than the limit', JSON.stringify({ t: 'ready', pad: 'x'.repeat(MAX_MESSAGE_CHARS) })],
    ];

    it.each(REJECTED)('rejects %s', (_name, text) => {
        expect(parseClientMessage(text)).toBeNull();
    });
});

describe('parseCreateRequest', () => {
    it('accepts a valid request and returns the table in canonical form', () => {
        const request = { ...createRequest(), groups: [[9, 0, 0, 0, [1, 0]], [2, 0, 0, 0, [2]], [3, 0, 0, 0, [5, 4, 3]]], order: [3, 9, 2] };

        expect(parseCreateRequest(JSON.stringify(request))).toEqual({
            ok: true,
            request: {
                v: 1,
                definition: 'definition-for-tests',
                mates: gridMates(3, 2),
                groups: [[2, 0, 0, 0, [2]], [3, 0, 0, 0, [3, 4, 5]], [9, 0, 0, 0, [0, 1]]],
                order: [3, 9, 2],
            },
        });
    });

    const REFUSED: [string, unknown, object][] = [
        ['another protocol version', { ...createRequest(), v: 2 }, { error: 'update' }],
        ['a missing version', { ...createRequest(), v: undefined }, { error: 'invalid', detail: 'body' }],
        ['a definition that is too long', { ...createRequest(), definition: 'x'.repeat(MAX_DEFINITION_CHARS + 1) }, { error: 'too-large' }],
        ['an empty definition', { ...createRequest(), definition: '' }, { error: 'invalid', detail: 'definition' }],
        ['a definition that is not text', { ...createRequest(), definition: 5 }, { error: 'invalid', detail: 'definition' }],
        ['an invalid mate graph', { ...createRequest(), mates: [[0, [1]], [1, []]] }, { error: 'invalid', detail: 'mates' }],
        ['groups that do not cover the pieces', { ...createRequest(), groups: [[0, 0, 0, 0, [0]]], order: [0] }, { error: 'invalid', detail: 'table' }],
    ];

    it.each(REFUSED)('refuses %s', (_name, request, refusal) => {
        expect(parseCreateRequest(JSON.stringify(request))).toStrictEqual({ ok: false, ...refusal });
    });

    it('refuses text that is not JSON', () => {
        expect(parseCreateRequest('nope')).toStrictEqual({ ok: false, error: 'invalid', detail: 'body' });
    });
});
