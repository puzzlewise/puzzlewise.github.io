export class FakeFrames {
    time = 0;
    private waiting: (() => void)[] = [];

    now = (): number => this.time;
    requestFrame = (callback: () => void): void => {
        this.waiting.push(callback);
    };
    advance(ms: number): void {
        this.time += ms;
        for (const callback of this.waiting.splice(0)) callback();
    }
    get size(): number {
        return this.waiting.length;
    }
}
