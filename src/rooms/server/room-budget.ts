export const DAILY_BUDGET = 10_000;
export const DAILY_CREATES = 200;
export const CREATES_PER_ADDRESS = 10;
export const ADDRESS_WINDOW_MS = 600_000;

const DAY_MS = 86_400_000;

export type SpendKind = 'create' | 'connect';
export type SpendResult = 'ok' | 'closed-today' | 'creates-closed-today' | 'too-many';

export interface BudgetRow {
    day: number;
    used: number;
    creates: number;
}

export interface BudgetStore {
    read(): BudgetRow | null;
    write(day: number, used: number, creates: number): void;
}

export class RoomBudgetCore {
    private readonly store: BudgetStore;
    private readonly now: () => number;
    private readonly creates = new Map<string, number[]>();

    constructor(store: BudgetStore, now: () => number) {
        this.store = store;
        this.now = now;
    }

    spend(kind: SpendKind, address: string | null): SpendResult {
        const now = this.now();
        const limited = kind === 'create' && address !== null ? networkOf(address) : null;
        if (limited !== null) {
            this.forgetOld(now);
            if ((this.creates.get(limited)?.length ?? 0) >= CREATES_PER_ADDRESS) return 'too-many';
        }

        const day = Math.floor(now / DAY_MS);
        const row = this.store.read();
        const used = row?.day === day ? row.used : 0;
        const creates = row?.day === day ? row.creates : 0;
        if (used >= DAILY_BUDGET) return 'closed-today';
        if (kind === 'create' && creates >= DAILY_CREATES) return 'creates-closed-today';

        this.store.write(day, used + 1, kind === 'create' ? creates + 1 : creates);
        if (limited !== null) this.creates.set(limited, [...(this.creates.get(limited) ?? []), now]);

        return 'ok';
    }

    private forgetOld(now: number): void {
        for (const [address, times] of this.creates) {
            const recent = times.filter((at) => now - at <= ADDRESS_WINDOW_MS);
            if (recent.length === 0) this.creates.delete(address);
            else this.creates.set(address, recent);
        }
    }
}

function networkOf(address: string): string {
    if (address.includes('.') || !address.includes(':')) return address;

    const [head, tail] = address.split('::');
    const leading = head === '' ? [] : head.split(':');
    if (tail === undefined) return firstHalf(leading);

    const trailing = tail === '' ? [] : tail.split(':');
    const elided = Math.max(0, 8 - leading.length - trailing.length);

    return firstHalf([...leading, ...Array<string>(elided).fill('0'), ...trailing]);
}

function firstHalf(groups: string[]): string {
    return groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(':');
}
