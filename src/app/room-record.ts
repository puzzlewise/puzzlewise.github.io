import { ROOM_ID_PATTERN, ROOM_KEY_PATTERN, type RoomInvite } from '../rooms/protocol.js';
import { reportRoom } from './room-report.js';

export const ROOM_RECORD_KEY = 'puzzle-room';

export type Showing = 'room' | 'own';

export interface RoomRecord {
    invite: RoomInvite;
    showing: Showing;
}

export function readRoomRecord(): RoomRecord | null {
    try {
        const text = localStorage.getItem(ROOM_RECORD_KEY);
        return text === null ? null : parseRecord(JSON.parse(text));
    } catch {
        return null;
    }
}

export function rememberRoom(invite: RoomInvite): boolean {
    return writeRecord({ invite, showing: 'room' });
}

export function markShowing(showing: Showing, room: string | null): void {
    const record = readRoomRecord();
    if (!record || (room !== null && record.invite.room !== room)) return;
    writeRecord({ invite: record.invite, showing });
}

export function forgetRoom(room: string): void {
    if (readRoomRecord()?.invite.room !== room) return;
    try {
        localStorage.removeItem(ROOM_RECORD_KEY);
    } catch {
        return;
    }
}

function parseRecord(value: unknown): RoomRecord | null {
    const { v, invite, showing } = (value ?? {}) as Record<string, unknown>;
    const { room, key } = (invite ?? {}) as Record<string, unknown>;
    if (v !== 1 || (showing !== 'room' && showing !== 'own')) return null;
    if (typeof room !== 'string' || typeof key !== 'string') return null;
    if (!ROOM_ID_PATTERN.test(room) || !ROOM_KEY_PATTERN.test(key)) return null;
    return { invite: { room, key }, showing };
}

function writeRecord({ invite: { room, key }, showing }: RoomRecord): boolean {
    try {
        localStorage.setItem(ROOM_RECORD_KEY, JSON.stringify({ v: 1, invite: { room, key }, showing }));
        return true;
    } catch (error) {
        reportRoom('failed', 'remember', error);
        return false;
    }
}
