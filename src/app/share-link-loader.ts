import type { GameState } from '../model/types.js';
import { parseLocationHash, type SharePayload } from '../sharing/index.js';
import {
    wasRescueAttempted,
    recordRescueAttempt,
    clearRescueAttempt,
    type RescueOutcome,
} from '../pwa/share-link-rescue.js';
import { loadState } from '../persistence/index.js';
import { showToast, showLoadingOverlay, hideLoadingOverlay } from '../ui/index.js';
import { runWithErrorReport } from './run-with-error-report.js';
import { track } from '../analytics/index.js';

export interface ShareLinkLoader {
    tryLoad(): Promise<boolean>;
    isRescueReloadPending(): boolean;
}

export interface ShareLinkLoaderDeps {
    loadShared: (payload: SharePayload, savedState: GameState | undefined) => Promise<void>;
    attemptRescue: () => Promise<RescueOutcome>;
    confirm?: (message: string) => boolean;
}

export function createShareLinkLoader(deps: ShareLinkLoaderDeps): ShareLinkLoader {
    const confirmDiscard = deps.confirm ?? ((message: string) => window.confirm(message));

    let rescueReloadPending = false;

    function rescueStillOwnsGuard(hashBody: string): boolean {
        return wasRescueAttempted(hashBody);
    }

    async function rescueUndecodableLink(hashBody: string): Promise<boolean> {
        if (wasRescueAttempted(hashBody)) {
            clearRescueAttempt();
            track('share-link-rescue-result', { decoded: false });
            return false;
        }
        if (!recordRescueAttempt(hashBody)) return false;
        showLoadingOverlay('Checking for app update…');
        const outcome = await deps.attemptRescue();
        track('share-link-rescue-attempted', { outcome });
        if (outcome === 'updated') {
            rescueReloadPending = true;
            return true;
        }
        if (rescueStillOwnsGuard(hashBody)) {
            clearRescueAttempt();
            hideLoadingOverlay();
        }
        return false;
    }

    async function tryLoad(): Promise<boolean> {
        const hashBody = window.location.hash.slice(3);
        const payload = parseLocationHash(window.location.hash);
        if (!payload) {
            if (window.location.hash.startsWith('#p=')) {
                if (await rescueUndecodableLink(hashBody)) {
                    return true;
                }
                if (window.location.hash.slice(3) !== hashBody) return false;
                showToast('Invalid share link');
                history.replaceState(null, '', window.location.pathname + window.location.search);
            }
            return false;
        }

        if (wasRescueAttempted(hashBody)) {
            track('share-link-rescue-result', { decoded: true });
        }
        clearRescueAttempt();

        const savedState = loadState();
        if (savedState) {
            const ok = confirmDiscard('Load shared puzzle? Your current progress will be lost.');
            if (!ok) {
                return false;
            }
        }

        history.replaceState(null, '', window.location.pathname + window.location.search);
        return runWithErrorReport({
            run: async () => {
                await deps.loadShared(payload, savedState);
                return true;
            },
            warnMessage: 'Failed to load shared puzzle:',
            event: 'shared-load-failed',
            source: 'shared',
            toastMessage: "Couldn't load shared puzzle",
            fallback: false,
        });
    }

    return {
        tryLoad,
        isRescueReloadPending: () => rescueReloadPending,
    };
}
