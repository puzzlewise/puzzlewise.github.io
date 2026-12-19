import { compressToUTF16, decompressFromUTF16 } from 'lz-string';

export const COMPRESSED_MARKER = '\x01LZ';

export function compressForStorage(json: string): string {
    return COMPRESSED_MARKER + compressToUTF16(json);
}

export function decompressFromStorage(raw: string): string {
    if (!raw.startsWith(COMPRESSED_MARKER)) {
        return raw;
    }
    return decompressFromUTF16(raw.slice(COMPRESSED_MARKER.length)) ?? '';
}
