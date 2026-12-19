export const CURRENT_TRACE_SET_VERSION = 2;

export function normalizeTraceSetVersion(v: unknown): number | undefined {
    return typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.floor(v) : undefined;
}
