/**
 * @vitest-environment jsdom
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createShareControl } from './share-control.js';
import { showToast } from './toast.js';

vi.mock('./toast.js', () => ({ showToast: vi.fn() }));

describe('createShareControl', () => {
    beforeEach(() => {
        vi.mocked(showToast).mockClear();
        document.body.replaceChildren();
    });
    afterEach(() => vi.unstubAllGlobals());

    function mount(url = () => 'https://example.com/#one') {
        const onShare = vi.fn();
        const onError = vi.fn();
        const control = createShareControl({ url, title: 'Title', text: 'Text', onShare, onError });
        document.body.append(control.button, control.preview);
        return { ...control, onShare, onError };
    }

    it('says "Share…" when Web Share is available', () => {
        vi.stubGlobal('navigator', { share: vi.fn() });
        expect(mount().button.textContent).toBe('Share…');
    });

    it('says "Copy link" when Web Share is unavailable', () => {
        vi.stubGlobal('navigator', {});
        const { button } = mount();
        expect(button.textContent).toBe('Copy link');
        expect(button.type).toBe('button');
    });

    it('holds the URL in a read-only field that selects itself on focus', () => {
        const { preview } = mount();
        expect(preview.readOnly).toBe(true);
        expect(preview.value).toBe('https://example.com/#one');
        preview.focus();
        expect(preview.selectionStart).toBe(0);
        expect(preview.selectionEnd).toBe(preview.value.length);
    });

    it('rereads the URL on refresh', () => {
        let url = 'https://example.com/#one';
        const { preview, refresh } = mount(() => url);
        url = 'https://example.com/#two';
        refresh();
        expect(preview.value).toBe('https://example.com/#two');
    });

    it('shares the URL on a click', () => {
        const share = vi.fn(() => Promise.resolve());
        vi.stubGlobal('navigator', { share });
        const { button, onShare } = mount();
        button.click();
        expect(onShare).toHaveBeenCalledOnce();
        expect(share).toHaveBeenCalledWith({ url: 'https://example.com/#one', title: 'Title', text: 'Text' });
    });

    it('copies the URL and says so without Web Share', async () => {
        const writeText = vi.fn(() => Promise.resolve());
        vi.stubGlobal('navigator', { clipboard: { writeText } });
        mount().button.click();
        await vi.waitFor(() => expect(showToast).toHaveBeenCalledWith('Link copied to clipboard'));
        expect(writeText).toHaveBeenCalledWith('https://example.com/#one');
    });

    it('hands a share failure to onError', async () => {
        const failure = new Error('denied');
        vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.reject(failure) } });
        const { button, onError } = mount();
        button.click();
        await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(failure));
        expect(showToast).not.toHaveBeenCalled();
    });
});
