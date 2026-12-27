import type { RoomLogLine } from './room-core.js';

const ERROR_TEXT_LIMIT = 200;
const KEY_SHAPED = /[0-9a-f]{32,}/gi;

export function errorText(thrown: unknown): string {
    const text = thrown instanceof Error ? thrown.message : 'a thrown value that is not an Error';

    return text.replace(KEY_SHAPED, 'REDACTED').slice(0, ERROR_TEXT_LIMIT);
}

export function writeLog(line: RoomLogLine): void {
    if (line.error === undefined) console.log(line);
    else console.error(line);
}
