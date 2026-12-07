import { createStringPreference } from '../ui/preference-store.js';

export const ALT_PROXY_PREFERENCE_KEY = 'puzzle-alt-image-proxy';

const altProxyStore = createStringPreference({ key: ALT_PROXY_PREFERENCE_KEY });

export const loadAltProxyPreference = altProxyStore.load;

export const saveAltProxyPreference = altProxyStore.save;
