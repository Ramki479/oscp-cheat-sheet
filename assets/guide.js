/**
 * Pure guided-enumeration helpers. No DOM, no storage, no fetch.
 * A guide is an ordered view over existing steps; it never stores new commands.
 */

export const GUIDE_FIELDS = Object.freeze([
  ["initiator", "Initiator"],
  ["lookFor", "Look for"],
  ["decision", "Decision"],
  ["success", "Success path"],
  ["failure", "Failure path"],
  ["next", "Next"],
  ["mistake", "Common mistake"],
  ["evidence", "Evidence"]
]);

/** Flatten filtered service/page groups into a stable guided sequence. */
export function buildGuideSteps(groups = []) {
  const sequence = [];
  for (const group of groups) {
    for (const step of group.steps || []) {
      sequence.push({
        id: step.id,
        step,
        page: group.page,
        section: group.section,
        prompts: GUIDE_FIELDS
          .filter(([key]) => String(step.fields?.[key] || "").trim())
          .map(([key, label]) => ({ key, label, text: step.fields[key] }))
      });
    }
  }
  return sequence;
}

export function guideProgress(sequence, doneIds = []) {
  const done = new Set(doneIds);
  let count = 0;
  for (const item of sequence) if (done.has(item.id)) count++;
  return { total: sequence.length, done: count, remaining: sequence.length - count };
}

function hasText(value) {
  return String(value || "").trim().length > 0;
}

/** Index of the first step worth showing: explicit ID, then first undone, then 0. */
export function firstGuideIndex(sequence, doneIds = [], startId = "") {
  if (!sequence.length) return -1;
  const explicit = sequence.findIndex(item => item.id === startId);
  if (explicit >= 0) return explicit;
  const done = new Set(doneIds);
  const undone = sequence.findIndex(item => !done.has(item.id));
  return undone >= 0 ? undone : 0;
}

/** Advance, skipping completed steps and wrapping to the first remaining one. */
export function nextGuideIndex(sequence, current, doneIds = [], skipDone = true) {
  if (!sequence.length) return -1;
  const done = new Set(doneIds);
  const start = Math.max(0, Math.min(current, sequence.length - 1));
  if (!skipDone) return (start + 1) % sequence.length;
  for (let i = start + 1; i < sequence.length; i++) if (!done.has(sequence[i].id)) return i;
  for (let i = 0; i <= start; i++) if (!done.has(sequence[i].id)) return i;
  return start;
}

/** Step backwards with the same skip/wrap behaviour as nextGuideIndex. */
export function prevGuideIndex(sequence, current, doneIds = [], skipDone = true) {
  if (!sequence.length) return -1;
  const done = new Set(doneIds);
  const start = Math.max(0, Math.min(current, sequence.length - 1));
  if (!skipDone) return (start - 1 + sequence.length) % sequence.length;
  for (let i = start - 1; i >= 0; i--) if (!done.has(sequence[i].id)) return i;
  for (let i = sequence.length - 1; i >= start; i--) if (!done.has(sequence[i].id)) return i;
  return start;
}

/** Prompt labels actually present in a step, in handbook order. */
export function guidePromptLabels(item) {
  return (item?.prompts || []).filter(p => hasText(p.text)).map(p => p.label);
}
