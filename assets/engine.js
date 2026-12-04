/**
 * Pure helpers: no DOM, no storage, no fetch.
 * Imported by the browser app and by node:test.
 */
import { buildSearchIndex, searchWithIndex } from "./search.js";

export const PINNED_VARIABLES = ["TARGET_IP", "ATTACKER_IP", "DOMAIN"];
/** Verification status, strongest evidence first. */
export const STATUS_ORDER = ["Lab Tested", "Simulated", "Syntax Checked", "Environment Dependent", "Documented"];
export const PRIORITY_ORDER = ["Core", "Conditional", "Advanced"];

const TOKEN_RE = /<([A-Z][A-Z0-9_]+)>/g;

/** alias token -> canonical token, e.g. PORT -> TARGET_PORT */
export function buildAliasIndex(variables) {
  const index = {};
  for (const v of variables) {
    for (const a of v.aliases || []) index[a] = v.token;
  }
  return index;
}

/**
 * Replace <TOKEN> placeholders with current values.
 * - Exact token match only (<TARGET> never touches <TARGET_IP>).
 * - Falls back to an alias's canonical value (SHARE -> SHARE_NAME).
 * - Missing values are preserved literally and reported.
 */
export function applyVariables(text, values, aliasIndex = {}) {
  const missing = new Set();
  const out = String(text ?? "").replace(TOKEN_RE, (whole, token) => {
    const direct = values[token];
    if (direct !== undefined && direct !== null && String(direct).length > 0) return String(direct);
    const canonical = aliasIndex[token];
    const aliased = canonical ? values[canonical] : undefined;
    if (aliased !== undefined && aliased !== null && String(aliased).length > 0) return String(aliased);
    missing.add(token);
    return whole;
  });
  return { text: out, missing: [...missing] };
}

/** Collect every <TOKEN> used by commands, fields, prose and table cells. */
export function tokensFromBlocks(blocks = []) {
  const tokens = new Set();
  const scan = value => {
    for (const match of String(value ?? "").matchAll(/<([A-Z][A-Z0-9_]+)>/g)) tokens.add(match[1]);
  };
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    for (const command of block.commands || []) scan(command.code);
    for (const field of Object.values(block.fields || {})) scan(field);
    for (const header of block.headers || []) scan(header);
    for (const row of block.rows || []) {
      // A table row is an array of cells; a custom UI block may reuse the
      // "rows" name with objects, so skip anything that is not iterable cells.
      if (!Array.isArray(row)) continue;
      for (const cell of row) scan(cell);
    }
    for (const entry of block.entries || []) {
      if (!entry || typeof entry !== "object") continue;
      for (const value of Object.values(entry)) scan(value);
    }
    scan(block.text);
    for (const item of block.items || []) scan(item);
  }
  return tokens;
}

/* ------------------------------------------------------------------ */
/* value validation and opt-in escaping                                */
/* ------------------------------------------------------------------ */

export const VALUE_KINDS = ["ip", "cidr", "port", "hostname", "host", "domain", "path"];

const IPV4_OCTET = "(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)";
const IPV4_RE = new RegExp(`^${IPV4_OCTET}(?:\\.${IPV4_OCTET}){3}$`);
const CIDR_RE = new RegExp(`^${IPV4_OCTET}(?:\\.${IPV4_OCTET}){3}\\/(?:3[0-2]|[12]?\\d)$`);
const PORT_RE = /^(?:[1-9]\d{0,3}|[1-5]\d{4}|6[0-4]\d{3}|65[0-4]\d{2}|655[0-2]\d|6553[0-5])$/;
const DOMAIN_LABEL = "[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?";
const HOST_LABEL = "[A-Za-z0-9_](?:[A-Za-z0-9_-]{0,61}[A-Za-z0-9_])?";
const DOMAIN_RE = new RegExp(`^(?=.{1,253}$)${DOMAIN_LABEL}(?:\\.${DOMAIN_LABEL})*$`);
const HOST_RE = new RegExp(`^(?=.{1,253}$)${HOST_LABEL}(?:\\.${HOST_LABEL})*$`);

/** Choose a validator from generated variable metadata, with token-name fallbacks. */
export function valueKind(token, variables = []) {
  const t = String(token || "");
  const meta = variables.find(v => v.token === t);
  if (meta?.kind) return meta.kind;
  if (t === "DOMAIN") return "domain";
  if (/_IP$/.test(t)) return "ip";
  if (t === "PORT" || t === "LPORT" || /_PORT$/.test(t)) return "port";
  if (/SUBNET|CIDR/.test(t)) return "cidr";
  if (/(HOST|HOSTNAME)$/.test(t) || t === "TARGET") return "host";
  return "";
}

