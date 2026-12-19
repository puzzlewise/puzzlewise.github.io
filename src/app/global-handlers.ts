import { initAnalytics, initErrorTracking, installFirstInteractionTracking } from '../analytics/index.js';
import { initSwErrorReporting } from '../pwa/sw-error-bridge.js';
import { isOnPuzzleTable } from '../renderer/puzzle-table.js';

export function installGlobalHandlers(container: HTMLElement): void {
    container.addEventListener('contextmenu', (e) => {
        if (isOnPuzzleTable(e.target)) {
            e.preventDefault();
        }
    });

    container.addEventListener('touchstart', (e) => {
        if (isOnPuzzleTable(e.target)) {
            e.preventDefault();
        }
    }, { passive: false });

    initAnalytics();
    installFirstInteractionTracking();

    initErrorTracking();

    initSwErrorReporting();

    performance.setResourceTimingBufferSize?.(500);

    const appVersion = import.meta.env.VITE_APP_VERSION as string | undefined;
    if (appVersion) {
        const versionEl = document.createElement('div');
        versionEl.className = 'app-version';
        versionEl.textContent = appVersion;
        container.appendChild(versionEl);
    }
}
