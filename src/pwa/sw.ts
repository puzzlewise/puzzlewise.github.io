import {
    addPlugins,
    precacheAndRoute,
    cleanupOutdatedCaches,
    createHandlerBoundToURL,
    type PrecacheEntry,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { createSwErrorReporter } from './sw-error-reporter.js';
import { createStashImageHandler, isStashImageRequest } from './stash-image-handler.js';
import { appNavigationAllowlist } from './navigation-allowlist.js';
import { createBundledPhotoRevalidation } from './bundled-photo-revalidation.js';

declare const self: ServiceWorkerGlobalScope & {
    __WB_MANIFEST: Array<PrecacheEntry | string>;
};

const base = import.meta.env.BASE_URL;

cleanupOutdatedCaches();
addPlugins([createBundledPhotoRevalidation(base)]);
precacheAndRoute(self.__WB_MANIFEST);

registerRoute(
    new NavigationRoute(createHandlerBoundToURL(`${base}index.html`), {
        allowlist: [appNavigationAllowlist(base)],
    }),
);

registerRoute(
    ({ url }) => isStashImageRequest(url),
    createStashImageHandler(self.caches),
);

self.addEventListener('message', (event) => {
    if ((event.data as { type?: unknown } | null)?.type === 'SKIP_WAITING') {
        void self.skipWaiting();
    }
});

const reporter = createSwErrorReporter({
    post: (report) => {
        void self.clients
            .matchAll({ includeUncontrolled: true, type: 'window' })
            .then((clients) => {
                for (const client of clients) client.postMessage(report);
            });
    },
});
self.addEventListener('error', (event) => {
    reporter.report('sw-error', event.error, event.message);
});
self.addEventListener('unhandledrejection', (event) => {
    reporter.report('sw-rejection', event.reason);
});
