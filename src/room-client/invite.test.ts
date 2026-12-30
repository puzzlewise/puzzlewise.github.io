import { describe, expect, it } from 'vitest';
import { isInviteHash } from '../app/invite-hash.js';
import { inviteLink, parseInvite } from './invite.js';

const ROOM = '0123456789abcdef';
const KEY = '0123456789abcdef0123456789abcdef';

describe('invite links', () => {
    it('round-trips an invite through its link', () => {
        const link = inviteLink({ room: ROOM, key: KEY }, { origin: 'https://a.example', pathname: '/dev/' });
        expect(link).toBe(`https://a.example/dev/#r=${ROOM}.${KEY}`);
        expect(parseInvite(new URL(link).hash)).toEqual({ room: ROOM, key: KEY });
    });

    it.each(['', '#p=abc', '#r=', `#r=${ROOM}`, `#r=${ROOM}.${KEY}0`, `#r=${ROOM.toUpperCase()}.${KEY}`, `#r=${ROOM}.${KEY}&x=1`])(
        'refuses %s',
        (hash) => {
            expect(parseInvite(hash)).toBeNull();
        },
    );

    it.each([
        ['#r=', true],
        [`#r=${ROOM}.${KEY}`, true],
        ['#p=abc', false],
        ['', false],
    ])('recognizes the invite prefix in %s', (hash, expected) => {
        expect(isInviteHash(hash)).toBe(expected);
    });
});
