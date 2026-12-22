/**
 * @vitest-environment jsdom
 */

import { describe, it, expect, vi } from 'vitest';
import { createBackgroundColorPicker } from './background-color-picker.js';
import { BACKGROUND_COLOR_PRESETS, DEFAULT_COLOR_ID } from './background-color.js';
import { PALETTE_HUES } from './palette.js';
import { createBackgroundIcon } from './tool-icons.js';

describe('createBackgroundColorPicker', () => {
    it('adds the background button, with its icon, to the container', () => {
        const container = document.createElement('div');
        const picker = createBackgroundColorPicker({
            container,
            selectedId: BACKGROUND_COLOR_PRESETS[0].id,
            onSelect: vi.fn(),
        });
        const button = container.querySelector('button.bg-color-button');
        expect(button?.querySelector('svg')?.outerHTML).toBe(createBackgroundIcon().outerHTML);
        picker.dispose();
    });

    it('opens a grid with one swatch per preset and reports selections', () => {
        const container = document.createElement('div');
        document.body.appendChild(container);
        const onSelect = vi.fn();
        const picker = createBackgroundColorPicker({
            container,
            selectedId: 'indigo-darker',
            onSelect,
        });

        (container.querySelector('button.bg-color-button') as HTMLButtonElement).click();
        const swatches = container.querySelectorAll('.swatch-grid .swatch');
        expect(swatches.length).toBe(BACKGROUND_COLOR_PRESETS.length);
        expect(container.querySelector('.swatch-grid.bg-color-panel')).toBeTruthy();

        (container.querySelector('[data-swatch-id="blue-default"]') as HTMLButtonElement).click();
        expect(onSelect).toHaveBeenCalledWith('blue-default');

        picker.dispose();
        document.body.removeChild(container);
    });

    it('lays the grid out with one track per hue so each tone stays on one line', () => {
        const container = document.createElement('div');
        const picker = createBackgroundColorPicker({
            container,
            selectedId: DEFAULT_COLOR_ID,
            onSelect: vi.fn(),
        });
        container.querySelector<HTMLButtonElement>('button.bg-color-button')!.click();

        const grid = container.querySelector<HTMLElement>('.swatch-grid')!;
        expect(grid.style.getPropertyValue('--swatch-columns')).toBe(String(PALETTE_HUES.length));
        picker.dispose();
    });
});
