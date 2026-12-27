declare module 'node:child_process' {
    export function spawnSync(
        file: string,
        args: readonly string[],
        options?: { encoding?: 'utf8'; timeout?: number },
    ): {
        status: number | null;
        signal: string | null;
        stdout: string | null;
        stderr: string | null;
        error?: { message: string };
    };
}

declare module 'node:fs' {
    export function mkdtempSync(prefix: string): string;
    export function readFileSync(path: string, encoding: 'utf8'): string;
    export function readFileSync(path: string): Uint8Array;
    export function readdirSync(path: string): string[];
    export function writeFileSync(path: string, data: string): void;
    export function rmSync(
        path: string,
        options?: { recursive?: boolean; force?: boolean },
    ): void;
}


declare module 'node:path' {
    export function join(...parts: string[]): string;
}

declare module 'node:process' {
    const process: {
        readonly pid: number;
        readonly ppid: number;
        readonly execPath: string;
        readonly env: Readonly<Record<string, string | undefined>>;
        kill(pid: number, signal?: string | number): true;
        on(event: 'unhandledRejection', listener: (reason: unknown) => void): void;
        off(event: 'unhandledRejection', listener: (reason: unknown) => void): void;
    };
    export default process;
}

declare module 'node:timers' {
    export function setInterval(callback: () => void, ms: number): { unref(): void };
}

declare module 'node:worker_threads' {
    export class Worker {
        constructor(
            source: string,
            options: { eval: true; execArgv?: string[]; workerData?: unknown },
        );
        postMessage(value: unknown): void;
        unref(): void;
    }
}
