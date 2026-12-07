/**
 * Advanced search: pure indexing, query parsing and ranked matching.
 * No DOM, no storage, no fetch — safe to import from Node tests and the browser.
 *
 * Query language (all optional, combinable):
 *   nmap version             multi-word text
 *   "nmap -sCV"              exact phrase
 *   cmd:"nmap -sCV -p139"    exact substring of a command
 *   tool:nmap proto:smb      structured facets (repeatable or comma-separated)
 *   os:windows phase:privesc tech:kerberos priority:Core status:Documented
 */

export const SEARCH_KEYS = ["tool", "proto", "os", "phase", "tech", "priority", "status"];

const KEY_ALIASES = {
  tools: "tool", proto: "proto", protocol: "proto", protocols: "proto",
  os: "os", operatingsystem: "os",
  phase: "phase", phases: "phase",
  tech: "tech", technique: "tech", techniques: "tech",
  priority: "priority", status: "status",
  cmd: "cmd", command: "cmd", commands: "cmd"
};
const KEY_RE_SOURCE = "\\b(tool|tools|proto|protocol|protocols|os|operatingsystem|phase|phases|tech|technique|techniques|priority|status|cmd|command|commands)\\s*:\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s]+))";

const PROTOCOLS = [
  "smb", "ftp", "tftp", "http", "https", "dns", "ssh", "kerberos", "rdp", "smtp",
  "pop3", "imap", "snmp", "mssql", "mysql", "postgres", "oracle", "nfs", "ipmi",
  "winrm", "rsync", "rservices", "vnc", "x11", "sqli", "xss", "lfi", "cmdi",
  "upload", "idor", "xxe", "apps", "bypass", "bruteforce", "proxy", "metasploit",
  "osint", "vulnscan", "transfer", "passwords", "credhunt", "vaults",
  "payloads", "trusts",
  "ldap", "tcp", "udp", "icmp"
];
const PROTOCOL_SET = new Set(PROTOCOLS);
const PROTOCOL_RE = new RegExp(`\\b(${PROTOCOLS.join("|")})\\b`, "g");

const PHASE_BY_SLUG = {
  nmap: "Recon", smb: "Enumeration", ftp: "Enumeration", dns: "Enumeration",
  http: "Enumeration", "active-directory": "Enumeration",
  nfs: "Enumeration", smtp: "Enumeration", snmp: "Enumeration",
  databases: "Enumeration", rdp: "Lateral movement", winrm: "Lateral movement",
  ipmi: "Enumeration", "debug-ports": "Privilege escalation",
  tftp: "Enumeration", "pop3-imap": "Enumeration", "oracle-tns": "Enumeration",
  rsync: "Enumeration", "r-services": "Lateral movement", "vnc-x11": "Lateral movement",
  "sql-injection": "Exploitation", xss: "Exploitation",
  "file-inclusion": "Exploitation", "command-injection": "Exploitation",
  "file-upload": "Exploitation", idor: "Exploitation", xxe: "Exploitation",
  "common-apps": "Exploitation", "verb-tampering": "Exploitation",
  "login-bruteforce": "Exploitation", "web-proxies": "Exploitation",
  metasploit: "Exploitation",
  "osint-recon": "Recon", "vulnerability-assessment": "Recon",
  "file-transfer": "Shells & transfer",
  "pass-the-ticket": "Lateral movement", "cracking-files": "Credential access",
  "credential-hunting": "Credential access", "password-managers": "Credential access",
  "shell-payloads": "Exploitation", "ad-trusts": "Lateral movement",
  bloodhound: "Enumeration", "directory-vhost": "Enumeration", ssh: "Enumeration",
  passwords: "Credential access", "linux-privesc": "Privilege escalation",
  "windows-privesc": "Privilege escalation", shells: "Shells & transfer",
  tunneling: "Pivoting", "exploit-research": "Exploitation",
  "post-exploitation": "Lateral movement", "attack-workflow": "Workflow",
  "machine-notes": "Evidence", "exam-checklist": "Evidence",
  "exam-execution": "Reporting", "exam-rules": "Exam rules",
  "exam-triage": "Exam triage",
  troubleshooting: "Troubleshooting", "tool-reference": "Reference"
};