/**
 * Sanitize and validate one value. Empty is valid (it means "missing"), and
 * the sanitized value is returned so the UI can show exactly what will be used.
 */
export function validateValue(kind, raw) {
  const value = String(raw ?? "");
  switch (kind) {
    case "ip": {
      const cleaned = value.replace(/[^\d.]/g, "").slice(0, 64);
      return { value: cleaned, valid: cleaned === "" || IPV4_RE.test(cleaned), message: "Use a valid IPv4 address, e.g. 10.10.10.10" };
    }
    case "cidr": {
      const cleaned = value.replace(/[^\d./]/g, "").slice(0, 64);
      return { value: cleaned, valid: cleaned === "" || CIDR_RE.test(cleaned), message: "Use IPv4 CIDR notation, e.g. 172.16.1.0/24" };
    }
    case "port": {
      const cleaned = value.replace(/[^\d]/g, "").slice(0, 5);
      return { value: cleaned, valid: cleaned === "" || PORT_RE.test(cleaned), message: "Use a port from 1 to 65535" };
    }
    case "domain": {
      const cleaned = value.trim().replace(/\s+/g, "").replace(/[^A-Za-z0-9.-]/g, "").toLowerCase().slice(0, 253);
      return { value: cleaned, valid: cleaned === "" || DOMAIN_RE.test(cleaned), message: "Use a valid domain, e.g. corp.local" };
    }
    case "host":
    case "hostname": {
      const cleaned = value.trim().replace(/\s+/g, "").slice(0, 253);
      return {
        value: cleaned,
        valid: cleaned === "" || IPV4_RE.test(cleaned) || HOST_RE.test(cleaned),
        message: "Use an IPv4 address or hostname, e.g. 10.10.10.10 or dc01"
      };
    }
    default:
      return { value, valid: true, message: "" };
  }
}

function resolveToken(token, values, aliasIndex) {
  const direct = values[token];
  if (direct !== undefined && direct !== null && String(direct).length) return String(direct);
  const canonical = aliasIndex[token];
  const aliased = canonical ? values[canonical] : undefined;
  if (aliased !== undefined && aliased !== null && String(aliased).length) return String(aliased);
  return "";
}

const RISK_PATTERNS = [
  [/\s/, "whitespace"],
  [/'/, "single quote"],
  [/"/, "double quote"],
  [/\\/, "backslash"],
  [/`/, "backtick"],
  [/\$/, "dollar sign (variable expansion)"],
  [/%[A-Za-z0-9_]+%/, "percent variable"],
  [/[|;&<>(){}\[\]*?!#~]/, "shell metacharacter"],
  [/[\r\n]/, "newline"],
  [/^-/, "leading dash (option injection)"]
];

/** Report risky characters in values that are about to be substituted. */
export function detectRisks(text, values, aliasIndex = {}) {
  const risks = [];
  const seen = new Set();
  for (const m of String(text ?? "").matchAll(TOKEN_RE)) {
    const token = m[1];
    const value = resolveToken(token, values, aliasIndex);
    if (!value || seen.has(token)) continue;
    const issues = RISK_PATTERNS.filter(([re]) => re.test(value)).map(([, label]) => label);
    if (issues.length) { seen.add(token); risks.push({ token, value, issues }); }
  }
  return risks;
}

const SAFE_VALUE_RE = /^[A-Za-z0-9_./:@-]+$/;

/** Best-effort, context-aware quoting. Never applied unless the user opts in. */
export function quoteForShell(value, lang = "bash") {
  const v = String(value ?? "");
  if (SAFE_VALUE_RE.test(v)) return { text: v, changed: false, note: "" };
  if (lang === "powershell") {
    return { text: `'${v.replace(/'/g, "''")}'`, changed: true, note: "wrapped in single quotes; inner quotes doubled" };
  }
  if (lang === "cmd") {
    return { text: `"${v}"`, changed: true, note: "wrapped in double quotes; CMD has no universal escape for & | < > ^ — verify manually" };
  }
  return { text: `'${v.replace(/'/g, "'\\''")}'`, changed: true, note: "wrapped in single quotes; inner quotes escaped as '\\''" };
}

/**
 * Render a command for the preview panel. With escape:false the output is
 * byte-for-byte identical to applyVariables; with escape:true only substituted
 * values are quoted and every change is reported in warnings.
 */
