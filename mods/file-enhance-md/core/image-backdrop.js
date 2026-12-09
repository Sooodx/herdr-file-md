const KEY = 'file-enhance-md.image.backdrop';
export const backdropLabels = { grid: 'Grid', light: 'Light', dark: 'Dark' };
const modes = Object.keys(backdropLabels);

export function imageBackdropPreference({ checking, shared, setShared, readLocal, writeLocal }) {
  function get() {
    if (checking()) return 'grid';
    const live = shared(KEY);
    if (modes.includes(live)) return live;
    // Read the persisted preference if no shared value is available, e.g. on
    // first mount. Reads never seed either store or cause a re-render.
    try {
      const saved = readLocal(KEY);
      if (modes.includes(saved)) return saved;
    } catch { /* Use the default if storage is unavailable. */ }
    return 'grid';
  }
  return {
    get,
    cycle() {
      if (checking()) return 'grid';
      const next = modes[(modes.indexOf(get()) + 1) % modes.length];
      try { writeLocal(KEY, next); } catch { /* The shared copy is independent. */ }
      setShared(KEY, next); // Herdr re-renders both the panel and the window.
      return next;
    },
  };
}
