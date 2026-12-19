import type { ShareLinkRescueAttemptedData } from '../analytics/index.js';
import type { UpdatableRegistration } from './update-controller.js';

export type RescueOutcome = ShareLinkRescueAttemptedData['outcome'];

const GUARD_KEY = 'share-link-rescue-attempt';

export function wasRescueAttempted(hashBody: string, storage?: Storage): boolean {
    try {
        return (storage ?? sessionStorage).getItem(GUARD_KEY) === hashBody;
    } catch {
        return false;
    }
}

export function recordRescueAttempt(hashBody: string, storage?: Storage): boolean {
    try {
        const s = storage ?? sessionStorage;
        s.setItem(GUARD_KEY, hashBody);
        return s.getItem(GUARD_KEY) === hashBody;
    } catch {
        return false;
    }
}

export function clearRescueAttempt(storage?: Storage): void {
    try {
        (storage ?? sessionStorage).removeItem(GUARD_KEY);
    } catch {
    }
}

export interface RescueRegistration extends UpdatableRegistration {
    readonly installing: unknown;
    readonly waiting: unknown;
}

export interface ShareLinkRescueDeps {
    getRegistration: () => Promise<RescueRegistration | null>;
    isUpdateReady: () => boolean;
    onUpdateReady: (handler: () => void) => () => void;
    applyUpdate: () => void;
    timeoutMs?: number;
    schedule?: (handler: () => void, ms: number) => () => void;
    warn?: (message: string, err: unknown) => void;
}

const DEFAULT_RESCUE_TIMEOUT_MS = 8000;

export function attemptShareLinkRescue(deps: ShareLinkRescueDeps): Promise<RescueOutcome> {
    const timeoutMs = deps.timeoutMs ?? DEFAULT_RESCUE_TIMEOUT_MS;
    const schedule =
        deps.schedule ??
        ((handler: () => void, ms: number) => {
            const id = globalThis.setTimeout(handler, ms);
            return () => globalThis.clearTimeout(id);
        });

    return new Promise((resolve) => {
        let settled = false;
        let unsubscribe: (() => void) | null = null;

        const settle = (outcome: RescueOutcome): void => {
            if (settled) return;
            settled = true;
            unsubscribe?.();
            cancelDeadline();
            if (outcome === 'updated') deps.applyUpdate();
            resolve(outcome);
        };

        const cancelDeadline = schedule(() => settle('unavailable'), timeoutMs);

        if (deps.isUpdateReady()) {
            settle('updated');
            return;
        }
        unsubscribe = deps.onUpdateReady(() => settle('updated'));

        void (async () => {
            let registration: RescueRegistration | null;
            try {
                registration = await deps.getRegistration();
            } catch (err) {
                deps.warn?.('[pwa] share-link rescue getRegistration() rejected', err);
                settle('unavailable');
                return;
            }
            if (settled) return;
            if (!registration) {
                settle('unavailable');
                return;
            }
            try {
                await Promise.resolve(registration.update());
            } catch (err) {
                deps.warn?.('[pwa] share-link rescue registration.update() rejected', err);
                settle('unavailable');
                return;
            }
            if (settled) return;
            if (!registration.installing && !registration.waiting) {
                settle('no-update');
            }
        })();
    });
}
