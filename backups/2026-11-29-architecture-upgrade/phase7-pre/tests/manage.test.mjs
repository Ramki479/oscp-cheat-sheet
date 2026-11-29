import test from "node:test";
import assert from "node:assert/strict";
import {
  sanitizeSensitiveText, normaliseCustomCommand, normaliseManage, pushLimited
} from "../assets/manage.js";

test("sanitizeSensitiveText removes in-memory secret values before storage", () => {
  const out = sanitizeSensitiveText("logged in with Summer2026! then whoami", ["Summer2026!"]);
  assert.equal(out, "logged in with [redacted] then whoami");
  assert.doesNotMatch(out, /Summer2026/);
});

test("sanitizeSensitiveText redacts common secret shapes", () => {
  const out = sanitizeSensitiveText([
    "password=Hunter2",
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdefghijklmnop",
    "nthash:aad3b435b51404eeaad3b435b51404ee",
    "COOKIE: sess=abcdef123456"
  ].join(" "));
  assert.doesNotMatch(out, /Hunter2/);
  assert.doesNotMatch(out, /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
  assert.doesNotMatch(out, /aad3b435b51404eeaad3b435b51404ee/);
  assert.doesNotMatch(out, /abcdef123456/);
  assert.match(out, /password=\[redacted\]/i);
});

test("sanitizeSensitiveText is bounded so a pasted blob cannot bloat storage", () => {
  assert.equal(sanitizeSensitiveText("x".repeat(9000)).length, 4000);
});

test("normaliseCustomCommand rejects empty input and bounds fields", () => {
  assert.equal(normaliseCustomCommand({ title: "", code: "whoami" }), null);
  assert.equal(normaliseCustomCommand({ title: "T", code: "   " }), null);
  const item = normaliseCustomCommand({
    title: "T".repeat(200), code: "echo " + "z".repeat(4000), lang: "powershell"
  }, [], "custom-fixed");
  assert.equal(item.id, "custom-fixed");
  assert.equal(item.title.length, 80);
  assert.equal(item.code.length, 2000);
  assert.equal(item.lang, "powershell");
  assert.ok(item.createdAt);
});

test("normaliseCustomCommand falls back to bash for unknown shells and redacts secrets", () => {
  const item = normaliseCustomCommand(
    { title: "Check", code: "login -p Summer2026!", lang: "python" },
    ["Summer2026!"], "custom-1"
  );
  assert.equal(item.lang, "bash");
  assert.doesNotMatch(item.code, /Summer2026/);
});

test("pushLimited deduplicates, moves an existing item to the front and caps", () => {
  assert.deepEqual(pushLimited(["a", "b"], "c", 3), ["c", "a", "b"]);
  assert.deepEqual(pushLimited(["a", "b"], "a", 3), ["a", "b"]);
  assert.deepEqual(pushLimited(["a", "b", "c"], "d", 2), ["d", "a"]);
});

test("normaliseManage drops stale IDs and sanitises persisted notes", () => {
  const out = normaliseManage({
    favorites: ["smb-01", "gone-99", "smb-01"],
    recent: ["gone-99", "win-01"],
    notes: { "smb-01": "use Summer2026!", "gone-99": "stale" },
    history: [{ ref: "smb-01", template: "token=Summer2026!", lang: "bash", at: "2026-11-29T00:00:00Z" }],
    custom: []
  }, { stepIds: ["smb-01", "win-01"], sensitiveValues: ["Summer2026!"] });

  assert.deepEqual(out.favorites, ["smb-01"]);
  assert.deepEqual(out.recent, ["win-01"]);
  assert.deepEqual(Object.keys(out.notes), ["smb-01"]);
  assert.doesNotMatch(out.notes["smb-01"], /Summer2026/);
  assert.equal(out.history.length, 1);
  assert.doesNotMatch(out.history[0].template, /Summer2026/);
});

test("normaliseManage ignores malformed roots and bounds custom commands and history", () => {
  assert.deepEqual(normaliseManage(null), { favorites: [], recent: [], custom: [], notes: {}, history: [] });
  assert.deepEqual(normaliseManage([]), { favorites: [], recent: [], custom: [], notes: {}, history: [] });

  const custom = Array.from({ length: 80 }, (_, i) => ({ title: `T${i}`, code: `echo ${i}`, id: `custom-${i}` }));
  const history = Array.from({ length: 60 }, (_, i) => ({ template: `echo ${i}` }));
  const out = normaliseManage({ custom, history }, { stepIds: [] });
  assert.equal(out.custom.length, 50);
  assert.equal(out.history.length, 25);
  for (const h of out.history) assert.ok(["bash", "powershell", "cmd", "text"].includes(h.lang));
});

test("normaliseManage honours custom IDs as valid references", () => {
  const out = normaliseManage({
    favorites: ["custom-a"],
    custom: [{ id: "custom-a", title: "Mine", code: "whoami", lang: "bash" }]
  }, { stepIds: [] });
  assert.deepEqual(out.favorites, ["custom-a"]);
  assert.equal(out.custom[0].id, "custom-a");
});
