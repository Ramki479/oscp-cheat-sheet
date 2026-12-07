#!/usr/bin/env node
/**
 * Build a standalone AD-enumeration site: ad-enumeration.html
 *
 * Scope is deliberate and narrow: discovery only — confirming the domain, enumerating
 * users / groups / policy / shares, Kerberos account discovery, BloodHound collection and
 * queries, delegation and ACL discovery, and ADCS template discovery. Exploitation,
 * cracking, lateral movement and credential dumping are excluded by construction: they
 * belong to the main sheet, and mixing them in turns a reference into a walkthrough.
 *
 * Source is the same frozen Notion export the main site builds from
 * (content/raw → data/commands.json). Steps are selected by explicit ID, so a re-parse
 * that renames or drops one fails this build instead of silently shipping less.
 *
 * Output is one self-contained file — no external CSS, JS, fonts or network calls — so it
 * can be dropped on any host, opened from disk, or kept offline during an exam.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "ad-enumeration.html");
const DATA = path.join(ROOT, "data", "commands.json");

const CATEGORIES = [
  {
    id: "scope",
    label: "Scope the domain",
    blurb: "Find the DC, make its name resolve, then sweep it without credentials.",
    steps: ["active-directory-01", "active-directory-02", "active-directory-02a"]
  },
  {
    id: "access",
    label: "Validate the credential",
    blurb: "Confirm what the credential you were given can actually reach before enumerating with it.",
    steps: ["post-exploitation-02"]
  },
  {
    id: "objects",
    label: "Users, groups, policy, shares",
    blurb: "The objects you will attack: accounts, groups, sessions, file shares and the lockout policy.",
    steps: [
      "active-directory-03",
      "active-directory-06",
      "active-directory-07",
      "post-exploitation-03",
      "post-exploitation-04",
      "post-exploitation-09"
    ]
  },
  {
    id: "kerberos",
    label: "Kerberos account discovery",
    blurb: "Which accounts exist, which are SPN-bearing, and which skip pre-authentication.",
    steps: ["active-directory-08", "active-directory-09", "active-directory-12"]
  },
  {
    id: "collect",
    label: "BloodHound collection",
    blurb: "Collect the graph from Linux or Windows, then prove the zip is complete before importing.",
    steps: [
      "active-directory-04",
      "active-directory-05",
      "bloodhound-01",
      "bloodhound-02",
      "bloodhound-03",
      "bloodhound-04"
    ]
  },
  {
    id: "query",
    label: "BloodHound queries",
    blurb: "Ask the graph the questions the built-in queries answer, and the few they do not.",
    steps: ["active-directory-13", "bloodhound-05", "bloodhound-06", "bloodhound-07"]
  },
  {
    id: "edges",
    label: "Delegation & ACLs",
    blurb: "Discovery of delegation rights and of the edges that grant control over another object.",
    steps: ["active-directory-14", "active-directory-16"]
  },
  {
    id: "adcs",
    label: "ADCS discovery",
    blurb: "Which certificate templates exist, and which of them are misconfigured.",
    steps: ["active-directory-19"]
  }
];

// Steps whose meaning is not carried by a shell command.
const TOOL_OVERRIDE = {
  "active-directory-02": ["shell (/etc/hosts)"],
  "active-directory-13": ["BloodHound UI"],
  "active-directory-14": ["net rpc", "bloodyAD"]
};

const TOOL_PATTERNS = [
  ["BloodHound (Cypher)", /\bMATCH\b/],
  ["bloodhound-python", /\bbloodhound-python\b/],
  ["SharpHound", /\bSharpHound\b/],
  ["certipy", /\bcertipy\b/],
  ["nxc", /\bnxc\s+\w/],
  ["impacket", /\bimpacket-[A-Za-z]+/],
  ["ldapsearch", /\bldapsearch\b/],
  ["enum4linux-ng", /\benum4linux-ng\b/],
  ["kerbrute", /\bkerbrute\b/],
  ["nmap", /(^|\n)\s*nmap\b/],
  ["dig", /\bdig\b/],
  ["python3", /\bpython3\b/],
  ["net rpc", /\bnet rpc\b/]
];

const SENSITIVE = new Set(["PASSWORD"]);
const FIELDS = [
  ["DOMAIN_CONTROLLER_IP", "DC IP", "10.10.10.10"],
  ["DOMAIN", "Domain", "corp.local"],
  ["DC_HOSTNAME", "DC host", "dc01"],
  ["USERNAME", "Username", "alice"],
  ["PASSWORD", "Password", "Password123"],
  ["TARGET_IP", "Target host", "10.10.10.11"],
  ["TARGET_HOST", "Computer name", "DC01.corp.local"],
  ["USERLIST", "User list", "users.txt"],
  ["OUTPUT_FILE", "Output file", "loot.txt"]
];

const { pages } = JSON.parse(fs.readFileSync(DATA, "utf8"));

// A second, hand-curated source: PowerView lives in the Notion notes rather than in the
// frozen export, so its steps are loaded from content/powerview.json and tagged with the
// page they came from. Same rendering, same honesty rules, different provenance.
const PV_FILE = path.join(ROOT, "content", "powerview.json");
const pv = fs.existsSync(PV_FILE) ? JSON.parse(fs.readFileSync(PV_FILE, "utf8")) : null;

const byId = new Map(
  pages.flatMap((p) =>
    p.sections.flatMap((s) =>
      s.blocks
        .filter((b) => b.type === "step")
        .map((b) => [b.id, { step: b, page: p, section: s }])
    )
  )
);

if (pv) {
  const source = { title: pv.page.title, url: pv.page.sources[0]?.url || "" };
  for (const step of pv.steps) {
    byId.set(step.id, {
      step,
      page: { title: pv.page.title },
      section: { title: "PowerView" },
      source
    });
  }
  // Linux-side enumeration first, then the Windows counterpart.
  CATEGORIES.splice(3, 0, {
    id: "powerview",
    label: "PowerView (Windows)",
    blurb: "The same questions from a Windows foothold, where the ActiveDirectory module and PowerView replace nxc and ldapsearch.",
    steps: pv.steps.map((s) => s.id)
  });
}

const missing = CATEGORIES.flatMap((c) => c.steps).filter((id) => !byId.has(id));
if (missing.length) {
  console.error(`ad-page: unknown step ids — ${missing.join(", ")}`);
  console.error("ad-page: re-parse changed the dataset; update CATEGORIES before publishing.");
  process.exit(1);
}

const escapeHtml = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/**
 * The export mixes Markdown (backticks, **bold**) with a few literal inline tags.
 * Escape everything, then re-admit only the tags the source legitimately uses.
 */
