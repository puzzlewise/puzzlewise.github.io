import { describe, it, expect } from 'vitest';
import {
    creditFor,
    creditsEqual,
    creditText,
    fallbackCredit,
    normalizeCredit,
} from './credit.js';

const attr = {
    photographerName: 'Ada',
    photographerUrl: 'https://unsplash.com/@ada?utm_source=puzzle&utm_medium=referral',
    photoUrl: 'https://unsplash.com/photos/x?utm_source=puzzle&utm_medium=referral',
};

describe('fallbackCredit', () => {
    it('reproduces the Unsplash line', () => {
        expect(fallbackCredit(attr)).toEqual([
            { text: 'Photo by ' },
            { text: 'Ada', href: attr.photographerUrl, role: 'photographer' },
            { text: ' on ' },
            { text: 'Unsplash', href: attr.photoUrl, role: 'photo' },
        ]);
        expect(creditText(fallbackCredit(attr))).toBe('Photo by Ada on Unsplash');
    });
});

describe('normalizeCredit', () => {
    it('keeps a valid credit and drops unknown keys', () => {
        expect(normalizeCredit([
            { text: 'by ', x: 1 },
            { text: 'Bo', href: 'https://e.org/bo', role: 'photographer' },
        ])).toEqual([
            { text: 'by ' },
            { text: 'Bo', href: 'https://e.org/bo', role: 'photographer' },
        ]);
    });

    it.each([
        ['non-array', { text: 'a' }],
        ['empty array', []],
        ['too many segments', Array.from({ length: 9 }, () => ({ text: 'a' }))],
        ['text too long', [{ text: 'a'.repeat(201) }]],
        ['non-string text', [{ text: 1 }]],
        ['unsafe href', [{ text: 'a', href: 'javascript:alert(1)' }]],
        ['non-string href', [{ text: 'a', href: 5 }]],
        ['unknown role', [{ text: 'a', role: 'admin' }]],
        ['null segment', [null]],
    ])('rejects %s as a whole', (_, value) => {
        expect(normalizeCredit(value)).toBeUndefined();
    });

    it('accepts exactly 8 segments of 200 characters', () => {
        expect(normalizeCredit(Array.from({ length: 8 }, () => ({ text: 'a'.repeat(200) })))).toHaveLength(8);
    });
});

describe('creditFor', () => {
    it('falls back when credit is absent or invalid', () => {
        expect(creditFor(attr)).toEqual(fallbackCredit(attr));
        expect(creditFor({ ...attr, credit: 'junk' as never })).toEqual(fallbackCredit(attr));
        const custom = [{ text: 'CC BY-SA 4.0', href: 'https://creativecommons.org/licenses/by-sa/4.0/' }];
        expect(creditFor({ ...attr, credit: custom })).toEqual(custom);
    });
});

describe('creditsEqual', () => {
    it('compares text, href and role per segment', () => {
        expect(creditsEqual(fallbackCredit(attr), fallbackCredit(attr))).toBe(true);
        expect(creditsEqual(
            fallbackCredit(attr),
            fallbackCredit({ ...attr, photoUrl: 'https://unsplash.com/photos/y' }),
        )).toBe(false);
        expect(creditsEqual([{ text: 'a' }], [{ text: 'a', role: 'photo' }])).toBe(false);
        expect(creditsEqual([{ text: 'a' }], [{ text: 'a' }, { text: 'b' }])).toBe(false);
    });
});
