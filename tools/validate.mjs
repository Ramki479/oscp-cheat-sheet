#!/usr/bin/env node
/**
 * Data contract checks. Run after `npm run build`.
 *
 * There is deliberately no fixed page count here. The manifest in
 * content/sectors.json plus one sidecar per page is the only source of truth;
 * this file checks that the generated dataset agrees with it.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, "data", p), "utf8"));
const { pages, services, sectors } = read("commands.json");
const { variables } = read("variables.json");
const meta = read("meta.json");

const STATUSES = new Set(["Lab Tested", "Simulated", "Syntax Checked", "Environment Dependent", "Documented"]);
const PRIORITIES = new Set(["Core", "Conditional", "Advanced"]);
const KINDS = new Set(["service", "web", "ad", "privesc", "workflow", "reference"]);
const errors = [];
const notes = [];

const fail = (m) => errors.push(m);

/* sectors ------------------------------------------------------------- */
if (!Array.isArray(sectors) || !sectors.length) fail("commands.json has no sectors");
const sectorIds = new Set();
const sectorOrders = new Set();
for (const sector of sectors || []) {
  if (!sector.id || !sector.label) fail(`sector missing id/label: ${JSON.stringify(sector)}`);
  if (sectorIds.has(sector.id)) fail(`duplicate sector id: ${sector.id}`);
  sectorIds.add(sector.id);
  if (!Number.isInteger(sector.order)) fail(`sector ${sector.id} order is not an integer`);
  if (sectorOrders.has(sector.order)) fail(`duplicate sector order: ${sector.order}`);
  sectorOrders.add(sector.order);
  if (sector.pageCount === 0) notes.push(`sector "${sector.id}" has no pages yet`);
}
if (meta.sectorCount !== sectors.length) fail("meta.sectorCount does not match the sector list");
if (meta.sectors?.length !== sectors.length) fail("meta.sectors does not match the sector list");

/* pages --------------------------------------------------------------- */
const slugs = new Set();
const pageOrders = new Set();
for (const p of pages) {
  if (!p.title || !p.slug) fail(`page missing title/slug: ${p.slug}`);
  if (slugs.has(p.slug)) fail(`duplicate page slug: ${p.slug}`);
  slugs.add(p.slug);
  if (!p.sector) fail(`page missing sector: ${p.slug}`);
  if (p.group !== p.sector) fail(`page ${p.slug} group/sector disagree (${p.group} vs ${p.sector})`);
  if (!sectorIds.has(p.sector)) fail(`page ${p.slug} uses unknown sector "${p.sector}"`);
  if (!KINDS.has(p.kind)) fail(`page ${p.slug} has unknown kind "${p.kind}"`);
  if (!Number.isInteger(p.order)) fail(`page ${p.slug} has no integer order`);
  const orderKey = `${p.sector}:${p.order}`;
  if (pageOrders.has(orderKey)) fail(`duplicate page order ${p.order} in sector ${p.sector}`);
  pageOrders.add(orderKey);
  if (!p.sections.length) fail(`page has no sections: ${p.slug}`);
  for (const s of p.sections) {
    if (!s.title) fail(`section without title in ${p.slug}`);
    if (!s.blocks.length) notes.push(`empty section: ${p.slug} / ${s.title}`);
  }
}

if (meta.pageCount !== pages.length) fail("meta.pageCount does not match the page list");
if (meta.source.pages + pages.filter(p => p.generated).length !== pages.length) {
  fail("meta.source.pages + generated pages does not equal the page count");
}

/* steps --------------------------------------------------------------- */
const steps = pages.flatMap(p => p.sections.flatMap(s => s.blocks.filter(b => b.type === "step")));
if (steps.length < 280) fail(`suspiciously few steps: ${steps.length}`);

const ids = new Set();
for (const b of steps) {
  if (ids.has(b.id)) fail(`duplicate step id: ${b.id}`);
  ids.add(b.id);
  if (!b.title) fail(`step without title: ${b.id}`);
  if (!STATUSES.has(b.status)) fail(`bad status "${b.status}" in ${b.id}`);
  if (!PRIORITIES.has(b.priority)) fail(`bad priority "${b.priority}" in ${b.id}`);
  if (!Array.isArray(b.tags) || !b.tags.length) fail(`step without tags: ${b.id}`);
  for (const c of b.commands) {
    if (!c.code.trim()) fail(`empty command: ${b.id}`);
  }
}

const commandTokens = new Set();
for (const s of steps) for (const c of s.commands) {
  for (const m of c.code.matchAll(/<([A-Z][A-Z0-9_]+)>/g)) commandTokens.add(m[1]);
}
const known = new Set(variables.map(v => v.token));
for (const v of variables) for (const a of v.aliases || []) known.add(a);
for (const t of commandTokens) {
  if (!known.has(t)) fail(`command token <${t}> has no registry entry`);
}

const serviceIds = new Set(services.map(s => s.id));
for (const s of steps) for (const t of s.tags) {
  if (!serviceIds.has(t)) fail(`step ${s.id} tagged with unknown service "${t}"`);
}

/* text hygiene -------------------------------------------------------- */
const serialised = JSON.stringify({ pages, services, sectors });
if (serialised.includes("app.notion.com")) fail("Notion links are still present in the generated data");
if (serialised.includes("Related pages")) fail("stale \"Related pages\" text is still present");
if (serialised.includes("Quick navigation")) fail("stale \"Quick navigation\" list is still present");
for (const p of pages) {
  if (p.sections.some(s => s.title === "Related pages")) fail(`Related pages section still present: ${p.slug}`);
}