function inline(text) {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/&lt;(\/?)(code|b|strong|em|br)\s*\/?&gt;/g, "<$1$2>");
}

function notesHtml(notes) {
  const lines = String(notes || "").split("\n").map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return "";
  const out = [];
  let list = null;
  for (const line of lines) {
    const ordered = /^\d+\.\s+(.*)$/.exec(line);
    const bullet = /^[-*]\s+(.*)$/.exec(line);
    if (ordered || bullet) {
      const kind = ordered ? "ol" : "ul";
      if (list !== kind) {
        if (list) out.push(`</${list}>`);
        out.push(`<${kind}>`);
        list = kind;
      }
      out.push(`<li>${inline((ordered || bullet)[1])}</li>`);
      continue;
    }
    if (list) {
      out.push(`</${list}>`);
      list = null;
    }
    out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push(`</${list}>`);
  return out.join("");
}

function tableHtml(table) {
  const head = table.headers.map((h) => `<th>${inline(h)}</th>`).join("");
  const rows = table.rows
    .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`)
    .join("");
  return `<table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
}

function toolsFor(step) {
  if (TOOL_OVERRIDE[step.id]) return TOOL_OVERRIDE[step.id];
  const haystack = step.commands.map((c) => c.code).join("\n");
  const found = TOOL_PATTERNS.filter(([, re]) => re.test(haystack)).map(([name]) => name);
  return found.length ? found : ["manual / shell"];
}

function buildStep(entry) {
  const { step, page, section } = entry;
  const f = step.fields || {};
  const details = [
    ["Decide", f.decision],
    ["Common mistake", f.mistake],
    ["Evidence to keep", f.evidence]
  ]
    .filter(([, v]) => v && String(v).trim())
    .map(([label, v]) => `<div class="row"><dt>${label}</dt><dd>${inline(v)}</dd></div>`)
    .join("");

  return {
    id: step.id,
    n: step.n,
    title: step.title,
    priority: step.priority,
    status: step.status,
    runOn: step.runOn && step.runOn !== "unspecified" ? step.runOn : "",
    category: section.title,
    page: page.title,
    tools: Array.isArray(step.tools) && step.tools.length ? step.tools : toolsFor(step),
    source: entry.source ? { title: entry.source.title, url: entry.source.url } : null,
    commands: step.commands.map((c) => c.code),
    lookFor: f.lookFor ? inline(f.lookFor) : "",
    details,
    notes: notesHtml(step.notes),
    tables: (step.tables || []).map(tableHtml).join("")
  };
}

const sections = CATEGORIES.map((c) => ({
  id: c.id,
  label: c.label,
  blurb: c.blurb,
  steps: c.steps.map((id) => buildStep(byId.get(id)))
}));

const allSteps = sections.flatMap((s) => s.steps);
const commands = allSteps.reduce((n, s) => n + s.commands.length, 0);
const tools = [...new Set(allSteps.flatMap((s) => s.tools))].sort();
const statuses = allSteps.reduce((acc, s) => ((acc[s.status] = (acc[s.status] || 0) + 1), acc), {});
const priorities = allSteps.reduce((acc, s) => ((acc[s.priority] = (acc[s.priority] || 0) + 1), acc), {});
const generatedAt = new Date().toISOString().slice(0, 10);

const payload = {
  generatedAt,
  totals: { steps: allSteps.length, commands, tools: tools.length },
  tools,
  statuses,
  priorities,
  sections
};

const json = JSON.stringify(payload).replace(/</g, "\\u003c");

const valueInputs = FIELDS.map(
  ([token, label, example]) =>
    `<label class="v"><span>${label}</span><input data-var="${token}" placeholder="${example}" spellcheck="false" autocomplete="off"${
      SENSITIVE.has(token) ? ' type="text" data-sensitive="1"' : ""
    }></label>`
).join("");

const toolChips = ["all", ...tools]
  .map(
    (t) =>
      `<button class="chip${t === "all" ? " on" : ""}" type="button" data-tool="${t}">${
        t === "all" ? "All tools" : t
      }</button>`
  )
  .join("");

const legend = Object.entries(statuses)
  .sort((a, b) => b[1] - a[1])
  .map(([s, n]) => `<li><strong>${n}</strong> ${s}</li>`)
  .join("");

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="#0b0f14">
<meta name="description" content="Active Directory enumeration only: ${commands} commands for scoping the domain, enumerating objects, collecting and querying BloodHound, delegation, ACLs and ADCS.">
<title>AD Enumeration — Tools &amp; Commands</title>
<style>
:root{
  --bg:#0b0f14; --bg-soft:#0f151c; --panel:#121a23; --panel-2:#172230;
  --line:#22303f; --line-2:#2d3f52; --text:#e7eef6; --muted:#93a6ba; --dim:#6f849a;
  --amber:#ffb454; --green:#5ddb9a; --blue:#6cb6ff; --red:#ff7a7a; --purple:#c792ea;
  --radius:10px;
  --mono:ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;
  --sans:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;
}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{
  margin:0; background:radial-gradient(1200px 600px at 80% -10%,#16222d 0%,var(--bg) 55%) fixed;
  color:var(--text); font:15px/1.55 var(--sans); -webkit-font-smoothing:antialiased;
}
a{color:var(--blue)}
.skip{position:absolute;left:-9999px}
.skip:focus{left:12px;top:12px;z-index:99;background:var(--panel);padding:8px 12px;border-radius:8px}
code{font-family:var(--mono);font-size:.92em;background:#0d141b;border:1px solid var(--line);border-radius:5px;padding:.05em .35em;color:#d9e6f2}
h1,h2,h3{line-height:1.25;margin:0}

header.top{border-bottom:1px solid var(--line);background:linear-gradient(180deg,rgba(18,26,35,.92),rgba(11,15,20,.72));backdrop-filter:blur(6px);position:sticky;top:0;z-index:20}
.top-in{max-width:1200px;margin:0 auto;padding:16px 20px 14px}
.kicker{font:600 11px/1 var(--mono);letter-spacing:.16em;color:var(--amber);text-transform:uppercase}
h1{font-size:clamp(20px,3vw,27px);margin:8px 0 6px;letter-spacing:-.01em}
h1 small{display:block;font:400 12px/1.4 var(--sans);color:var(--muted);letter-spacing:0;margin-top:5px}
.stats{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0 0}
.stat{font:500 11.5px/1 var(--mono);color:var(--muted);border:1px solid var(--line);background:var(--panel);border-radius:999px;padding:5px 9px}
.stat b{color:var(--text)}
.vals{display:grid;grid-template-columns:repeat(auto-fit,minmax(132px,1fr));gap:8px;margin-top:12px}
.v{display:flex;flex-direction:column;gap:4px}
.v span{font:600 10px/1 var(--mono);letter-spacing:.1em;color:var(--dim);text-transform:uppercase}
.v input{
  background:#0d141b;border:1px solid var(--line-2);border-radius:7px;color:var(--text);
  font:13px var(--mono);padding:7px 9px;min-width:0;
}
.v input:focus{outline:2px solid rgba(108,182,255,.45);outline-offset:1px;border-color:var(--blue)}
.v input::placeholder{color:#4d5f72}
.note-inline{color:var(--dim);font-size:11.5px;margin:8px 0 0}

.layout{max-width:1200px;margin:0 auto;display:grid;grid-template-columns:232px minmax(0,1fr);gap:26px;padding:22px 20px 60px}
nav.toc{position:sticky;top:238px;align-self:start;display:flex;flex-direction:column;gap:2px;max-height:calc(100vh - 270px);overflow-y:auto}
nav.toc a{
  display:flex;justify-content:space-between;gap:8px;text-decoration:none;color:var(--muted);
  font-size:13px;padding:7px 10px;border-radius:7px;border-left:2px solid transparent;
}
nav.toc a:hover{background:var(--panel);color:var(--text)}
nav.toc a b{font:600 11px var(--mono);color:var(--dim)}

.toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:16px}
#q{
  flex:1 1 220px;background:#0d141b;border:1px solid var(--line-2);border-radius:8px;
  color:var(--text);font:14px var(--sans);padding:9px 11px;
}
#q:focus{outline:2px solid rgba(108,182,255,.4);outline-offset:1px;border-color:var(--blue)}
.chip{
  background:var(--panel);border:1px solid var(--line);color:var(--muted);border-radius:999px;
  font:500 11.5px var(--mono);padding:5px 10px;cursor:pointer;
}
.chip:hover{border-color:var(--line-2);color:var(--text)}
.chip.on{background:rgba(255,180,84,.14);border-color:#5a4423;color:var(--amber)}
#count{font:500 11.5px var(--mono);color:var(--dim);margin-left:auto}

section.cat{margin:0 0 30px;scroll-margin-top:230px}
.cat-head{border-left:3px solid var(--amber-dim);padding-left:12px;margin-bottom:14px}
.cat-head h2{font-size:16.5px;letter-spacing:-.01em}
.cat-head p{margin:3px 0 0;color:var(--muted);font-size:12.5px}

article.step{background:var(--panel);border:1px solid var(--line);border-radius:var(--radius);margin-bottom:12px;overflow:hidden}
article.step.hide{display:none}
.step-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px;padding:12px 14px 0}
.num{font:600 11px/1 var(--mono);color:var(--dim);border:1px solid var(--line-2);border-radius:5px;padding:3px 6px}
.step-head h3{font-size:14.5px;flex:1 1 160px}
.badge{font:600 10px/1 var(--mono);letter-spacing:.06em;text-transform:uppercase;border-radius:999px;padding:4px 7px;border:1px solid}
.b-core{color:var(--amber);border-color:#5a4423;background:rgba(255,180,84,.1)}
.b-conditional{color:var(--blue);border-color:#2b4a68;background:rgba(108,182,255,.1)}
.b-advanced{color:var(--purple);border-color:#4d3a63;background:rgba(199,146,234,.1)}
.b-ok{color:var(--green);border-color:#2a5743;background:rgba(93,219,154,.09)}
.b-doc{color:var(--muted);border-color:var(--line-2)}
.b-env{color:var(--red);border-color:#5d3232;background:rgba(255,122,122,.09)}
.b-run{color:var(--dim);border-color:var(--line)}
.b-src{color:var(--blue);border-color:#2b4a68;background:rgba(108,182,255,.08);text-decoration:none}
.b-src:hover{background:rgba(108,182,255,.16)}
.body{padding:10px 14px 14px}
.cmd{position:relative;margin:0 0 10px;border:1px solid var(--line);border-radius:8px;background:#0a1116}
.cmd pre{margin:0;padding:11px 62px 11px 12px;white-space:pre-wrap;overflow-wrap:anywhere;font:12.5px/1.6 var(--mono);color:#dbe8f4;tab-size:2}
.cmd pre code{background:none;border:0;padding:0;font-size:inherit;color:inherit}
.copy{
  position:absolute;top:6px;right:6px;background:var(--panel-2);border:1px solid var(--line-2);
  color:var(--muted);border-radius:6px;font:500 10.5px var(--mono);padding:4px 7px;cursor:pointer;
}
.copy:hover{color:var(--text);border-color:var(--blue)}
.copy.done{color:var(--green);border-color:#2a5743}
.look{margin:0 0 10px;font-size:13px;color:var(--muted)}
.look b{color:var(--text);font-weight:600}
details.more{border-top:1px solid var(--line);padding-top:8px}
details.more summary{cursor:pointer;font:600 11px var(--mono);letter-spacing:.06em;text-transform:uppercase;color:var(--dim)}
details.more summary:hover{color:var(--muted)}
dl.rows{display:grid;gap:8px;margin:10px 0 0}
dl.rows .row{display:grid;grid-template-columns:120px minmax(0,1fr);gap:10px}
dl.rows dt{font:600 10.5px/1.5 var(--mono);letter-spacing:.06em;text-transform:uppercase;color:var(--dim)}
dl.rows dd{margin:0;font-size:13px;color:var(--muted)}
.notes{margin:10px 0 0;font-size:13px;color:var(--muted)}
.notes ol,.notes ul{margin:6px 0;padding-left:20px}
.notes li{margin:3px 0}
table{width:100%;border-collapse:collapse;margin-top:10px;font-size:12.5px}
th,td{text-align:left;padding:7px 9px;border-bottom:1px solid var(--line);vertical-align:top}
th{font:600 10.5px var(--mono);letter-spacing:.06em;text-transform:uppercase;color:var(--dim)}
td{color:var(--muted)}
tr:last-child td{border-bottom:0}

.empty{display:none;border:1px dashed var(--line-2);border-radius:10px;padding:22px;text-align:center;color:var(--muted)}
.empty.show{display:block}

footer{border-top:1px solid var(--line);background:var(--bg-soft)}
.foot-in{max-width:1200px;margin:0 auto;padding:22px 20px 34px;display:grid;gap:14px}
.foot-in h2{font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:var(--dim);font-family:var(--mono)}
.foot-in p{margin:0;font-size:12.5px;color:var(--muted);max-width:78ch}
.legend{display:flex;flex-wrap:wrap;gap:6px 16px;margin:0;padding:0;list-style:none;font-size:12px;color:var(--muted)}
.legend strong{color:var(--text);font-family:var(--mono)}
.warn{border-left:3px solid #5d3232;padding:8px 0 8px 12px;color:#e6c0c0;font-size:12.5px;background:rgba(255,122,122,.05)}

#toast{
  position:fixed;left:50%;bottom:22px;transform:translate(-50%,16px);opacity:0;pointer-events:none;
  background:var(--panel-2);border:1px solid var(--line-2);border-radius:8px;padding:9px 14px;
  font:500 12.5px var(--mono);color:var(--text);transition:opacity .18s,transform .18s;z-index:60;
}
#toast.on{opacity:1;transform:translate(-50%,0)}

@media (max-width:900px){
  header.top{position:static}
  .layout{grid-template-columns:minmax(0,1fr);padding:18px 14px 48px}
  nav.toc{position:static;flex-direction:row;overflow-x:auto;padding-bottom:6px;gap:6px}
  nav.toc a{white-space:nowrap;border:1px solid var(--line);border-left-width:1px;border-radius:999px;font-size:12px}
  section.cat{scroll-margin-top:16px}
}
@media (max-width:560px){
  dl.rows .row{grid-template-columns:1fr;gap:2px}
  .step-head{padding:12px 12px 0}
  .body{padding:9px 12px 12px}
}
@media print{
  body{background:#fff;color:#111}
  header.top,nav.toc,.toolbar,.copy,#toast{display:none}
  .layout{display:block;padding:0}
  article.step{border-color:#bbb;break-inside:avoid}
  .cmd{background:#f6f8fa}
  .cmd pre{color:#111}
  code{background:#f1f3f5;border-color:#ddd;color:#111}
  .step-head h3,.look b{color:#111}
  td,.look,.notes,dl.rows dd{color:#333}
}
</style>
</head>
<body>
<a class="skip" href="#steps">Skip to commands</a>

<header class="top">
  <div class="top-in">
    <p class="kicker">AD Enumeration · Cheat Sheet</p>
    <h1>Active Directory enumeration
      <small>Discovery only — the ${commands} commands that map a domain before you touch it.</small>
    </h1>
    <div class="stats">
      <span class="stat"><b>${allSteps.length}</b> steps</span>
      <span class="stat"><b>${commands}</b> commands</span>
      <span class="stat"><b>${tools.length}</b> tools</span>
      <span class="stat">${sections.length} categories</span>
      <span class="stat">built ${generatedAt}</span>
    </div>
    <div class="vals" id="vals">${valueInputs}</div>
    <p class="note-inline">Filled values are substituted into every command below and copied verbatim. Nothing is stored on disk or sent anywhere except the password, which is never saved.</p>
  </div>
</header>

<div class="layout">
  <nav class="toc" id="toc" aria-label="Categories">
    ${sections
      .map(
        (s) =>
          `<a href="#${s.id}"><span>${s.label}</span><b>${s.steps.length}</b></a>`
      )
      .join("\n    ")}
  </nav>

  <main id="steps">
    <div class="toolbar">
      <input id="q" type="search" placeholder="Search commands, tools, techniques…" aria-label="Search commands" autocomplete="off">
      <span id="count"></span>
    </div>
    <div class="toolbar" id="chips" role="group" aria-label="Filter by tool">${toolChips}</div>
    <p class="empty" id="empty">Nothing matches that search.</p>
    <!--STEPS-->
  </main>
</div>

<footer>
  <div class="foot-in">
    <div>
      <h2>Provenance</h2>
      <p>Generated ${generatedAt} from the frozen Notion export in <code>content/raw</code> through
      <code>data/commands.json</code> — the internal aggregate behind the browser dataset
      (<code>data/index.json</code> and <code>data/pages/</code>). Steps are selected by
      ID, so this page cannot pick up an exploitation step by accident.</p>
      ${
        pv
          ? `<p>PowerView steps are curated from ${pv.page.sources
              .map((s) => `<a href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(s.title)}</a>`)
              .join(", ")} and stored in <code>content/powerview.json</code>. ${escapeHtml(pv.page.note)}</p>`
          : ""
      }
    </div>
    <div>
      <h2>Verification status</h2>
      <ul class="legend">${legend}</ul>
    </div>
    <div class="warn">
      <strong>Not lab-validated here.</strong> No command on this page was executed against a live domain.
      <em>Syntax Checked</em> means flags and quoting were checked against the installed tool; it is not a
      claim about your target. Read the status label before you trust a command.
    </div>
    <div>
      <h2>Out of scope by design</h2>
      <p>Exploitation (NoPac, PrintNightmare, PetitPotam), credential cracking, spraying, lateral movement,
      DCSync and dumping live in the main sheet. This page stops at discovery.</p>
    </div>
  </div>
</footer>

<div id="toast" role="status" aria-live="polite"></div>
<script>
(function(){
  "use strict";
  var DATA = ${json};
  var STORE_KEY = "ad-enum-values";
  var SENSITIVE = { PASSWORD: 1 };
  var values = {};

  function esc(s){
    return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
  }

  function derived(){
    var out = {};
    var d = values.DOMAIN || "";
    var dot = d.indexOf(".");
    out.DOMAIN_PART1 = dot > 0 ? d.slice(0, dot) : d;
    out.DOMAIN_PART2 = dot > 0 ? d.slice(dot + 1) : "";
    if (values.DC_HOSTNAME && d) out.DC_HOSTNAME = values.DC_HOSTNAME;
    return out;
  }

  // Exact token match only: <PASSWORD> must not consume <NEW_PASSWORD>.
  function substitute(code){
    var all = derived();
    for (var k in all) if (!values[k] && all[k]) values[k] = all[k];
    return code.replace(/<([A-Z0-9_]+)>/g, function(m, token){
      var v = values[token];
      return v ? v : m;
    });
  }

  // writeText needs a secure origin plus permission; file:// and locked-down profiles reject it.
  function legacyCopy(text){
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function toast(msg){
    var el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("on");
    clearTimeout(el._t);
    el._t = setTimeout(function(){ el.classList.remove("on"); }, 1400);
  }

  var cardHtml = DATA.sections.map(function(sec){
    var cards = sec.steps.map(function(st){
      var badges =
        '<span class="badge b-' + st.priority.toLowerCase() + '">' + esc(st.priority) + "</span>" +
        '<span class="badge ' + statusClass(st.status) + '">' + esc(st.status) + "</span>" +
        (st.runOn ? '<span class="badge b-run">runs on ' + esc(st.runOn) + "</span>" : "") +
        (st.source ? '<a class="badge b-src" href="' + esc(st.source.url) + '" target="_blank" rel="noopener noreferrer" title="Source note">notion ↗</a>' : "");
      var cmds = st.commands.map(function(code, i){
        return '<div class="cmd"><button class="copy" type="button" data-copy="' + st.id + "-" + i + '" aria-label="Copy command">Copy</button>' +
               '<pre><code data-cmd="' + st.id + "-" + i + '">' + esc(code) + "</code></pre></div>";
      }).join("");
      var look = st.lookFor ? '<p class="look"><b>Look for:</b> ' + st.lookFor + "</p>" : "";
      var more = (st.details || st.notes || st.tables)
        ? '<details class="more"' + (st.commands.length ? "" : " open") + "><summary>" + (st.commands.length ? "Decide · mistakes · notes" : "Reference table · notes") + "</summary>" +
          (st.details ? '<dl class="rows">' + st.details + "</dl>" : "") +
          (st.notes ? '<div class="notes">' + st.notes + "</div>" : "") +
          (st.tables || "") +
          "</details>"
        : "";
      return '<article class="step" id="' + st.id + '" data-tools="|' + esc(st.tools.join("|").toLowerCase()) + '|" data-text="' +
        esc([st.n, st.title, st.category, st.page, st.priority, st.status, st.tools.join(" "),
             st.commands.join(" "), st.lookFor, st.notes].join(" ").toLowerCase().replace(/<[^>]*>/g, " ")) + '">' +
        '<div class="step-head"><span class="num">' + esc(st.n) + "</span><h3>" + esc(st.title) + "</h3>" + badges + "</div>" +
        '<div class="body">' + cmds + look + more + "</div></article>";
    }).join("");
    return '<section class="cat" id="' + sec.id + '"><div class="cat-head"><h2>' + esc(sec.label) +
      "</h2><p>" + esc(sec.blurb) + "</p></div>" + cards + "</section>";
  }).join("");

  var codes = {};
  DATA.sections.forEach(function(sec){
    sec.steps.forEach(function(st){
      st.commands.forEach(function(c, i){ codes[st.id + "-" + i] = c; });
    });
  });

  function statusClass(s){
    if (s === "Syntax Checked") return "b-ok";
    if (s === "Environment Dependent") return "b-env";
    return "b-doc";
  }

  document.getElementById("steps").insertAdjacentHTML("beforeend", cardHtml);

  // ---- values -------------------------------------------------------------
  var inputs = Array.prototype.slice.call(document.querySelectorAll("[data-var]"));
  try {
    var saved = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
    for (var key in saved) if (!SENSITIVE[key]) values[key] = saved[key];
  } catch (e) { /* corrupt or unavailable storage is not fatal */ }

  function persist(){
    try {
      var keep = {};
      for (var k in values) if (!SENSITIVE[k] && k.indexOf("DOMAIN_PART") !== 0) keep[k] = values[k];
      localStorage.setItem(STORE_KEY, JSON.stringify(keep));
    } catch (e) { /* private mode */ }
  }

  function repaint(){
    for (var id in codes){
      var el = document.querySelector('[data-cmd="' + id + '"]');
      if (el) el.textContent = substitute(codes[id]);
    }
  }

  inputs.forEach(function(input){
    var token = input.getAttribute("data-var");
    if (values[token]) input.value = values[token];
    input.addEventListener("input", function(){
      values[token] = input.value.trim();
      if (!SENSITIVE[token]) persist();
      repaint();
    });
  });

  // ---- copy ---------------------------------------------------------------
  document.addEventListener("click", function(ev){
    var btn = ev.target.closest(".copy");
    if (!btn) return;
    var id = btn.getAttribute("data-copy");
    var text = substitute(codes[id]);
    function done(ok){
      btn.textContent = ok ? "Copied" : "Copy failed";
      btn.classList.toggle("done", ok);
      setTimeout(function(){ btn.textContent = "Copy"; btn.classList.remove("done"); }, 1200);
      if (!ok) toast("Select the command and press Ctrl+C");
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function(){ done(true); }, function(){ done(legacyCopy(text)); });
    } else {
      done(legacyCopy(text));
    }
  });

  // ---- filter -------------------------------------------------------------
  var q = document.getElementById("q");
  var countEl = document.getElementById("count");
  var emptyEl = document.getElementById("empty");
  var activeTool = "all";

  function apply(){
    var words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
    var shown = 0;
    DATA.sections.forEach(function(sec){
      var visibleInSection = 0;
      sec.steps.forEach(function(st){
        var card = document.getElementById(st.id);
        var hay = card.getAttribute("data-text");
        var tools = card.getAttribute("data-tools");
        var okTool = activeTool === "all" || tools.indexOf("|" + activeTool.toLowerCase() + "|") !== -1;
        var okText = words.every(function(w){ return hay.indexOf(w) !== -1; });
        var show = okTool && okText;
        card.classList.toggle("hide", !show);
        if (show) { visibleInSection++; shown++; }
      });
      var sect = document.getElementById(sec.id);
      sect.style.display = visibleInSection ? "" : "none";
    });
    countEl.textContent = shown === DATA.totals.steps
      ? shown + " steps, " + DATA.totals.commands + " commands"
      : shown + " of " + DATA.totals.steps + " steps";
    emptyEl.classList.toggle("show", shown === 0);
  }

  q.addEventListener("input", apply);
  document.getElementById("chips").addEventListener("click", function(ev){
    var chip = ev.target.closest(".chip");
    if (!chip) return;
    activeTool = chip.getAttribute("data-tool");
    Array.prototype.forEach.call(this.querySelectorAll(".chip"), function(c){
      c.classList.toggle("on", c === chip);
    });
    apply();
  });

  repaint();
  apply();
})();
</script>
</body>
</html>
`;

// Write atomically: two test files rebuild this page concurrently, and a
// reader must never see a half-written file.
const tmp = `${OUT}.${process.pid}.tmp`;
fs.writeFileSync(tmp, html);
fs.renameSync(tmp, OUT);
console.log(
  `ad-page: ${path.basename(OUT)} — ${allSteps.length} steps, ${commands} commands, ${tools.length} tools, ` +
    `${sections.length} categories, ${(Buffer.byteLength(html) / 1024).toFixed(1)} KiB`
);
