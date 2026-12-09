/**
 * Local storage survives remounts. Opt in to syncing live copies with acceptShared.
 * Reads never seed either store or trigger a redraw.
 * @param {{ checking: () => boolean, shared: (key: string) => any, setShared: (key: string, value: any) => void,
 *   readLocal: (key: string) => any, writeLocal: (key: string, value: any) => void }} storage
 * @param {string} key
 * @param {{ fallback?: any, acceptShared?: (value: any) => boolean, acceptLocal?: (value: any) => boolean,
 *   decode?: (value: any) => any, encode?: (value: any) => any }} [options]
 */
export function storedPreference({ checking, shared, setShared, readLocal, writeLocal }, key, {
  fallback = null, acceptShared, acceptLocal, decode = value => value, encode = value => value,
} = {}) {
  function read() {
    if (acceptShared) {
      const live = shared(key);
      if (acceptShared(live)) return live;
    }
    try {
      const saved = decode(readLocal(key));
      if (!acceptLocal || acceptLocal(saved)) return saved;
    } catch { /* Use the fallback if local storage is unavailable or invalid. */ }
    return fallback;
  }

  /** @param {any} value */
  function write(value) {
    try { writeLocal(key, encode(value)); } catch { /* The shared copy is independent. */ }
    if (acceptShared) setShared(key, value);
  }

  return {
    get: () => checking() ? fallback : read(),
    /** @param {any} value */
    set(value) { if (!checking()) write(value); },
    /** @param {(value: any) => any} change */
    update(change) {
      if (checking()) return fallback;
      const next = change(read());
      write(next);
      return next;
    },
  };
}
