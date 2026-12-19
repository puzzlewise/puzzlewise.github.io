import { diagnostics } from '../diagnostics.js';
import {
    track,
    sanitizeErrorReason,
    type SharedLoadFailedData,
    type NewGameFailedData,
} from '../analytics/index.js';
import { showToast } from '../ui/index.js';

export type ErrorReportEvent =
    | { event: 'shared-load-failed'; source: SharedLoadFailedData['source'] }
    | {
        event: 'new-game-failed';
        cutStyle: string;
        phase?: NewGameFailedData['phase'];
    };

function trackReasonEvent(report: ErrorReportEvent, reason: string): void {
    switch (report.event) {
        case 'new-game-failed': {
            const data: NewGameFailedData = { reason, cutStyle: report.cutStyle };
            if (report.phase) data.phase = report.phase;
            track(report.event, data);
            return;
        }
        case 'shared-load-failed':
            track(report.event, { reason, source: report.source });
            return;
        default: {
            const unhandled: never = report;
            return unhandled;
        }
    }
}

export async function runWithErrorReport<T>(opts: ErrorReportEvent & {
    run: () => Promise<T>;
    warnMessage: string;
    toastMessage?: string;
    fallback: T;
    logInProduction?: boolean;
}): Promise<T> {
    try {
        return await opts.run();
    } catch (error) {
        if (opts.logInProduction) {
            // eslint-disable-next-line no-console
            console.error(opts.warnMessage, error);
        } else {
            diagnostics.warn(opts.warnMessage, error);
        }
        trackReasonEvent(opts, sanitizeErrorReason(error));
        if (opts.toastMessage !== undefined) showToast(opts.toastMessage);
        return opts.fallback;
    }
}
