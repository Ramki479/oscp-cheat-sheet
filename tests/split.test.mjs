/**
 * The browser dataset is split: index.json boots the shell, data/pages/<slug>.json
 * carries one page body. These checks keep the split honest against the aggregate
 * dataset in data/commands.json, which tools and tests still read.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, "data", p), "utf8"));

const aggregate = read("commands.json");
const index = read("index.json");
const pagesDir = path.join(ROOT, "data", "pages");

test("index.json carries metadata, not page bodies", () => {
  assert.deepEqual(index.pages.map(p => p.slug), aggregate.pages.map(p => p.slug));
  for (const page of index.pages) {
    assert.equal(page.sections, undefined, `${page.slug} still ships sections in index.json`);
    assert.equal(page.intro, undefined, `${page.slug} still ships intro in index.json`);
    assert.ok(page.stepCount >= 0, `${page.slug} stepCount`);
  }
});

test("every page body exists and matches the aggregate", () => {
  const files = fs.readdirSync(pagesDir).filter(f => f.endsWith(".json")).sort();
  assert.deepEqual(files, aggregate.pages.map(p => `${p.slug}.json`).sort());
  for (const page of aggregate.pages) {
    const split = read(path.join("pages", `${page.slug}.json`));
    for (const key of ["slug", "title", "sector", "order", "kind", "stepCount", "commandCount"]) {
      assert.equal(split[key], page[key], `${page.slug} ${key}`);
    }
    assert.deepEqual(
      split.sections.map(s => s.id),
      page.sections.map(s => s.id),
      `${page.slug} section order`
    );
  }
});

test("the flat step index matches the aggregate step list", () => {
  const steps = [];
  for (const page of aggregate.pages) {
    for (const section of page.sections) {
      for (const block of section.blocks) {
        if (block.type === "step") steps.push({ id: block.id, slug: page.slug, section: section.id });
      }
    }
  }
  assert.deepEqual(
    index.steps.map(s => [s.id, s.slug, s.section]),
    steps.map(s => [s.id, s.slug, s.section])
  );
  assert.equal(new Set(index.steps.map(s => s.id)).size, steps.length);
});

test("every section, alias and step resolves from index.json anchors", () => {
  const anchors = new Set(index.anchors.map(a => a.id));
  for (const page of aggregate.pages) {
    for (const section of page.sections) {
      assert.ok(anchors.has(section.id), `section ${section.id}`);
      for (const alias of section.aliases || []) assert.ok(anchors.has(alias), `alias ${alias}`);
      for (const block of section.blocks) {
        if (block.type === "step") assert.ok(anchors.has(block.id), `step ${block.id}`);
      }
    }
  }
});

test("search metadata is present before any page body loads", () => {
  assert.ok(index.facetValues && Object.keys(index.facetValues).length >= 5);
  assert.ok(index.templates.length >= 100, `templates: ${index.templates.length}`);
  assert.ok(index.vocabulary.length >= 1000, `vocabulary: ${index.vocabulary.length}`);
  for (const template of index.templates) {
    const cmd = String(template);
    assert.equal(cmd, cmd.toLowerCase(), "templates are lower-cased");
  }
  assert.ok(index.serviceCounts.smb > 0, "service counts");
});
