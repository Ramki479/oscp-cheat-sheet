/**
 * Pure helpers for step evidence tracking. No DOM, no storage, no fetch.
 * Records are personal observations, never proof that a command was executed.
 */
import { sanitizeSensitiveText } from "./manage.js";

export const EVIDENCE_TYPES = Object.freeze([
  ["observation", "Observation"],
  ["result", "Result"],
  ["blocked", "Blocked"],
  ["reference", "Reference"]
]);

const MAX_RECORDS = 300;
const MAX_DETAIL = 1200;
const ID_RE = /^e-[A-Za-z0-9-]{1,40}$/;

// Shape checks in addition to manage.js. Evidence is free text, so it is the
// most likely place for a pasted hash, token or cookie to leak into storage.
const EXTRA_REDACTIONS = [
  [/\b(?:cookie|set-cookie|authorization|bearer|x-api-key|api[_-]?key)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
    (m) => `${m.slice(0, m.search(/[:=]/) + 1)}[redacted]`],
  [/\b[A-Za-z0-9+/]{32,}={0,2}\b/g, "[redacted]"],
  [/-----BEGIN [^-]+-----[\s\S]*?-----END [^-]+-----/g, "[redacted]"],
  [/\b[A-Za-z0-9._%+-]+:[^@\s/]+@[A-Za-z0-9.-]+\b/g, "[redacted]"]
];

export function makeEvidenceId(now = Date.now(), random = Math.random()) {
  return `e-${now.toString(36)}-${random.toString(36).slice(2, 7)}`;
}

function redactDetail(text, sensitiveValues) {
  let out = sanitizeSensitiveText(text, sensitiveValues).slice(0, MAX_DETAIL);
  for (const [re, replacement] of EXTRA_REDACTIONS) out = out.replace(re, replacement);
  return out.trim();
}

/** Build one bounded evidence record. Returns null without a step or detail. */
export function normaliseEvidence(input = {}, {
  sensitiveValues = [], validStepIds = [], validMachineIds = []
} = {}, id = makeEvidenceId()) {
  const stepId = typeof input.stepId === "string" && validStepIds.includes(input.stepId)
    ? input.stepId : "";
  if (!stepId) return null;
  const detail = redactDetail(input.detail, sensitiveValues);
  if (!detail) return null;
  const requestedType = typeof input.type === "string" ? input.type : "";
  const type = EVIDENCE_TYPES.some(([key]) => key === requestedType) ? requestedType : "observation";
  const requestedMachine = typeof input.machineId === "string" ? input.machineId : "";
  const machineId = validMachineIds.includes(requestedMachine) ? requestedMachine : "";
  const at = typeof input.at === "string" && !Number.isNaN(Date.parse(input.at))
    ? input.at.slice(0, 40) : new Date().toISOString();
  return {
    id: ID_RE.test(id) ? id : makeEvidenceId(),
    stepId, machineId, type, detail, at
  };
}

/** Rebuild persisted evidence with stale references and secret-looking text removed. */
export function normaliseEvidenceState(raw = {}, options = {}) {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const list = Array.isArray(raw)
    ? raw
    : (Array.isArray(source.records) ? source.records : []);
  const out = [];
  for (const entry of list) {
    const candidateId = typeof entry?.id === "string" && ID_RE.test(entry.id) && !out.some(x => x.id === entry.id)
      ? entry.id : makeEvidenceId();
    const record = normaliseEvidence(entry, options, candidateId);
    if (!record) continue;
    out.push(record);
    if (out.length >= MAX_RECORDS) break;
  }
  return out;
}

/** Immutable insert with deduplication and a cap. */
export function addEvidenceRecord(records, record, limit = MAX_RECORDS) {
  if (!record) return records;
  return [record, ...(Array.isArray(records) ? records : []).filter(r => r.id !== record.id)].slice(0, limit);
}

/** Records for the selected machine (or session records when no machine is active). */
export function evidenceForScope(records = [], { stepId = "", machineId = "" } = {}) {
  return (Array.isArray(records) ? records : []).filter(r =>
    r.machineId === machineId && (!stepId || r.stepId === stepId));
}

/** Count records per step for the selected scope. */
export function evidenceCounts(records = [], machineId = "") {
  const counts = {};
  for (const record of evidenceForScope(records, { machineId })) {
    counts[record.stepId] = (counts[record.stepId] || 0) + 1;
  }
  return counts;
}

export const EVIDENCE_LIMITS = Object.freeze({
  records: MAX_RECORDS, detail: MAX_DETAIL
});
