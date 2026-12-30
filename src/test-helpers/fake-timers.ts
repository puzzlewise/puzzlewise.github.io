export class FakeTimers {
    private now = 0;
    private next = 0;
    private readonly pending = new Map<number, { at: number; fn: () => void }>();

    set = (fn: () => void, ms: number): number => {
        this.pending.set(++this.next, { at: this.now + ms, fn });
        return this.next;
    };
    clear = (handle: unknown): void => {
        this.pending.delete(handle as number);
    };
    advance(ms: number): void {
        const until = this.now + ms;
        for (;;) {
            const due = [...this.pending].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
            if (!due) break;
            const [handle, timer] = due;
            this.pending.delete(handle);
            this.now = timer.at;
            timer.fn();
        }
        this.now = until;
    }
    get size(): number {
        return this.pending.size;
    }
}