const OS_ALIASES = {
  kali: "kali / linux", linux: "kali / linux", kali_linux: "kali / linux",
  win: "windows", windows: "windows",
  cross: "cross-platform", crossplatform: "cross-platform", "cross-platform": "cross-platform",
  context: "context varies", varies: "context varies", any: "context varies",
  target: "context varies", pivot: "context varies"
};
const PHASE_ALIASES = {
  enum: "enumeration", enumerating: "enumeration", recon: "recon",
  cred: "credential access", creds: "credential access", passwords: "credential access",
  privesc: "privilege escalation", privilege: "privilege escalation",
  lateral: "lateral movement", pivot: "pivoting", pivoting: "pivoting",
  shell: "shells & transfer", shells: "shells & transfer", transfer: "shells & transfer",
  exploit: "exploitation", workflow: "workflow", evidence: "evidence",
  reporting: "reporting", rules: "exam rules", troubleshooting: "troubleshooting",
  reference: "reference", refs: "reference"
};

export function canonicalKey(key) {
  const normalised = String(key || "").toLowerCase().replace(/[\s_-]/g, "");
  if (SEARCH_KEYS.includes(normalised) || normalised === "cmd") return normalised;
  return KEY_ALIASES[normalised] || "";
}

/** Normalise a facet value to the lowercased label used by the index. */
export function canonicalizeFacetValue(key, value) {
  const v = String(value || "").trim().toLowerCase().replace(/[\s_-]+/g, " ");
  if (key === "os") return OS_ALIASES[v.replace(/\s/g, "_")] || OS_ALIASES[v] || v;
  if (key === "phase") return PHASE_ALIASES[v.replace(/\s/g, "_")] || PHASE_ALIASES[v] || v;
  if (key === "priority") {
    if (v.startsWith("core")) return "core";
    if (v.startsWith("conditional")) return "conditional";
    if (v.startsWith("advanced")) return "advanced";
  }
  if (key === "status") return v.replace(/\s+/g, " ");
  return v.replace(/\s+/g, " ");
}

function splitList(value) {
  return String(value || "")
    .split(",")
    .map(v => v.trim().replace(/^['"]|['"]$/g, ""))
    .filter(Boolean);
}

/** Parse the query into free terms, exact phrases and structured facets. */
export function parseSearchQuery(raw) {
  const source = String(raw || "");
  const filters = {};
  const exactCommands = [];
  const keyRe = new RegExp(KEY_RE_SOURCE, "gi");

  for (const m of source.matchAll(keyRe)) {
    const key = canonicalKey(m[1]);
    const value = (m[2] ?? m[3] ?? m[4] ?? "").trim();
    if (!key || !value) continue;
    if (key === "cmd") exactCommands.push(value);
    else filters[key] = [...(filters[key] || []), ...splitList(value)];
  }

  let remainder = source.replace(keyRe, " ");
  const phrases = [];
  remainder = remainder.replace(/"([^"]+)"|'([^']+)'/g, (_, a, b) => {
    const phrase = String(a ?? b ?? "").trim();
    if (phrase) phrases.push(phrase);
    return " ";
  });

  const terms = remainder.toLowerCase().split(/\s+/).map(t => t.trim()).filter(Boolean);
  return {
    raw: source,
    terms,
    phrases,
    exactCommands,
    filters,
    active: !!(terms.length || phrases.length || exactCommands.length || Object.keys(filters).length)
  };
}

function addWords(set, text) {
  for (const word of String(text || "").toLowerCase().split(/[^a-z0-9_.-]+/)) {
    if (word.length >= 3 && word.length <= 64) set.add(word);
  }
}

function lowerSet(values) {
  return [...new Set(values.filter(Boolean).map(v => String(v).toLowerCase()))];
}