const statusCounts = steps.reduce((a, s) => (a[s.status] = (a[s.status] || 0) + 1, a), {});
for (const s of meta.statuses) {
  if (!STATUSES.has(s)) fail(`meta.statuses contains an unknown status: ${s}`);
}
if (meta.statuses.length !== STATUSES.size) fail("meta.statuses does not list all five verification statuses");
if ((statusCounts["Lab Tested"] || 0) > 0) notes.push("some steps claim Lab Tested — verify this is intentional");

/* generated tool reference -------------------------------------------- */
const toolPage = pages.find(p => p.slug === "tool-reference");
if (!toolPage) {
  fail("generated tool-reference page is missing");
} else {
  const statusSection = toolPage.sections.find(s => s.id === "tool-reference-status");
  const legend = statusSection?.blocks.find(b => b.type === "table");
  if (!statusSection) fail("tool-reference page has no verification-status section");
  else if (!legend || legend.rows.length !== STATUSES.size) fail("verification-status table must have one row per status");
  if (!toolPage.sections.some(s => (s.blocks || []).some(b => b.type === "table" && b.headers?.includes("Run as")))) {
    fail("tool-reference page has no tool tables");
  }
}

const toolsFile = path.join(ROOT, "data", "tools.json");
if (!fs.existsSync(toolsFile)) {
  fail("data/tools.json is missing — run npm run build");
} else {
  const { tools } = JSON.parse(fs.readFileSync(toolsFile, "utf8"));
  if (!Array.isArray(tools) || tools.length < 20) fail(`tool registry looks wrong: ${tools?.length} entries`);
  const required = ["id", "name", "executable", "package", "install", "os", "privileges", "compat", "category"];
  const toolIds = new Set();
  for (const t of tools) {
    for (const key of required) if (!t[key]) fail(`tool ${t.id || "<unknown>"} is missing ${key}`);
    if (toolIds.has(t.id)) fail(`duplicate tool id: ${t.id}`);
    toolIds.add(t.id);
    if (!t.usedBy.length) fail(`tool ${t.id} is registered but no step uses it`);
    for (const pageTitle of t.usedBy) {
      if (!pages.some(p => p.title === pageTitle)) fail(`tool ${t.id} points at unknown page "${pageTitle}"`);
    }
  }
}

/* browser split ------------------------------------------------------- */
// The app boots from index.json and then fetches data/pages/<slug>.json. If the
// split drifts from the aggregate dataset, routes 404 or anchors disappear.
const indexFile = path.join(ROOT, "data", "index.json");
const pagesDir = path.join(ROOT, "data", "pages");
if (!fs.existsSync(indexFile)) {
  fail("data/index.json is missing — run npm run build");
} else if (!fs.existsSync(pagesDir)) {
  fail("data/pages/ is missing — run npm run build");
} else {
  const index = JSON.parse(fs.readFileSync(indexFile, "utf8"));
  const indexSlugs = (index.pages || []).map(p => p.slug);
  const commandSlugs = pages.map(p => p.slug);
  if (JSON.stringify(indexSlugs) !== JSON.stringify(commandSlugs)) {
    fail("index.json page order/slugs do not match commands.json");
  }
  const allStepIds = steps.map(s => s.id);
  const indexStepIds = (index.steps || []).map(s => s.id);
  if (JSON.stringify(indexStepIds) !== JSON.stringify(allStepIds)) {
    fail("index.json step index does not match the step list");
  }
  const anchorIds = new Set((index.anchors || []).map(a => a.id));
  for (const page of pages) {
    const file = path.join(pagesDir, `${page.slug}.json`);
    if (!fs.existsSync(file)) { fail(`missing page file data/pages/${page.slug}.json`); continue; }
    const split = JSON.parse(fs.readFileSync(file, "utf8"));
    if (split.slug !== page.slug) fail(`data/pages/${page.slug}.json declares ${split.slug}`);
    if (!Array.isArray(split.sections) || split.sections.length !== page.sections.length) {
      fail(`data/pages/${page.slug}.json section count does not match commands.json`);
    }
    for (const section of page.sections) {
      if (!anchorIds.has(section.id)) fail(`index.json has no anchor for section ${section.id}`);
      for (const alias of section.aliases || []) {
        if (!anchorIds.has(alias)) fail(`index.json has no anchor for alias ${alias}`);
      }
      for (const block of section.blocks) {
        if (block.type === "step" && !anchorIds.has(block.id)) fail(`index.json has no anchor for step ${block.id}`);
      }
    }
    for (const key of ["title", "sector", "order", "stepCount", "commandCount"]) {
      if (split[key] !== page[key]) fail(`data/pages/${page.slug}.json ${key} does not match commands.json`);
    }
  }
  const extra = fs.readdirSync(pagesDir).filter(f => f.endsWith(".json") && !commandSlugs.includes(f.replace(/\.json$/, "")));
  if (extra.length) fail(`stale page files: ${extra.join(", ")}`);
  if (!Array.isArray(index.templates) || !index.templates.length) fail("index.json has no command templates");
  if (!Array.isArray(index.vocabulary) || !index.vocabulary.length) fail("index.json has no search vocabulary");
}

console.log(`sectors: ${sectors.length}`);
console.log(`pages: ${pages.length}`);
console.log(`steps: ${steps.length}`);
console.log(`commands: ${steps.reduce((n, s) => n + s.commands.length, 0)}`);
console.log(`variables: ${variables.length}`);
console.log(`command tokens: ${commandTokens.size}`);
console.log(`statuses: ${JSON.stringify(statusCounts)}`);
console.log(`extraction warnings: ${meta.warnings.length}`);
if (notes.length) console.log(`notes:\n  ${notes.join("\n  ")}`);
if (errors.length) {
  console.error(`FAIL (${errors.length}):\n  ${errors.join("\n  ")}`);
  process.exit(1);
}
console.log("OK");
