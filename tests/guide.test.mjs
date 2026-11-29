import test from "node:test";
import assert from "node:assert/strict";
import {
  buildGuideSteps, guideProgress, firstGuideIndex,
  nextGuideIndex, prevGuideIndex, guidePromptLabels, GUIDE_FIELDS
} from "../assets/guide.js";

function step(id, fields = {}) {
  return {
    id, n: id.slice(-2), title: `Step ${id}`, commands: [{ lang: "bash", code: `echo ${id}` }],
    fields
  };
}

const page = { slug: "smb", title: "SMB — Complete Command Reference" };
const groups = [
  {
    page,
    section: { title: "Enumeration" },
    steps: [step("smb-01", { lookFor: "banner", decision: "open 445 → smb-02", next: "smb-02" })]
  },
  {
    page,
    section: { title: "Access" },
    steps: [
      step("smb-02", { success: "share listed", mistake: "no -r" }),
      step("smb-03", {})
    ]
  }
];

const sequence = buildGuideSteps(groups);

test("buildGuideSteps flattens groups in stable order and keeps source references", () => {
  assert.deepEqual(sequence.map(x => x.id), ["smb-01", "smb-02", "smb-03"]);
  assert.equal(sequence[0].page, page);
  assert.equal(sequence[1].section.title, "Access");
  assert.equal(sequence[0].step.commands[0].code, "echo smb-01", "guide reuses the original command");
});

test("guide prompts follow handbook order and omit empty fields", () => {
  assert.deepEqual(guidePromptLabels(sequence[0]), ["Look for", "Decision", "Next"]);
  assert.deepEqual(guidePromptLabels(sequence[1]), ["Success path", "Common mistake"]);
  assert.deepEqual(guidePromptLabels(sequence[2]), []);
  const order = GUIDE_FIELDS.map(([, label]) => label);
  assert.ok(order.indexOf("Look for") < order.indexOf("Decision"));
  assert.ok(order.indexOf("Decision") < order.indexOf("Next"));
});

test("guide prompts surface Initiator before Look for when present", () => {
  const pivot = buildGuideSteps([{
    page: { slug: "tunneling", title: "Tunneling" },
    section: { title: "SSH Tunneling" },
    steps: [step("tunneling-01", { initiator: "Kali connects to the pivot", lookFor: "local listener" })]
  }])[0];
  assert.deepEqual(guidePromptLabels(pivot), ["Initiator", "Look for"]);
});

test("guideProgress counts only IDs present in the sequence", () => {
  assert.deepEqual(guideProgress(sequence, ["smb-01", "gone-99"]), { total: 3, done: 1, remaining: 2 });
  assert.deepEqual(guideProgress([], ["smb-01"]), { total: 0, done: 0, remaining: 0 });
});

test("firstGuideIndex prefers an explicit ID, then the first undone step", () => {
  assert.equal(firstGuideIndex(sequence, [], "smb-02"), 1);
  assert.equal(firstGuideIndex(sequence, ["smb-01"]), 1);
  assert.equal(firstGuideIndex(sequence, ["smb-01", "smb-02", "smb-03"]), 0);
  assert.equal(firstGuideIndex([], []), -1);
});

test("nextGuideIndex skips done steps and wraps without getting stuck", () => {
  assert.equal(nextGuideIndex(sequence, 0, []), 1);
  assert.equal(nextGuideIndex(sequence, 0, ["smb-02"]), 2);
  assert.equal(nextGuideIndex(sequence, 2, ["smb-02", "smb-03"]), 0, "wraps to the only undone step");
  assert.equal(nextGuideIndex(sequence, 0, ["smb-01", "smb-02", "smb-03"]), 0, "all done keeps position");
  assert.equal(nextGuideIndex([], 0, []), -1);
});

test("prevGuideIndex walks backwards and wraps", () => {
  assert.equal(prevGuideIndex(sequence, 2, []), 1);
  assert.equal(prevGuideIndex(sequence, 1, ["smb-01"]), 2);
  assert.equal(prevGuideIndex(sequence, 0, ["smb-01"]), 2);
  assert.equal(prevGuideIndex(sequence, 0, ["smb-01", "smb-02", "smb-03"]), 0);
});

test("skip mode advances one position regardless of done state", () => {
  assert.equal(nextGuideIndex(sequence, 0, ["smb-02"], false), 1);
  assert.equal(prevGuideIndex(sequence, 0, ["smb-01"], false), 2);
});
