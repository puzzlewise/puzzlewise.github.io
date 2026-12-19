import { diagnostics } from '../diagnostics.js';
import { createStringPreference } from './preference-store.js';
import { PALETTE_SWATCHES, type PaletteSwatch } from './palette.js';
import type { SwatchEntry } from './swatch-picker.js';

export type BackgroundColorPreset = PaletteSwatch;

export const DEFAULT_COLOR_ID = 'glaucous-lighter';

export const COLOR_PREFERENCE_KEY = 'puzzle-background-color';

const LEGACY_COLOR_PREFERENCE_KEY = 'puzzle-background-colour';

export const CSS_CUSTOM_PROPERTY = '--puzzle-bg-color';

const swatchById = new Map<string, PaletteSwatch>(
    PALETTE_SWATCHES.map((s) => [s.id, s]),
);

const defaultSwatchOrUndef = swatchById.get(DEFAULT_COLOR_ID);
if (defaultSwatchOrUndef === undefined) {
    throw new Error(
        `DEFAULT_COLOR_ID '${DEFAULT_COLOR_ID}' is not a palette swatch id`,
    );
}
const defaultSwatch: PaletteSwatch = defaultSwatchOrUndef;

export const BACKGROUND_COLOR_PRESETS: readonly BackgroundColorPreset[] =
    PALETTE_SWATCHES satisfies readonly SwatchEntry[];

const ALLOWED_IDS = PALETTE_SWATCHES.map((s) => s.id);

const store = createStringPreference({
    key: COLOR_PREFERENCE_KEY,
    allowed: ALLOWED_IDS,
    defaultValue: DEFAULT_COLOR_ID,
});

export const saveColorPreference = store.save;

const LEGACY_NEAREST: Record<string, string> = {
    midnight: 'indigo-darker',
    charcoal: 'gray-darker',
    slate: 'glaucous-dark',
    light: 'gray-light',
    wood: 'brown-dark',
    'green-felt': 'green-darker',
    'hot-pink': 'magenta-default',
    blush: 'red-lighter',
    peach: 'orange-lighter',
    sage: 'green-lighter',
    sky: 'blue-lighter',
    lavender: 'violet-lighter',
};

const LEGACY_ORDER = [
    'midnight', 'charcoal', 'slate', 'light', 'wood', 'green-felt',
    'hot-pink', 'blush', 'peach', 'sage', 'sky', 'lavender',
] as const;

const LEGACY_COLOR_MAP: Record<string, string> = {
    ...LEGACY_NEAREST,
    ...Object.fromEntries(
        LEGACY_ORDER.map((id, i) => [String(i), LEGACY_NEAREST[id]]),
    ),
};

for (const target of Object.values(LEGACY_COLOR_MAP)) {
    if (!swatchById.has(target)) {
        throw new Error(
            `Legacy migration target '${target}' is not a palette swatch id`,
        );
    }
}

function resolveStoredId(raw: string): string {
    if (Object.hasOwn(LEGACY_COLOR_MAP, raw)) {
        return LEGACY_COLOR_MAP[raw];
    }
    return ALLOWED_IDS.includes(raw) ? raw : DEFAULT_COLOR_ID;
}

export function loadColorPreference(): string {
    let raw: string | null;
    let fromLegacyKey = false;
    try {
        raw = localStorage.getItem(COLOR_PREFERENCE_KEY);
        if (raw === null) {
            raw = localStorage.getItem(LEGACY_COLOR_PREFERENCE_KEY);
            fromLegacyKey = raw !== null;
        }
    } catch {
        return DEFAULT_COLOR_ID;
    }
    if (raw === null) {
        return DEFAULT_COLOR_ID;
    }
    const resolved = resolveStoredId(raw);
    if (fromLegacyKey) {
        try {
            saveColorPreference(resolved);
            localStorage.removeItem(LEGACY_COLOR_PREFERENCE_KEY);
        } catch {
        }
    }
    return resolved;
}

export type SharedColorOutcome = 'adopted' | 'kept-own' | 'invalid';

export function adoptSharedBackgroundColor(id: string): SharedColorOutcome {
    if (!ALLOWED_IDS.includes(id)) {
        return 'invalid';
    }
    try {
        if (localStorage.getItem(COLOR_PREFERENCE_KEY) !== null
            || localStorage.getItem(LEGACY_COLOR_PREFERENCE_KEY) !== null) {
            return 'kept-own';
        }
        saveColorPreference(id);
    } catch {
        return 'kept-own';
    }
    applyBackgroundColor(id);
    return 'adopted';
}

export function getColorPreset(id: string): BackgroundColorPreset {
    return swatchById.get(id) ?? defaultSwatch;
}

function parseRgb(color: string): [number, number, number] | null {
    const rgb = color.match(
        /rgba?\(\s*(\d+(?:\.\d+)?)\s*[,\s]\s*(\d+(?:\.\d+)?)\s*[,\s]\s*(\d+(?:\.\d+)?)/i,
    );
    if (rgb) {
        return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
    }
    const hex = color.match(/^#([0-9a-f]{6})$/i);
    if (hex) {
        const n = hex[1];
        return [
            parseInt(n.slice(0, 2), 16),
            parseInt(n.slice(2, 4), 16),
            parseInt(n.slice(4, 6), 16),
        ];
    }
    return null;
}

function luminanceIsLight([r, g, b]: [number, number, number]): boolean {
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.4;
}

export function isLightColor(color: string): boolean {
    const parsed = parseRgb(color);
    return parsed !== null && luminanceIsLight(parsed);
}

export function applyBackgroundColor(id: string): void {
    const preset = getColorPreset(id);
    document.documentElement.style.setProperty(CSS_CUSTOM_PROPERTY, preset.color);
    document.body.style.backgroundColor = preset.color;

    const resolved = parseRgb(getComputedStyle(document.body).backgroundColor);
    if (resolved === null) {
        diagnostics.warn(
            `applyBackgroundColor: could not parse the resolved background ` +
                `for "${preset.color}" (is palette.css loaded?); ` +
                `defaulting UI chrome to dark`,
        );
    }
    document.documentElement.dataset.uiScheme =
        resolved !== null && luminanceIsLight(resolved) ? 'light' : 'dark';
}
