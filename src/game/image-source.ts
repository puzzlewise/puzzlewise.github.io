import { createStringPreference } from '../ui/preference-store.js';

const IMAGE_SOURCE_PREFERENCE_KEY = 'puzzle-image-source';

const store = createStringPreference({ key: IMAGE_SOURCE_PREFERENCE_KEY });

export const saveImageSourcePreference = store.save;

export const loadImageSourcePreference = store.load;

export const imageSourcePreferenceExists = store.exists;
