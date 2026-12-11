#!/usr/bin/env node
/**
 * Keep what a visitor downloads before the page is usable inside a budget.
 *
 * The browser fetches data/index.json plus the registries at boot, then one
 * data/pages/<slug>.json per route. data/commands.json is an aggregate for
 * tools and tests and is not bundled, so it is reported but not budgeted.
 *
 * A page file that grows past the budget means one route has become slow even
 * though the shell is still light; split that page before adding more steps.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const DATA = path.join(ROOT, "data");
const PAGES = path.join(DATA, "pages");

const WARN = 1.5 * 1024 * 1024;
const FAIL = 2.0 * 1024 * 1024;
const PAGE_WARN = 300 * 1024;
const PAGE_FAIL = 500 * 1024;

const INITIAL = ["index.json", "variables.json", "tools.json", "meta.json"];
const FONTS = [
  "chivo-latin.woff2",
  "jetbrains-mono-latin.woff2",
  "newsreader-latin.woff2",
  "newsreader-italic-latin.woff2"
];

const bytes = (file) => fs.statSync(file).size;
const mb = (n) => `${(n / 1024 / 1024).toFixed(2)} MiB`;
const kib = (n) => `${(n / 1024).toFixed(0)} KiB`;

let initial = 0;
for (const file of INITIAL) {
  const full = path.join(DATA, file);
  if (!fs.existsSync(full)) {
    console.error(`check:size — missing ${file}; run npm run build`);
    process.exit(1);
  }
  const size = bytes(full);
  initial += size;
  console.log(`check:size — ${file} ${kib(size)}`);
}

// Fonts are part of the first paint: the preloads fire before the dataset
// finishes parsing, so they belong in the initial-load number.
let fontTotal = 0;
for (const file of FONTS) {
  const full = path.join(ROOT, "assets", "fonts", file);
  if (!fs.existsSync(full)) {
    console.error(`check:size — missing assets/fonts/${file}; run npm run build`);
    process.exit(1);
  }
  fontTotal += bytes(full);
}
initial += fontTotal;
console.log(`check:size — fonts ${kib(fontTotal)} (${FONTS.length} files)`);

let pageTotal = 0;
let largest = { file: "", size: 0 };
const pageFiles = fs.existsSync(PAGES) ? fs.readdirSync(PAGES).filter(f => f.endsWith(".json")) : [];
for (const file of pageFiles) {
  const size = bytes(path.join(PAGES, file));
  pageTotal += size;
  if (size > largest.size) largest = { file, size };
}

console.log(`check:size — initial load ${kib(initial)} (${mb(initial)}) · ${pageFiles.length} page files ${kib(pageTotal)} · largest ${largest.file} ${kib(largest.size)}`);
if (fs.existsSync(path.join(DATA, "commands.json"))) {
  console.log(`check:size — internal commands.json ${kib(bytes(path.join(DATA, "commands.json")))} (not bundled)`);
}

let failed = false;
if (initial > FAIL) {
  console.error(`check:size — initial load is ${mb(initial)}, over the ${mb(FAIL)} hard limit.`);
  failed = true;
}
if (largest.size > PAGE_FAIL) {
  console.error(`check:size — ${largest.file} is ${kib(largest.size)}, over the ${kib(PAGE_FAIL)} per-page hard limit. Split that page.`);
  failed = true;
}
if (failed) process.exit(1);

if (initial > WARN) {
  console.warn(`check:size — initial load is ${mb(initial)}, over the ${mb(WARN)} warning threshold.`);
}
if (largest.size > PAGE_WARN) {
  console.warn(`check:size — ${largest.file} is ${kib(largest.size)}, over the ${kib(PAGE_WARN)} per-page warning threshold.`);
}
