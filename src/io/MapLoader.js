// Loads map files: the shipped manifest, drag-and-drop, pasted JSON and share links.

import { parseMap } from './MapSerializer.js';

const BASE = 'maps/';

export async function loadManifest() {
  try {
    const res = await fetch(`${BASE}index.json`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return Array.isArray(data.maps) ? data.maps : [];
  } catch (e) {
    return [];
  }
}

export async function loadMapFile(file) {
  const res = await fetch(`${BASE}${file}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`could not read ${file}: HTTP ${res.status}`);
  return parseMap(await res.text());
}

export async function loadManifestEntry(entry) {
  if (entry.def) return parseMap(entry.def);
  return loadMapFile(entry.file);
}

/** Reads a File object dropped onto the page. */
export function readDroppedFile(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(parseMap(String(reader.result)));
    reader.onerror = () => resolve({ def: null, errors: ['could not read that file'], warnings: [] });
    reader.readAsText(file);
  });
}
