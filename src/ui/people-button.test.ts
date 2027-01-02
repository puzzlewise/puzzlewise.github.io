/**
 * @vitest-environment jsdom
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createPeopleButton, type PeopleView } from './people-button.js';

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

describe('createPeopleButton', () => {
    let container: HTMLElement;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.replaceChildren(container);
    });

    function mount(overrides: Partial<PeopleView> = {}) {
        const invite = vi.fn();
        const leave = vi.fn();
        const view: PeopleView = {
            label: 'Solving together',
            badge: 'none',
            heading: 'Solving together · 3 here',
            items: [
                { label: 'Invite…', onSelect: invite },
                { label: 'Leave room', disabled: true, onSelect: leave },
            ],
            ...overrides,
        };
        const handle = createPeopleButton({ container, view: () => view });
        const button = container.querySelector<HTMLButtonElement>('.people-button')!;
        return { view, handle, button, invite, leave };
    }

    const badge = () => container.querySelector<HTMLElement>('.people-badge')!;
    const menu = () => container.querySelector<HTMLElement>('[role="menu"]');
    const items = () => [...container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];

    it('takes its title and accessible name from the view and draws an icon', () => {
        const { button } = mount();
        expect(button.type).toBe('button');
        expect(button.title).toBe('Solving together');
        expect(button.getAttribute('aria-label')).toBe('Solving together');
        expect(button.querySelector('svg')).not.toBeNull();
    });

    it('shows no badge for "none"', () => {
        mount({ badge: 'none' });
        expect(badge().hidden).toBe(true);
        expect(badge().textContent).toBe('');
    });

    it('shows an empty dot for "dot"', () => {
        mount({ badge: 'dot' });
        expect(badge().hidden).toBe(false);
        expect(badge().classList.contains('people-badge--dot')).toBe(true);
        expect(badge().textContent).toBe('');
    });

    it('shows a number', () => {
        mount({ badge: 3 });
        expect(badge().hidden).toBe(false);
        expect(badge().classList.contains('people-badge--dot')).toBe(false);
        expect(badge().textContent).toBe('3');
    });

    it('opens a menu with the heading and the items', () => {
        const { button } = mount();
        expect(menu()).toBeNull();
        button.click();
        expect(menu()!.querySelector('.people-menu-heading')!.textContent).toBe('Solving together · 3 here');
        expect(items().map((item) => item.textContent)).toEqual(['Invite…', 'Leave room']);
    });

    it('omits the heading when the view has none', () => {
        const { button } = mount({ heading: null });
        button.click();
        expect(menu()!.querySelector('.people-menu-heading')).toBeNull();
    });

    it('builds the menu from the view at the moment of the tap', () => {
        const { view, button } = mount();
        view.heading = 'Changed';
        button.click();
        expect(menu()!.querySelector('.people-menu-heading')!.textContent).toBe('Changed');
    });

    it('selects an item and closes', () => {
        const { button, invite } = mount();
        button.click();
        items()[0].click();
        expect(invite).toHaveBeenCalledOnce();
        expect(menu()).toBeNull();
    });

    it('ignores a disabled item', () => {
        const { button, leave } = mount();
        button.click();
        items()[1].click();
        expect(items()[1].disabled).toBe(true);
        expect(leave).not.toHaveBeenCalled();
        expect(menu()).not.toBeNull();
    });

    it('closes on a second tap and opens again on a third', () => {
        const { button } = mount();
        button.click();
        button.click();
        expect(menu()).toBeNull();
        button.click();
        expect(menu()).not.toBeNull();
    });

    it('closes on Escape', async () => {
        const { button } = mount();
        button.click();
        await nextFrame();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        expect(menu()).toBeNull();
        button.click();
        expect(menu()).not.toBeNull();
    });

    it('closes on a pointer press outside, not inside', async () => {
        const { button } = mount();
        button.click();
        await nextFrame();
        menu()!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        button.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        expect(menu()).not.toBeNull();
        document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        expect(menu()).toBeNull();
        button.click();
        expect(menu()).not.toBeNull();
    });

    it('redraws label and badge on refresh', () => {
        const { view, handle, button } = mount({ badge: 'dot' });
        view.label = 'Back to room';
        view.badge = 2;
        handle.refresh();
        expect(button.title).toBe('Back to room');
        expect(button.getAttribute('aria-label')).toBe('Back to room');
        expect(badge().textContent).toBe('2');
        expect(badge().classList.contains('people-badge--dot')).toBe(false);
        view.badge = 'none';
        handle.refresh();
        expect(badge().hidden).toBe(true);
        expect(button.querySelectorAll('.people-badge')).toHaveLength(1);
        expect(button.querySelectorAll('svg')).toHaveLength(1);
    });

    it('redraws an open menu on refresh when what it shows has changed', () => {
        const { view, handle, button } = mount();
        button.click();
        const opened = menu();
        const back = vi.fn();
        view.label = 'Back to room';
        view.heading = 'Solving together · 2 here';
        view.items = [{ label: 'Back to the shared puzzle', onSelect: back }];

        handle.refresh();

        expect(menu()).toBe(opened);
        expect(menu()!.getAttribute('aria-label')).toBe('Back to room');
        expect(menu()!.querySelector('.people-menu-heading')!.textContent).toBe('Solving together · 2 here');
        expect(items().map((item) => item.textContent)).toEqual(['Back to the shared puzzle']);
        items()[0].click();
        expect(back).toHaveBeenCalledOnce();
        expect(menu()).toBeNull();
    });

    it('keeps the focus on the same item of a menu it redraws', () => {
        const { view, handle, button } = mount();
        button.click();
        items()[0].focus();
        view.heading = 'Solving together · 4 here';

        handle.refresh();

        expect(document.activeElement).toBe(items()[0]);
    });

    it('leaves the items of an open menu in place when nothing in it changed', () => {
        const { view, handle, button } = mount();
        button.click();
        const [first] = items();
        view.badge = 3;

        handle.refresh();

        expect(items()[0]).toBe(first);
    });

    it('draws no menu on refresh while it is closed', () => {
        const { view, handle, button } = mount();
        button.click();
        button.click();
        view.heading = 'Changed';

        handle.refresh();

        expect(menu()).toBeNull();
    });
});
