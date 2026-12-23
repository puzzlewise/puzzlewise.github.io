/**
 * @vitest-environment jsdom
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
    createSwatch,
    createSwatchGrid,
    createSwatchPicker,
    fitPanelToClip,
    type SwatchEntry,
} from './swatch-picker.js';

const SWATCHES: SwatchEntry[] = [
    { id: 'a', label: 'Alpha', color: '#ff0000' },
    { id: 'b', label: 'Beta', color: '#00ff00' },
    { id: 'c', label: 'Gamma', color: '#0000ff' },
];

describe('createSwatch', () => {
    it('creates a labelled button carrying the id and color', () => {
        const swatch = createSwatch(SWATCHES[0], false);
        expect(swatch.tagName).toBe('BUTTON');
        expect(swatch.dataset.swatchId).toBe('a');
        expect(swatch.getAttribute('aria-label')).toBe('Alpha');
        expect(swatch.style.backgroundColor).toBeTruthy();
    });

    it('marks the selected swatch', () => {
        const swatch = createSwatch(SWATCHES[0], true);
        expect(swatch.classList.contains('swatch--selected')).toBe(true);
        expect(swatch.getAttribute('aria-selected')).toBe('true');
    });
});

describe('createSwatchGrid', () => {
    it('renders one option per entry and sets the column count', () => {
        const grid = createSwatchGrid(SWATCHES, 'b', vi.fn(), vi.fn(), {
            ariaLabel: 'Test',
            columnCount: 3,
        });
        expect(grid.querySelectorAll('button').length).toBe(3);
        expect(grid.getAttribute('aria-label')).toBe('Test');
        expect(grid.style.getPropertyValue('--swatch-columns')).toBe('3');
        const selected = grid.querySelector('.swatch--selected');
        expect((selected as HTMLElement).dataset.swatchId).toBe('b');
    });

    it('calls onSelect with the id and dismisses on click', () => {
        const onSelect = vi.fn();
        const onDismiss = vi.fn();
        const grid = createSwatchGrid(SWATCHES, 'a', onSelect, onDismiss, {
            ariaLabel: 'Test',
            columnCount: 3,
        });
        (grid.querySelector('[data-swatch-id="c"]') as HTMLButtonElement).click();
        expect(onSelect).toHaveBeenCalledWith('c');
        expect(onDismiss).toHaveBeenCalledOnce();
    });

    it('always carries the base swatch-grid class', () => {
        const grid = createSwatchGrid(SWATCHES, 'a', vi.fn(), vi.fn(), {
            ariaLabel: 'Test',
            columnCount: 3,
        });
        expect(grid.classList.contains('swatch-grid')).toBe(true);
    });

    it('adds the per-instance panel class for independent positioning', () => {
        const grid = createSwatchGrid(SWATCHES, 'a', vi.fn(), vi.fn(), {
            ariaLabel: 'Test',
            columnCount: 3,
            panelClassName: 'outline-color-panel',
        });
        expect(grid.classList.contains('swatch-grid')).toBe(true);
        expect(grid.classList.contains('outline-color-panel')).toBe(true);
    });
});

describe('createSwatchPicker', () => {
    let container: HTMLElement;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        container.remove();
    });

    function open() {
        const onSelect = vi.fn();
        const picker = createSwatchPicker({
            container,
            button: { icon: null, title: 'Colour', className: 'bg-color-button' },
            ariaLabel: 'Colour',
            swatches: SWATCHES,
            selectedId: 'a',
            onSelect,
            columnCount: 3,
        });
        const button = container.querySelector(
            'button.bg-color-button',
        ) as HTMLButtonElement;
        return { button, picker, onSelect };
    }

    function makeGridScroll(): HTMLStyleElement {
        const style = document.createElement('style');
        style.textContent = '.swatch-grid { overflow-y: auto; }';
        document.head.appendChild(style);
        return style;
    }

    it('leaves the panel uncapped and unscrolled when the stylesheet does not make the grid scroll', () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        const spy = vi.fn();
        Element.prototype.scrollIntoView = spy;
        try {
            const { button, picker } = open();
            button.click();
            expect((container.querySelector('.swatch-grid') as HTMLElement).style.maxHeight).toBe('');
            expect(spy).not.toHaveBeenCalled();
            picker.dispose();
        } finally {
            delete (Element.prototype as Partial<Element>).scrollIntoView;
            vi.unstubAllGlobals();
        }
    });

    it('caps the panel and scrolls the selected swatch into view when the stylesheet makes the grid scroll', () => {
        const style = makeGridScroll();
        const spy = vi.fn();
        Element.prototype.scrollIntoView = spy;
        try {
            const { button, picker } = open();
            button.click();
            expect((container.querySelector('.swatch-grid') as HTMLElement).style.maxHeight).not.toBe('');
            expect(spy).toHaveBeenCalledTimes(1);
            expect(spy.mock.contexts[0]).toBe(container.querySelector('[data-swatch-id="a"]'));
            expect(spy).toHaveBeenCalledWith({ block: 'nearest' });
            picker.dispose();
        } finally {
            delete (Element.prototype as Partial<Element>).scrollIntoView;
            style.remove();
        }
    });

    it('appends a button and toggles the grid open/closed on click', () => {
        const { button, picker } = open();
        expect(button).toBeTruthy();
        expect(container.querySelector('.swatch-grid')).toBeNull();

        button.click();
        expect(container.querySelector('.swatch-grid')).toBeTruthy();

        button.click();
        expect(container.querySelector('.swatch-grid')).toBeNull();

        picker.dispose();
    });

    it('reports the selected id and dismisses on swatch click', () => {
        const { button, picker, onSelect } = open();
        button.click();
        (
            container.querySelector('[data-swatch-id="b"]') as HTMLButtonElement
        ).click();
        expect(onSelect).toHaveBeenCalledWith('b');
        expect(container.querySelector('.swatch-grid')).toBeNull();
        picker.dispose();
    });

    it('dispose removes the button, its anchor and any open grid', () => {
        const { button, picker } = open();
        button.click();
        expect(container.querySelector('.swatch-grid')).toBeTruthy();
        picker.dispose();
        expect(container.querySelector('button.bg-color-button')).toBeNull();
        expect(container.querySelector('.swatch-grid')).toBeNull();
        expect(container.children).toHaveLength(0);
    });

    it('opens the grid inside an anchor around its button', () => {
        const { button, picker } = open();

        button.click();

        expect([...container.children].map((el) => el.className)).toEqual(['swatch-anchor']);
        const anchor = container.firstElementChild!;
        expect(button.parentElement).toBe(anchor);
        expect(container.querySelector('.swatch-grid')!.parentElement).toBe(anchor);
        picker.dispose();
    });
});

describe('button icon', () => {
    it('shows the given icon in the button', () => {
        const container = document.createElement('div');
        const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        const picker = createSwatchPicker({
            container,
            button: { icon, title: 'Pick', className: 'pick-btn' },
            ariaLabel: 'Pick',
            swatches: [{ id: 'a', label: 'A', color: '#aaa' }],
            selectedId: 'a',
            onSelect: () => {},
            columnCount: 1,
        });

        expect([...container.querySelector('.pick-btn')!.childNodes]).toEqual([icon]);
        picker.dispose();
    });
});

describe('setSelected', () => {
    it('marks the externally-set swatch as selected on the next open', () => {
        const onSelect = vi.fn();
        const picker = createSwatchPicker({
            container: document.body,
            button: { icon: null, title: 'Pick', className: 'pick-btn' },
            ariaLabel: 'Pick',
            swatches: [
                { id: 'a', label: 'A', color: '#aaa' },
                { id: 'b', label: 'B', color: '#bbb' },
            ],
            selectedId: 'a',
            onSelect,
            columnCount: 2,
        });

        picker.setSelected('b');

        document.querySelector<HTMLButtonElement>('.pick-btn')!.click();
        const selected = document.querySelector('.swatch--selected');
        expect(selected?.getAttribute('data-swatch-id')).toBe('b');
        expect(onSelect).not.toHaveBeenCalled();
        picker.dispose();
    });

    it('dismisses an open panel so a stale highlight cannot linger', () => {
        const picker = createSwatchPicker({
            container: document.body,
            button: { icon: null, title: 'Pick', className: 'pick-btn' },
            ariaLabel: 'Pick',
            swatches: [{ id: 'a', label: 'A', color: '#aaa' }],
            selectedId: 'a',
            onSelect: () => {},
            columnCount: 1,
        });
        document.querySelector<HTMLButtonElement>('.pick-btn')!.click();
        picker.setSelected('b');
        expect(document.querySelector('.swatch-grid')).toBeNull();
        picker.dispose();
    });
});

describe('fitPanelToClip', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        document.body.replaceChildren();
    });

    function panelAt(
        top: number,
        parent: HTMLElement = document.body,
        contentHeight = 0,
    ): HTMLDivElement {
        const panel = document.createElement('div');
        parent.appendChild(panel);
        vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue({ top } as DOMRect);
        Object.defineProperty(panel, 'scrollHeight', { value: contentHeight });
        Object.defineProperty(panel, 'clientHeight', { value: 0 });
        Object.defineProperty(panel, 'offsetHeight', { value: 2 });
        return panel;
    }

    function scrollContainer(top: number, bottom: number): HTMLDivElement {
        const body = document.createElement('div');
        body.style.overflowY = 'auto';
        document.body.appendChild(body);
        vi.spyOn(body, 'getBoundingClientRect').mockReturnValue({ top, bottom } as DOMRect);
        return body;
    }

    it('caps the panel at the viewport bottom minus the margin', () => {
        vi.stubGlobal('innerHeight', 390);
        const panel = panelAt(100);
        fitPanelToClip(panel, 8);
        expect(panel.style.maxHeight).toBe('282px');
    });

    it('caps the panel at its scroll container when that ends above the viewport', () => {
        vi.stubGlobal('innerHeight', 844);
        const panel = panelAt(400, scrollContainer(0, 600));
        fitPanelToClip(panel, 8);
        expect(panel.style.maxHeight).toBe('192px');
    });

    it('never goes below one swatch row', () => {
        vi.stubGlobal('innerHeight', 390);
        const panel = panelAt(380);
        fitPanelToClip(panel, 8);
        expect(panel.style.maxHeight).toBe('44px');
    });

    it('stays below its button when the content fits there', () => {
        vi.stubGlobal('innerHeight', 390);
        const panel = panelAt(249, scrollContainer(100, 344), 50);
        fitPanelToClip(panel, 8);
        expect(panel.style.translate).toBe('');
        expect(panel.style.maxHeight).toBe('87px');
    });

    it('grows upward only as far as the content needs', () => {
        vi.stubGlobal('innerHeight', 390);
        const panel = panelAt(249, scrollContainer(100, 344), 150);
        fitPanelToClip(panel, 8);
        expect(panel.style.translate).toBe('0px -65px');
        expect(panel.style.maxHeight).toBe('152px');
    });

    it('counts the border when deciding whether the content fits below', () => {
        vi.stubGlobal('innerHeight', 390);
        const panel = panelAt(249, scrollContainer(100, 344), 86);
        fitPanelToClip(panel, 8);
        expect(panel.style.translate).toBe('0px -1px');
        expect(panel.style.maxHeight).toBe('88px');
    });

    it('grows upward no further than the top of its scroll container', () => {
        vi.stubGlobal('innerHeight', 390);
        const panel = panelAt(249, scrollContainer(100, 344), 972);
        fitPanelToClip(panel, 8);
        expect(panel.style.translate).toBe('0px -141px');
        expect(panel.style.maxHeight).toBe('228px');
    });

    it('grows upward no further than the top of the viewport', () => {
        vi.stubGlobal('innerHeight', 390);
        const panel = panelAt(96, document.body, 972);
        fitPanelToClip(panel, 8);
        expect(panel.style.translate).toBe('0px -88px');
        expect(panel.style.maxHeight).toBe('374px');
    });
});
