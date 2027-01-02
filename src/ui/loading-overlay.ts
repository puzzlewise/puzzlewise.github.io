const OVERLAY_CLASS = 'loading-overlay';
const TEXT_CLASS = 'loading-overlay__text';
const SPINNER_CLASS = 'loading-overlay__spinner';
const CANCEL_CLASS = 'loading-overlay__cancel';

export interface ShowLoadingOverlayOptions {
    onCancel?: () => void;
}

const APP_ROOT_SELECTOR = '#app';

let cancelHandler: (() => void) | null = null;

let overlayInUse: HTMLElement | null = null;

let focusBeforeOverlay: HTMLElement | null = null;

function restorableFocusTarget(active: Element | null): HTMLElement | null {
    return active instanceof HTMLElement && active !== document.body ? active : null;
}

function onOverlayKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') cancelHandler?.();
}

function onCancelClick(): void {
    cancelHandler?.();
}

function setAppInert(inert: boolean): void {
    const app = document.querySelector<HTMLElement>(APP_ROOT_SELECTOR);
    if (!app) return;
    if (inert) app.setAttribute('inert', '');
    else app.removeAttribute('inert');
}

export function showLoadingOverlay(
    text: string = 'Building puzzle…',
    options: ShowLoadingOverlayOptions = {},
): void {
    let overlay = document.querySelector<HTMLElement>(`.${OVERLAY_CLASS}`);
    const overlayWasUp = overlay !== null;
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.className = OVERLAY_CLASS;

        const spinner = document.createElement('div');
        spinner.className = SPINNER_CLASS;
        overlay.appendChild(spinner);

        const label = document.createElement('div');
        label.className = TEXT_CLASS;
        label.setAttribute('role', 'status');
        label.setAttribute('aria-live', 'polite');
        label.textContent = text;
        overlay.appendChild(label);

        document.body.appendChild(overlay);
    } else {
        const label = overlay.querySelector<HTMLElement>(`.${TEXT_CLASS}`);
        if (label) label.textContent = text;
    }

    if (!overlayWasUp) focusBeforeOverlay = restorableFocusTarget(document.activeElement);
    overlayInUse = overlay;
    setAppInert(true);
    syncCancelButton(overlay, options.onCancel);
}

function syncCancelButton(
    overlay: HTMLElement,
    onCancel: (() => void) | undefined,
): void {
    cancelHandler = onCancel ?? null;
    let button = overlay.querySelector<HTMLButtonElement>(`.${CANCEL_CLASS}`);

    if (!onCancel) {
        button?.remove();
        document.removeEventListener('keydown', onOverlayKeydown);
        return;
    }

    if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.className = CANCEL_CLASS;
        button.textContent = 'Cancel';
        overlay.appendChild(button);
        button.focus();
    }
    button.addEventListener('click', onCancelClick);
    document.addEventListener('keydown', onOverlayKeydown);
}

export function hideLoadingOverlay(): void {
    cancelHandler = null;
    overlayInUse = null;
    document.removeEventListener('keydown', onOverlayKeydown);
    document.querySelector<HTMLElement>(`.${OVERLAY_CLASS}`)?.remove();
    setAppInert(false);
    if (focusBeforeOverlay?.isConnected) focusBeforeOverlay.focus();
    focusBeforeOverlay = null;
}

export function loadingOverlayInUse(): boolean {
    return overlayInUse?.isConnected ?? false;
}

export function loadingOverlayCancelsWith(handler: () => void): boolean {
    return cancelHandler === handler;
}

export function yieldForPaint(): Promise<void> {
    return new Promise((resolve) => {
        requestAnimationFrame(() => {
            setTimeout(resolve, 0);
        });
    });
}
