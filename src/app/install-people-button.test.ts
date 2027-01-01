/**
 * @vitest-environment jsdom
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { installPeopleButton } from './install-people-button.js';
import { inviteLink } from './invite-hash.js';
import type { RoomStatus } from './room-entry.js';

const INVITE = { room: '0123456789abcdef', key: 'fedcba9876543210fedcba9876543210' };
const isInviteLink = (link: string | undefined): boolean => link === inviteLink(INVITE, window.location);

describe('installPeopleButton', () => {
    let container: HTMLElement;
    let toolbar: HTMLElement;

    beforeEach(() => {
        container = document.createElement('div');
        toolbar = document.createElement('div');
        container.appendChild(toolbar);
        document.body.replaceChildren(container);
    });

    function install(status: RoomStatus, { canCreate = true, ownSlotEmpty = false } = {}) {
        let current = status;
        const listeners: (() => void)[] = [];
        const roomEntry = {
            status: () => current,
            onChange: (listener: () => void) => { listeners.push(listener); },
            create: vi.fn(async (): Promise<typeof INVITE | null> => INVITE),
            resume: vi.fn(async () => true),
            leaveRoom: vi.fn(),
            invite: vi.fn((): typeof INVITE | null => INVITE),
        };
        const goToOwnPuzzle = vi.fn();
        installPeopleButton({
            container,
            toolbar,
            roomEntry,
            canCreate: () => canCreate,
            ownSlotEmpty: () => ownSlotEmpty,
            goToOwnPuzzle,
        });
        return {
            roomEntry,
            goToOwnPuzzle,
            change(next: RoomStatus): void {
                current = next;
                for (const listener of listeners) listener();
            },
        };
    }

    const button = () => toolbar.querySelector<HTMLButtonElement>('.people-button')!;
    const badge = () => toolbar.querySelector<HTMLElement>('.people-badge')!;
    const items = () => [...toolbar.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    const dialog = () => container.querySelector<HTMLElement>('[role="dialog"]');
    const dialogTitle = () => dialog()?.querySelector('h2')?.textContent;

    function choose(label: string): void {
        button().click();
        items().find((item) => item.textContent === label)!.click();
    }

    function press(label: string): void {
        [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === label)!.click();
    }

    function shownBadge(): string | null {
        if (badge().hidden) return null;
        return badge().classList.contains('people-badge--dot') ? 'dot' : badge().textContent;
    }

    it.each<[RoomStatus, string, string | null, string | undefined, string[]]>([
        [{ kind: 'none' }, 'Solve together', null, undefined, ['Solve together…']],
        [
            { kind: 'remembered' }, 'Shared puzzle', 'dot', 'You have a shared puzzle',
            ['Back to the shared puzzle', 'Invite…', 'Leave room'],
        ],
        [
            { kind: 'in-room', players: 3 }, 'Shared puzzle, 3 here', '3', 'Solving together · 3 here',
            ['Invite…', 'Go to my puzzle', 'Leave room'],
        ],
    ])('shows %o', (status, label, expectedBadge, heading, labels) => {
        install(status);

        expect(button().title).toBe(label);
        expect(button().getAttribute('aria-label')).toBe(label);
        expect(shownBadge()).toBe(expectedBadge);
        button().click();
        expect(toolbar.querySelector('.people-menu-heading')?.textContent).toBe(heading);
        expect(items().map((item) => item.textContent)).toEqual(labels);
        expect(items().every((item) => !item.disabled)).toBe(true);
    });

    it('disables "Solve together…" when there is no table to share', () => {
        install({ kind: 'none' }, { canCreate: false });
        button().click();
        expect(items().map((item) => item.disabled)).toEqual([true]);
    });

    it('asks before it creates a room, then shows the invite', async () => {
        const { roomEntry } = install({ kind: 'none' });

        choose('Solve together…');
        expect(dialogTitle()).toBe('Solve this puzzle together?');
        expect(roomEntry.create).not.toHaveBeenCalled();
        press('Create room');

        expect(roomEntry.create).toHaveBeenCalledOnce();
        await vi.waitFor(() => expect(dialogTitle()).toBe('Room created'));
        expect(isInviteLink(dialog()!.querySelector('input')?.value)).toBe(true);
    });

    it('shows no invite when no room was created', async () => {
        const { roomEntry } = install({ kind: 'none' });
        roomEntry.create.mockResolvedValue(null);

        choose('Solve together…');
        press('Create room');
        await roomEntry.create.mock.results[0].value;
        await Promise.resolve();

        expect(dialog()).toBeNull();
    });

    it.each<RoomStatus>([{ kind: 'remembered' }, { kind: 'in-room', players: 1 }])('invites when %o', (status) => {
        install(status);

        choose('Invite…');

        expect(dialogTitle()).toBe('Invite');
        expect(isInviteLink(dialog()!.querySelector('input')?.value)).toBe(true);
    });

    it('shows no invite for a room that is gone by the time of the tap', () => {
        const { roomEntry } = install({ kind: 'remembered' });
        roomEntry.invite.mockReturnValue(null);

        choose('Invite…');

        expect(dialog()).toBeNull();
    });

    it('goes back to the shared puzzle', () => {
        const { roomEntry } = install({ kind: 'remembered' });
        choose('Back to the shared puzzle');
        expect(roomEntry.resume).toHaveBeenCalledOnce();
    });

    it("goes to the player's own puzzle", () => {
        const { goToOwnPuzzle } = install({ kind: 'in-room', players: 2 });
        choose('Go to my puzzle');
        expect(goToOwnPuzzle).toHaveBeenCalledOnce();
    });

    it.each<[RoomStatus, boolean, boolean]>([
        [{ kind: 'in-room', players: 2 }, true, true],
        [{ kind: 'in-room', players: 2 }, false, false],
        [{ kind: 'remembered' }, true, false],
        [{ kind: 'remembered' }, false, false],
    ])('asks before leaving when %o with an empty own slot %s, offering a copy: %s', (status, ownSlotEmpty, offered) => {
        const { roomEntry } = install(status, { ownSlotEmpty });

        choose('Leave room');
        expect(dialogTitle()).toBe('Leave the shared puzzle?');
        expect(dialog()!.textContent.includes('Keep a copy and leave')).toBe(offered);
        expect(roomEntry.leaveRoom).not.toHaveBeenCalled();
        press(offered ? 'Keep a copy and leave' : 'Leave room');

        expect(roomEntry.leaveRoom).toHaveBeenCalledExactlyOnceWith({ keepCopy: offered });
    });

    it('does not forget the room when it closed before the player asked to keep a copy', () => {
        const { roomEntry, change } = install({ kind: 'in-room', players: 2 }, { ownSlotEmpty: true });
        choose('Leave room');

        change({ kind: 'remembered' });
        press('Keep a copy and leave');

        expect(roomEntry.leaveRoom).not.toHaveBeenCalled();
    });

    it('follows the room', () => {
        const { change } = install({ kind: 'none' });

        change({ kind: 'in-room', players: 1 });
        expect(shownBadge()).toBe('1');
        change({ kind: 'in-room', players: 2 });
        expect(shownBadge()).toBe('2');
        expect(button().title).toBe('Shared puzzle, 2 here');
        change({ kind: 'remembered' });
        expect(shownBadge()).toBe('dot');
    });
});
