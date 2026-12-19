import { TracedTabLibraryNotLoadedError } from '../puzzle/topology/traced-tab-loader.js';
import {
    runGeneration,
    type GenerationRequest,
    type GenerationResult,
} from './generation-core.js';

export type GenerationFailureKind = 'infrastructure' | 'generation';

export type GenerationResponse =
    | { ok: true; result: GenerationResult }
    | { ok: false; kind: GenerationFailureKind; error: string; name: string };

export function handleGenerationRequest(request: GenerationRequest): GenerationResponse {
    try {
        return { ok: true, result: runGeneration(request) };
    } catch (err) {
        return describeFailure(
            err instanceof TracedTabLibraryNotLoadedError ? 'infrastructure' : 'generation',
            err,
        );
    }
}

export function describeFailure(
    kind: GenerationFailureKind,
    err: unknown,
): { ok: false; kind: GenerationFailureKind; error: string; name: string } {
    return {
        ok: false,
        kind,
        error: err instanceof Error ? err.message : String(err),
        name: err instanceof Error ? err.name : 'Error',
    };
}
