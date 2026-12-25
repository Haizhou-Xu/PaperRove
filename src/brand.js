import manifest from '../static/manifest.json' with { type: 'json' };

export const productName = manifest.name;
export const clientInfo = { name: 'paperrove', title: productName, version: manifest.version };
export const readingTitle = `${productName} · 精读笔记`;
// Keep the title of existing user notes and the keychain namespace on upgrades.
export const readingTitles = new Set([readingTitle, 'Paper Lens · 精读笔记']);
