import test from "node:test";
import assert from "node:assert/strict";
import {
  applyVariables, buildAliasIndex, matchesQuery, filterBlocks, tokensFromBlocks,
  serviceGroups, isValidToken, findStep, countSteps,
  valueKind, validateValue, detectRisks, quoteForShell, renderCommand
} from "../assets/engine.js";

const variables = [
  { token: "TARGET_IP", aliases: [] },
  { token: "SHARE_NAME", aliases: ["SHARE"] },
  { token: "PASSWORD", aliases: [] }
];
const aliases = buildAliasIndex(variables);

test("replaces an exact token", () => {
  const r = applyVariables("nmap -sV <TARGET_IP>", { TARGET_IP: "10.10.10.10" }, aliases);
  assert.equal(r.text, "nmap -sV 10.10.10.10");
  assert.deepEqual(r.missing, []);
});

test("does not replace a prefix inside another token", () => {
  const r = applyVariables("<TARGET> <TARGET_IP>", { TARGET_IP: "10.0.0.1" }, aliases);
  assert.equal(r.text, "<TARGET> 10.0.0.1");
  assert.deepEqual(r.missing, ["TARGET"]);
});

test("tokensFromBlocks collects command, field, prose and table placeholders", () => {
  const tokens = tokensFromBlocks([
    { commands: [{ code: "ssh -L <LOCAL_PORT>:<INTERNAL_IP>:<TARGET_PORT>" }], fields: { initiator: "from <PIVOT_IP>" } },
    { text: "check <SOCKS_PORT>", items: ["use <USERNAME>"] },
    { headers: ["Need"], rows: [["socat <REMOTE_PORT>"]] }
  ]);
  assert.deepEqual([...tokens].sort(), [
    "INTERNAL_IP", "LOCAL_PORT", "PIVOT_IP", "REMOTE_PORT", "SOCKS_PORT", "TARGET_PORT", "USERNAME"
  ]);
});

test("fills an alias from its canonical value", () => {
  const r = applyVariables("mount //t/<SHARE>", { SHARE_NAME: "backups" }, aliases);
  assert.equal(r.text, "mount //t/backups");
  assert.deepEqual(r.missing, []);
});

test("keeps unresolved placeholders and reports them", () => {
  const r = applyVariables("smbclient -U <USERNAME> -p <PASSWORD>", {}, aliases);
  assert.equal(r.text, "smbclient -U <USERNAME> -p <PASSWORD>");
  assert.deepEqual(r.missing.sort(), ["PASSWORD", "USERNAME"]);
});

test("treats empty values as missing", () => {
  const r = applyVariables("<TARGET_IP>", { TARGET_IP: "" }, aliases);
  assert.equal(r.text, "<TARGET_IP>");
  assert.deepEqual(r.missing, ["TARGET_IP"]);
});

test("preserves special characters verbatim", () => {
  const value = "p@ss&w0rd \"quoted\" $HOME `id`";
  const r = applyVariables("echo <PASSWORD>", { PASSWORD: value }, aliases);
  assert.equal(r.text, `echo ${value}`);
});

test("replaces every occurrence", () => {
  const r = applyVariables("<TARGET_IP> <TARGET_IP> <TARGET_IP>", { TARGET_IP: "1.2.3.4" }, aliases);
  assert.equal(r.text, "1.2.3.4 1.2.3.4 1.2.3.4");
});

test("token validator rejects lowercase and empty names", () => {
  assert.equal(isValidToken("LHOST"), true);
  assert.equal(isValidToken("NEW_VAR_2"), true);
  assert.equal(isValidToken("lhost"), false);
  assert.equal(isValidToken(""), false);
  assert.equal(isValidToken("2VAR"), false);
});

const step = (over = {}) => ({
  type: "step", id: "smb-01", n: "01", title: "List shares", priority: "Core",
  status: "Syntax Checked", runOn: "kali", tags: ["smb"],
  commands: [{ lang: "bash", code: "smbclient -L <TARGET_IP>" }],
  fields: { lookFor: "share names", decision: "enumerate", next: "", mistake: "", evidence: "" },
  notes: "", tables: [], ...over
});

