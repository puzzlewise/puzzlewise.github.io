export class FakeSocket {
    sent: string[] = [];
    closed = false;
    private readonly listeners = new Map<string, ((event: unknown) => void)[]>();

    addEventListener(type: string, listener: (event: unknown) => void): void {
        this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
    }
    send(data: string): void {
        this.sent.push(data);
    }
    close(): void {
        this.closed = true;
    }
    open(): void {
        this.emit('open', {});
    }
    message(data: unknown): void {
        this.emit('message', { data });
    }
    closeWith(code: number): void {
        this.emit('close', { code });
    }
    fail(): void {
        this.emit('error', {});
    }
    private emit(type: string, event: unknown): void {
        for (const listener of this.listeners.get(type) ?? []) listener(event);
    }
}
