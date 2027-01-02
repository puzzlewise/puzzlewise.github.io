/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from 'vitest';
import {
    showLoadingOverlay,
    hideLoadingOverlay,
    loadingOverlayInUse,
    loadingOverlayCancelsWith,
    yieldForPaint,
} from './loading-overlay.js';
import indexHtml from '../../index.html?raw';

function emulateInertSemantics(): void {
    const realFocus = HTMLElement.prototype.focus;
    const realSetAttribute = Element.prototype.setAttribute;
    const focusSpy = vi
        .spyOn(HTMLElement.prototype, 'focus')
        .mockImplementation(function (this: HTMLElement, options?: FocusOptions) {
            if (this.closest('[inert]')) return;
            realFocus.call(this, options);
        });
    const setAttributeSpy = vi
        .spyOn(Element.prototype, 'setAttribute')
        .mockImplementation(function (this: Element, name: string, value: string) {
            realSetAttribute.call(this, name, value);
            const active = document.activeElement;
            if (name === 'inert' && active instanceof HTMLElement && this.contains(active)) {
                active.blur();
            }
        });
    onTestFinished(() => {
        focusSpy.mockRestore();
        setAttributeSpy.mockRestore();
    });
}

function appWithButton(): HTMLButtonElement {
    const app = document.createElement('div');
    app.id = 'app';
    const button = document.createElement('button');
    app.appendChild(button);
    document.body.appendChild(app);
    return button;
}

