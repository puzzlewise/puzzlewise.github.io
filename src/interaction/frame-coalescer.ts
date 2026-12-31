export interface FrameCoalescer {
    schedule(): void;
    flush(): void;
    cancel(): void;
}

export type RequestFrame = (run: (now: number) => void) => () => void;

export function createFrameCoalescer(run: () => void, requestFrame: RequestFrame = ownFrame): FrameCoalescer {
    let cancelFrame: (() => void) | null = null;

    const cancel = (): void => {
        cancelFrame?.();
        cancelFrame = null;
    };

    return {
        schedule() {
            cancelFrame ??= requestFrame(() => {
                cancelFrame = null;
                run();
            });
        },
        flush() {
            if (cancelFrame === null) return;
            cancel();
            run();
        },
        cancel,
    };
}

export function createFrameBatch(): RequestFrame {
    const waiting = new Set<(now: number) => void>();
    let frame: number | null = null;

    function runAll(now: number): void {
        frame = null;
        const due = Array.from(waiting);
        try {
            for (const run of due) {
                if (waiting.delete(run)) run(now);
            }
        } finally {
            if (waiting.size > 0) frame ??= requestAnimationFrame(runAll);
        }
    }

    return (run) => {
        const own = (now: number): void => run(now);
        waiting.add(own);
        frame ??= requestAnimationFrame(runAll);

        return () => {
            waiting.delete(own);
            if (waiting.size > 0 || frame === null) return;
            cancelAnimationFrame(frame);
            frame = null;
        };
    };
}

export function ownFrame(run: (now: number) => void): () => void {
    const frame = requestAnimationFrame(run);

    return () => cancelAnimationFrame(frame);
}
