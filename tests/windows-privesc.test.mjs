/**
 * Regression tests for the upgraded Windows privilege-escalation page.
 * These lock the in-place upgrade: legacy IDs, phase structure, sidecar UI,
 * next-action references and the KALI_IP alias.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, "data", p), "utf8"));
const { pages } = read("commands.json");
const { variables } = read("variables.json");

const page = pages.find(p => p.slug === "windows-privesc");
const steps = page.sections.flatMap(s => s.blocks.filter(b => b.type === "step"));
const stepById = (id) => steps.find(s => s.id === id);
const sectionById = (id) => page.sections.find(s => s.id === id);

test("windows-privesc is upgraded in place, not replaced", () => {
  assert.ok(page);
  assert.equal(page.title, "Windows Privilege Escalation");
  assert.equal(page.navTitle, "Windows PrivEsc");
  assert.equal(page.group, "privesc");
  assert.equal(pages.length, 25, "page count must stay 25");
});

test("the page keeps all 21 legacy step IDs with their original titles", () => {
  const legacy = {
    "windows-privesc-01": "Who am I, and what can I do?",
    "windows-privesc-02": "System and patch level",
    "windows-privesc-03": "Local users and administrators",
    "windows-privesc-04": "Enumerate services and their binaries",
    "windows-privesc-05": "Unquoted service path",
    "windows-privesc-06": "Replace a service binary",
    "windows-privesc-07": "Service permissions audit",
    "windows-privesc-08": "Enumerate tasks and their files",
    "windows-privesc-09": "AlwaysInstallElevated",
    "windows-privesc-10": "MSI payload",
    "windows-privesc-11": "Stored credentials and common files",
    "windows-privesc-12": "SAM and SYSTEM (backup privilege)",
    "windows-privesc-13": "Confirm the privilege",
    "windows-privesc-14": "Potato-family exploit",
    "windows-privesc-15": "Registry key permissions",
    "windows-privesc-16": "Local-only services",
    "windows-privesc-17": "winPEAS",
    "windows-privesc-18": "PrivescCheck",
    "windows-privesc-19": "Match build to advisory",
    "windows-privesc-20": "Check Windows Defender status",
    "windows-privesc-21": "Read the effective AppLocker policy"
  };
  for (const [id, title] of Object.entries(legacy)) {
    const step = stepById(id);
    assert.ok(step, `${id} is missing`);
    assert.equal(step.title, title, `${id} title changed`);
  }
});

test("new steps use stable windows-privesc-101+ IDs and remain unique", () => {
  const ids = steps.map(s => s.id);
  assert.equal(new Set(ids).size, ids.length, "duplicate step IDs");
  const added = ids.filter(id => Number(id.split("-").pop()) >= 101);
  assert.equal(added.length, steps.length - 21);
  for (const id of added) assert.match(id, /^windows-privesc-1\d\d$/);
});

test("the page has 11 phases and the required helper sections", () => {
  const phases = page.sections.filter(s => s.phase);
  assert.deepEqual(phases.map(s => s.phase), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.ok(sectionById("windows-privesc-start")?.ui);
  assert.ok(sectionById("windows-privesc-checklist")?.ui);
  const types = sectionById("windows-privesc-start").blocks.map(b => b.type);
  for (const type of ["quick-workflow", "decision-tree", "finding-helper"]) {
    assert.ok(types.includes(type), `missing ${type}`);
  }
  assert.ok(sectionById("windows-privesc-checklist").blocks.some(b => b.type === "checklist"));
});

test("every step carries the required explanation fields and a valid next action", () => {
  for (const step of steps) {
    for (const field of ["purpose", "prereqs", "lookFor", "decision", "next", "mistake", "evidence"]) {
      assert.ok(step.fields[field], `${step.id} missing ${field}`);
    }
    assert.ok(step.nextStep, `${step.id} missing nextStep`);
    assert.ok(
      steps.some(s => Number(s.n) === Number(step.nextStep)),
      `${step.id} points at missing step ${step.nextStep}`
    );
  }
});

test("sidecar UI references only steps that exist", () => {
  const ids = new Set(steps.map(s => s.id));
  const start = sectionById("windows-privesc-start");
  const workflow = start.blocks.find(b => b.type === "quick-workflow");
  assert.equal(workflow.cards.length, 11);
  for (const card of workflow.cards) assert.ok(ids.has(card.step), card.step);

  const helper = start.blocks.find(b => b.type === "finding-helper");
  assert.ok(helper.entries.length >= 20);
  for (const row of helper.entries) assert.ok(ids.has(row.step), row.step);

  const tree = start.blocks.find(b => b.type === "decision-tree");
  const refs = [];
  const walk = (key) => {
    const node = tree.nodes[key];
    assert.ok(node, `tree node ${key} missing`);
    if (node.step) refs.push(node.step);
    for (const option of node.options || []) {
      if (option.step) refs.push(option.step);
      if (option.next) walk(option.next);
    }
  };
  walk(tree.start);
  for (const ref of refs) assert.ok(ids.has(ref), ref);
});

test("old section anchors resolve to a phase or UI section", () => {
  const aliases = page.sections.flatMap(s => (s.aliases || []).map(a => ({ alias: a, section: s })));
  for (const expected of [
    "windows-privesc-identity-and-privileges",
    "windows-privesc-services",
    "windows-privesc-credentials-on-the-box",
    "windows-privesc-kernel-exploits",
    "windows-privesc-troubleshooting"
  ]) {
    assert.ok(aliases.some(a => a.alias === expected), `${expected} alias missing`);
  }
  assert.ok(aliases.every(a => a.section.id), "alias has no target section");
});

test("KALI_IP is an alias of ATTACKER_IP and is not a separate variable", () => {
  const attacker = variables.find(v => v.token === "ATTACKER_IP");
  assert.ok(attacker.aliases.includes("KALI_IP"));
  assert.equal(variables.some(v => v.token === "KALI_IP"), false);
});

test("the page keeps command and copy behaviour: no empty commands", () => {
  assert.ok(steps.every(s => s.commands.length > 0));
  assert.ok(steps.every(s => s.commands.every(c => c.code.trim().length > 0)));
  const step15 = stepById("windows-privesc-15");
  const code = step15.commands.map(c => c.code).join("\n");
  assert.match(code, /Get-Acl HKLM:\\SOFTWARE\\<VENDOR>/);
  assert.match(code, /HKLM:\\SYSTEM\\CurrentControlSet\\Services\\<SERVICE>/);
});
