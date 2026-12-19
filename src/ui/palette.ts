export const PALETTE_HUES = [
    'red', 'pink', 'magenta', 'purple', 'violet', 'indigo', 'blue', 'sky',
    'cyan', 'teal', 'green', 'lime', 'grass', 'yellow', 'amber', 'orange',
    'coral', 'brown', 'gray', 'glaucous',
] as const;

export const PALETTE_TONES = [
    'lighter', 'light', 'default', 'dark', 'darker', 'darker-2', 'darker-3',
] as const;

export type PaletteHue = (typeof PALETTE_HUES)[number];
export type PaletteTone = (typeof PALETTE_TONES)[number];

export interface PaletteSwatch {
    id: string;
    label: string;
    color: string;
}

export const PALETTE_SWATCHES: readonly PaletteSwatch[] = PALETTE_TONES.flatMap(
    (tone) =>
        PALETTE_HUES.map((hue) => ({
            id: `${hue}-${tone}`,
            label: `${hue} ${tone}`,
            color: `var(--color-${hue}-${tone})`,
        })),
);

export function onColorSchemeChange(callback: () => void): () => void {
    if (typeof matchMedia !== 'function') {
        return () => {};
    }
    const mq = matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', callback);
    return () => mq.removeEventListener('change', callback);
}
