import type { UnitRgba } from './appearance.js';

export function parseCssColor(value: string): UnitRgba | null {
    const text = value.trim();

    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
    if (hex) {
        const digits = hex[1].length === 3 ? hex[1].replace(/./g, '$&$&') : hex[1];
        const n = Number.parseInt(digits, 16);
        return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1];
    }

    const rgb = /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/i.exec(text);
    if (rgb) {
        return [
            clamp01(Number(rgb[1]) / 255),
            clamp01(Number(rgb[2]) / 255),
            clamp01(Number(rgb[3]) / 255),
            parseAlpha(rgb[4]),
        ];
    }

    const srgb = /^color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.]+%?)\s*)?\)$/i.exec(text);
    if (srgb) {
        return [clamp01(Number(srgb[1])), clamp01(Number(srgb[2])), clamp01(Number(srgb[3])), parseAlpha(srgb[4])];
    }

    return null;
}

function parseAlpha(token: string | undefined): number {
    if (token === undefined) return 1;
    const trimmed = token.trim();
    const value = trimmed.endsWith('%') ? Number.parseFloat(trimmed) / 100 : Number(trimmed);
    return Number.isFinite(value) ? clamp01(value) : 1;
}

export function clamp01(value: number): number {
    return Math.min(1, Math.max(0, value));
}
