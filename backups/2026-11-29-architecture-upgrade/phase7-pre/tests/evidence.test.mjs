import test from "node:test";
import assert from "node:assert/strict";
import {
  EVIDENCE_TYPES, EVIDENCE_LIMITS, makeEvidenceId, normaliseEvidence,
  normaliseEvidenceState, addEvidenceRecord, evidenceForScope, evidenceCounts
} from "../assets/evidence.js";

const options = {
  validStepIds: ["smb-01", "smb-02"],
  validMachineIds: ["m-dc01", ""],
  sensitiveValues: ["Summer2026!"]
};

test("normaliseEvidence requires a known step and non-empty detail", () => {
  assert.equal(normaliseEvidence({ stepId: "gone", detail: "seen" }, options), null);
  assert.equal(normaliseEvidence({ stepId: "smb-01", detail: "   " }, options), null);
  const record = normaliseEvidence({ stepId: "smb-01", detail: "banner observed" }, options, "e-fixed");
  assert.equal(record.id, "e-fixed");
  assert.equal(record.type, "observation");
  assert.equal(record.machineId, "");
  assert.ok(record.at);
});

test("normaliseEvidence bounds fields and rejects unknown types or machines", () => {
  const record = normaliseEvidence({
    stepId: "smb-02", machineId: "m-foreign", type: "sql-injection",
    detail: "word ".repeat(1000)
  }, options, "not-valid!");
  assert.notEqual(record.id, "not-valid!");
  assert.match(record.id, /^e-/);
  assert.equal(record.type, "observation");
  assert.equal(record.machineId, "");
  assert.ok(record.detail.length <= EVIDENCE_LIMITS.detail);
  assert.ok(record.detail.length > 1000);
});

test("normaliseEvidence redacts live values and secret shapes", () => {
  const detail = "password=Summer2026! token=abc123def456 hash=AABBCCDDEEFF00112233445566778899 Authorization: Bearer secretvalue cookie=sid=abc123";
  const record = normaliseEvidence({ stepId: "smb-01", detail }, options);
  assert.doesNotMatch(record.detail, /Summer2026/);
  assert.doesNotMatch(record.detail, /AABBCC/);
  assert.doesNotMatch(record.detail, /Bearer secretvalue/i);
  assert.match(record.detail, /password=\[redacted\]/);
  assert.match(record.detail, /authorization:\s*\[redacted\]/i);
});

test("normaliseEvidenceState drops stale references and caps records", () => {
  const many = Array.from({ length: 350 }, (_, i) => ({
    id: `e-${i}`, stepId: "smb-01", detail: `record ${i}`, machineId: "m-dc01"
  }));
  const out = normaliseEvidenceState({ records: [
    { stepId: "gone", detail: "stale" },
    { stepId: "smb-01", detail: "keep", machineId: "m-dc01" },
    ...many
  ] }, options);
  assert.equal(out.length, EVIDENCE_LIMITS.records);
  assert.equal(out[0].stepId, "smb-01");
  assert.equal(new Set(out.map(r => r.id)).size, out.length);
});

test("normaliseEvidenceState ignores malformed roots and duplicate IDs", () => {
  for (const raw of [null, [], "oops", 7]) {
    assert.deepEqual(normaliseEvidenceState(raw, options), []);
  }
  const out = normaliseEvidenceState([
    { id: "e-same", stepId: "smb-01", detail: "first" },
    { id: "e-same", stepId: "smb-02", detail: "second" }
  ], options);
  assert.equal(out.length, 2);
  assert.notEqual(out[0].id, out[1].id);
});

test("addEvidenceRecord is immutable, prepends and deduplicates", () => {
  const first = normaliseEvidence({ stepId: "smb-01", detail: "first" }, options);
  const second = normaliseEvidence({ stepId: "smb-02", detail: "second" }, options);
  const out = addEvidenceRecord([first], second);
  assert.deepEqual(out.map(r => r.stepId), ["smb-02", "smb-01"]);
  assert.deepEqual(addEvidenceRecord([first], null), [first]);
  assert.equal(first.stepId, "smb-01", "original list is untouched");
});

test("evidenceForScope and evidenceCounts separate machine and session records", () => {
  const a = normaliseEvidence({ stepId: "smb-01", machineId: "m-dc01", detail: "a" }, options);
  const b = normaliseEvidence({ stepId: "smb-02", machineId: "m-dc01", detail: "b" }, options);
  const session = normaliseEvidence({ stepId: "smb-01", detail: "session" }, options);
  const all = [a, b, session];
  assert.equal(evidenceForScope(all, { machineId: "m-dc01" }).length, 2);
  assert.equal(evidenceForScope(all, { machineId: "m-dc01", stepId: "smb-01" }).length, 1);
  assert.equal(evidenceForScope(all, { machineId: "" }).length, 1);
  assert.deepEqual(evidenceCounts(all, "m-dc01"), { "smb-01": 1, "smb-02": 1 });
});

test("makeEvidenceId returns a stable URL-safe ID", () => {
  assert.match(makeEvidenceId(12345, 0.5), /^e-[a-z0-9]+-[a-z0-9]+$/);
  assert.equal(EVIDENCE_TYPES[0][0], "observation");
});
