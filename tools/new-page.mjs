#!/usr/bin/env node
/**
 * Add a page without touching any central registry.
 *
 *   npm run new:page -- --slug nfs --sector network --title "NFS" --order 60 --kind service
 *
 * Writes content/raw/<slug>.html (the page body) and content/raw/<slug>.json
 * (its metadata). The build discovers both automatically.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const RAW = path.join(ROOT, "content", "raw");
const SECTORS = JSON.parse(fs.readFileSync(path.join(ROOT, "content", "sectors.json"), "utf8")).sectors;

function arg(name, fallback = "") {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : (process.argv[i + 1] || fallback);
}

const slug = arg("slug").trim();
const sectorId = arg("sector").trim();
const title = arg("title").trim();
const kind = arg("kind", "service").trim();
const icon = arg("icon", "📄").trim();
const navTitle = arg("nav").trim();
const tags = arg("tags").split(",").map(t => t.trim()).filter(Boolean);

if (!slug || !sectorId || !title) {
  console.error("usage: npm run new:page -- --slug <slug> --sector <sector> --title \"<Title>\" [--order n] [--kind service] [--icon 📄] [--tags a,b]");
  process.exit(1);
}
if (!/^[a-z0-9-]+$/.test(slug)) {
  console.error(`new:page — slug must be lowercase letters, digits and hyphens: "${slug}"`);
  process.exit(1);
}
const sector = SECTORS.find(s => s.id === sectorId);
if (!sector) {
  console.error(`new:page — unknown sector "${sectorId}". Known: ${SECTORS.map(s => s.id).join(", ")}`);
  process.exit(1);
}

const pageFile = path.join(RAW, `${slug}.html`);
const metaFile = path.join(RAW, `${slug}.json`);
if (fs.existsSync(pageFile) || fs.existsSync(metaFile)) {
  console.error(`new:page — ${slug} already exists (content/raw/${slug}.html or .json)`);
  process.exit(1);
}

// Place the page after the last one already in this sector.
const siblings = fs.readdirSync(RAW)
  .filter(f => f.endsWith(".json"))
  .map(f => {
    try { return JSON.parse(fs.readFileSync(path.join(RAW, f), "utf8")); } catch { return null; }
  })
  .filter(m => m && m.sector === sectorId);
const nextOrder = siblings.reduce((n, m) => Math.max(n, Number(m.order) || 0), 0) + 10;
const order = Number(arg("order", String(nextOrder)));

const serviceSections = [
  ["Detection and version identification", "Confirm the service, its version and the host it runs on before trying anything."],
  ["Anonymous and default access", "Check null sessions, guest accounts, default credentials and anything the service exposes before authentication."],
  ["Enumeration", "Collect the names, shares, users, versions and configuration that decide the next move."],
  ["Exploitation and misconfiguration", "Turn the enumeration result into access, and record which condition made it possible."],
  ["Decision tree", "Write the branch logic here: if X, go to Y; if Z, stop and re-enumerate."],
  ["Troubleshooting", "Record the failure modes you actually hit, with the command and the error."],
  ["Evidence to preserve", "Command, output, timestamp and the exact condition that proved the finding."]
];

function stepBlock(n, sectionTitle, purpose) {
  return `## ${n}. ${sectionTitle}

### Step ${String(n).padStart(2, "0")} — TODO: ${sectionTitle.toLowerCase()}

**Priority:** Core · **Run on:** Kali · **Status:** Documented

**Purpose:** ${purpose}

\`\`\`bash
# replace this with the first command for ${sectionTitle.toLowerCase()}
nmap -sV -p <TARGET_PORT> <TARGET_IP>
\`\`\`

**Look for:** TODO.
**Decision:** TODO.
**Next step:** TODO.
**Common mistake:** TODO.
**Evidence:** TODO.

`;
}

const body = kind === "service"
  ? `> **Purpose:** ${title} — detect, enumerate, exploit and document the service.

${serviceSections.map(([heading, purpose], i) => stepBlock(i + 1, heading, purpose)).join("")}
`
  : `> **Purpose:** ${title}.

## Overview

TODO: explain what this page covers and when to use it.

## First actions

TODO: add the first commands.

`;

const meta = {
  slug,
  title,
  ...(navTitle ? { navTitle } : {}),
  id: `local-${slug}`,
  sector: sectorId,
  order,
  icon,
  kind,
  tags: tags.length ? tags : [slug],
  reviewed: new Date().toISOString().slice(0, 10)
};

fs.writeFileSync(pageFile, body);
fs.writeFileSync(metaFile, JSON.stringify(meta, null, 2) + "\n");

console.log(`new:page — created content/raw/${slug}.html and content/raw/${slug}.json`);
console.log(`new:page — sector ${sectorId}, order ${order}, kind ${kind}`);
console.log("new:page — run npm run build && npm run validate");
