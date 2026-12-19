#!/usr/bin/env node
/**
 * Import Lotus Vault (HTB CPTS) Markdown command sheets into a standalone,
 * lazy-loaded dataset under vault/data/ without touching oscp-cheat-sheet/data/.
 *
 * Usage:
 *   node tools/import-vault.mjs
 *   node tools/import-vault.mjs --source ../vault --out vault/data
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");

function argValue(flag, fallback) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1];
  return fallback;
}

const SOURCE_DIR = path.resolve(ROOT, argValue("--source", path.join("..", "vault")));
const OUT_DIR = path.resolve(ROOT, argValue("--out", path.join("vault", "data")));
const PAGES_DIR = path.join(OUT_DIR, "pages");

const SKIP_DIRS = new Set(["TEMPLATES", ".git", "node_modules"]);
const TOKEN_RE = /<([A-Z][A-Z0-9_]+)>/g;

/**
 * Clean folder names into human-readable group labels & icons.
 */
function formatGroupMeta(folderName, index) {
  const icons = {
    MASTER_PAGES: "📘",
    OSCP_PLUS_SUITE: "🎯",
    TOOLS_COMMANDS: "🧰"
  };
  let icon = icons[folderName] || "📂";
  if (/^0?1_|^0?2_/.test(folderName)) icon = "🧭";
  else if (/^0?[3456]_/.test(folderName)) icon = "🔍";
  else if (/^0?7_|^0?8_|^0?9_/.test(folderName)) icon = "💥";
  else if (/^10_/.test(folderName)) icon = "🔑";
  else if (/^11_/.test(folderName)) icon = "📡";
  else if (/^13_Active/.test(folderName)) icon = "🏰";
  else if (/^13_Pivoting/.test(folderName)) icon = "🚇";
  else if (/^(14|15|16|17|18|19|20|21|22|23|24)_/.test(folderName)) icon = "🕸️";
  else if (/^25_/.test(folderName)) icon = "🔺";

  const label = folderName
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Keep numeric modules first, then special suites
  let order = (index + 1) * 10;
  if (folderName === "MASTER_PAGES") order = 500;
  else if (folderName === "TOOLS_COMMANDS") order = 600;
  else if (folderName === "OSCP_PLUS_SUITE") order = 700;

  return { id: slugify(folderName), folder: folderName, label, icon, order };
}

