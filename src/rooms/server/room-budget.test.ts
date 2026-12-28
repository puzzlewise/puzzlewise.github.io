import { describe, expect, it } from 'vitest';
import {
    ADDRESS_WINDOW_MS,
    CREATES_PER_ADDRESS,
    DAILY_BUDGET,
    DAILY_CREATES,
    RoomBudgetCore,
} from './room-budget.js';

const DAY_MS = 86_400_000;

function budget() {
    let row: { day: number; used: number; creates: number } | null = null;
    let writes = 0;
    let now = Date.UTC(2026, 11, 27, 12);
    const core = new RoomBudgetCore(
        { read: () => row, write: (day, used, creates) => { row = { day, used, creates }; writes += 1; } },
        () => now,
    );
    return {
        core,
        used: () => row?.used ?? 0,
        writes: () => writes,
        seed: (used: number, creates = 0) => { row = { day: Math.floor(now / DAY_MS), used, creates }; },
        advance: (ms: number) => { now += ms; },
    };
}

describe('the daily budget', () => {
    it('counts each accepted create and connect', () => {
        const b = budget();

        expect(b.core.spend('connect', '203.0.113.1')).toBe('ok');
        expect(b.core.spend('create', '203.0.113.1')).toBe('ok');
        expect(b.used()).toBe(2);
    });

    it('closes at the budget for the rest of the UTC day without writing, and reopens the next day', () => {
        const b = budget();
        b.seed(DAILY_BUDGET - 1);

        expect(b.core.spend('connect', null)).toBe('ok');
        const writes = b.writes();
        expect(b.core.spend('connect', null)).toBe('closed-today');
        expect(b.core.spend('create', null)).toBe('closed-today');
        expect(b.writes()).toBe(writes);

        b.advance(DAY_MS);
        expect(b.core.spend('connect', null)).toBe('ok');
        expect(b.used()).toBe(1);
    });

    it('closes room creation at its own allowance while connects carry on, and reopens the next day', () => {
        const b = budget();
        b.seed(DAILY_CREATES - 1, DAILY_CREATES - 1);

        expect(b.core.spend('create', null)).toBe('ok');
        const writes = b.writes();
        expect(b.core.spend('create', null)).toBe('creates-closed-today');
        expect(b.writes()).toBe(writes);
        expect(b.core.spend('connect', null)).toBe('ok');
        expect(b.used()).toBe(DAILY_CREATES + 1);

        b.advance(DAY_MS);
        expect(b.core.spend('create', null)).toBe('ok');
    });

    it('answers a create with the whole budget closed when both limits are spent', () => {
        const b = budget();
        b.seed(DAILY_BUDGET, DAILY_CREATES);

        expect(b.core.spend('create', null)).toBe('closed-today');
    });

    it('does not count a connect against the creation allowance', () => {
        const b = budget();

        for (let i = 0; i <= DAILY_CREATES; i++) expect(b.core.spend('connect', null)).toBe('ok');
        expect(b.core.spend('create', null)).toBe('ok');
    });
});

describe('the creation limit per address', () => {
    it('refuses the eleventh create without spending, and forgets after the window', () => {
        const b = budget();
        for (let i = 0; i < CREATES_PER_ADDRESS; i++) expect(b.core.spend('create', '203.0.113.1')).toBe('ok');

        expect(b.core.spend('create', '203.0.113.1')).toBe('too-many');
        expect(b.used()).toBe(CREATES_PER_ADDRESS);
        expect(b.core.spend('create', '203.0.113.2')).toBe('ok');
        expect(b.core.spend('connect', '203.0.113.1')).toBe('ok');

        b.advance(ADDRESS_WINDOW_MS + 1);
        expect(b.core.spend('create', '203.0.113.1')).toBe('ok');
    });

    it('does not count a create refused for the day against the address', () => {
        const b = budget();
        b.seed(DAILY_BUDGET);

        for (let i = 0; i <= CREATES_PER_ADDRESS; i++) expect(b.core.spend('create', '203.0.113.1')).toBe('closed-today');
    });

    it('does not apply when the address is unknown', () => {
        const b = budget();

        for (let i = 0; i <= CREATES_PER_ADDRESS; i++) expect(b.core.spend('create', null)).toBe('ok');
    });

    it('counts every address of one IPv6 network against the same limit, however the address is written', () => {
        const b = budget();
        const sameNetwork = ['2001:db8::1', '2001:db8:0:0:ffff::2', '2001:0db8:0000:0000:1:2:3:4', '2001:DB8::abcd'];
        for (let i = 0; i < CREATES_PER_ADDRESS; i++) {
            expect(b.core.spend('create', sameNetwork[i % sameNetwork.length])).toBe('ok');
        }

        expect(b.core.spend('create', '2001:db8::ffff:ffff:ffff:ffff')).toBe('too-many');
    });

    it('keeps two IPv6 networks apart', () => {
        const b = budget();
        for (let i = 0; i < CREATES_PER_ADDRESS; i++) expect(b.core.spend('create', '2001:db8:0:1::1')).toBe('ok');

        expect(b.core.spend('create', '2001:db8:0:2::1')).toBe('ok');
        expect(b.core.spend('create', '2001:db8:0:1::2')).toBe('too-many');
    });

    it('keeps an IPv4 address written inside an IPv6 one apart from the others', () => {
        const b = budget();
        for (let i = 0; i < CREATES_PER_ADDRESS; i++) expect(b.core.spend('create', '::ffff:203.0.113.1')).toBe('ok');

        expect(b.core.spend('create', '::ffff:203.0.113.2')).toBe('ok');
        expect(b.core.spend('create', '::ffff:203.0.113.1')).toBe('too-many');
    });
});
