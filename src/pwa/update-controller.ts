import { track, sanitizeErrorReason } from '../analytics/index.js';
import type { PwaUpdateAppliedData } from '../analytics/index.js';
import { diagnostics } from '../diagnostics.js';

export type UpdateApplyTrigger = PwaUpdateAppliedData['trigger'];

export interface UpdatableRegistration {
    update(): Promise<unknown> | void;
}

export interface UpdateControllerDeps {
    flush: () => void;
    showIndicator: (onRefresh: () => void) => void;
    reload?: () => void;
    scheduleFallback?: (handler: () => void, ms: number) => void;
    fallbackReloadMs?: number;
}

export interface UpdateController {
    onNeedRefresh(): void;
    setUpdateSW(updateSW: (reload?: boolean) => Promise<void>): void;
    requestReloadIfPending(): void;
    reloadNow(trigger?: UpdateApplyTrigger): void;
    onControllerChange(): void;
    readonly pending: boolean;
}

export function createUpdateController(
    deps: UpdateControllerDeps,
): UpdateController {
    let pending = false;
    let updateSW: ((reload?: boolean) => Promise<void>) | null = null;
    let reloading = false;
    let bufferedTrigger: UpdateApplyTrigger | null = null;

    const reload = deps.reload ?? (() => location.reload());
    const scheduleFallback =
        deps.scheduleFallback ??
        ((handler: () => void, ms: number) => {
            globalThis.setTimeout(handler, ms);
        });
    const fallbackReloadMs = deps.fallbackReloadMs ?? DEFAULT_FALLBACK_RELOAD_MS;

    function apply(trigger: UpdateApplyTrigger): void {
        if (reloading) return;
        if (!updateSW) {
            bufferedTrigger = trigger;
            return;
        }
        reloading = true;
        track('pwa-update-applied', { trigger });
        deps.flush();
        void Promise.resolve(updateSW(true)).catch((err: unknown) => {
            diagnostics.warn('[pwa] updateSW(true) rejected', err);
            track('pwa-update-apply-failed', {
                reason: sanitizeErrorReason(err),
            });
        });

        scheduleFallback(() => {
            track('pwa-update-fallback-reload', {});
            reload();
        }, fallbackReloadMs);
    }

    return {
        onNeedRefresh() {
            if (pending) return;
            pending = true;
            track('pwa-update-detected', {});
            deps.showIndicator(() => apply('manual'));
        },
        setUpdateSW(fn) {
            updateSW = fn;
            if (bufferedTrigger !== null) {
                const trigger = bufferedTrigger;
                bufferedTrigger = null;
                apply(trigger);
            }
        },
        requestReloadIfPending() {
            if (pending) apply('focus-regain');
        },
        reloadNow(trigger = 'manual') {
            apply(trigger);
        },
        onControllerChange() {
            if (reloading) return;
            reloading = true;
            track('pwa-update-applied', { trigger: 'other-tab' });
            deps.flush();
            reload();
        },
        get pending() {
            return pending;
        },
    };
}

const DEFAULT_FALLBACK_RELOAD_MS = 3000;

export interface UpdateCheckDeps {
    addVisibilityListener?: (handler: () => void) => void;
    isVisible?: () => boolean;
}

export function setupUpdateChecks(
    registration: UpdatableRegistration,
    controller: UpdateController,
    deps: UpdateCheckDeps = {},
): void {
    const isVisible =
        deps.isVisible ?? (() => document.visibilityState === 'visible');
    const addVisibilityListener =
        deps.addVisibilityListener ??
        ((handler: () => void) =>
            document.addEventListener('visibilitychange', handler));

    const reportedReasons = new Set<string>();
    function reportCheckFailure(err: unknown): void {
        const reason = sanitizeErrorReason(err);
        if (reportedReasons.has(reason)) return;
        if (reportedReasons.size >= MAX_CHECK_FAILURE_REASONS) return;
        reportedReasons.add(reason);
        diagnostics.warn('[pwa] registration.update() rejected', err);
        track('pwa-update-check-failed', { reason });
    }

    function checkForUpdate(): void {
        void Promise.resolve(registration.update()).catch(reportCheckFailure);
    }

    addVisibilityListener(() => {
        if (!isVisible()) return;
        checkForUpdate();
        controller.requestReloadIfPending();
    });
    checkForUpdate();
}

const MAX_CHECK_FAILURE_REASONS = 5;

export interface WatchedWorker {
    readonly state: string;
    addEventListener(type: 'statechange', handler: () => void): void;
}

export interface InstallWatchable {
    readonly active: unknown;
    readonly installing: WatchedWorker | null;
    addEventListener(type: 'updatefound', handler: () => void): void;
}

export interface InstallWatchDeps {
    onWaiting: () => void;
    isOnline?: () => boolean;
}

export function watchInstalls(
    registration: InstallWatchable,
    deps: InstallWatchDeps,
): void {
    const isOnline = deps.isOnline ?? (() => navigator.onLine);
    let reported = false;

    function watch(worker: WatchedWorker | null): void {
        if (!worker) return;
        let previous = worker.state;
        worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' && registration.active !== null) {
                deps.onWaiting();
            }
            if (worker.state === 'redundant' && previous === 'installing' && !reported) {
                reported = true;
                track('pwa-update-install-failed', {
                    isUpdate: registration.active !== null,
                    online: isOnline(),
                });
            }
            previous = worker.state;
        });
    }

    registration.addEventListener('updatefound', () => watch(registration.installing));
    watch(registration.installing);
}

export function reloadOnceActivated(
    updateSW: (reloadPage?: boolean) => Promise<void>,
    waiting: () => Promise<WatchedWorker | null>,
    reload: () => void,
): (reloadPage?: boolean) => Promise<void> {
    return async (reloadPage) => {
        const worker = await waiting();
        await updateSW(reloadPage);
        if (worker && worker.state !== 'activated') {
            await new Promise<void>((resolve) => {
                worker.addEventListener('statechange', () => {
                    if (worker.state === 'activated') resolve();
                });
            });
        }
        reload();
    };
}

export interface ControllerChangeSource {
    readonly controller: unknown;
    addEventListener(type: 'controllerchange', handler: () => void): void;
}

export function reloadOnControllerChange(
    container: ControllerChangeSource,
    reload: () => void,
): void {
    if (container.controller) container.addEventListener('controllerchange', reload);
}
