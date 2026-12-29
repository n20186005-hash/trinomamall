import { parse, parseFragment, serialize } from 'parse5';
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const labels = new Set(['alt', 'aria-label', 'title', 'data-plan-title', 'data-plan-note', 'placeholder']);
const metadata = new Set(['description', 'og:title', 'og:description', 'twitter:title', 'twitter:description']);
const schemaLabels = new Set(['name', 'description', 'text']);

function walk(node, visit) {
  if (visit(node) === false) return;
  for (const child of node.childNodes ?? []) walk(child, visit);
}

function mapStrings(doc, translate, localLink = value => value) {
  walk(doc, node => {
    const attrs = Object.fromEntries((node.attrs ?? []).map(({name, value}) => [name, value]));
    if (node.tagName === 'script') {
      if (attrs.type === 'application/ld+json') {
        const content = node.childNodes[0];
        content.value = JSON.stringify(JSON.parse(content.value), (key, value) => {
          if (typeof value !== 'string') return value;
          if (schemaLabels.has(key)) return translate(value);
          return ['url', '@id'].includes(key) ? localLink(value) : value;
        }).replaceAll('<', '\\u003c');
      }
      return false;
    }
    if (node.tagName === 'style') return false;
    if (node.nodeName === '#text') node.value = translate(node.value);
    for (const attr of node.attrs ?? []) {
      if (labels.has(attr.name) || (attr.name === 'content' && metadata.has(attrs.name ?? attrs.property))) {
        attr.value = translate(attr.value);
      } else if (attr.name === 'href' || (attr.name === 'content' && attrs.property === 'og:url')) {
        attr.value = localLink(attr.value);
      } else if (attr.name === 'content' && attrs.property === 'og:locale' && localLink !== identity) {
        attr.value = 'fil_PH';
      } else if (node.tagName === 'iframe' && attr.name === 'src' && localLink !== identity) {
        attr.value = attr.value.replace(/([?&]hl=)en\b/, '$1fil');
      }
    }
  });
}

const identity = value => value;

async function listPages(dir, route = '/') {
  const pages = [];
  for (const item of await readdir(dir, { withFileTypes: true })) {
    if (item.isDirectory() && !['fil', 'images', '_astro'].includes(item.name)) {
      pages.push(...await listPages(join(dir, item.name), route + item.name + '/'));
    }
    if (item.name === 'index.html') pages.push({ route, file: join(dir, item.name) });
  }
  return pages;
}

function append(parent, markup) {
  for (const child of parseFragment(markup).childNodes) {
    child.parentNode = parent;
    parent.childNodes.push(child);
  }
}

function annotate(doc, site, route, filipino) {
  const localized = '/fil' + route;
  let nav;
  walk(doc, node => {
    if (node.tagName === 'html') node.attrs.find(attr => attr.name === 'lang').value = filipino ? 'fil-PH' : 'en-PH';
    if (node.tagName === 'head') append(node,
      `<link rel="alternate" hreflang="en-PH" href="${site}${route}"><link rel="alternate" hreflang="fil-PH" href="${site}${localized}"><link rel="alternate" hreflang="x-default" href="${site}${route}">`);
    if (!nav && node.tagName === 'nav') nav = node;
  });
  const target = filipino ? route : localized;
  const lang = filipino ? 'en-PH' : 'fil-PH';
  append(nav, `<a class="flex min-h-11 items-center justify-center px-4 py-2 underline" href="${target}" lang="${lang}" hreflang="${lang}">${filipino ? 'English' : 'Filipino'}</a>`);
}

export async function collectStrings(dir) {
  const keys = new Set();
  for (const {file} of await listPages(dir)) {
    mapStrings(parse(await readFile(file, 'utf8')), value => {
      if (/\p{L}/u.test(value.trim())) keys.add(value.trim());
      return value;
    }, identity);
  }
  return [...keys].sort();
}

export async function localizeSite(dir, site, dictionary) {
  const pages = await listPages(dir);
  const routes = new Set(pages.map(page => page.route));
  const missing = new Set();
  const translate = value => {
    const key = value.trim();
    if (!/\p{L}/u.test(key)) return value;
    if (!Object.hasOwn(dictionary, key) || !dictionary[key]) {
      missing.add(key);
      return value;
    }
    return value.replace(/\S[\s\S]*\S|\S/u, () => dictionary[key]);
  };
  const localLink = value => {
    if (!value.startsWith('/') && !value.startsWith(site + '/')) return value;
    const url = new URL(value, site);
    if (url.origin !== site || !routes.has(url.pathname)) return value;
    return (value.startsWith('/') ? '' : site) + '/fil' + url.pathname + url.search + url.hash;
  };
  const results = await Promise.all(pages.map(async ({route, file}) => {
    const original = await readFile(file, 'utf8');
    const english = parse(original);
    const filipino = parse(original);
    mapStrings(filipino, translate, localLink);
    annotate(english, site, route, false);
    annotate(filipino, site, route, true);
    return { route, file, english, filipino };
  }));
  if (missing.size) throw new Error(`Missing Filipino translations:\n${[...missing].join('\n')}`);
  for (const { route, file, english, filipino } of results) {
    const dest = join(dir, 'fil', route);
    await mkdir(dest, { recursive: true });
    await writeFile(join(dest, 'index.html'), serialize(filipino));
    await writeFile(file, serialize(english));
  }
  const file = join(dir, 'sitemap-0.xml');
  const sitemap = await readFile(file, 'utf8');
  const entries = pages
    .filter(({ route }) => sitemap.includes(`<loc>${site}${route}</loc>`))
    .map(({ route }) => `<url><loc>${site}/fil${route}</loc></url>`).join('');
  await writeFile(file, sitemap.replace('</urlset>', entries + '</urlset>'));
}
