import test from "node:test";
import assert from "node:assert/strict";
import {
  normaliseMachine, normaliseMachines, toggleStepDone, makeMachineId, MACHINE_LIMITS
} from "../assets/machines.js";

test("normaliseMachine rejects an unnamed machine and bounds every field", () => {
  assert.equal(normaliseMachine({ host: "10.10.10.10" }), null);
  const m = normaliseMachine({
    name: "N".repeat(200), host: "h".repeat(300),
    role: "R".repeat(200), notes: "x".repeat(9000)
  }, [], "m-fixed");
  assert.equal(m.id, "m-fixed");
  assert.equal(m.name.length, MACHINE_LIMITS.name);
  assert.equal(m.role.length, MACHINE_LIMITS.role);
  assert.equal(m.notes.length, MACHINE_LIMITS.notes);
  assert.equal(m.host.length, MACHINE_LIMITS.host);
  assert.deepEqual(m.done, []);
  assert.ok(m.createdAt);
});

test("normaliseMachine accepts an IPv4 or hostname and rejects URL-shaped hosts", () => {
  assert.equal(normaliseMachine({ name: "DC01", host: "10.10.10.10" }, [], "m-1").host, "10.10.10.10");
  assert.equal(normaliseMachine({ name: "DC01", host: "dc01.corp.local" }, [], "m-2").host, "dc01.corp.local");
  assert.equal(normaliseMachine({ name: "DC01", host: "http://user:pass@10.10.10.10" }, [], "m-3").host, "");
});

test("normaliseMachine redacts in-memory secrets and assignment shapes", () => {
  const m = normaliseMachine({
    name: "Box", role: "Linux", notes: "password=Summer2026! token=abc123"
  }, ["Summer2026!"], "m-4");
  assert.doesNotMatch(m.notes, /Summer2026/);
  assert.doesNotMatch(m.notes, /abc123/);
  assert.match(m.notes, /password=\[redacted\]/);
});

test("normaliseMachines drops stale IDs, caps done steps and falls back to the first machine", () => {
  const validStepIds = ["smb-01", "smb-02"];
  const out = normaliseMachines({
    machines: [
      { id: "m-a", name: "DC01", host: "10.10.10.10", done: ["smb-01", "gone-99", "smb-01"] },
      { id: "m-b", name: "WS01", done: [] }
    ],
    active: "gone-machine"
  }, { validStepIds });

  assert.equal(out.machines.length, 2);
  assert.deepEqual(out.machines[0].done, ["smb-01"]);
  assert.equal(out.active, "m-a");
});

test("normaliseMachines honours a valid active ID and caps the workspace", () => {
  const many = Array.from({ length: 40 }, (_, i) => ({ id: `m-${i}`, name: `Box ${i}` }));
  const out = normaliseMachines({ machines: many, active: "m-7" });
  assert.equal(out.machines.length, MACHINE_LIMITS.machines);
  assert.equal(out.active, "m-7");
  assert.equal(new Set(out.machines.map(m => m.id)).size, MACHINE_LIMITS.machines);
});

test("normaliseMachines ignores malformed roots", () => {
  for (const raw of [null, [], "oops", 7]) {
    assert.deepEqual(normaliseMachines(raw), { machines: [], active: null });
  }
});

test("toggleStepDone is immutable and toggles only the matching step", () => {
  const machine = { id: "m-1", name: "Box", done: ["smb-01"] };
  const added = toggleStepDone(machine, "smb-02");
  assert.deepEqual(added.done, ["smb-01", "smb-02"]);
  assert.deepEqual(machine.done, ["smb-01"], "original is untouched");
  const removed = toggleStepDone(added, "smb-01");
  assert.deepEqual(removed.done, ["smb-02"]);
  assert.equal(toggleStepDone(null, "smb-01"), null);
  assert.equal(toggleStepDone(machine, ""), machine);
});

test("makeMachineId is a stable, URL-safe ID", () => {
  assert.match(makeMachineId(12345, 0.5), /^m-[a-z0-9]+-[a-z0-9]+$/);
  assert.match(normaliseMachine({ name: "Box" }, [], "not-valid!").id, /^m-/);
});
