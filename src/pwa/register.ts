import { registerSW } from 'virtual:pwa-register';
import {
    createUpdateController,
    reloadOnceActivated,
    reloadOnControllerChange,
    setupUpdateChecks,
    watchInstalls,
} from './update-controller.js';
import {
    attemptShareLinkRescue,
    type RescueOutcome,
} from './share-link-rescue.js';
import { describeRegisterFailure } from './register-failure.js';
import { createUpdateAvailableIndicator } from '../ui/index.js';
import { track } from '../analytics/index.js';
import { diagnostics } from '../diagnostics.js';

export interface PwaUpdates {
    attemptShareLinkRescue: () => Promise<RescueOutcome>;
}

export function initPwaUpdates(
    flush: () => void,
    reload: () => void = () => location.reload(),
): PwaUpdates {
    const controller = createUpdateController({
        flush,
        reload,
        showIndicator: (onRefresh) => {
            createUpdateAvailableIndicator({ onRefresh });
        },
    });

    let resolveRegistration: (r: ServiceWorkerRegistration | null) => void = () => {};
    const registrationPromise = new Promise<ServiceWorkerRegistration | null>(
        (resolve) => { resolveRegistration = resolve; },
    );
    const updateReadyListeners = new Set<() => void>();
    const onNeedRefresh = (): void => {
        controller.onNeedRefresh();
        for (const listener of updateReadyListeners) listener();
    };

    if ('serviceWorker' in navigator) {
        reloadOnControllerChange(navigator.serviceWorker, () => {
            controller.onControllerChange();
        });
    }

    const updateSW = registerSW({
        onNeedRefresh,
        onRegisteredSW(_swScriptUrl, registration) {
            if (registration) {
                watchInstalls(registration, { onWaiting: onNeedRefresh });
                setupUpdateChecks(registration, controller);
            }
            resolveRegistration(registration ?? null);
        },
        onRegisterError(error) {
            resolveRegistration(null);
            diagnostics.warn('[pwa] service worker registration failed', error);
            track('pwa-register-failed', describeRegisterFailure(error));
        },
    });

    controller.setUpdateSW(
        reloadOnceActivated(
            updateSW,
            async () => (await registrationPromise)?.waiting ?? null,
            reload,
        ),
    );

    return {
        attemptShareLinkRescue: () =>
            attemptShareLinkRescue({
                getRegistration: () => registrationPromise,
                isUpdateReady: () => controller.pending,
                onUpdateReady: (handler) => {
                    updateReadyListeners.add(handler);
                    return () => updateReadyListeners.delete(handler);
                },
                applyUpdate: () => controller.reloadNow('share-link-rescue'),
                warn: (message, err) => diagnostics.warn(message, err),
            }),
    };
}
