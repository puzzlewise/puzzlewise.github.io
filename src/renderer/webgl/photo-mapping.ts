import type { Point, Size } from '../../model/types.js';

export function sliceUv(imageSize: Size, photoSize: Size): { scale: Point; offset: Point } {
    const cover = Math.max(imageSize.width / photoSize.width, imageSize.height / photoSize.height);
    const scale = {
        x: imageSize.width / (photoSize.width * cover),
        y: imageSize.height / (photoSize.height * cover),
    };
    return { scale, offset: { x: (1 - scale.x) / 2, y: (1 - scale.y) / 2 } };
}

export function textureSizeFor(photoSize: Size, maxTextureSize: number): Size {
    const { width, height } = photoSize;
    if (Math.max(width, height) <= maxTextureSize) return { width, height };
    if (width >= height) {
        return { width: maxTextureSize, height: Math.max(1, Math.floor((height * maxTextureSize) / width)) };
    }
    return { width: Math.max(1, Math.floor((width * maxTextureSize) / height)), height: maxTextureSize };
}