export function renderCommand(template, values, { lang = "bash", aliasIndex = {}, escape = false } = {}) {
  const risks = detectRisks(template, values, aliasIndex);
  const warnings = [];
  const missing = new Set();
  let text;
  if (!escape) {
    const applied = applyVariables(template, values, aliasIndex);
    text = applied.text;
    for (const t of applied.missing) missing.add(t);
  } else {
    text = String(template ?? "").replace(TOKEN_RE, (whole, token) => {
      const value = resolveToken(token, values, aliasIndex);
      if (!value) { missing.add(token); return whole; }
      const quoted = quoteForShell(value, lang);
      if (quoted.changed) warnings.push(`<${token}>: ${quoted.note}`);
      return quoted.text;
    });
  }
  return { text, missing: [...missing], escaped: !!escape, risks, warnings };
}

/** Text used by the search box for a step. */
export function stepHaystack(step, pageTitle = "") {
  const fields = step.fields || {};
  return [
    pageTitle,
    step.title,
    step.n,
    step.priority,
    step.status,
    step.runOn,
    ...(step.commands || []).map(c => c.code),
    ...(step.outputs || []).map(o => o.code),
    fields.lookFor, fields.decision, fields.next, fields.mistake, fields.evidence,
    fields.purpose, fields.prereqs, fields.success, fields.failure,
    step.notes
  ].filter(Boolean).join(" ").toLowerCase();
}

export function matchesQuery(step, query, pageTitle = "") {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return true;
  const hay = stepHaystack(step, pageTitle);
  return q.split(/\s+/).every(word => hay.includes(word));
}

export function inPriority(step, priority) {
  return !priority || priority === "all" || step.priority === priority;
}

export function inStatus(step, status) {
  return !status || status === "all" || step.status === status;
}

/** Keep only steps matching priority/status/query; non-step blocks pass through. */
export function filterBlocks(blocks, { priority = "all", status = "all", query = "" } = {}, pageTitle = "") {
  return blocks.filter(b => {
    if (b.type !== "step") return true;
    return inPriority(b, priority) && inStatus(b, status) && matchesQuery(b, query, pageTitle);
  });
}

/** Every step in the dataset. */
export function allSteps(pages) {
  return pages.flatMap(p => p.sections.flatMap(s => s.blocks.filter(b => b.type === "step").map(b => ({ page: p, section: s, step: b }))));
}

/**
 * Steps tagged with a service, grouped by source page.
 * Returns [{ page, groups: [{ section, steps }] }]
 */
export function serviceGroups(pages, serviceId) {
  const out = [];
  for (const page of pages) {
    const groups = [];
    for (const section of page.sections) {
      const steps = section.blocks.filter(b => b.type === "step" && (b.tags || []).includes(serviceId));
      if (steps.length) groups.push({ section, steps });
    }
    if (groups.length) out.push({ page, groups });
  }
  return out;
}

export function serviceCounts(pages) {
  const counts = {};
  for (const page of pages) {
    for (const section of page.sections) {
      for (const b of section.blocks) {
        if (b.type !== "step") continue;
        for (const t of b.tags || []) counts[t] = (counts[t] || 0) + 1;
      }
    }
  }
  return counts;
}

/**
 * Backwards-compatible convenience wrapper. The app builds an index once at boot
 * and calls searchWithIndex directly; this is for callers with only `pages`.
 */
export function searchAll(pages, query) {
  if (String(query || "").trim().length < 2) return [];
  const index = buildSearchIndex(pages);
  return searchWithIndex(index, query, { limit: 0 }).results
    .map(({ page, section, step }) => ({ page, section, step }));
}

export { buildSearchIndex, searchWithIndex, parseSearchQuery, canonicalizeFacetValue } from "./search.js";

export function findStep(pages, stepId) {
  for (const page of pages) {
    for (const section of page.sections) {
      for (const b of section.blocks) {
        if (b.type === "step" && b.id === stepId) return { page, section, step: b };
      }
    }
  }
  return null;
}

export function countSteps(pages) {
  return pages.reduce((n, p) => n + (p.stepCount ?? p.sections.flatMap(s => s.blocks.filter(b => b.type === "step")).length), 0);
}

export function countCommands(pages) {
  return pages.reduce((n, p) => n + (p.commandCount ?? p.sections.flatMap(s => s.blocks.filter(b => b.type === "step")).reduce((m, s) => m + s.commands.length, 0)), 0);
}

export function slugify(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/** Guard for user-added variable names. */
export function isValidToken(token) {
  return /^[A-Z][A-Z0-9_]{1,39}$/.test(String(token || ""));
}

export function formatStatus(status) {
  return STATUS_ORDER.includes(status) ? status : "Documented";
}