test("search is multi-word and case-insensitive", () => {
  assert.equal(matchesQuery(step(), "LIST shares", "SMB"), true);
  assert.equal(matchesQuery(step(), "shares ftp", "SMB"), false);
  assert.equal(matchesQuery(step(), "smbclient", "SMB"), true);
  assert.equal(matchesQuery(step(), "", "SMB"), true);
});

test("search indexes extended decision fields", () => {
  const extended = step({
    fields: {
      purpose: "recover an encrypted key passphrase",
      prereqs: "authorised key file",
      lookFor: "john output",
      success: "passphrase recovered",
      failure: "wordlist exhausted",
      decision: "stop after one targeted attempt",
      next: "connect with the key",
      mistake: "", evidence: ""
    }
  });
  assert.equal(matchesQuery(extended, "encrypted passphrase", "SSH"), true);
  assert.equal(matchesQuery(extended, "wordlist exhausted", "SSH"), true);
  assert.equal(matchesQuery(extended, "unrelated", "SSH"), false);
});

test("priority and status filters compose", () => {
  const blocks = [step(), step({ id: "smb-02", priority: "Conditional" })];
  assert.equal(filterBlocks(blocks, { priority: "Core" }).length, 1);
  assert.equal(filterBlocks(blocks, { status: "Documented" }).length, 0);
  assert.equal(filterBlocks(blocks, { status: "Environment Dependent" }).length, 0);
  assert.equal(filterBlocks(blocks, { priority: "Core", status: "Syntax Checked" }).length, 1);
});

test("service groups only include tagged steps and skip empty pages", () => {
  const pages = [
    { slug: "a", sections: [{ title: "S", blocks: [step(), step({ id: "a-02", tags: ["ftp"] })] }] },
    { slug: "b", sections: [{ title: "T", blocks: [step({ id: "b-01", tags: ["nfs"] })] }] }
  ];
  const groups = serviceGroups(pages, "smb");
  assert.equal(groups.length, 1);
  assert.equal(groups[0].page.slug, "a");
  assert.equal(groups[0].groups[0].steps.length, 1);
});

test("findStep walks pages and sections", () => {
  const pages = [{ slug: "a", sections: [{ title: "S", blocks: [step()] }] }];
  assert.equal(findStep(pages, "smb-01").step.n, "01");
  assert.equal(findStep(pages, "nope"), null);
  assert.equal(countSteps(pages), 1);
});

/* ------------------------------------------------------------------ */
/* Phase 1: validation, risk detection and opt-in escaping             */
/* ------------------------------------------------------------------ */

test("valueKind reads generated metadata and falls back to token names", () => {
  const vars = [{ token: "INTERNAL_SUBNET", kind: "cidr" }, { token: "CUSTOM_ONE", kind: "port" }];
  assert.equal(valueKind("INTERNAL_SUBNET", vars), "cidr");
  assert.equal(valueKind("CUSTOM_ONE", vars), "port");
  assert.equal(valueKind("DOMAIN", vars), "domain");
  assert.equal(valueKind("PIVOT_IP", vars), "ip");
  assert.equal(valueKind("LOCAL_PORT", vars), "port");
  assert.equal(valueKind("RANDOM", vars), "");
});

test("validateValue accepts, sanitizes and rejects IPv4 values", () => {
  assert.deepEqual(validateValue("ip", "10.10.10.10"), { value: "10.10.10.10", valid: true, message: "Use a valid IPv4 address, e.g. 10.10.10.10" });
  assert.equal(validateValue("ip", "").valid, true);
  const bad = validateValue("ip", "10.10.10.999");
  assert.equal(bad.value, "10.10.10.999");
  assert.equal(bad.valid, false);
  assert.match(bad.message, /valid IPv4/);
  assert.equal(validateValue("ip", "10x10.10.10").value, "1010.10.10");
});

