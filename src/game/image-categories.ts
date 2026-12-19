import {
    createBooleanPreference,
    createStringPreference,
} from '../ui/preference-store.js';

export type ImageCategoryId =
    | 'any'
    | 'nature'
    | 'animals'
    | 'architecture'
    | 'astronomy'
    | 'abstract'
    | 'food'
    | 'travel'
    | 'people'
    | 'face';

export interface ImageCategoryOption {
    id: ImageCategoryId;
    label: string;
    query: string | undefined;
    description: string;
}

export const IMAGE_CATEGORY_OPTIONS: readonly ImageCategoryOption[] = [
    {
        id: 'any',
        label: 'Any',
        query: undefined,
        description: 'Random photo',
    },
    {
        id: 'nature',
        label: 'Nature',
        query: 'nature',
        description: 'Nature & landscapes',
    },
    {
        id: 'animals',
        label: 'Animals',
        query: 'animals',
        description: 'Animals & wildlife',
    },
    {
        id: 'architecture',
        label: 'Architecture',
        query: 'architecture',
        description: 'Buildings & architecture',
    },
    {
        id: 'astronomy',
        label: 'Astronomy',
        query: 'astronomy',
        description: 'Space & astronomy',
    },
    {
        id: 'abstract',
        label: 'Abstract',
        query: 'abstract',
        description: 'Abstract & patterns',
    },
    {
        id: 'food',
        label: 'Food',
        query: 'food',
        description: 'Food & cooking',
    },
    {
        id: 'travel',
        label: 'Travel',
        query: 'travel',
        description: 'Travel & adventure',
    },
    {
        id: 'people',
        label: 'People',
        query: 'people',
        description: 'People & portraits',
    },
    {
        id: 'face',
        label: 'Faces',
        query: 'person face',
        description: 'Close-up faces',
    },
] as const;

export const IMAGE_CATEGORY_PREFERENCE_KEY = 'puzzle-image-category';

export const VIBRANT_PREFERENCE_KEY = 'puzzle-image-vibrant';

export const VIBRANT_QUERY_TERMS = 'vibrant colorful';

export function buildImageQuery(
    categoryQuery: string | undefined,
    vibrant: boolean,
): string | undefined {
    if (!vibrant) {
        return categoryQuery;
    }

    if (!categoryQuery) {
        return VIBRANT_QUERY_TERMS;
    }

    return `${categoryQuery} ${VIBRANT_QUERY_TERMS}`;
}

function effectiveOverride(queryOverride: string | undefined): string | undefined {
    const trimmed = queryOverride?.trim();
    return trimmed ? trimmed : undefined;
}

export function isCustomQuery(queryOverride: string | undefined): boolean {
    return effectiveOverride(queryOverride) !== undefined;
}

export function resolveQueryOverride(
    categoryQuery: string | undefined,
    queryOverride: string | undefined,
): string | undefined {
    return effectiveOverride(queryOverride) ?? categoryQuery;
}

export function findImageCategory(
    id: string,
): ImageCategoryOption {
    const found = IMAGE_CATEGORY_OPTIONS.find((opt) => opt.id === id);

    return found ?? IMAGE_CATEGORY_OPTIONS[0];
}

const categoryStore = createStringPreference({
    key: IMAGE_CATEGORY_PREFERENCE_KEY,
    allowed: IMAGE_CATEGORY_OPTIONS.map((opt) => opt.id),
    aliases: { space: 'astronomy' },
    defaultValue: 'any',
});

export const saveImageCategoryPreference = categoryStore.save;

export const loadImageCategoryPreference = categoryStore.load;

export const imageCategoryPreferenceExists = categoryStore.exists;

const vibrantStore = createBooleanPreference({
    key: VIBRANT_PREFERENCE_KEY,
    defaultValue: false,
});

export const saveVibrantPreference = vibrantStore.save;

export const loadVibrantPreference = vibrantStore.load;
