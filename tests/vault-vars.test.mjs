import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  VARS_STORAGE_KEY,
  SECRETS_OPT_IN_KEY,
  createVarsStore,
  detectPlaceholders,
  resolveSegments,
  sortTokensForDisplay
} from "../vault/vars-store.js";

const ROOT = path.resolve(import.meta.dirname, "..");

function createMockStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    dump: () => Object.fromEntries(map.entries())
  };
}

const sampleVars = JSON.parse(
  fs.readFileSync(path.join(ROOT, "vault", "data", "variables.json"), "utf8")
).variables;

test("normalizes <TARGET_IP>, {{TARGET_IP}}, and $TARGET_IP to same variable", () => {
  const store = createVarsStore({ variables: sampleVars, storage: createMockStorage() });
  store.set("TARGET_IP", "192.168.1.10");
  const cmd = "nmap <TARGET_IP> && ping {{TARGET_IP}} && echo $TARGET && echo $PATH $HOME $IFS";
  const detected = detectPlaceholders(cmd, store.aliasIndex);
  assert.deepEqual(detected, ["TARGET_IP"]);

  const res = resolveSegments(cmd, store.effectiveValues(), store.aliasIndex);
  assert.equal(res.text, "nmap 192.168.1.10 && ping 192.168.1.10 && echo 192.168.1.10 && echo $PATH $HOME $IFS");
  assert.equal(res.liveCount, 3);
  assert.deepEqual(res.missing, []);
});

test("replaces full AD command immediately and copies resolved text", () => {
  const store = createVarsStore({ variables: sampleVars, storage: createMockStorage() });
  store.set("TARGET_IP", "192.168.1.10");
  store.set("USERNAME", "administrator");
  store.set("PASSWORD", "Password123");

  const res = resolveSegments(
    "nxc smb <TARGET_IP> -u <USERNAME> -p <PASSWORD>",
    store.effectiveValues(),
    store.aliasIndex
  );
  assert.equal(res.text, "nxc smb 192.168.1.10 -u administrator -p Password123");
  assert.deepEqual(res.missing, []);
});

test("persists non-sensitive values across reload while excluding secrets by default", () => {
  const storage = createMockStorage();
  const s1 = createVarsStore({ variables: sampleVars, storage });
  s1.set("TARGET_IP", "10.129.10.20");
  s1.set("DOMAIN", "corp.local");
  s1.set("USERNAME", "jdoe");
  s1.set("PASSWORD", "SuperSecret!");
  s1.set("NTHASH", "aad3b435b51404eeaad3b435b51404ee");

  const rawSaved = JSON.parse(storage.getItem(VARS_STORAGE_KEY));
  assert.equal(rawSaved.TARGET_IP, "10.129.10.20");
  assert.equal(rawSaved.DOMAIN, "corp.local");
  assert.equal(rawSaved.USERNAME, "jdoe");
  assert.equal(rawSaved.PASSWORD, undefined);
  assert.equal(rawSaved.NTHASH, undefined);

  // Simulate browser refresh
  const s2 = createVarsStore({ variables: sampleVars, storage });
  assert.equal(s2.values.TARGET_IP, "10.129.10.20");
  assert.equal(s2.values.DOMAIN, "corp.local");
  assert.equal(s2.values.USERNAME, "jdoe");
  assert.equal(s2.values.PASSWORD, undefined);
  assert.equal(s2.values.NTHASH, undefined);
});

test("persists secrets only after explicit user consent and clearSecrets removes them", () => {
  const storage = createMockStorage();
  const store = createVarsStore({ variables: sampleVars, storage });
  store.set("TARGET_IP", "10.129.1.5");
  store.set("PASSWORD", "OptInSecret");
  assert.equal(JSON.parse(storage.getItem(VARS_STORAGE_KEY)).PASSWORD, undefined);

  store.setSaveSecrets(true);
  assert.equal(storage.getItem(SECRETS_OPT_IN_KEY), "1");
  assert.equal(JSON.parse(storage.getItem(VARS_STORAGE_KEY)).PASSWORD, "OptInSecret");

  store.clearSecrets();
  assert.equal(store.values.PASSWORD, undefined);
  assert.equal(JSON.parse(storage.getItem(VARS_STORAGE_KEY)).PASSWORD, undefined);
  assert.equal(store.values.TARGET_IP, "10.129.1.5");
});

