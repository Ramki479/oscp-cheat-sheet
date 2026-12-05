#!/usr/bin/env node
/**
 * Keep the single-file dataset inside the budget that makes one-request loading
 * reasonable. When it crosses the hard limit, split to data/index.json plus
 * data/pages/<slug>.json (see the plan) instead of shipping a slower page.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const DATA = path.join(ROOT, "data");

const WARN = 1.5 * 1024 * 1024;
const FAIL = 2.0 * 1024 * 1024;

const files = fs.readdirSync(DATA).filter(f => f.endsWith(".json"));
let total = 0;
const rows = [];
for (const file of files) {
  const bytes = fs.statSync(path.join(DATA, file)).size;
  total += bytes;
  rows.push({ file, bytes });
}

const commands = rows.find(r => r.file === "commands.json");
const mb = (n) => `${(n / 1024 / 1024).toFixed(2)} MiB`;
const kib = (n) => `${(n / 1024).toFixed(0)} KiB`;

console.log(`check:size — data/ total ${mb(total)} across ${files.length} files`);
if (commands) console.log(`check:size — commands.json ${kib(commands.bytes)} (${mb(commands.bytes)})`);

if (total > FAIL) {
  console.error(`check:size — data/ is ${mb(total)}, over the ${mb(FAIL)} hard limit.`);
  console.error("check:size — split commands.json into data/index.json + data/pages/<slug>.json before adding more content.");
  process.exit(1);
}
if (total > WARN) {
  console.warn(`check:size — data/ is ${mb(total)}, over the ${mb(WARN)} warning threshold. Plan the per-page split.`);
}
