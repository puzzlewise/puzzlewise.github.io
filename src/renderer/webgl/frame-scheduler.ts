export interface FrameHost {
    requestAnimationFrame(callback: (now: number) => void): number;
    cancelAnimationFrame(handle: number): void;
    queueMicrotask(callback: () => void): void;
}

export interface FrameWork {
    draw(inFrame: boolean): void;
    tick(now: number): boolean;
}

export class FrameScheduler {
    private readonly host: FrameHost;
    private readonly work: FrameWork;
    private drawQueued = false;
    private frameHandle: number | null = null;

    constructor(host: FrameHost, work: FrameWork) {
        this.host = host;
        this.work = work;
    }

    drawAfterTask(): void {
        if (this.drawQueued) return;
        this.drawQueued = true;
        this.host.queueMicrotask(() => {
            this.drawQueued = false;
            this.work.draw(false);
        });
    }

    drawNextFrame(): void {
        if (this.frameHandle !== null) return;
        this.frameHandle = this.host.requestAnimationFrame(this.onFrame);
    }

    cancel(): void {
        if (this.frameHandle !== null) this.host.cancelAnimationFrame(this.frameHandle);
        this.frameHandle = null;
    }

    private readonly onFrame = (now: number): void => {
        this.frameHandle = null;
        const animating = this.work.tick(now);
        this.work.draw(true);
        if (animating) this.drawNextFrame();
    };
}
