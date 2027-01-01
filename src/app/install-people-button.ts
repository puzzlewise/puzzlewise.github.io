import {
    createPeopleButton,
    showCreateRoomDialog,
    showInviteDialog,
    showLeaveRoomDialog,
    type PeopleMenuItem,
    type PeopleView,
} from '../ui/index.js';
import { inviteLink } from './invite-hash.js';
import type { RoomEntry } from './room-entry.js';

export function installPeopleButton({
    container,
    toolbar,
    roomEntry,
    canCreate,
    ownSlotEmpty,
    goToOwnPuzzle,
}: {
    container: HTMLElement;
    toolbar: HTMLElement;
    roomEntry: Pick<RoomEntry, 'status' | 'onChange' | 'create' | 'resume' | 'leaveRoom' | 'invite'>;
    canCreate(): boolean;
    ownSlotEmpty(): boolean;
    goToOwnPuzzle(): void;
}): void {
    function showInvite(invite: ReturnType<RoomEntry['invite']>, created: boolean): void {
        if (invite) showInviteDialog({ container, link: inviteLink(invite, window.location), created });
    }

    async function createRoom(): Promise<void> {
        showInvite(await roomEntry.create(), true);
    }

    const inRoom = (): boolean => roomEntry.status().kind === 'in-room';

    const inviteItem: PeopleMenuItem = {
        label: 'Invite…',
        onSelect: () => showInvite(roomEntry.invite(), false),
    };

    const leaveItem: PeopleMenuItem = {
        label: 'Leave room',
        onSelect: () => showLeaveRoomDialog({
            container,
            offerCopy: inRoom() && ownSlotEmpty(),
            onLeave(keepCopy) {
                if (keepCopy && !inRoom()) return;
                roomEntry.leaveRoom({ keepCopy });
            },
        }),
    };

    function view(): PeopleView {
        const status = roomEntry.status();
        switch (status.kind) {
            case 'none':
                return {
                    label: 'Solve together',
                    badge: 'none',
                    heading: null,
                    items: [{
                        label: 'Solve together…',
                        disabled: !canCreate(),
                        onSelect: () => showCreateRoomDialog({ container, onCreate: () => void createRoom() }),
                    }],
                };
            case 'remembered':
                return {
                    label: 'Shared puzzle',
                    badge: 'dot',
                    heading: 'You have a shared puzzle',
                    items: [
                        { label: 'Back to the shared puzzle', onSelect: () => void roomEntry.resume() },
                        inviteItem,
                        leaveItem,
                    ],
                };
            case 'in-room':
                return {
                    label: `Shared puzzle, ${status.players} here`,
                    badge: status.players,
                    heading: `Solving together · ${status.players} here`,
                    items: [
                        inviteItem,
                        { label: 'Go to my puzzle', onSelect: goToOwnPuzzle },
                        leaveItem,
                    ],
                };
        }
    }

    const { refresh } = createPeopleButton({ container: toolbar, view });
    roomEntry.onChange(refresh);
}
