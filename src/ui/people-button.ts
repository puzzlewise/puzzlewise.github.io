import { attachDismissablePopover } from './dismissable-overlay.js';
import { createPeopleIcon } from './tool-icons.js';

export interface PeopleMenuItem {
    label: string;
    disabled?: boolean;
    onSelect(): void;
}

export interface PeopleView {
    label: string;
    badge: 'none' | 'dot' | number;
    heading: string | null;
    items: readonly PeopleMenuItem[];
}

export function createPeopleButton(options: {
    container: HTMLElement;
    view(): PeopleView;
}): { refresh(): void } {
    const anchor = document.createElement('div');
    anchor.className = 'people-anchor';

    const button = document.createElement('button');
    button.className = 'people-button';
    button.type = 'button';
    button.setAttribute('aria-haspopup', 'menu');

    const badge = document.createElement('span');
    badge.className = 'people-badge';
    button.append(createPeopleIcon(), badge);

    let dismissMenu: (() => void) | null = null;

    function refresh(): void {
        const view = options.view();
        button.title = view.label;
        button.setAttribute('aria-label', view.label);
        badge.hidden = view.badge === 'none';
        badge.classList.toggle('people-badge--dot', view.badge === 'dot');
        badge.textContent = typeof view.badge === 'number' ? String(view.badge) : '';
    }

    function closeMenu(): void {
        dismissMenu?.();
        dismissMenu = null;
    }

    function openMenu(): void {
        const view = options.view();
        const menu = document.createElement('div');
        menu.className = 'people-menu';
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', view.label);

        if (view.heading !== null) {
            const heading = document.createElement('div');
            heading.className = 'people-menu-heading';
            heading.setAttribute('role', 'presentation');
            heading.textContent = view.heading;
            menu.appendChild(heading);
        }

        for (const item of view.items) {
            const entry = document.createElement('button');
            entry.type = 'button';
            entry.className = 'people-menu-item';
            entry.setAttribute('role', 'menuitem');
            entry.textContent = item.label;
            entry.disabled = item.disabled ?? false;
            entry.addEventListener('click', (e) => {
                e.stopPropagation();
                item.onSelect();
                closeMenu();
            });
            menu.appendChild(entry);
        }

        button.after(menu);
        dismissMenu = attachDismissablePopover({
            panel: menu,
            anchor: button,
            onDismiss: () => {
                dismissMenu = null;
            },
        }).dismiss;
    }

    button.addEventListener('click', (e) => {
        e.stopPropagation();
        if (dismissMenu) {
            closeMenu();
        } else {
            openMenu();
        }
    });

    refresh();
    anchor.appendChild(button);
    options.container.appendChild(anchor);

    return { refresh };
}
