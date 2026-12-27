import type { RoomLogLine } from './room-core.js';

export function writeLog(line: RoomLogLine): void {
    console.log(line);
}
