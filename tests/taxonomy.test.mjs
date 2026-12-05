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

test("network service pages follow the service contract", () => {
  // Batch 1: `other-services` was split into one page per protocol. Orders are
  // fixed so the sector hub keeps a predictable reading order.
  const expected = {
    nfs: 50, smtp: 60, snmp: 70, databases: 80,
    rdp: 90, winrm: 100, ipmi: 110, "debug-ports": 120,
    tftp: 130, "pop3-imap": 140, "oracle-tns": 150,
    rsync: 160, "r-services": 170, "vnc-x11": 180
  };
  for (const [slug, order] of Object.entries(expected)) {
    const page = data.pages.find(p => p.slug === slug);
    assert.ok(page, `${slug} page is missing`);
    assert.equal(page.sector, "network", `${slug} sector`);
    assert.equal(page.order, order, `${slug} order`);
    assert.equal(page.kind, "service", `${slug} kind`);
    assert.ok(page.tags.length, `${slug} tags`);

    // Every page is authored as Markdown, so the parser must read .md bodies.
    assert.ok(fs.existsSync(path.join(ROOT, "content", "raw", `${slug}.md`)), `${slug} body is not .md`);
    assert.equal(fs.existsSync(path.join(ROOT, "content", "raw", `${slug}.html`)), false, `${slug} has a stale .html body`);

    const headings = page.sections.map(s => s.title.toLowerCase());
    for (const required of ["decision tree", "troubleshooting", "evidence"]) {
      assert.ok(headings.some(h => h.includes(required)), `${slug} has no ${required} section`);
    }
    assert.ok(headings.some(h => h.includes("detect")), `${slug} has no Detect section`);

    const steps = page.sections.flatMap(s => s.blocks.filter(b => b.type === "step"));
    assert.ok(steps.length >= 4, `${slug} has too few steps`);
    for (const step of steps) {
      // Imported material is documented, never claimed as lab-tested.
      assert.equal(step.status, "Documented", `${step.id} status`);
      assert.ok(step.fields.next, `${step.id} has no Next action`);
      assert.ok(step.fields.evidence, `${step.id} has no Evidence line`);
    }
  }
});

test("web attack pages follow the web contract", () => {
  // Batch 4: the web sector grows from the HTTP baseline into one page per
  // attack class. Orders keep the hub in a teaching sequence.
  const expected = {
    http: 10, "sql-injection": 20, xss: 30, "file-inclusion": 40, "command-injection": 50,
    "file-upload": 60, idor: 70, xxe: 80, "common-apps": 90, "verb-tampering": 100,
    "login-bruteforce": 110, "web-proxies": 120
  };
  for (const [slug, order] of Object.entries(expected)) {
    const page = data.pages.find(p => p.slug === slug);
    assert.ok(page, `${slug} page is missing`);
    assert.equal(page.sector, "web", `${slug} sector`);
    assert.equal(page.order, order, `${slug} order`);
    assert.equal(page.kind, "web", `${slug} kind`);
    assert.ok(page.tags.length, `${slug} tags`);
    // The HTTP baseline is legacy .html; the imported attack pages are Markdown.
    if (slug !== "http") {
      assert.ok(fs.existsSync(path.join(ROOT, "content", "raw", `${slug}.md`)), `${slug} body is not .md`);
    }

    const steps = page.sections.flatMap(s => s.blocks.filter(b => b.type === "step"));
    assert.ok(steps.length >= 6, `${slug} has too few steps`);
    for (const step of steps) {
      // The HTTP baseline predates the import; the new pages are Documented only
      // and must carry the full explanation contract.
      if (slug === "http") continue;
      assert.equal(step.status, "Documented", `${step.id} status`);
      assert.ok(step.fields.next, `${step.id} has no Next action`);
      assert.ok(step.fields.evidence, `${step.id} has no Evidence line`);
    }
  }

  // Each attack page must carry the diagnosis and reporting sections.
  for (const slug of Object.keys(expected).filter(s => s !== "http")) {
    const page = data.pages.find(p => p.slug === slug);
    const headings = page.sections.map(s => s.title.toLowerCase());
    for (const required of ["decision tree", "troubleshooting", "evidence"]) {
      assert.ok(headings.some(h => h.includes(required)), `${slug} has no ${required} section`);
    }
  }
});

test("retired other-services anchors resolve to live pages", () => {
  const src = fs.readFileSync(path.join(ROOT, "assets", "app.js"), "utf8");
  assert.match(src, /id === "other-services"\) return \{ type: "sector", id: "network" \}/);
  const block = src.match(/LEGACY_STEP_ALIASES = \{([\s\S]*?)\};/);
  assert.ok(block, "legacy alias map is missing");
  const pairs = [...block[1].matchAll(/"([^"]+)":\s*"([^"]+)"/g)];
  assert.equal(pairs.length, 12);
  const liveIds = new Set(data.pages.flatMap(p => p.sections.flatMap(s => s.blocks.filter(b => b.type === "step").map(b => b.id))));
  for (const [, oldId, newId] of pairs) {
    assert.match(oldId, /^other-services-\d\d$/);
    assert.ok(liveIds.has(newId), `${oldId} points at missing ${newId}`);
  }
});
