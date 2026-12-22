import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
    BUNDLED_IMAGE_URL,
    BUNDLED_IMAGE_SIZE,
    BUNDLED_IMAGE_ATTRIBUTION,
    BUNDLED_PORTRAIT_IMAGE_URL,
    BUNDLED_PORTRAIT_IMAGE_SIZE,
    BUNDLED_PORTRAIT_IMAGE_ATTRIBUTION,
    pickBundledImage,
} from './bundled-image.js';

describe('pickBundledImage', () => {
    it('returns the landscape asset for landscape', () => {
        expect(pickBundledImage('landscape')).toEqual({
            url: BUNDLED_IMAGE_URL,
            size: BUNDLED_IMAGE_SIZE,
            attribution: BUNDLED_IMAGE_ATTRIBUTION,
        });
    });

    it('returns the portrait asset for portrait', () => {
        expect(pickBundledImage('portrait')).toEqual({
            url: BUNDLED_PORTRAIT_IMAGE_URL,
            size: BUNDLED_PORTRAIT_IMAGE_SIZE,
            attribution: BUNDLED_PORTRAIT_IMAGE_ATTRIBUTION,
        });
    });

    it('ships a genuinely portrait bundled image', () => {
        expect(BUNDLED_PORTRAIT_IMAGE_SIZE.height).toBeGreaterThan(
            BUNDLED_PORTRAIT_IMAGE_SIZE.width,
        );
    });
});

function jpegSize(bytes: Uint8Array): { width: number; height: number } {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 2;
    while (offset + 9 < bytes.length) {
        if (bytes[offset] !== 0xff) throw new Error('not a JPEG segment');
        const marker = bytes[offset + 1];
        if (marker >= 0xc0 && marker <= 0xc2) {
            return { height: view.getUint16(offset + 5), width: view.getUint16(offset + 7) };
        }
        offset += 2 + view.getUint16(offset + 2);
    }
    throw new Error('no frame header');
}

describe('legacy fallback image', () => {
    it('keeps public/puzzle-image.jpg deployed at 800x600 because old saves and share links reference it with that geometry', () => {
        expect(jpegSize(readFileSync('public/puzzle-image.jpg'))).toEqual({ width: 800, height: 600 });
    });
});
