#!/usr/bin/env node
/**
 * Keep the README headline counts in sync with the generated dataset.
 *
 *   node tools/sync-stats.mjs           rewrite the block
 *   node tools/sync-stats.mjs --check   fail when the block is stale
 *
 * The block lives between the STATS markers so prose around it stays hand-written.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const README = path.join(ROOT, "README.md");
const START = "<!-- STATS:START -->";
const END = "<!-- STATS:END -->";

const data = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "commands.json"), "utf8"));
const vars = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "variables.json"), "utf8"));
const tools = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "tools.json"), "utf8"));

const steps = data.pages.reduce((n, p) => n + p.stepCount, 0);
const commands = data.pages.reduce((n, p) => n + p.commandCount, 0);
const sourcePages = data.pages.filter(p => !p.generated).length;
const generatedPages = data.pages.length - sourcePages;

const block = [
  START,
  `**${data.sectors.length} sectors · ${data.pages.length} pages (${sourcePages} source + ${generatedPages} generated) · ${steps} steps · ${commands} command blocks · ${vars.variables.length} variables · ${tools.tools.length} tools.**`,
  "",
  ...data.sectors.map(s => `- **${s.icon} ${s.label}** — ${s.pageCount} page${s.pageCount === 1 ? "" : "s"}, ${s.stepCount} steps`),
  END
].join("\n");

const readme = fs.readFileSync(README, "utf8");
const re = new RegExp(`${START}[\\s\\S]*?${END}`);
if (!re.test(readme)) {
  console.error(`sync-stats: README.md is missing the ${START} / ${END} markers`);
  process.exit(1);
}

const next = readme.replace(re, block);
const stale = next !== readme;

if (process.argv.includes("--check")) {
  if (stale) {
    console.error("sync-stats: README stats block is stale — run npm run sync:stats");
    process.exit(1);
  }
  console.log("sync-stats: README stats block is current");
  process.exit(0);
}

if (stale) {
  fs.writeFileSync(README, next);
  console.log("sync-stats: README stats block updated");
} else {
  console.log("sync-stats: README stats block already current");
}