test("resetAll removes only variable storage keys and keeps unrelated browser data", () => {
  const storage = createMockStorage({ unrelated_theme_pref: "dark" });
  const store = createVarsStore({ variables: sampleVars, storage });
  store.set("TARGET_IP", "10.10.10.10");
  store.set("DOMAIN", "exam.local");
  store.set("PASSWORD", "TempPass");

  store.resetAll();
  assert.equal(storage.getItem(VARS_STORAGE_KEY), null);
  assert.equal(storage.getItem(SECRETS_OPT_IN_KEY), null);
  assert.equal(storage.getItem("unrelated_theme_pref"), "dark");
  assert.deepEqual(store.values, {});
});

test("auto-derives SUBNET from TARGET_IP unless manually overridden", () => {
  const store = createVarsStore({ variables: sampleVars, storage: createMockStorage() });
  store.set("TARGET_IP", "10.10.2.55");
  assert.equal(store.effectiveValues().SUBNET, "10.10.2.0/24");

  store.set("SUBNET", "172.16.5.0/23");
  assert.equal(store.effectiveValues().SUBNET, "172.16.5.0/23");
});

test("missing variables remain visible as placeholders and are reported", () => {
  const store = createVarsStore({ variables: sampleVars, storage: createMockStorage() });
  store.set("TARGET_IP", "10.10.2.55");
  const res = resolveSegments("nxc smb <TARGET_IP> -u <USERNAME> -p <PASSWORD>", store.effectiveValues(), store.aliasIndex);
  assert.equal(res.text, "nxc smb 10.10.2.55 -u <USERNAME> -p <PASSWORD>");
  assert.deepEqual(res.missing, ["USERNAME", "PASSWORD"]);
});

test("AD pages expose AD variables while standalone Nmap page exposes fewer variables", () => {
  const pagesDir = path.join(ROOT, "vault", "data", "pages");
  const files = fs.readdirSync(pagesDir);
  const nmapFile = files.find((f) => f.includes("nmap-quick-reference"));
  const adFile = files.find((f) => f.startsWith("13-active-directory") && f.includes("kerberoasting") || (f.startsWith("13-active-directory") && f.includes("bloodhound")));

  const nmap = JSON.parse(fs.readFileSync(path.join(pagesDir, nmapFile), "utf8"));
  const ad = JSON.parse(fs.readFileSync(path.join(pagesDir, adFile), "utf8"));

  assert.ok(nmap.tokens.includes("TARGET_IP"));
  assert.equal(nmap.tokens.includes("NTHASH"), false);

  const sortedAd = sortTokensForDisplay(ad.tokens, new Map(sampleVars.map((v) => [v.token, v])));
  assert.ok(sortedAd.length > 0);
  assert.ok(ad.tokens.some((t) => ["DOMAIN", "DC_IP", "USERNAME", "PASSWORD", "NTHASH"].includes(t)));
});

test("migrates legacy oscp.values and htb_vault_vars_v1 into shared oscp_shared_vars_v1", () => {
  const storage = createMockStorage({
    "oscp.values": JSON.stringify({ TARGET_IP: "10.10.10.5", DOMAIN: "old.local" }),
    "htb_vault_vars_v1": JSON.stringify({ DOMAIN: "new.local", TARGET_PORT: "445" })
  });
  const store = createVarsStore({ variables: sampleVars, storage });
  assert.equal(store.values.TARGET_IP, "10.10.10.5");
  assert.equal(store.values.DOMAIN, "new.local");
  assert.equal(store.values.TARGET_PORT, "445");
  const migrated = JSON.parse(storage.getItem(VARS_STORAGE_KEY));
  assert.equal(migrated.TARGET_IP, "10.10.10.5");
  assert.equal(migrated.DOMAIN, "new.local");
  assert.equal(migrated.TARGET_PORT, "445");
});

test("shares variables live across / and /vault/ via reloadFromStorage()", () => {
  const sharedStorage = createMockStorage();
  const mainSite = createVarsStore({ variables: sampleVars, storage: sharedStorage });
  const vaultSite = createVarsStore({ variables: sampleVars, storage: sharedStorage });

  mainSite.set("TARGET_IP", "10.129.50.77");
  mainSite.set("DOMAIN", "shared.htb");
  vaultSite.reloadFromStorage();
  assert.equal(vaultSite.values.TARGET_IP, "10.129.50.77");
  assert.equal(vaultSite.values.DOMAIN, "shared.htb");

  vaultSite.clearOne("TARGET_IP");
  mainSite.reloadFromStorage();
  assert.equal(mainSite.values.TARGET_IP, undefined);
  assert.equal(mainSite.values.DOMAIN, "shared.htb");
});

