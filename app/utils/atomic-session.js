let store;
const values = new Map();
const preferenceKeys = new Set(['marco:settings', 'marco:map-view']);

export async function connectAtomicStore(hostStore) {
  store = hostStore;
  values.clear();
  const prefs = await store.ui?.getPreferences?.().catch(() => undefined);
  for (const key of preferenceKeys) {
    if (typeof prefs?.[key] === 'string') values.set(key, prefs[key]);
  }
}

export function atomicStore() {
  return store;
}

/** Marco's own browser preferences in the opaque frame. */
export const atomicPreferences = {
  getItem(key) {
    return values.get(key) ?? null;
  },
  setItem(key, value) {
    values.set(key, value);
    if (preferenceKeys.has(key)) {
      void store?.ui?.setPreference?.(key, value).catch(() => undefined);
    }
  },
};
