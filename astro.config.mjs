import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { localizeSite } from './scripts/localize.mjs';

// Production origin: set it here once (for example, your real registered domain).
// When set, canonical/OG URLs, JSON-LD absolute URLs, and the sitemap are derived from it.
const site = 'https://trinomamall.com';

export default defineConfig({
  ...(site ? { site } : {}),
  integrations: site ? [
    sitemap({ filter: page => !['/privacy/', '/purchase-terms/'].includes(new URL(page).pathname) }),
    {
      name: 'filipino-pages',
      hooks: {
        'astro:build:done': async ({ dir }) => {
          const dictionary = JSON.parse(await readFile(new URL('./src/data/filipino.json', import.meta.url), 'utf8'));
          await localizeSite(fileURLToPath(dir), site, dictionary);
        },
      },
    },
  ] : [],
  vite: {
    plugins: [tailwindcss()],
  },
});
