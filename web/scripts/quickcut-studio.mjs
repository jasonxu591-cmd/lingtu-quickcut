import { readFileSync } from 'node:fs';
import { ensureStudio } from 'openfilm/plugin-command';
import './customize-openfilm-studio.mjs';

const { version } = JSON.parse(readFileSync(new URL(import.meta.resolve('openfilm/package.json')), 'utf8'));

export async function quickcutStudio(start = ensureStudio, request = fetch) {
  const studio = await start(console.error);
  // npx can leave a stock Studio running at the same version. OpenFilm reuses it by default.
  if (studio.app || studio.version !== version) return studio;
  let html;
  try {
    const response = await request(studio.origin, { signal: AbortSignal.timeout(3000) });
    if (!response.ok) return studio;
    html = await response.text();
  } catch {
    // A failed probe should never interrupt an existing session.
    return studio;
  }
  if (html.includes('id="lingtu-quickcut-studio"') && html.includes('id="lingtu-quickcut-template"')) return studio;
  // OpenFilm's own restart checks for idle and preserves the port and sign-in key.
  return start(console.error, { fresh: true });
}
