import { diagnostics } from '../diagnostics.js';
import { track } from './umami.js';
import { errorName, sanitizeErrorReason } from './sanitize-error-reason.js';

const MAX_PER_REASON = 5;
const MAX_TOTAL = 50;

function isIgnorableErrorEvent(event: ErrorEvent): boolean {
    if (/^script error\.?$/i.test((event.message ?? '').trim())) {
        return true;
    }
    return /^[a-z-]*extension:\/\//i.test(event.filename ?? '');
}

export function initErrorTracking(): () => void {
    if (typeof window === 'undefined') return () => {};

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

    function report(source: 'rejection' | 'error', cause: unknown, message?: string): void {
        const reason = sanitizeErrorReason(cause ?? message);
        if (reportingAllowed(reason)) {
            diagnostics.warn(
                source === 'rejection' ? 'Unhandled promise rejection:' : 'Uncaught error:',
                cause ?? message,
            );
            track('unhandled-error', { source, name: errorName(cause), reason });
            return;
        }
        if (totalSent >= MAX_TOTAL && !capNoticeSent) {
            capNoticeSent = true;
            track('unhandled-error', {
                source: 'error',
                name: 'RateLimited',
                reason: `unhandled-error cap (${MAX_TOTAL}/session) reached; further errors dropped`,
            });
        }
    }

    const onRejection = (event: PromiseRejectionEvent): void => {
        report('rejection', event.reason);
    };

    const onError = (event: ErrorEvent): void => {
        if (isIgnorableErrorEvent(event)) return;
        report('error', event.error, event.message);
    };

    const onCspViolation = (event: SecurityPolicyViolationEvent): void => {
        const reason = `csp:${event.effectiveDirective}`;
        if (!reportingAllowed(reason)) return;
        diagnostics.warn('CSP violation:', event.effectiveDirective, event.blockedURI);
        track('csp-violation', {
            directive: event.effectiveDirective,
            blockedUri: event.blockedURI,
        });
    };

    window.addEventListener('unhandledrejection', onRejection);
    window.addEventListener('error', onError);
    window.addEventListener('securitypolicyviolation', onCspViolation);

    return () => {
        window.removeEventListener('unhandledrejection', onRejection);
        window.removeEventListener('error', onError);
        window.removeEventListener('securitypolicyviolation', onCspViolation);
    };
}