/**
 * Build a reusable index. Callers should build this once at boot and pass it to
 * searchWithIndex for every keystroke.
 */
export function buildSearchIndex(pages, tools = []) {
  const toolList = Array.isArray(tools) ? tools : (tools.tools || []);
  const toolByStep = new Map();
  for (const tool of toolList) {
    for (const id of tool.steps || []) {
      if (!toolByStep.has(id)) toolByStep.set(id, []);
      toolByStep.get(id).push(tool);
    }
  }

  const docs = [];
  const facetSets = Object.fromEntries(SEARCH_KEYS.map(k => [k, new Set()]));
  const knownTemplates = new Set();
  const templateSteps = new Map();
  const vocabulary = new Set();

  for (const page of pages) {
    for (const section of page.sections) {
      for (const block of section.blocks) {
        if (block.type !== "step") continue;

        const codes = (block.commands || []).map(c => String(c.code || ""));
        const outputs = (block.outputs || []).map(o => String(o.code || ""));
        const fields = block.fields || {};
        const stepTools = toolByStep.get(block.id) || [];
        const tags = (block.tags || []).map(t => String(t).toLowerCase());

        // Registry first; the first command word is a fallback for any unregistered binary.
        const toolsForDoc = lowerSet([
          ...stepTools.flatMap(t => [t.id, t.name, t.executable || ""]),
          ...codes.map(c => c.trim().split(/\s+/)[0]?.replace(/[^\w.-]/g, "").toLowerCase())
        ]);

        const protocolValues = new Set();
        for (const tag of tags) if (PROTOCOL_SET.has(tag)) protocolValues.add(tag);
        if (PROTOCOL_SET.has(page.slug)) protocolValues.add(page.slug);
        const allCode = `${codes.join(" ")} ${outputs.join(" ")}`.toLowerCase();
        for (const m of allCode.matchAll(PROTOCOL_RE)) protocolValues.add(m[1]);

        const osValues = new Set();
        if (block.runOn === "kali") osValues.add("kali / linux");
        if (block.runOn === "windows" || tags.includes("windows")) osValues.add("windows");
        if (["target", "pivot", "either", "unspecified"].includes(block.runOn)) osValues.add("context varies");
        if (tags.includes("linux")) osValues.add("kali / linux");
        for (const tool of stepTools) {
          const os = String(tool.os || "");
          if (/windows/i.test(os)) osValues.add("windows");
          if (/kali|linux/i.test(os)) osValues.add("kali / linux");
          if (/cross-platform/i.test(os)) osValues.add("cross-platform");
        }
        if (!osValues.size) osValues.add("context varies");

        const phase = (PHASE_BY_SLUG[page.slug] || "Reference").toLowerCase();
        const techniqueValues = new Set();
        for (const tag of tags) if (!PROTOCOL_SET.has(tag)) techniqueValues.add(tag);
        for (const tool of stepTools) if (tool.category) techniqueValues.add(String(tool.category).toLowerCase());
        if (tags.includes("privesc")) techniqueValues.add("privilege escalation");
        if (page.slug === "tunneling") techniqueValues.add("pivoting");

        const priority = String(block.priority || "all").toLowerCase();
        const status = String(block.status || "documented").toLowerCase();
        const haystack = [
          page.title, block.title, block.n, block.priority, block.status, block.runOn,
          ...codes, ...outputs,
          fields.lookFor, fields.decision, fields.next, fields.mistake, fields.evidence,
          fields.purpose, fields.prereqs, fields.initiator, fields.success, fields.failure, block.notes
        ].filter(Boolean).join(" ").toLowerCase();

        const doc = {
          id: block.id,
          order: docs.length,
          page, section, step: block,
          titleLower: String(block.title || "").toLowerCase(),
          pageTitleLower: String(page.title || "").toLowerCase(),
          codesLower: codes.map(c => c.toLowerCase()),
          haystack,
          tool: toolsForDoc,
          proto: [...protocolValues],
          os: [...osValues],
          phase: [phase],
          tech: [...techniqueValues],
          priority: [priority],
          status: [status]
        };
        docs.push(doc);

        for (const key of SEARCH_KEYS) for (const value of doc[key]) facetSets[key].add(value);
        for (const code of codes) {
          const t = code.trim().toLowerCase();
          if (!t) continue;
          knownTemplates.add(t);
          if (!templateSteps.has(t)) templateSteps.set(t, doc);
        }
        addWords(vocabulary, haystack);
        addWords(vocabulary, toolsForDoc.join(" "));
      }
    }
  }

  const facetValues = {};
  for (const key of SEARCH_KEYS) facetValues[key] = [...facetSets[key]].sort();

  return { docs, facetValues, knownTemplates, templateSteps, vocabulary, toolByStep };
}

