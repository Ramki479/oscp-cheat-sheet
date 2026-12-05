#!/usr/bin/env node
/**
 * Write audit/site-map.md — the sector → page → section tree the build just
 * produced. This is generated so it cannot drift from the live dataset.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "audit", "site-map.md");
const data = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "commands.json"), "utf8"));
const meta = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "meta.json"), "utf8"));

const lines = [
  "# Site map",
  "",
  `Generated ${meta.generatedAt} from content/sectors.json and the page sidecars.`,
  "",
  `**${data.sectors.length} sectors · ${data.pages.length} pages · ${data.pages.reduce((n, p) => n + p.stepCount, 0)} steps · ${data.pages.reduce((n, p) => n + p.commandCount, 0)} commands**`,
  ""
];

for (const sector of data.sectors) {
  lines.push(`## ${sector.icon} ${sector.label} — \`#/g/${sector.id}\``);
  lines.push("");
  lines.push(sector.description);
  lines.push("");
  const pages = data.pages.filter(p => p.sector === sector.id);
  if (!pages.length) {
    lines.push("_No pages registered yet._");
    lines.push("");
    continue;
  }
  for (const page of pages) {
    lines.push(`- [${page.title}](\`#/p/${page.slug}\`) — ${page.kind} · ${page.stepCount} steps · ${page.commandCount} commands`);
    for (const section of page.sections) {
      const steps = section.blocks.filter(b => b.type === "step").length;
      const ui = section.ui ? " · UI" : "";
      lines.push(`  - ${section.title}${steps ? ` (${steps} steps)` : ""}${ui}`);
    }
  }
  lines.push("");
}

lines.push("## Cross-page topic views");
lines.push("");
for (const service of data.services) {
  lines.push(`- ${service.label} — \`#/s/${service.id}\``);
}
lines.push("");

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, lines.join("\n"));
console.log(`site-map: ${path.relative(ROOT, OUT)} (${data.sectors.length} sectors, ${data.pages.length} pages)`);
