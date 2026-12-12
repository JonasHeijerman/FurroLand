// Defensive localStorage wrapper: private mode, disabled storage and quota errors must never
// take the game down.

const PREFIX = 'furroland:';

function backend() {
  try {
    const probe = '__fl_probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    return null;
  }
}

const store = backend();
const memory = new Map();

export const Store = {
  get(key, fallback = null) {
    try {
      const raw = store ? store.getItem(PREFIX + key) : memory.get(PREFIX + key);
      if (raw == null) return fallback;
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      const raw = JSON.stringify(value);
      if (store) store.setItem(PREFIX + key, raw);
      else memory.set(PREFIX + key, raw);
      return true;
    } catch {
      return false;
    }
  },
  remove(key) {
    try {
      if (store) store.removeItem(PREFIX + key);
      else memory.delete(PREFIX + key);
    } catch { /* ignore */ }
  },
  available: !!store,
};