function slugify(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/[^A-Za-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase() || "note";
}

function stripEmoji(text) {
  return String(text || "")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Conservatively tokenize HTB/OSCP lab IPs, CIDR subnets, domains, shell-style
 * variables ($TARGET, $USER, $DOMAIN, ...), and angle-bracket placeholders so
 * oscp-cheat-sheet's variable engine dynamically substitutes everything.
 *
 * Preserves real shell env vars ($PATH, $HOME, $PWD, $IFS, $SHELL), HTML tags,
 * flags, and redirections.
 */
const PLACEHOLDER_RULES = [
  // 1. CIDR subnets FIRST (so /24 is not turned into 10.10.2.55/24)
  [/\b(?:10\.(?:129|10)\.\d{1,3}\.0|172\.16\.\d{1,3}\.0|192\.168\.\d{1,3}\.0)\/(?:8|16|23|24|25|26|27|28|29|30)\b/g, "<SUBNET>"],

  // 2. Curly-brace templates ({{TARGET_IP}}, {{USERNAME}}, etc.)
  [/\{\{\s*(?:TARGET|TARGET_IP|RHOST|VICTIM|VICTIM_IP|IP)\s*\}\}/gi, "<TARGET_IP>"],
  [/\{\{\s*(?:LHOST|ATTACKER|ATTACKER_IP|KALI_IP|VPN_IP|TUN0_IP)\s*\}\}/gi, "<ATTACKER_IP>"],
  [/\{\{\s*(?:LPORT|LOCAL_PORT)\s*\}\}/gi, "<LOCAL_PORT>"],
  [/\{\{\s*(?:RPORT|PORT|TARGET_PORT)\s*\}\}/gi, "<TARGET_PORT>"],
  [/\{\{\s*(?:DC_IP|DC)\s*\}\}/gi, "<DC_IP>"],
  [/\{\{\s*DOMAIN\s*\}\}/gi, "<DOMAIN>"],
  [/\{\{\s*(?:USER|USERNAME)\s*\}\}/gi, "<USERNAME>"],
  [/\{\{\s*(?:PASSWORD|PASS)\s*\}\}/gi, "<PASSWORD>"],
  [/\{\{\s*(?:NTLM_HASH|NTHASH|NT_HASH|HASH)\s*\}\}/gi, "<NTHASH>"],
  [/\{\{\s*WORDLIST\s*\}\}/gi, "<WORDLIST>"],
  [/\{\{\s*(?:URL|TARGET_URL)\s*\}\}/gi, "<URL>"],
  [/\{\{\s*(?:SHARE|SHARE_NAME)\s*\}\}/gi, "<SHARE_NAME>"],
  [/\{\{\s*(?:SUBNET|CIDR)\s*\}\}/gi, "<SUBNET>"],
  [/\{\{\s*(?:MACHINE|BOX|TARGET_NAME|TITLE)\s*\}\}/gi, "<TARGET_NAME>"],

  // 3. Shell-style uppercase variables ($TARGET, ${TARGET}, $USER, $DOMAIN, etc.)
  // Negative lookahead avoids matching prefixes like $TARGET_DB or $DOMAIN_SID
  [/\$\{?(?:TARGET|TARGET_IP|RHOST|VICTIM|VICTIM_IP|IP)\b\}?(?![A-Z0-9_])/g, "<TARGET_IP>"],
  [/\$\{?(?:LHOST|ATTACKER|ATTACKER_IP|KALI_IP|VPN_IP|TUN0_IP)\b\}?(?![A-Z0-9_])/g, "<ATTACKER_IP>"],
  [/\$\{?(?:LPORT|LOCAL_PORT)\b\}?(?![A-Z0-9_])/g, "<LOCAL_PORT>"],
  [/\$\{?(?:RPORT|PORT|TARGET_PORT)\b\}?(?![A-Z0-9_])/g, "<TARGET_PORT>"],
  [/\$\{?(?:DC_IP|DC)\b\}?(?![A-Z0-9_])/g, "<DC_IP>"],
  [/\$\{?(?:DOMAIN)\b\}?(?![A-Z0-9_])/g, "<DOMAIN>"],
  [/\$\{?(?:USER|USERNAME)\b\}?(?![A-Z0-9_])/g, "<USERNAME>"],
  [/\$\{?(?:PASSWORD|PASS)\b\}?(?![A-Z0-9_])/g, "<PASSWORD>"],
  [/\$\{?(?:NTLM_HASH|NTHASH|NT_HASH|HASH)\b\}?(?![A-Z0-9_])/g, "<NTHASH>"],
  [/\$\{?(?:KRBTGT_HASH)\b\}?(?![A-Z0-9_])/g, "<KRBTGT_HASH>"],
  [/\$\{?(?:DOMAIN_SID)\b\}?(?![A-Z0-9_])/g, "<DOMAIN_SID>"],
  [/\$\{?(?:WORDLIST)\b\}?(?![A-Z0-9_])/g, "<WORDLIST>"],
  [/\$\{?(?:URL|TARGET_URL)\b\}?(?![A-Z0-9_])/g, "<URL>"],
  [/\$\{?(?:SHARE|SHARE_NAME)\b\}?(?![A-Z0-9_])/g, "<SHARE_NAME>"],
  [/\$\{?(?:SUBNET|CIDR)\b\}?(?![A-Z0-9_])/g, "<SUBNET>"],

  // 3. HTB / lab target & attacker IPs (non-CIDR)
  [/\b10\.129\.\d{1,3}\.\d{1,3}\b(?!\/)/g, "<TARGET_IP>"],
  [/\b10\.10\.(?:10|11)\.\d{1,3}\b(?!\/)/g, "<TARGET_IP>"],
  [/\b10\.10\.(?:14|15|16)\.\d{1,3}\b(?!\/)/g, "<ATTACKER_IP>"],
  [/\b172\.16\.5\.5\b(?!\/)/g, "<DC_IP>"],

  // 4. Hardcoded HTB Academy / generic lab domains (preserve subdomains like blog.<DOMAIN>)
  [/\b(?:inlanefreight\.local|inlanefreight\.htb|target\.htb|corp\.local|target\.local|inlane\.local|domain\.local)\b/gi, "<DOMAIN>"],

  // 5. Explicit angle-bracket placeholders (case-insensitive)
  [/<(?:target|target_ip|victim_ip|rhost|remote_ip|box_ip|ip)>/gi, "<TARGET_IP>"],
  [/<(?:attacker_ip|kali_ip|lhost|my_ip|local_ip|vpn_ip|tun0_ip)>/gi, "<ATTACKER_IP>"],
  [/<(?:domain|target_domain|fqdn|dc_domain)>/gi, "<DOMAIN>"],
  [/<(?:dc_ip|domain_controller_ip|dc)>/gi, "<DC_IP>"],
  [/<(?:port|target_port|rport)>/gi, "<TARGET_PORT>"],
  [/<(?:lport|local_port|listen_port)>/gi, "<LOCAL_PORT>"],
  [/<(?:user|username)>/gi, "<USERNAME>"],
  [/<(?:pass|password)>/gi, "<PASSWORD>"],
  [/<(?:share|share_name)>/gi, "<SHARE_NAME>"],
  [/<(?:wordlist|wl)>/gi, "<WORDLIST>"],
  [/<(?:url|target_url)>/gi, "<URL>"],
  [/<(?:hash|ntlm_hash|nthash)>/gi, "<NTHASH>"],
  [/<(?:subnet|cidr|target_subnet)>/gi, "<SUBNET>"],
  [/<(?:host|hostname)>/gi, "<HOSTNAME>"],
  [/<(?:machine|box|target_name|title)>/gi, "<TARGET_NAME>"],

  // 6. Collapse any remaining non-.0 lab CIDRs like 10.10.10.1/24 or <TARGET_IP>/24 -> <SUBNET>
  [/\b(?:10\.(?:129|10)\.\d{1,3}\.\d{1,3}|172\.16\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})\/(?:8|16|23|24|25|26|27|28|29|30)\b/g, "<SUBNET>"],
  [/<TARGET_IP>\/(?:8|16|23|24|25|26|27|28|29|30)\b/g, "<SUBNET>"]
];

// Explicit allowlists for hardcoded HTB/OSCP demo credentials.
// Intentionally excludes root, ubuntu, anonymous, guest, sa, wordlists, URLs, payloads & ports.
const DEMO_USERS = [
  "Administrator", "administrator", "user", "username", "Username", "testuser",
  "bjayde", "forend", "bwilliamson", "mendres", "bob", "Bob", "fiona",
  "backup_admin", "Cry0l1t3", "cry0l1t3", "wwhite", "julio", "ceil", "mike", "prtgadm1"
];
const DEMO_PASSES = [
  "Password123!", "password123", "password", "P@55w0rd!", "P455w0rD!",
  "Texas123!@#", "Company01!", "Klmcargo2", "Inlanefreight2025!", "March2022!",
  "BackupSecure2023!", "package5shores_topher1", "Pwn3d_by_PRTG!"
];

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const DEMO_USER_ALT = DEMO_USERS.map(escRe).join("|");
const DEMO_PASS_ALT = DEMO_PASSES.map(escRe).join("|");

const CRED_RULES = [
  // user:'pass'@<TARGET_IP|DC_IP|DOMAIN> or user:pass@<TARGET_IP|DC_IP|DOMAIN>
  [
    new RegExp(`(^|[\\s/])(${DEMO_USER_ALT}):(['"]?)(?:${DEMO_PASS_ALT})\\3@(<(?:TARGET_IP|DC_IP|DOMAIN)>)`, "g"),
    (_, prefix, _u, q, host) => `${prefix}<USERNAME>:${q}<PASSWORD>${q}@${host}`
  ],
  // Keep `sa` literal for MSSQL, only tokenize its demo password
  [
    new RegExp(`(^|[\\s/])(sa):(['"]?)(?:${DEMO_PASS_ALT})\\3@(<(?:TARGET_IP|DC_IP|DOMAIN)>)`, "g"),
    (_, prefix, sa, q, host) => `${prefix}${sa}:${q}<PASSWORD>${q}@${host}`
  ],
  // user@<TARGET_IP|DC_IP|DOMAIN> (no password)
  [
    new RegExp(`(^|[\\s/'"])(${DEMO_USER_ALT})@(<(?:TARGET_IP|DC_IP|DOMAIN)>)`, "g"),
    (_, prefix, _u, host) => `${prefix}<USERNAME>@${host}`
  ],
  // -u <demo_user> / --user <demo_user> / /user:<demo_user>
  [
    new RegExp(`(\\s(?:-u|--user)\\s+|/user:)(['"]?)(?:${DEMO_USER_ALT})\\2(?=[\\s'";|&)]|$)`, "g"),
    (_, prefix, q) => `${prefix}${q}<USERNAME>${q}`
  ],
  // -p <demo_pass> / --pass <demo_pass> / --password <demo_pass> / /password:<demo_pass>
  [
    new RegExp(`(\\s(?:-p|--pass|--password)\\s+|/password:)(['"]?)(?:${DEMO_PASS_ALT})\\2(?=[\\s'";|&)]|$)`, "g"),
    (_, prefix, q) => `${prefix}${q}<PASSWORD>${q}`
  ]
];

function tokenizeCommand(code) {
  let out = code;
  let replacements = 0;
  for (const [re, token] of PLACEHOLDER_RULES) {
    out = out.replace(re, (match) => {
      if (match === token) return match;
      replacements += 1;
      return token;
    });
  }
  for (const [re, replacer] of CRED_RULES) {
    out = out.replace(re, (...args) => {
      const next = replacer(...args);
      if (next !== args[0]) replacements += 1;
      return next;
    });
  }
  return { code: out, replacements };
}

/**
 * Lighter tokenization for prose/callouts: converts $TARGET / $LHOST / $DOMAIN / etc.
 * without touching lab narrative IPs unless explicitly a variable placeholder.
 */
const PROSE_RULES = [
  [/\$\{?(?:TARGET|TARGET_IP|RHOST|VICTIM|VICTIM_IP)\b\}?(?![A-Z0-9_])/g, "<TARGET_IP>"],
  [/\$\{?(?:LHOST|ATTACKER|ATTACKER_IP|KALI_IP)\b\}?(?![A-Z0-9_])/g, "<ATTACKER_IP>"],
  [/\$\{?(?:LPORT|LOCAL_PORT)\b\}?(?![A-Z0-9_])/g, "<LOCAL_PORT>"],
  [/\$\{?(?:RPORT|PORT|TARGET_PORT)\b\}?(?![A-Z0-9_])/g, "<TARGET_PORT>"],
  [/\$\{?(?:DC_IP)\b\}?(?![A-Z0-9_])/g, "<DC_IP>"],
  [/\$\{?(?:DOMAIN)\b\}?(?![A-Z0-9_])/g, "<DOMAIN>"],
  [/\$\{?(?:USER|USERNAME)\b\}?(?![A-Z0-9_])/g, "<USERNAME>"],
  [/\$\{?(?:PASSWORD|PASS)\b\}?(?![A-Z0-9_])/g, "<PASSWORD>"],
  [/\$\{?(?:NTLM_HASH|NTHASH|NT_HASH)\b\}?(?![A-Z0-9_])/g, "<NTHASH>"],
  [/\$\{?(?:WORDLIST)\b\}?(?![A-Z0-9_])/g, "<WORDLIST>"]
];

function tokenizeProse(text) {
  let out = String(text || "");
  for (const [re, token] of PROSE_RULES) {
    out = out.replace(re, token);
  }
  return out;
}

function collectTokens(text, set) {
  for (const m of String(text || "").matchAll(TOKEN_RE)) {
    set.add(m[1]);
  }
}

/**
 * Parse a Markdown file into structured blocks suitable for the Vault UI.
 */
function parseMarkdown(raw, fallbackTitle) {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  let title = fallbackTitle;
  const tags = [];
  const callout = [];
  const blocks = [];
  const tokenSet = new Set();
  let codeBlockCount = 0;
  let tokenReplacements = 0;

  let i = 0;
  // Extract first H1 title
  while (i < lines.length && lines[i].trim() === "") i++;
  if (i < lines.length && /^#\s+/.test(lines[i])) {
    title = lines[i].replace(/^#\s+/, "").trim();
    i++;
  }

  // Extract optional tags line (#tag1 #tag2) right after title
  while (i < lines.length && lines[i].trim() === "") i++;
  if (i < lines.length && /^(#[a-zA-Z0-9_-]+(?:\s+|$)){2,}/.test(lines[i].trim())) {
    const found = lines[i].trim().match(/#[a-zA-Z0-9_-]+/g) || [];
    for (const t of found) tags.push(t.slice(1).toLowerCase());
    i++;
  }

  let paragraphBuf = [];
  let listBuf = [];

  const flushParagraph = () => {
    if (!paragraphBuf.length) return;
    const text = tokenizeProse(paragraphBuf.join(" ").trim());
    if (text) blocks.push({ type: "p", text });
    paragraphBuf = [];
  };

  const flushList = () => {
    if (!listBuf.length) return;
    blocks.push({ type: "list", items: listBuf });
    listBuf = [];
  };

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Fenced code block
    const fenceMatch = /^```([^\s`]*)/.exec(trimmed);
    if (fenceMatch) {
      flushParagraph();
      flushList();
      const lang = (fenceMatch[1] || "text").toLowerCase();
      const codeLines = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing fence
      const rawCode = codeLines.join("\n").replace(/\n+$/, "");
      if (rawCode.trim()) {
        const isDiagram = lang === "text" || lang === "ascii" || lang === "mermaid";
        if (isDiagram) {
          blocks.push({ type: "diagram", lang, code: rawCode });
        } else {
          const tok = tokenizeCommand(rawCode);
          codeBlockCount += 1;
          tokenReplacements += tok.replacements;
          collectTokens(tok.code, tokenSet);
          blocks.push({ type: "code", lang, code: tok.code });
        }
      }
      continue;
    }

    // Horizontal rule
    if (/^(?:---|\*\*\*|___)$/.test(trimmed)) {
      flushParagraph();
      flushList();
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    // Headings
    const headingMatch = /^(#{1,4})\s+(.*)$/.exec(trimmed);
    if (headingMatch) {
      flushParagraph();
      flushList();
      const level = headingMatch[1].length;
      const headingText = headingMatch[2].trim();
      blocks.push({
        type: "heading",
        level,
        id: slugify(stripEmoji(headingText)),
        text: headingText
      });
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      flushParagraph();
      flushList();
      const quoteLines = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      if (!blocks.length && quoteLines.length <= 5 && quoteLines.some(l => /\*\*(?:🎯\s*)?(?:Why|Where|When)/i.test(l))) {
        callout.push(...quoteLines.map(tokenizeProse));
      } else {
        blocks.push({ type: "quote", lines: quoteLines.map(tokenizeProse) });
      }
      continue;
    }

    // Markdown table
    if (
      trimmed.startsWith("|") &&
      i + 1 < lines.length &&
      /^\|?\s*:?-{2,}:?\s*\|/.test(lines[i + 1].trim())
    ) {
      flushParagraph();
      flushList();
      const parseRow = (rowLine) =>
        rowLine
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map(cell => tokenizeProse(cell.trim()));

      const headers = parseRow(lines[i]);
      i += 2; // skip header + separator
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(parseRow(lines[i]));
        i++;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    // Bullet / checklist item
    const listMatch = /^[-*+]\s+(.*)$/.exec(trimmed);
    if (listMatch) {
      flushParagraph();
      let item = listMatch[1];
      let checked = null;
      const checkMatch = /^\[( |x|X)\]\s+(.*)$/.exec(item);
      if (checkMatch) {
        checked = checkMatch[1].toLowerCase() === "x";
        item = checkMatch[2];
      }
      listBuf.push(checked === null ? { text: tokenizeProse(item) } : { text: tokenizeProse(item), checked });
      i++;
      continue;
    }

    // Numbered list item
    const numMatch = /^\d+\.\s+(.*)$/.exec(trimmed);
    if (numMatch) {
      flushParagraph();
      listBuf.push({ text: tokenizeProse(numMatch[1]), ordered: true });
      i++;
      continue;
    }

    // Blank line
    if (trimmed === "") {
      flushParagraph();
      flushList();
      i++;
      continue;
    }

    // Plain paragraph text
    flushList();
    paragraphBuf.push(trimmed);
    i++;
  }

  flushParagraph();
  flushList();

  // Deduplicate heading IDs inside one note
  const seenIds = new Map();
  for (const b of blocks) {
    if (b.type === "heading") {
      const count = seenIds.get(b.id) || 0;
      seenIds.set(b.id, count + 1);
      if (count > 0) b.id = `${b.id}-${count + 1}`;
    }
  }

  // Collect tokens from callout, prose, lists, and tables as well as code blocks
  for (const line of callout) collectTokens(line, tokenSet);
  for (const b of blocks) {
    if (b.type === "p") collectTokens(b.text, tokenSet);
    else if (b.type === "quote") b.lines.forEach(l => collectTokens(l, tokenSet));
    else if (b.type === "list") b.items.forEach(it => collectTokens(it.text, tokenSet));
    else if (b.type === "table") {
      b.headers.forEach(h => collectTokens(h, tokenSet));
      b.rows.forEach(r => r.forEach(c => collectTokens(c, tokenSet)));
    }
  }

  return {
    title,
    tags,
    callout,
    blocks,
    tokens: [...tokenSet].sort(),
    codeBlockCount,
    tokenReplacements
  };
}

/**
 * Walk a directory recursively for .md files, returning paths relative to base.
 */
function walkMarkdown(dir, base = dir, acc = []) {
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walkMarkdown(full, base, acc);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
      acc.push(path.relative(base, full));
    }
  }
  return acc;
}

/**
 * Build merged variable registry (base oscp-cheat-sheet vars + Vault defaults + discovered tokens).
 */
function buildVariables(tokenUsage) {
  const basePath = path.join(ROOT, "data", "variables.json");
  let baseVars = [];
  if (fs.existsSync(basePath)) {
    try {
      baseVars = JSON.parse(fs.readFileSync(basePath, "utf8")).variables || [];
    } catch {
      baseVars = [];
    }
  }

  const byToken = new Map();
  for (const v of baseVars) {
    byToken.set(v.token, {
      token: v.token,
      label: v.label,
      group: v.group || "other",
      example: v.example || "",
      sensitive: Boolean(v.sensitive),
      kind: v.kind || "",
      aliases: Array.isArray(v.aliases) ? v.aliases : [],
      occurrences: tokenUsage.get(v.token) || 0
    });
  }

  // Ensure Vault-specific core & title tokens exist with helpful defaults
  const vaultExtras = [
    { token: "TARGET_IP", label: "Target IP", group: "network", example: "10.129.2.48", kind: "ip", aliases: ["RHOST", "TARGET", "VICTIM_IP"] },
    { token: "ATTACKER_IP", label: "Attacker IP", group: "network", example: "10.10.14.5", kind: "ip", aliases: ["LHOST", "KALI_IP", "ATTACK_IP"] },
    { token: "DOMAIN", label: "Domain", group: "network", example: "corp.local", kind: "domain", aliases: ["FQDN"] },
    { token: "TARGET_PORT", label: "Target Port", group: "network", example: "80", kind: "port", aliases: ["PORT", "RPORT"] },
    { token: "LOCAL_PORT", label: "Local Port", group: "network", example: "4444", kind: "port", aliases: ["LPORT"] },
    { token: "TARGET_NAME", label: "Target / Box Title", group: "other", example: "nibbles", kind: "", aliases: ["BOX", "MACHINE", "TITLE"] },
    { token: "DC_IP", label: "DC IP", group: "network", example: "10.129.2.10", kind: "ip", aliases: [] },
    { token: "SUBNET", label: "Subnet / CIDR", group: "network", example: "172.16.1.0/24", kind: "cidr", aliases: ["CIDR"] },
    { token: "URL", label: "Target URL", group: "web", example: "http://10.129.2.48", kind: "", aliases: ["TARGET_URL"] },
    { token: "USERNAME", label: "Username", group: "credentials", example: "administrator", kind: "", aliases: ["USER"] },
    { token: "PASSWORD", label: "Password", group: "credentials", example: "Password123!", sensitive: true, kind: "", aliases: ["PASS"] },
    { token: "NTHASH", label: "NT Hash", group: "credentials", example: "aad3b435b51404eeaad3b435b51404ee", sensitive: true, kind: "", aliases: ["HASH"] },
    { token: "SHARE_NAME", label: "SMB Share", group: "network", example: "public", kind: "", aliases: ["SHARE"] },
    { token: "WORDLIST", label: "Wordlist Path", group: "paths", example: "/usr/share/wordlists/rockyou.txt", kind: "path", aliases: [] }
  ];

  for (const extra of vaultExtras) {
    if (byToken.has(extra.token)) {
      const existing = byToken.get(extra.token);
      const mergedAliases = [...new Set([...existing.aliases, ...(extra.aliases || [])])];
      byToken.set(extra.token, {
        ...existing,
        aliases: mergedAliases,
        label: extra.token === "TARGET_NAME" ? extra.label : existing.label,
        example: existing.example || extra.example,
        kind: existing.kind || extra.kind,
        sensitive: existing.sensitive || Boolean(extra.sensitive)
      });
    } else {
      byToken.set(extra.token, {
        ...extra,
        sensitive: Boolean(extra.sensitive),
        occurrences: tokenUsage.get(extra.token) || 0
      });
    }
  }

  // Register any additional tokens discovered in vault notes
  for (const [token, count] of tokenUsage.entries()) {
    if (byToken.has(token)) continue;
    byToken.set(token, {
      token,
      label: token.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, c => c.toUpperCase()),
      group: "other",
      example: "",
      sensitive: /(PASS|HASH|KEY|SECRET|TOKEN|COOKIE)/.test(token),
      kind: /_IP$/.test(token) ? "ip" : /_PORT$/.test(token) ? "port" : token.includes("DOMAIN") ? "domain" : "",
      aliases: [],
      occurrences: count
    });
  }

  return [...byToken.values()].sort((a, b) => a.token.localeCompare(b.token));
}

function main() {
  if (!fs.existsSync(SOURCE_DIR)) {
    console.error(`import-vault: source directory not found: ${SOURCE_DIR}`);
    process.exit(1);
  }

  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(PAGES_DIR, { recursive: true });

  const topDirs = fs
    .readdirSync(SOURCE_DIR, { withFileTypes: true })
    .filter(e => e.isDirectory() && !SKIP_DIRS.has(e.name))
    .map(e => e.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const groups = [];
  const pages = [];
  const usedSlugs = new Set();
  const tokenUsage = new Map();
  let totalCodeBlocks = 0;
  let totalReplacements = 0;

  topDirs.forEach((folder, idx) => {
    const folderPath = path.join(SOURCE_DIR, folder);
    const mdFiles = walkMarkdown(folderPath, folderPath);
    if (!mdFiles.length) return; // skip empty folders like 18_SQLMap_Essentials

    const groupMeta = formatGroupMeta(folder, idx);
    let groupPages = 0;
    let groupCommands = 0;

    for (const relFile of mdFiles) {
      const fullPath = path.join(folderPath, relFile);
      const raw = fs.readFileSync(fullPath, "utf8");
      const baseName = path.basename(relFile, ".md");
      const subFolder = path.dirname(relFile) === "." ? "" : path.dirname(relFile).replace(/\\/g, "/");

      const parsed = parseMarkdown(raw, baseName);
      let slug = slugify(`${folder}-${subFolder ? subFolder + "-" : ""}${baseName}`);
      let suffix = 2;
      while (usedSlugs.has(slug)) {
        slug = `${slugify(folder + "-" + baseName)}-${suffix++}`;
      }
      usedSlugs.add(slug);

      for (const tok of parsed.tokens) {
        tokenUsage.set(tok, (tokenUsage.get(tok) || 0) + 1);
      }

      totalCodeBlocks += parsed.codeBlockCount;
      totalReplacements += parsed.tokenReplacements;
      groupCommands += parsed.codeBlockCount;
      groupPages += 1;

      const headings = parsed.blocks
        .filter(b => b.type === "heading" && b.level === 2)
        .map(b => ({ id: b.id, text: b.text }));

      // Short preview snippet for fast client-side search without loading all 450 files
      const searchText = [
        parsed.title,
        folder.replace(/_/g, " "),
        subFolder.replace(/_/g, " "),
        ...parsed.tags,
        ...headings.map(h => h.text),
        ...parsed.blocks
          .filter(b => b.type === "code")
          .slice(0, 8)
          .map(b => b.code.slice(0, 140))
      ]
        .join(" ")
        .replace(/\s+/g, " ")
        .toLowerCase();

      const pageMeta = {
        slug,
        group: groupMeta.id,
        subFolder,
        file: relFile.replace(/\\/g, "/"),
        title: parsed.title,
        tags: parsed.tags,
        tokens: parsed.tokens,
        codeBlockCount: parsed.codeBlockCount,
        headings: headings.slice(0, 20),
        searchText: searchText.slice(0, 900)
      };

      pages.push(pageMeta);

      fs.writeFileSync(
        path.join(PAGES_DIR, `${slug}.json`),
        JSON.stringify({
          slug,
          group: groupMeta.id,
          groupLabel: groupMeta.label,
          subFolder,
          title: parsed.title,
          tags: parsed.tags,
          callout: parsed.callout,
          tokens: parsed.tokens,
          codeBlockCount: parsed.codeBlockCount,
          blocks: parsed.blocks
        })
      );
    }

    groups.push({
      ...groupMeta,
      pageCount: groupPages,
      commandCount: groupCommands
    });
  });

  groups.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
  const variables = buildVariables(tokenUsage);

  const index = {
    generatedAt: new Date().toISOString(),
    groupCount: groups.length,
    pageCount: pages.length,
    commandBlockCount: totalCodeBlocks,
    tokenReplacements: totalReplacements,
    groups,
    pages
  };

  fs.writeFileSync(path.join(OUT_DIR, "index.json"), JSON.stringify(index));
  fs.writeFileSync(path.join(OUT_DIR, "variables.json"), JSON.stringify({ variables }, null, 1));

  console.log(
    `import-vault: ${groups.length} groups · ${pages.length} notes · ${totalCodeBlocks} command blocks · ${totalReplacements} auto-tokenized placeholders · ${variables.length} variables`
  );
  console.log(`import-vault: output -> ${path.relative(ROOT, OUT_DIR)}`);
}

main();