test("resetAll clears shared and legacy keys while preserving unrelated site data", () => {
  const storage = createMockStorage({
    "oscp.nav": '{"open":["ad"]}',
    "oscp.machine": '{"active":"m1"}',
    "oscp.values": '{"TARGET_IP":"10.10.10.1"}',
    "htb_vault_vars_v1": '{"DOMAIN":"legacy.local"}'
  });
  const store = createVarsStore({ variables: sampleVars, storage });
  store.set("ATTACKER_IP", "10.10.14.5");
  store.resetAll();

  assert.equal(storage.getItem(VARS_STORAGE_KEY), null);
  assert.equal(storage.getItem("oscp.values"), null);
  assert.equal(storage.getItem("htb_vault_vars_v1"), null);
  assert.equal(storage.getItem("oscp.nav"), '{"open":["ad"]}');
  assert.equal(storage.getItem("oscp.machine"), '{"active":"m1"}');
});

test("supports dynamic multi-IP AD targets with 1-click switching and numbered tokens", () => {
  const storage = createMockStorage();
  const store = createVarsStore({ variables: sampleVars, storage });
  const t1 = store.addTarget("DC01", "10.10.10.10");
  const t2 = store.addTarget("MS01", "10.10.10.11");
  const t3 = store.addTarget("WS01", "10.10.10.12");

  assert.equal(store.targets.length, 3);
  assert.equal(store.values.TARGET_IP, "10.10.10.10");
  assert.equal(store.effectiveValues().TARGET_IP_1, "10.10.10.10");
  assert.equal(store.effectiveValues().TARGET_IP_2, "10.10.10.11");
  assert.equal(store.effectiveValues().TARGET_IP_3, "10.10.10.12");

  // Switch active target to MS01
  store.selectTarget(t2.id);
  assert.equal(store.values.TARGET_IP, "10.10.10.11");

  // Update WS01 IP while active
  store.selectTarget(t3.id);
  store.updateTarget(t3.id, { ip: "10.10.10.22" });
  assert.equal(store.values.TARGET_IP, "10.10.10.22");
  assert.equal(store.effectiveValues().TARGET_IP_3, "10.10.10.22");

  // Verify persistence & cross-site reload
  const second = createVarsStore({ variables: sampleVars, storage });
  assert.equal(second.targets.length, 3);
  assert.equal(second.activeTargetId, t3.id);
  assert.equal(second.values.TARGET_IP, "10.10.10.22");

  // Remove active target falls back cleanly
  second.removeTarget(t3.id);
  assert.equal(second.targets.length, 2);
  assert.equal(second.activeTargetId, t2.id);
  assert.equal(second.values.TARGET_IP, "10.10.10.11");

  // Reset removes targets too
  second.resetAll();
  assert.equal(second.targets.length, 0);
  assert.equal(second.activeTargetId, null);
  assert.equal(second.values.TARGET_IP, undefined);
});

test("SMB Direct page tokenizes hardcoded demo creds and CIDR subnets safely", () => {
  const pagesDir = path.join(ROOT, "vault", "data", "pages");
  const file = fs.readdirSync(pagesDir).find((f) => f.includes("03-smb-direct-445"));
  assert.ok(file, "SMB Direct page should exist");
  const page = JSON.parse(fs.readFileSync(path.join(pagesDir, file), "utf8"));
  for (const tok of ["TARGET_IP", "SUBNET", "USERNAME", "PASSWORD"]) {
    assert.ok(page.tokens.includes(tok), `missing token ${tok} in SMB Direct`);
  }
  const codeText = page.blocks.filter((b) => b.type === "code").map((b) => b.code).join("\n");
  assert.ok(codeText.includes("impacket-psexec <USERNAME>:'<PASSWORD>'@<TARGET_IP>"));
  assert.ok(codeText.includes("crackmapexec smb <SUBNET> -u <USERNAME> -p '<PASSWORD>'"));
  assert.equal(/<TARGET_IP>\/24/.test(codeText), false);
});
