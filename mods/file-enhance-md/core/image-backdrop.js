import { storedPreference } from './preferences.js';

const KEY = 'file-enhance-md.image.backdrop';
export const backdropLabels = { grid: 'Grid', light: 'Light', dark: 'Dark' };
const modes = Object.keys(backdropLabels);

/** @param {Parameters<typeof storedPreference>[0]} storage */
export function imageBackdropPreference(storage) {
  /** @param {any} value */
  const accepts = value => modes.includes(value);
  const preference = storedPreference(storage, KEY, { fallback: 'grid', acceptShared: accepts, acceptLocal: accepts });
  return {
    get: preference.get,
    cycle: () => preference.update(current => modes[(modes.indexOf(current) + 1) % modes.length]),
  };
}
