import process from 'node:process';

export async function collectUnhandledRejections(run: () => Promise<void>): Promise<unknown[]> {
    const seen: unknown[] = [];
    const onRejection = (reason: unknown): void => {
        seen.push(reason);
    };
    process.on('unhandledRejection', onRejection);
    try {
        await run();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    } finally {
        process.off('unhandledRejection', onRejection);
    }
    return seen;
}