function facetMatch(doc, key, wanted) {
  const values = doc[key] || [];
  if (!values.length) return false;
  return wanted.some(w =>
    values.some(v => v === w || (w.length > 2 && v.includes(w)) || (v.length > 2 && w.includes(v)))
  );
}

function rank(doc, parsed, facets) {
  for (const key of SEARCH_KEYS) {
    if (facets[key]?.length && !facetMatch(doc, key, facets[key])) return null;
  }
  if (parsed.exactCommands.length) {
    const commands = parsed.exactCommands.map(c => c.toLowerCase());
    if (!commands.every(c => doc.codesLower.some(code => code.includes(c)))) return null;
  }
  if (parsed.phrases.length) {
    const phrases = parsed.phrases.map(p => p.toLowerCase());
    if (!phrases.every(p => doc.haystack.includes(p))) return null;
  }
  if (parsed.terms.length && !parsed.terms.every(t => doc.haystack.includes(t))) return null;

  let score = 0;
  const reasons = [];
  for (const c of parsed.exactCommands) {
    if (doc.codesLower.some(code => code.includes(c.toLowerCase()))) { score += 120; reasons.push("exact command"); }
  }
  for (const p of parsed.phrases) {
    const phrase = p.toLowerCase();
    if (doc.codesLower.some(code => code.includes(phrase))) { score += 80; reasons.push("command phrase"); }
    else score += 30;
    if (doc.titleLower.includes(phrase)) { score += 25; reasons.push("title phrase"); }
  }
  for (const t of parsed.terms) score += 4;
  if (parsed.terms.length) {
    if (parsed.terms.every(t => doc.titleLower.includes(t))) { score += 35; reasons.push("title"); }
    if (parsed.terms.every(t => doc.codesLower.some(code => code.includes(t)))) { score += 20; reasons.push("command"); }
  }
  for (const key of SEARCH_KEYS) {
    if (!facets[key]?.length) continue;
    score += 6;
    reasons.push(key);
  }
  if (doc.priority[0] === "core") score += 3;
  return { score, reasons: [...new Set(reasons)] };
}

/**
 * Ranked search over a prebuilt index. `limit: 0` means no cap; the default cap
 * keeps the search view responsive even with thousands of indexed steps.
 */
export function searchWithIndex(index, raw, { limit = 300 } = {}) {
  const parsed = parseSearchQuery(raw);
  if (!parsed.active) return { results: [], total: 0, parsed, facets: {} };

  const facets = {};
  for (const key of SEARCH_KEYS) {
    if (parsed.filters[key]?.length) {
      facets[key] = [...new Set(parsed.filters[key].map(v => canonicalizeFacetValue(key, v)))];
    }
  }

  const results = [];
  for (const doc of index.docs) {
    const match = rank(doc, parsed, facets);
    if (!match) continue;
    results.push({
      id: doc.id, order: doc.order, score: match.score, reasons: match.reasons,
      page: doc.page, section: doc.section, step: doc.step
    });
  }
  results.sort((a, b) => b.score - a.score || a.order - b.order || a.id.localeCompare(b.id));
  const total = results.length;
  return { results: limit > 0 ? results.slice(0, limit) : results, total, parsed, facets };
}
