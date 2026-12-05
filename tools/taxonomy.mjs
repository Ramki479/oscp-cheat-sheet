#!/usr/bin/env node
/**
 * Discover the page/sector taxonomy from content, not from a hardcoded list.
 *
 * - content/sectors.json        declares the sectors (the navigable domains)
 * - content/raw/<slug>.json     self-declares each source page's sector and order
 * - content/raw/<slug>.html|md  the page body itself
 * - content/generated/<slug>.json metadata for pages assembled by a tool
 *
 * Adding a page means adding two files. Nothing here knows how many pages exist.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const RAW = path.join(ROOT, "content", "raw");
const GENERATED = path.join(ROOT, "content", "generated");
const SECTORS_FILE = path.join(ROOT, "content", "sectors.json");

const PAGE_SOURCE_RE = /\.(html|md)$/;
const KINDS = new Set(["service", "web", "ad", "privesc", "workflow", "reference"]);

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`taxonomy: cannot read ${path.relative(ROOT, file)}: ${err.message}`);
  }
}

function listFiles(dir, filter) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(filter).sort();
}

export function loadSectors() {
  const data = readJson(SECTORS_FILE);
  const sectors = data.sectors || [];
  if (!sectors.length) throw new Error("taxonomy: content/sectors.json has no sectors");

  const ids = new Set();
  for (const sector of sectors) {
    for (const key of ["id", "label", "icon", "order", "description"]) {
      if (sector[key] === undefined || sector[key] === "") {
        throw new Error(`taxonomy: sector "${sector.id || "?"}" is missing ${key}`);
      }
    }
    if (!/^[a-z0-9-]+$/.test(sector.id)) throw new Error(`taxonomy: bad sector id "${sector.id}"`);
    if (ids.has(sector.id)) throw new Error(`taxonomy: duplicate sector id "${sector.id}"`);
    ids.add(sector.id);
    if (!Number.isInteger(sector.order)) throw new Error(`taxonomy: sector "${sector.id}" order must be an integer`);
  }

  return sectors.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

export function loadPages(sectors) {
  const known = new Map(sectors.map(s => [s.id, s]));
  const entries = [];

  for (const source of listFiles(RAW, f => PAGE_SOURCE_RE.test(f))) {
    const slug = source.replace(PAGE_SOURCE_RE, "");
    const metaFile = path.join(RAW, `${slug}.json`);
    if (!fs.existsSync(metaFile)) {
      throw new Error(`taxonomy: ${source} has no sidecar content/raw/${slug}.json`);
    }
    entries.push({ slug, source: path.join("content", "raw", source), meta: readJson(metaFile), generated: false });
  }

  for (const file of listFiles(GENERATED, f => f.endsWith(".json"))) {
    const meta = readJson(path.join(GENERATED, file));
    const slug = meta.slug || file.replace(/\.json$/, "");
    entries.push({ slug, source: null, meta, generated: true });
  }

  const seen = new Set();
  const orders = new Map();
  for (const entry of entries) {
    const { slug, meta } = entry;
    if (meta.slug && meta.slug !== slug) {
      throw new Error(`taxonomy: ${slug} sidecar declares slug "${meta.slug}"`);
    }
    if (seen.has(slug)) throw new Error(`taxonomy: duplicate page slug "${slug}"`);
    seen.add(slug);
    if (!meta.title) throw new Error(`taxonomy: page "${slug}" has no title`);
    if (!known.has(meta.sector)) {
      throw new Error(`taxonomy: page "${slug}" declares unknown sector "${meta.sector}"`);
    }
    if (!Number.isInteger(meta.order)) throw new Error(`taxonomy: page "${slug}" needs an integer order`);
    if (!KINDS.has(meta.kind)) throw new Error(`taxonomy: page "${slug}" has unknown kind "${meta.kind}"`);
    if (!Array.isArray(meta.tags)) throw new Error(`taxonomy: page "${slug}" needs a tags array`);

    const key = `${meta.sector}:${meta.order}`;
    if (orders.has(key)) {
      throw new Error(`taxonomy: ${slug} and ${orders.get(key)} share order ${meta.order} in sector "${meta.sector}"`);
    }
    orders.set(key, slug);
  }

  const rank = new Map(sectors.map((s, i) => [s.id, i]));
  entries.sort((a, b) =>
    rank.get(a.meta.sector) - rank.get(b.meta.sector) ||
    a.meta.order - b.meta.order ||
    a.slug.localeCompare(b.slug)
  );

  return entries;
}

export function loadTaxonomy() {
  const sectors = loadSectors();
  const pages = loadPages(sectors);
  return { sectors, pages, sectorById: new Map(sectors.map(s => [s.id, s])) };
}

/** Per-sector totals used by meta.json, the home grid and the sidebar. */
export function summarise(sectors, pages) {
  return sectors.map(sector => {
    const members = pages.filter(p => p.meta.sector === sector.id);
    return {
      id: sector.id,
      label: sector.label,
      icon: sector.icon,
      order: sector.order,
      description: sector.description,
      pageCount: members.length,
      stepCount: members.reduce((n, p) => n + (p.page?.stepCount || 0), 0),
      commandCount: members.reduce((n, p) => n + (p.page?.commandCount || 0), 0)
    };
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { sectors, pages } = loadTaxonomy();
  console.log(`sectors: ${sectors.length}`);
  console.log(`pages: ${pages.length}`);
  for (const sector of sectors) {
    const members = pages.filter(p => p && p.meta.sector === sector.id);
    console.log(`  ${sector.id}: ${members.length} page(s)`);
  }
}
