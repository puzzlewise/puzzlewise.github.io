import { errorName, sanitizeErrorReason } from '../analytics/sanitize-error-reason.js';

export const SW_ERROR_MESSAGE_TYPE = 'sw-error-report';

export type SwErrorSource = 'sw-error' | 'sw-rejection';

export interface SwErrorReport {
    type: typeof SW_ERROR_MESSAGE_TYPE;
    source: SwErrorSource;
    name: string;
    reason: string;
}

const MAX_PER_REASON = 5;
const MAX_TOTAL = 50;

export interface SwErrorReporterDeps {
    post: (report: SwErrorReport) => void;
}

export interface SwErrorReporter {
    report(source: SwErrorSource, cause: unknown, message?: string): void;
}

export function createSwErrorReporter(deps: SwErrorReporterDeps): SwErrorReporter {
    const reasonCounts = new Map<string, number>();
    let totalSent = 0;
    let capNoticeSent = false;

    function reportingAllowed(reason: string): boolean {
        if (totalSent >= MAX_TOTAL) return false;
        const seen = reasonCounts.get(reason) ?? 0;
        if (seen >= MAX_PER_REASON) return false;
        reasonCounts.set(reason, seen + 1);
        totalSent += 1;
        return true;
    }

    function emit(source: SwErrorSource, name: string, reason: string): void {
        deps.post({ type: SW_ERROR_MESSAGE_TYPE, source, name, reason });
    }

    return {
        report(source, cause, message): void {
            const reason = sanitizeErrorReason(cause ?? message);
            if (reportingAllowed(reason)) {
                emit(source, errorName(cause), reason);
                return;
            }
            if (totalSent >= MAX_TOTAL && !capNoticeSent) {
                capNoticeSent = true;
                emit(
                    'sw-error',
                    'RateLimited',
                    `sw unhandled-error cap (${MAX_TOTAL}/session) reached; further errors dropped`,
                );
            }
        },
    };
}
