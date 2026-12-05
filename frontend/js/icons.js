/** A single-source icon set: 24px stroke icons, no external assets. */

const PATHS = {
  play: '<path d="M8 5.2v13.6L19 12z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M8.6 5.4v13.2M15.4 5.4v13.2" stroke-width="2.6"/>',
  step: '<path d="M6 5.4l9.4 6.6L6 18.6z" fill="currentColor" stroke="none"/><path d="M18 5v14"/>',
  reset: '<path d="M4.5 10.5A7.6 7.6 0 1 1 5 15"/><path d="M4.2 4.6v6h6"/>',
  shuffle: '<path d="M17 4.5l3 3-3 3M17 13.5l3 3-3 3"/><path d="M4 7.5h3.4c2.1 0 3.2 1.1 4.3 2.6l1.6 2.3c1.1 1.5 2.2 2.6 4.3 2.6H20M4 16.5h3.4c1.4 0 2.4-.5 3.3-1.4"/><path d="M15.2 9.1c.9-1.1 1.9-1.6 3.4-1.6H20"/>',
  save: '<path d="M5 4.5h11.5L20 8v11.5H5z"/><path d="M8.5 4.5v5h7v-5M8.5 19.5v-5.6h7v5.6"/>',
  trash: '<path d="M4.5 7h15M9.5 4.5h5M6.5 7l.8 12.2a1.3 1.3 0 0 0 1.3 1.3h6.8a1.3 1.3 0 0 0 1.3-1.3L18.5 7"/><path d="M10 11v5.5M14 11v5.5"/>',
  expand: '<path d="M4.5 9V4.5H9M15 4.5h4.5V9M19.5 15v4.5H15M9 19.5H4.5V15"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  search: '<circle cx="10.8" cy="10.8" r="6.2"/><path d="M15.5 15.5L20 20"/>',
  download: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5"/><path d="M5 19.5h14"/>',
  upload: '<path d="M12 15V4M7.5 8.5L12 4l4.5 4.5"/><path d="M5 19.5h14"/>',
  sparkles: '<path d="M12 3.5l1.6 4.6 4.6 1.6-4.6 1.6L12 16l-1.6-4.7L5.8 9.7l4.6-1.6z"/><path d="M18.2 15.2l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/>',
  book: '<path d="M4.5 5.5A1 1 0 0 1 5.5 4.5H10a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4.5z"/><path d="M19.5 5.5a1 1 0 0 0-1-1H14a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h5.5z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  target: '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.6"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/>',
  chevron: '<path d="M7 10l5 5 5-5"/>',
  arrow: '<path d="M5 12h13M13 6.5l5.5 5.5-5.5 5.5"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.2M12 7.9v.4"/>',
  check: '<path d="M4.8 12.6l4.6 4.6L19.2 7"/>',
  warning: '<path d="M12 4l8.5 15h-17z"/><path d="M12 9.5v4.4M12 16.6v.3"/>',
  pauseCircle: '<circle cx="12" cy="12" r="8.6"/><path d="M9.8 8.8v6.4M14.2 8.8v6.4"/>',
  arrowUpRight: '<path d="M7 17L17 7M9 7h8v8"/>',
  camera: '<path d="M4.5 7.5h3l1.4-2h6.2l1.4 2h3v11h-15z"/><circle cx="12" cy="12.6" r="3.4"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4.5V10h-5.4"/>',
  flask: '<path d="M9 3h6M10 3v5.2L5.2 17a3 3 0 0 0 2.6 4.5h8.4a3 3 0 0 0 2.6-4.5L14 8.2V3"/><path d="M7.4 14.4h9.2"/>',
  waveform: '<path d="M3 12h3l2.2-6 3.2 12 2.6-8 2 4H21"/>',
  layers: '<path d="M12 3.5L21 8l-9 4.5L3 8z"/><path d="M4.4 12.2L12 16l7.6-3.8"/><path d="M4.4 16.2L12 20l7.6-3.8"/>',
  scissors: '<circle cx="6" cy="18" r="2.4"/><circle cx="18" cy="18" r="2.4"/><path d="M7.5 16.2L18 4M16.5 16.2L6 4"/>',
};

export function icon(name, size = 18, extra = "") {
  const body = PATHS[name];
  if (!body) return "";
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${body}</svg>`;
}

export const ICON_NAMES = Object.keys(PATHS);
