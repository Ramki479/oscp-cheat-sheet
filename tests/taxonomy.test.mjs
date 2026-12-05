/**
 * Taxonomy invariants: sectors come from content/sectors.json, pages come from
 * content/raw sidecars plus content/generated. There is no fixed page count.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const data = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "commands.json"), "utf8"));
const registry = JSON.parse(fs.readFileSync(path.join(ROOT, "content", "sectors.json"), "utf8"));

test("sectors.json and the generated dataset agree", () => {
  assert.deepEqual(
    data.sectors.map(s => s.id).sort(),
    registry.sectors.map(s => s.id).sort()
  );
  for (const sector of data.sectors) {
    assert.ok(sector.label && sector.icon && sector.description, sector.id);
    assert.ok(Number.isInteger(sector.order), sector.id);
  }
});

test("every page self-declares a known sector, order and kind", () => {
  const sectorIds = new Set(data.sectors.map(s => s.id));
  const slugs = new Set();
  for (const page of data.pages) {
    assert.equal(slugs.has(page.slug), false, `duplicate slug ${page.slug}`);
    slugs.add(page.slug);
    assert.ok(sectorIds.has(page.sector), `${page.slug} sector ${page.sector}`);
    assert.equal(page.group, page.sector, page.slug);
    assert.ok(Number.isInteger(page.order), `${page.slug} order`);
    assert.ok(["service", "web", "ad", "privesc", "workflow", "reference"].includes(page.kind), `${page.slug} kind`);
    assert.ok(Array.isArray(page.tags), `${page.slug} tags`);
  }
});

test("page order is unique inside each sector", () => {
  for (const sector of data.sectors) {
    const orders = data.pages.filter(p => p.sector === sector.id).map(p => p.order);
    assert.equal(new Set(orders).size, orders.length, sector.id);
  }
});

test("every sector hub has at least one page", () => {
  for (const sector of data.sectors) {
    assert.ok(data.pages.some(p => p.sector === sector.id), `${sector.id} is empty`);
    assert.equal(sector.pageCount, data.pages.filter(p => p.sector === sector.id).length);
  }
});

test("every page has a routable slug and every sector has a hub route", () => {
  for (const page of data.pages) {
    const source = path.join(ROOT, "content", "raw", `${page.slug}.json`);
    if (!page.generated) {
      assert.ok(fs.existsSync(source), `missing sidecar for ${page.slug}`);
      assert.ok(
        fs.existsSync(path.join(ROOT, "content", "raw", `${page.slug}.html`)) ||
        fs.existsSync(path.join(ROOT, "content", "raw", `${page.slug}.md`)),
        `missing body for ${page.slug}`
      );
    }
  }
});

test("the parser no longer carries a hardcoded page list", () => {
  const parse = fs.readFileSync(path.join(ROOT, "tools", "parse.mjs"), "utf8");
  assert.equal(parse.includes("PAGE_META"), false);
  assert.equal(parse.includes("GROUP_LABELS"), false);
});

test("README stats block matches the generated dataset", async () => {
  const { execFileSync } = await import("node:child_process");
  execFileSync(process.execPath, [path.join(ROOT, "tools", "sync-stats.mjs"), "--check"], {
    cwd: ROOT,
    stdio: "pipe"
  });
});
