import { isWebShareAvailable, sharePuzzle } from './share.js';
import { showToast } from './toast.js';

export function createShareControl(options: {
    url(): string;
    title: string;
    text: string;
    onShare?(): void;
    onError(error: Error): void;
}): { button: HTMLButtonElement; preview: HTMLInputElement; refresh(): void } {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'share-primary-btn';
    button.textContent = isWebShareAvailable() ? 'Share\u2026' : 'Copy link';

    const preview = document.createElement('input');
    preview.type = 'text';
    preview.readOnly = true;
    preview.className = 'share-url-preview';
    preview.addEventListener('focus', () => preview.select());

    function refresh(): void {
        preview.value = options.url();
    }
    refresh();

    button.addEventListener('click', () => {
        options.onShare?.();
        void sharePuzzle({
            url: options.url(),
            title: options.title,
            text: options.text,
            onClipboardFallback: () => showToast('Link copied to clipboard'),
            onError: (error) => options.onError(error),
        });
    });

    return { button, preview, refresh };
}