test("validateValue handles CIDR, ports and hostnames", () => {
  assert.equal(validateValue("cidr", "172.16.1.0/24").valid, true);
  assert.equal(validateValue("cidr", "172.16.1.0/33").valid, false);
  assert.equal(validateValue("cidr", "172.16.1.0").valid, false);
  assert.equal(validateValue("port", "443").valid, true);
  assert.equal(validateValue("port", "65535").valid, true);
  assert.equal(validateValue("port", "0").valid, false);
  assert.equal(validateValue("port", "65536").valid, false);
  assert.equal(validateValue("port", "80x").value, "80");
  assert.equal(validateValue("hostname", "dc01.corp.local").valid, true);
  assert.equal(validateValue("hostname", "dc_01").valid, true);
  assert.equal(validateValue("hostname", "-dc01").valid, false);
  assert.equal(validateValue("host", "10.10.10.10").valid, true);
});

test("validateValue lowercases domains and rejects malformed ones", () => {
  assert.deepEqual(validateValue("domain", " CORP.Local "), { value: "corp.local", valid: true, message: "Use a valid domain, e.g. corp.local" });
  assert.equal(validateValue("domain", "corp..local").valid, false);
  assert.equal(validateValue("domain", "corp local").value, "corplocal");
});

test("detectRisks reports risky substituted values but not template text", () => {
  const risks = detectRisks("echo '<USERNAME>' <PASSWORD> <TARGET_IP>", {
    USERNAME: "admin", PASSWORD: "p@ss 'word' $HOME", TARGET_IP: "10.10.10.10"
  });
  assert.equal(risks.length, 1);
  assert.equal(risks[0].token, "PASSWORD");
  for (const issue of ["single quote", "whitespace", "dollar sign (variable expansion)"]) {
    assert.ok(risks[0].issues.includes(issue), `missing ${issue}`);
  }
  assert.equal(detectRisks("nc -lvnp 4444", {}, {}).length, 0);
});

test("quoteForShell is context aware and leaves safe values alone", () => {
  assert.deepEqual(quoteForShell("admin", "bash"), { text: "admin", changed: false, note: "" });
  assert.equal(quoteForShell("p@ss 'word' $HOME", "bash").text, "'p@ss '\\''word'\\'' $HOME'");
  assert.equal(quoteForShell("O'Brien", "powershell").text, "'O''Brien'");
  const cmd = quoteForShell("a&b", "cmd");
  assert.equal(cmd.text, '"a&b"');
  assert.match(cmd.note, /verify manually/);
});

test("renderCommand default output is byte-for-byte verbatim", () => {
  const template = "smbclient -U '<USERNAME>' -p <PASSWORD> //<TARGET_IP>/<SHARE_NAME>";
  const values = { USERNAME: "admin", PASSWORD: "p@ss 'word'", TARGET_IP: "10.10.10.10", SHARE_NAME: "back ups" };
  const r = renderCommand(template, values, { aliasIndex: aliases });
  assert.equal(r.text, applyVariables(template, values, aliases).text);
  assert.equal(r.escaped, false);
  assert.equal(r.risks.length, 2);
  assert.equal(r.warnings.length, 0);
});

test("renderCommand escape mode quotes only substituted values and reports changes", () => {
  const template = "smbclient -U '<USERNAME>' -p <PASSWORD> //<TARGET_IP>/<SHARE_NAME>";
  const values = { USERNAME: "admin", PASSWORD: "p@ss 'word'", TARGET_IP: "10.10.10.10", SHARE_NAME: "back ups" };
  const r = renderCommand(template, values, { aliasIndex: aliases, escape: true });
  assert.equal(r.text, "smbclient -U 'admin' -p 'p@ss '\\''word'\\''' //10.10.10.10/'back ups'");
  assert.equal(r.escaped, true);
  assert.equal(r.warnings.length, 2);
  assert.match(r.warnings[0], /<PASSWORD>/);
  assert.deepEqual(r.missing, []);
});

test("empty and malformed values are never silently rewritten", () => {
  const template = "nxc smb <TARGET_IP> -u '<USERNAME>' -p <PASSWORD>";
  const r = renderCommand(template, { TARGET_IP: "10.10.10.999", USERNAME: "" }, { escape: true });
  assert.equal(r.text, "nxc smb 10.10.10.999 -u '<USERNAME>' -p <PASSWORD>");
  assert.deepEqual(r.missing, ["USERNAME", "PASSWORD"]);
  assert.equal(r.warnings.length, 0);
});
