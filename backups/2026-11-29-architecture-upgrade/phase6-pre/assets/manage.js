/**
 * Pure helpers for local command management. No DOM, no storage, no fetch.
 * Everything here is about non-secret metadata: IDs, templates and sanitised notes.
 */

const SECRET_PATTERNS = [
  [/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[redacted]"],
  [/\b[A-Fa-f0-9]{32,}\b/g, "[redacted]"],
  [/\b(?:password|passwd|pwd|token|cookie|nthash|hash|secret)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
    (m) => `${m.slice(0, m.search(/[:=]/) + 1)}[redacted]`]
];

/** Redact known in-memory secret values and common secret shapes from free text. */
export function sanitizeSensitiveText(text, sensitiveValues = []) {
  let out = String(text ?? "").slice(0, 4000);
  for (const value of sensitiveValues) {
    const v = String(value ?? "");
    if (v.length >= 3) out = out.split(v).join("[redacted]");
  }
  for (const [re, replacement] of SECRET_PATTERNS) out = out.replace(re, replacement);
  return out;
}

export function makeCustomId(now = Date.now(), random = Math.random()) {
  return `custom-${now.toString(36)}-${random.toString(36).slice(2, 7)}`;
}

/** Build a bounded, sanitised custom command. Returns null for empty input. */
export function normaliseCustomCommand(input = {}, sensitiveValues = [], id = makeCustomId()) {
  const title = sanitizeSensitiveText(input.title, sensitiveValues).trim().slice(0, 80);
  const code = sanitizeSensitiveText(input.code, sensitiveValues).trim().slice(0, 2000);
  if (!title || !code) return null;
  const lang = ["bash", "powershell", "cmd", "text"].includes(input.lang) ? input.lang : "bash";
  return { id, title, code, lang, createdAt: new Date().toISOString() };
}

export function pushLimited(list, value, limit) {
  return [value, ...(Array.isArray(list) ? list : []).filter(v => v !== value)].slice(0, limit);
}

/** Rebuild persisted management state with stale IDs and secret-looking text removed. */
export function normaliseManage(raw = {}, { stepIds = [], sensitiveValues = [] } = {}) {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const custom = Array.isArray(source.custom)
    ? source.custom
      .map(c => normaliseCustomCommand(c, sensitiveValues, typeof c?.id === "string" ? c.id : makeCustomId()))
      .filter(Boolean)
      .slice(0, 50)
    : [];
  const valid = new Set([...stepIds, ...custom.map(c => c.id)]);

  const cleanIds = (value, limit) => Array.isArray(value)
    ? [...new Set(value.filter(id => typeof id === "string" && valid.has(id)))].slice(0, limit)
    : [];

  const notes = {};
  for (const [id, text] of Object.entries(source.notes && typeof source.notes === "object" ? source.notes : {})) {
    if (!valid.has(id)) continue;
    const safe = sanitizeSensitiveText(text, sensitiveValues).trim().slice(0, 2000);
    if (safe) notes[id] = safe;
  }

  const history = Array.isArray(source.history)
    ? source.history.map(h => ({
      ref: typeof h?.ref === "string" && valid.has(h.ref) ? h.ref : "",
      template: sanitizeSensitiveText(h?.template, sensitiveValues).trim().slice(0, 2000),
      lang: ["bash", "powershell", "cmd", "text"].includes(h?.lang) ? h.lang : "bash",
      at: typeof h?.at === "string" ? h.at.slice(0, 40) : ""
    })).filter(h => h.template).slice(0, 25)
    : [];

  return {
    favorites: cleanIds(source.favorites, 100),
    recent: cleanIds(source.recent, 10),
    custom,
    notes,
    history
  };
}
