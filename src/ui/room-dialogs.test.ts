/**
 * @vitest-environment jsdom
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { showCreateRoomDialog, showInviteDialog, showLeaveRoomDialog } from './room-dialogs.js';
import { showToast } from './toast.js';

vi.mock('./toast.js', () => ({ showToast: vi.fn() }));

const LINK = 'https://example.com/#room=not-a-real-invite';

let container: HTMLElement;
const umamiTrack = vi.fn();

beforeEach(() => {
    vi.mocked(showToast).mockClear();
    umamiTrack.mockClear();
    window.umami = { track: umamiTrack };
    container = document.createElement('div');
    document.body.replaceChildren(container);
});

afterEach(() => {
    vi.unstubAllGlobals();
    delete window.umami;
});

const dialog = () => container.querySelector<HTMLElement>('[role="dialog"]');
const title = () => dialog()!.querySelector('h2')!.textContent;
const paragraphs = () => [...dialog()!.querySelectorAll('p')].map((p) => p.textContent);
const buttons = () => [...dialog()!.querySelectorAll<HTMLButtonElement>('.info-modal-content button')];
const labels = () => buttons().map((b) => b.textContent);
const press = (label: string) => buttons().find((b) => b.textContent === label)!.click();

describe('showCreateRoomDialog', () => {
    it('asks with the approved wording', () => {
        showCreateRoomDialog({ container, onCreate: vi.fn() });
        expect(title()).toBe('Solve this puzzle together?');
        expect(paragraphs()).toEqual([
            'This puzzle, with your progress so far, moves into a shared room. Everyone with the invite link can join and move the pieces.',
            'You can start another puzzle of your own at any time.',
        ]);
        expect(labels()).toEqual(['Cancel', 'Create room']);
    });

    it('closes on Cancel without creating', () => {
        const onCreate = vi.fn();
        showCreateRoomDialog({ container, onCreate });
        press('Cancel');
        expect(dialog()).toBeNull();
        expect(onCreate).not.toHaveBeenCalled();
    });

    it('closes, then creates once', () => {
        const onCreate = vi.fn(() => expect(dialog()).toBeNull());
        showCreateRoomDialog({ container, onCreate });
        press('Create room');
        expect(onCreate).toHaveBeenCalledOnce();
        expect(dialog()).toBeNull();
    });
});

describe('showInviteDialog', () => {
    it('is titled "Room created" after creating', () => {
        showInviteDialog({ container, link: LINK, created: true });
        expect(title()).toBe('Room created');
    });

    it('is titled "Invite" otherwise, with the link and a share control', () => {
        vi.stubGlobal('navigator', {});
        showInviteDialog({ container, link: LINK, created: false });
        expect(title()).toBe('Invite');
        expect(paragraphs()).toEqual(['Send this link to the people you want to solve with.']);
        expect(labels()).toEqual(['Copy link', 'Done']);
        const field = dialog()!.querySelector('input')!;
        expect(field.readOnly).toBe(true);
        expect(field.value).toBe(LINK);
    });

    it('shares with the approved title and text, tracking nothing', () => {
        const share = vi.fn(() => Promise.resolve());
        vi.stubGlobal('navigator', { share });
        showInviteDialog({ container, link: LINK, created: false });
        press('Share…');
        expect(share).toHaveBeenCalledWith({
            url: LINK,
            title: 'Puzzlewise',
            text: 'Solve this puzzle with me!',
        });
        expect(umamiTrack).not.toHaveBeenCalled();
    });

    it('answers a share failure with a fixed toast and no tracking', async () => {
        vi.stubGlobal('navigator', {
            clipboard: { writeText: () => Promise.reject(new Error(`could not copy ${LINK}`)) },
        });
        showInviteDialog({ container, link: LINK, created: false });
        press('Copy link');
        await vi.waitFor(() => expect(showToast).toHaveBeenCalled());
        expect(vi.mocked(showToast).mock.calls).toEqual([["Couldn't share the link"]]);
        expect(umamiTrack).not.toHaveBeenCalled();
    });

    it('closes on Done', () => {
        showInviteDialog({ container, link: LINK, created: false });
        press('Done');
        expect(dialog()).toBeNull();
    });
});

describe('showLeaveRoomDialog', () => {
    const FORGETS = 'This device forgets the room. To come back you need the invite link. The others can carry on.';

    it('offers to leave', () => {
        showLeaveRoomDialog({ container, offerCopy: false, onLeave: vi.fn() });
        expect(title()).toBe('Leave the shared puzzle?');
        expect(paragraphs()).toEqual([FORGETS]);
        expect(labels()).toEqual(['Cancel', 'Leave room']);
    });

    it('offers a copy when asked to', () => {
        showLeaveRoomDialog({ container, offerCopy: true, onLeave: vi.fn() });
        expect(paragraphs()).toEqual([
            FORGETS,
            'You have no puzzle of your own. You can keep a copy of this one.',
        ]);
        expect(labels()).toEqual(['Cancel', 'Leave room', 'Keep a copy and leave']);
    });

    it('closes on Cancel without leaving', () => {
        const onLeave = vi.fn();
        showLeaveRoomDialog({ container, offerCopy: true, onLeave });
        press('Cancel');
        expect(dialog()).toBeNull();
        expect(onLeave).not.toHaveBeenCalled();
    });

    it.each([
        ['Leave room', false],
        ['Keep a copy and leave', true],
    ])('"%s" closes, then leaves with keepCopy %s', (label, keepCopy) => {
        const onLeave = vi.fn(() => expect(dialog()).toBeNull());
        showLeaveRoomDialog({ container, offerCopy: true, onLeave });
        press(label);
        expect(onLeave).toHaveBeenCalledExactlyOnceWith(keepCopy);
        expect(dialog()).toBeNull();
    });
});
