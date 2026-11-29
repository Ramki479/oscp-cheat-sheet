/**
 * Pure helpers for the per-machine workspace. No DOM, no storage, no fetch.
 * Machines are non-secret metadata; free text is sanitised before it can be saved.
 */
import { sanitizeSensitiveText } from "./manage.js";

const MAX_MACHINES = 20;
const MAX_DONE = 400;
const HOST_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/;
const ID_RE = /^m-[A-Za-z0-9-]{1,40}$/;

export function makeMachineId(now = Date.now(), random = Math.random()) {
  return `m-${now.toString(36)}-${random.toString(36).slice(2, 7)}`;
}

function clean(text, sensitiveValues, limit) {
  return sanitizeSensitiveText(text, sensitiveValues).trim().replace(/\s+/g, " ").slice(0, limit);
}

/** Build a bounded machine. Returns null when there is no name to identify it. */
export function normaliseMachine(input = {}, sensitiveValues = [], id = makeMachineId()) {
  const name = clean(input.name, sensitiveValues, 60);
  if (!name) return null;
  const host = clean(input.host, sensitiveValues, 120);
  return {
    id: ID_RE.test(id) ? id : makeMachineId(),
    name,
    host: HOST_RE.test(host) ? host : "",
    role: clean(input.role, sensitiveValues, 60),
    notes: sanitizeSensitiveText(input.notes, sensitiveValues).trim().slice(0, 2000),
    done: [],
    createdAt: typeof input.createdAt === "string" ? input.createdAt.slice(0, 40) : new Date().toISOString()
  };
}

/** Rebuild persisted workspace state with stale IDs and secret-looking text removed. */
export function normaliseMachines(raw = {}, { sensitiveValues = [], validStepIds = [] } = {}) {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const validSteps = new Set(validStepIds);
  const seen = new Set();
  const machines = [];

  for (const entry of Array.isArray(source.machines) ? source.machines : []) {
    const candidateId = typeof entry?.id === "string" && ID_RE.test(entry.id) && !seen.has(entry.id)
      ? entry.id : makeMachineId();
    const machine = normaliseMachine(entry, sensitiveValues, candidateId);
    if (!machine || seen.has(machine.id)) continue;
    seen.add(machine.id);
    machine.done = Array.isArray(entry.done)
      ? [...new Set(entry.done.filter(id => typeof id === "string" && validSteps.has(id)))].slice(0, MAX_DONE)
      : [];
    machines.push(machine);
    if (machines.length >= MAX_MACHINES) break;
  }

  const active = typeof source.active === "string" && seen.has(source.active)
    ? source.active : (machines[0]?.id || null);
  return { machines, active };
}

/** Toggle a stable step ID in a machine's done set without mutating the input. */
export function toggleStepDone(machine, stepId) {
  if (!machine || typeof stepId !== "string" || !stepId) return machine;
  const done = machine.done.includes(stepId)
    ? machine.done.filter(id => id !== stepId)
    : [...machine.done, stepId].slice(-MAX_DONE);
  return { ...machine, done };
}

export const MACHINE_LIMITS = Object.freeze({
  machines: MAX_MACHINES, done: MAX_DONE, name: 60, host: 120, role: 60, notes: 2000
});
