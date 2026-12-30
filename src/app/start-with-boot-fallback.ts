import type { CutStyle } from '../game/cut-styles.js';
import { runWithErrorReport } from './run-with-error-report.js';
import { showToast } from '../ui/index.js';

export const BOOT_FALLBACK_CUT_STYLE: CutStyle = 'classic';

export const FALLBACK_STARTED_TOAST = "Couldn't start your usual puzzle — started a Classic one";

export const BOOT_FAILED_TOAST = "Couldn't start a puzzle — try reloading";

export async function startWithBootFallback(opts: {
    start: () => Promise<void>;
    cutStyle: string;
    startFallback: () => Promise<void>;
    hasPlayableGame: () => boolean;
    superseded?: AbortSignal;
}): Promise<void> {
    const started = await runWithErrorReport({
        run: async () => {
            await opts.start();
            return true;
        },
        warnMessage: 'Failed to start the boot puzzle:',
        logInProduction: true,
        event: 'new-game-failed',
        cutStyle: opts.cutStyle,
        phase: 'boot',
        fallback: false,
    });
    if (started || opts.superseded?.aborted) return;

    if (opts.hasPlayableGame()) return;

    const recovered = await runWithErrorReport({
        run: async () => {
            await opts.startFallback();
            return true;
        },
        warnMessage: 'Boot fallback puzzle also failed to start:',
        logInProduction: true,
        event: 'new-game-failed',
        cutStyle: BOOT_FALLBACK_CUT_STYLE,
        phase: 'boot-fallback',
        fallback: false,
    });

    if (opts.superseded?.aborted) return;
    if (recovered || opts.hasPlayableGame()) {
        showToast(FALLBACK_STARTED_TOAST);
        return;
    }
    showToast(BOOT_FAILED_TOAST);
}
