import { createModalShell } from './modal-shell.js';
import { createShareControl } from './share-control.js';
import { showToast } from './toast.js';

type Close = (closedBy: 'button') => void;

function openRoomDialog(
    container: HTMLElement,
    title: string,
    buildBody: (close: Close) => readonly HTMLElement[],
): void {
    createModalShell({
        container,
        title,
        buildContent: (close) => {
            const body = document.createElement('div');
            body.className = 'info-section room-dialog';
            body.append(...buildBody(close));
            return [body];
        },
        onClosed: () => {},
    });
}

function paragraph(text: string): HTMLParagraphElement {
    const p = document.createElement('p');
    p.textContent = text;
    return p;
}

function buttonRow(
    close: Close,
    actions: readonly (readonly [label: string, action?: () => void])[],
): HTMLElement {
    const row = document.createElement('div');
    row.className = 'room-dialog-buttons';
    actions.forEach(([label, action], index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'room-dialog-btn';
        button.classList.toggle('room-dialog-btn--primary', index === actions.length - 1);
        button.textContent = label;
        button.addEventListener('click', () => {
            close('button');
            action?.();
        });
        row.appendChild(button);
    });
    return row;
}

export function showCreateRoomDialog(options: { container: HTMLElement; onCreate(): void }): void {
    openRoomDialog(options.container, 'Solve this puzzle together?', (close) => [
        paragraph(
            'This puzzle, with your progress so far, moves into a shared room. Everyone with the invite link can join and move the pieces.',
        ),
        paragraph('You can start another puzzle of your own at any time.'),
        buttonRow(close, [['Cancel'], ['Create room', () => options.onCreate()]]),
    ]);
}

export function showInviteDialog(options: {
    container: HTMLElement;
    link: string;
    created: boolean;
}): void {
    const title = options.created ? 'Room created' : 'Invite';
    openRoomDialog(options.container, title, (close) => {
        const share = createShareControl({
            url: () => options.link,
            title: 'Puzzlewise',
            text: 'Solve this puzzle with me!',
            onError: () => showToast("Couldn't share the link"),
        });
        return [
            paragraph('Send this link to the people you want to solve with.'),
            share.button,
            share.preview,
            buttonRow(close, [['Done']]),
        ];
    });
}

export function showLeaveRoomDialog(options: {
    container: HTMLElement;
    offerCopy: boolean;
    onLeave(keepCopy: boolean): void;
}): void {
    openRoomDialog(options.container, 'Leave the shared puzzle?', (close) => [
        paragraph(
            'This device forgets the room. To come back you need the invite link. The others can carry on.',
        ),
        ...(options.offerCopy
            ? [paragraph('You have no puzzle of your own. You can keep a copy of this one.')]
            : []),
        buttonRow(close, [
            ['Cancel'],
            ['Leave room', () => options.onLeave(false)],
            ...(options.offerCopy
                ? [['Keep a copy and leave', () => options.onLeave(true)] as const]
                : []),
        ]),
    ]);
}
