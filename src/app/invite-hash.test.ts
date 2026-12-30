/**
 * @vitest-environment jsdom
 */

import { afterEach, describe, expect, it } from 'vitest';
import { takeInviteHash } from './invite-hash.js';

describe('takeInviteHash', () => {
    afterEach(() => history.replaceState(null, '', '/'));

    it('takes an invite, readable or not, out of the address bar', () => {
        history.replaceState(null, '', '/dev/?a=1#r=anything');

        expect(takeInviteHash()).toBe('#r=anything');

        expect(location.pathname + location.search + location.hash).toBe('/dev/?a=1');
        expect(takeInviteHash()).toBeNull();
    });

    it.each(['', '#p=abc'])('leaves the hash %s alone', (hash) => {
        history.replaceState(null, '', `/${hash}`);

        expect(takeInviteHash()).toBeNull();

        expect(location.hash).toBe(hash);
    });
});
