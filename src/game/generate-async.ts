import { diagnostics } from '../diagnostics.js';
import { sanitizeErrorReason } from '../analytics/sanitize-error-reason.js';
import { preloadTracedTabGenerator } from '../puzzle/topology/traced-tab-loader.js';
import {
    runGeneration,
    requestNeedsTracedTabs,
    type GenerationRequest,
    type GenerationResult,
} from './generation-core.js';
import type { GenerationResponse } from './generation-worker-core.js';

export class GenerationCanceledError extends Error {
    constructor() {
        super('Puzzle generation canceled');
        this.name = 'GenerationCanceledError';
    }
}

export type GenerationFallbackKind =
    | 'no-worker'
    | 'spawn-failed'
    | 'worker-error'
    | 'message-error'
    | 'worker-infrastructure';

class WorkerGenerationError extends Error {
    constructor(message: string, workerErrorName: string) {
        super(withErrorName(workerErrorName, message));
        this.name = 'WorkerGenerationError';
    }
}

class WorkerPathError extends Error {
    readonly kind: GenerationFallbackKind;
    constructor(kind: GenerationFallbackKind, message: string, name = 'Error') {
        super(message);
        this.kind = kind;
        this.name = name;
    }
}

export interface OffThreadGeneration {
    result: GenerationResult;
    mode: 'worker' | 'sync-fallback';
    fallbackKind?: GenerationFallbackKind;
    fallbackReason?: string;
}

export async function generatePiecesOffThread(
    request: GenerationRequest,
    signal?: AbortSignal,
): Promise<OffThreadGeneration> {
    if (signal?.aborted) throw new GenerationCanceledError();

    if (typeof Worker === 'undefined') {
        return runOnMainThread(request, signal, 'no-worker', 'no-worker');
    }

    try {
        const result = await runInWorker(request, signal);
        return { result, mode: 'worker' };
    } catch (err) {
        if (err instanceof GenerationCanceledError) throw err;
        if (err instanceof WorkerGenerationError) throw err;
        diagnostics.warn('Generation worker failed; falling back to main thread:', err);
        if (signal?.aborted) throw new GenerationCanceledError();
        const kind = err instanceof WorkerPathError ? err.kind : 'spawn-failed';
        return runOnMainThread(request, signal, kind, sanitizedReasonWithErrorName(err));
    }
}

function withErrorName(name: string, message: string): string {
    return name && name !== 'Error' ? `${name}: ${message}` : message;
}

function sanitizedReasonWithErrorName(err: unknown): string {
    if (err instanceof Error) return sanitizeErrorReason(withErrorName(err.name, err.message));
    return sanitizeErrorReason(err);
}

async function runOnMainThread(
    request: GenerationRequest,
    signal: AbortSignal | undefined,
    fallbackKind: GenerationFallbackKind,
    fallbackReason: string,
): Promise<OffThreadGeneration> {
    if (requestNeedsTracedTabs(request)) {
        await preloadTracedTabGenerator();
        if (signal?.aborted) throw new GenerationCanceledError();
    }

    const result = runGeneration(request);

    await yieldToTaskQueue();
    if (signal?.aborted) throw new GenerationCanceledError();

    return { result, mode: 'sync-fallback', fallbackKind, fallbackReason };
}

function yieldToTaskQueue(): Promise<void> {
    return new Promise((resolve) => { setTimeout(resolve, 0); });
}

function runInWorker(
    request: GenerationRequest,
    signal?: AbortSignal,
): Promise<GenerationResult> {
    return new Promise<GenerationResult>((resolve, reject) => {
        const worker = new Worker(
            new URL('./generation-worker.js', import.meta.url),
            { type: 'module' },
        );
        const settle = (fn: () => void) => {
            worker.terminate();
            signal?.removeEventListener('abort', onAbort);
            try {
                fn();
            } catch (err) {
                reject(new WorkerPathError(
                    'message-error',
                    err instanceof Error ? err.message : String(err),
                    err instanceof Error ? err.name : 'Error',
                ));
            }
        };
        const onAbort = () => settle(() => reject(new GenerationCanceledError()));
        signal?.addEventListener('abort', onAbort);
        worker.addEventListener('message', (event: MessageEvent<GenerationResponse>) => settle(() => {
            const response = event.data;
            if (response.ok) resolve(response.result);
            else if (response.kind === 'generation') {
                reject(new WorkerGenerationError(response.error, response.name));
            } else {
                reject(new WorkerPathError(
                    'worker-infrastructure', response.error, response.name,
                ));
            }
        }));
        worker.addEventListener('error', (event) => {
            event.preventDefault();
            settle(() => reject(new WorkerPathError(
                'worker-error', event.message || 'Generation worker error',
            )));
        });
        worker.addEventListener('messageerror', () => settle(() => reject(new WorkerPathError(
            'message-error', 'Generation worker response failed to deserialize',
        ))));
        try {
            worker.postMessage(request);
        } catch (err) {
            settle(() => reject(new WorkerPathError(
                'spawn-failed',
                err instanceof Error ? err.message : String(err),
                err instanceof Error ? err.name : 'Error',
            )));
        }
    });
}