describe('loading-overlay', () => {
    beforeEach(() => {
        document.body.replaceChildren();
    });
    afterEach(() => {
        document.body.replaceChildren();
    });

    it('matches the overlay markup in index.html, with the status role on the text element only, so a Cancel button never sits inside the live region', () => {
        showLoadingOverlay();
        const built = document.body.querySelector('.loading-overlay')!.outerHTML;
        const shipped = new DOMParser()
            .parseFromString(indexHtml, 'text/html')
            .querySelector('.loading-overlay')!
            .outerHTML.replace(/>\s+</g, '><');
        expect(shipped).toBe(built);
        expect(document.body.querySelectorAll('.loading-overlay [role="status"]')).toHaveLength(1);
        expect(document.body.querySelector('.loading-overlay')!.hasAttribute('role')).toBe(false);
    });

    it('showLoadingOverlay appends an overlay with the given text', () => {
        showLoadingOverlay('Building puzzle…');
        const overlay = document.body.querySelector('.loading-overlay');
        expect(overlay).not.toBeNull();
        expect(overlay!.querySelector('.loading-overlay__text')!.textContent).toBe('Building puzzle…');
    });

    it('showLoadingOverlay is idempotent — only one overlay, text updated on repeat calls', () => {
        showLoadingOverlay('First');
        showLoadingOverlay('Second');
        const overlays = document.body.querySelectorAll('.loading-overlay');
        expect(overlays.length).toBe(1);
        expect(overlays[0].querySelector('.loading-overlay__text')!.textContent).toBe('Second');
    });

    it('showLoadingOverlay adopts a pre-rendered overlay from the HTML template', () => {
        const existing = document.createElement('div');
        existing.className = 'loading-overlay';
        const spinner = document.createElement('div');
        spinner.className = 'loading-overlay__spinner';
        const text = document.createElement('div');
        text.className = 'loading-overlay__text';
        text.textContent = 'From template';
        existing.appendChild(spinner);
        existing.appendChild(text);
        document.body.appendChild(existing);

        showLoadingOverlay('Updated');
        const overlays = document.body.querySelectorAll('.loading-overlay');
        expect(overlays.length).toBe(1);
        expect(overlays[0].querySelector('.loading-overlay__text')!.textContent).toBe('Updated');
    });

    it('hideLoadingOverlay removes the overlay from the DOM', () => {
        showLoadingOverlay('x');
        hideLoadingOverlay();
        expect(document.body.querySelector('.loading-overlay')).toBeNull();
    });

    it('hideLoadingOverlay is a no-op when no overlay exists', () => {
        expect(() => hideLoadingOverlay()).not.toThrow();
    });

    it('yieldForPaint resolves', async () => {
        await expect(yieldForPaint()).resolves.toBeUndefined();
    });

    it('renders a Cancel button when onCancel is provided and invokes it on click', () => {
        const onCancel = vi.fn();
        showLoadingOverlay(undefined, { onCancel });
        const button = document.querySelector<HTMLButtonElement>('.loading-overlay__cancel');
        expect(button).not.toBeNull();
        expect(button!.textContent).toBe('Cancel');
        button!.click();
        expect(onCancel).toHaveBeenCalledOnce();
    });

    it('wires a Cancel button that was already in the markup', () => {
        const overlay = document.createElement('div');
        overlay.className = 'loading-overlay';
        const button = document.createElement('button');
        button.className = 'loading-overlay__cancel';
        overlay.appendChild(button);
        document.body.appendChild(overlay);

        const onCancel = vi.fn();
        showLoadingOverlay(undefined, { onCancel });

        document.querySelector<HTMLButtonElement>('.loading-overlay__cancel')!.click();
        expect(onCancel).toHaveBeenCalledOnce();
    });

    it('answers Escape when the Cancel button was already in the markup', () => {
        hideLoadingOverlay();
        const overlay = document.createElement('div');
        overlay.className = 'loading-overlay';
        const button = document.createElement('button');
        button.className = 'loading-overlay__cancel';
        overlay.appendChild(button);
        document.body.appendChild(overlay);

        const onCancel = vi.fn();
        showLoadingOverlay(undefined, { onCancel });

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        expect(onCancel).toHaveBeenCalledOnce();
    });

    it('re-showing the overlay repoints Cancel at the new handler', () => {
        const first = vi.fn();
        const second = vi.fn();
        showLoadingOverlay(undefined, { onCancel: first });
        showLoadingOverlay(undefined, { onCancel: second });

        const buttons = document.querySelectorAll('.loading-overlay__cancel');
        expect(buttons).toHaveLength(1);

        document.querySelector<HTMLButtonElement>('.loading-overlay__cancel')!.click();
        expect(second).toHaveBeenCalledOnce();
        expect(first).not.toHaveBeenCalled();
    });

    it('focuses the Cancel button and keeps it out of the live region', () => {
        showLoadingOverlay(undefined, { onCancel: vi.fn() });
        const button = document.querySelector<HTMLButtonElement>('.loading-overlay__cancel')!;
        expect(document.activeElement).toBe(button);
        expect(button.closest('[role="status"]')).toBeNull();
        expect(button.closest('[aria-live]')).toBeNull();

        const label = document.querySelector('.loading-overlay__text')!;
        expect(label.getAttribute('role')).toBe('status');
        expect(label.getAttribute('aria-live')).toBe('polite');
    });

    it('gives focus back to where it was when the overlay hides', () => {
        const before = document.createElement('button');
        document.body.appendChild(before);
        before.focus();

        showLoadingOverlay(undefined, { onCancel: vi.fn() });
        expect(document.activeElement).not.toBe(before);

        hideLoadingOverlay();
        expect(document.activeElement).toBe(before);
    });

    it('gives focus back after an overlay that offers no Cancel button', () => {
        const app = document.createElement('div');
        app.id = 'app';
        const before = document.createElement('button');
        app.appendChild(before);
        document.body.appendChild(app);
        before.focus();

        showLoadingOverlay('Checking for app update…');
        before.blur();
        expect(document.activeElement).not.toBe(before);

        hideLoadingOverlay();
        expect(document.activeElement).toBe(before);
    });

    it('makes the app inert while the overlay is up and interactive again after', () => {
        const app = document.createElement('div');
        app.id = 'app';
        document.body.appendChild(app);

        showLoadingOverlay(undefined, { onCancel: vi.fn() });
        expect(app.hasAttribute('inert')).toBe(true);

        hideLoadingOverlay();
        expect(app.hasAttribute('inert')).toBe(false);
    });

    it('does not steal focus again when the overlay is re-shown', () => {
        showLoadingOverlay(undefined, { onCancel: vi.fn() });
        const elsewhere = document.createElement('button');
        document.body.appendChild(elsewhere);
        elsewhere.focus();

        showLoadingOverlay('Still building…', { onCancel: vi.fn() });
        expect(document.activeElement).toBe(elsewhere);
    });

    it('renders no Cancel button without onCancel', () => {
        showLoadingOverlay();
        expect(document.querySelector('.loading-overlay__cancel')).toBeNull();
    });

    it('Escape triggers onCancel while the overlay is up', () => {
        const onCancel = vi.fn();
        showLoadingOverlay(undefined, { onCancel });
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        expect(onCancel).toHaveBeenCalledOnce();
    });

    it('Escape does nothing after hideLoadingOverlay', () => {
        const onCancel = vi.fn();
        showLoadingOverlay(undefined, { onCancel });
        hideLoadingOverlay();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        expect(onCancel).not.toHaveBeenCalled();
    });

    it('hideLoadingOverlay detaches its Escape keydown listener from document', () => {
        const removeSpy = vi.spyOn(document, 'removeEventListener');
        showLoadingOverlay(undefined, { onCancel: vi.fn() });
        hideLoadingOverlay();
        expect(removeSpy).toHaveBeenCalledWith('keydown', expect.any(Function));
        removeSpy.mockRestore();
    });

    it('re-showing without onCancel removes a previous Cancel button', () => {
        showLoadingOverlay(undefined, { onCancel: vi.fn() });
        showLoadingOverlay();
        expect(document.querySelector('.loading-overlay__cancel')).toBeNull();
    });

    it('captures the focus to restore before the app turns inert, because inert drops focus', () => {
        emulateInertSemantics();
        const before = appWithButton();
        before.focus();

        showLoadingOverlay('Checking for app update…');
        expect(document.activeElement).not.toBe(before);

        hideLoadingOverlay();
        expect(document.activeElement).toBe(before);
    });

    it('keeps the focus captured on the first show when the overlay is shown again', () => {
        const before = appWithButton();
        before.focus();
        showLoadingOverlay(undefined, { onCancel: vi.fn() });
        const elsewhere = document.createElement('button');
        document.body.appendChild(elsewhere);
        elsewhere.focus();

        showLoadingOverlay('Still building…', { onCancel: vi.fn() });
        hideLoadingOverlay();

        expect(document.activeElement).toBe(before);
    });

    it('lifts inert from the app before restoring focus, because focus inside an inert subtree is rejected', () => {
        emulateInertSemantics();
        const before = appWithButton();
        before.focus();
        showLoadingOverlay(undefined, { onCancel: vi.fn() });

        hideLoadingOverlay();

        expect(document.activeElement).toBe(before);
    });

    it('is not in use while only the overlay the page ships with is up', () => {
        document.body.innerHTML = '<div class="loading-overlay"></div>';

        expect(loadingOverlayInUse()).toBe(false);
    });

    it('is in use from the moment it is shown until it is hidden', () => {
        showLoadingOverlay();
        expect(loadingOverlayInUse()).toBe(true);

        hideLoadingOverlay();

        expect(loadingOverlayInUse()).toBe(false);
    });

    it('is not in use once the overlay it showed is gone from the page', () => {
        showLoadingOverlay();

        document.body.replaceChildren();

        expect(loadingOverlayInUse()).toBe(false);
    });

    it('knows which handler its Cancel runs', () => {
        const mine = vi.fn();
        expect(loadingOverlayCancelsWith(mine)).toBe(false);

        showLoadingOverlay(undefined, { onCancel: mine });
        expect(loadingOverlayCancelsWith(mine)).toBe(true);

        showLoadingOverlay(undefined, { onCancel: vi.fn() });
        expect(loadingOverlayCancelsWith(mine)).toBe(false);
    });
});
