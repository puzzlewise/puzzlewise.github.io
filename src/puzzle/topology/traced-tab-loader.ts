import { track } from '../../analytics/index.js';
import { sanitizeErrorReason } from '../../analytics/sanitize-error-reason.js';
import type { TabGenerator } from './plugin-types.js';

function classifyFailure(reason: string): 'network' | 'parse' | 'unknown' {
    const msg = reason.toLowerCase();
    if (
        msg.includes('failed to fetch')
        || msg.includes('error loading')
        || msg.includes('importing a module script failed')
        || msg.includes('dynamically imported module')
        || msg.includes('network')
    ) {
        return 'network';
    }
    if (
        msg.includes('syntax')
        || msg.includes('unexpected')
        || msg.includes('parse')
        || msg.includes('export')
    ) {
        return 'parse';
    }
    return 'unknown';
}

function classifyEntryCache(
    entry: PerformanceResourceTiming,
): 'cold' | 'warm' | 'revalidated' {
    if (entry.transferSize === 0) {
        return 'warm';
    }
    if (entry.encodedBodySize > 0 && entry.transferSize < entry.encodedBodySize) {
        return 'revalidated';
    }
    return 'cold';
}

function detectCacheState(): 'cold' | 'warm' | 'revalidated' | 'unknown' {
    if (typeof performance === 'undefined'
        || typeof performance.getEntriesByType !== 'function') {
        return 'unknown';
    }
    const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
    for (let i = entries.length - 1; i >= 0; i--) {
        if (entries[i].name.includes('traced-tab-generator')) {
            return classifyEntryCache(entries[i]);
        }
    }
    return 'unknown';
}

let preloadPromise: Promise<void> | null = null;
let realGenerator: TabGenerator | null = null;
let attemptCount = 0;

export class TracedTabLibraryNotLoadedError extends Error {
    constructor() {
        super(
            'Traced tab library not loaded. '
            + 'Call preloadTracedTabGenerator() before generating traced tabs.',
        );
        this.name = 'TracedTabLibraryNotLoadedError';
    }
}

function ensureLoaded(): TabGenerator {
    if (!realGenerator) {
        throw new TracedTabLibraryNotLoadedError();
    }
    return realGenerator;
}

export const tracedTabGeneratorStub: TabGenerator = {
    id: 'traced',
    generate(edge, random, config) {
        return ensureLoaded().generate(edge, random, config);
    },
    generateVariants(edge, random, config) {
        const real = ensureLoaded();
        if (real.generateVariants) {
            return real.generateVariants(edge, random, config);
        }
        const candidate = real.generate(edge, random, config);
        return candidate ? [candidate] : [];
    },
};

export function installTracedTabGenerator(generator: TabGenerator): void {
    realGenerator = generator;
}

export function preloadTracedTabGenerator(): Promise<void> {
    if (preloadPromise) return preloadPromise;
    const attempt = ++attemptCount;
    const startedAt = performance.now();
    track('traced-chunk-preload-started', { attempt });
    const inflight = import('./traced-tab-generator.js').then((m) => {
        if (!m.tracedTabGenerator) {
            throw new Error('Traced chunk resolved without a tracedTabGenerator export');
        }
        realGenerator = m.tracedTabGenerator;
        track('traced-chunk-loaded', {
            durationMs: Math.round((performance.now() - startedAt) * 10) / 10,
            cacheState: detectCacheState(),
            attempt,
        });
    }).catch((err) => {
        if (preloadPromise === inflight) preloadPromise = null;
        const reason = sanitizeErrorReason(err);
        track('traced-chunk-load-failed', {
            reason,
            kind: classifyFailure(reason),
            attempt,
        });
        throw err;
    });
    preloadPromise = inflight;
    return preloadPromise;
}
