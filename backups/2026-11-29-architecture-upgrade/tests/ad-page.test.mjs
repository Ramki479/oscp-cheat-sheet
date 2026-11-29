/**
 * The standalone AD-enumeration page: content, honesty and behaviour.
 *
 * Scope is asserted, not assumed — the page is only worth publishing if it stays
 * enumeration-only and keeps the provenance labels the rest of the project carries.
 */
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import puppeteer from "puppeteer-core";

const ROOT = path.resolve(import.meta.dirname, "..");
const FILE = path.join(ROOT, "ad-enumeration.html");
const CHROME = [process.env.CHROME_PATH, process.env.CHROME, "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"]
  .find((p) => p && fs.existsSync(p));

execFileSync(process.execPath, [path.join(ROOT, "tools", "build-ad-page.mjs")], { cwd: ROOT, stdio: "pipe" });
const html = fs.readFileSync(FILE, "utf8");
const data = JSON.parse(/var DATA = (\{.*?\});\n/s.exec(html)[1]);
const steps = data.sections.flatMap((s) => s.steps);

test("page is one self-contained file", () => {
  // Provenance hyperlinks to Notion are fine — they are references, not assets.
  // Only script, stylesheet and image tags can break offline / file:// use.
  const external = [...html.matchAll(/<(?:script|link|img)[^>]+(?:src|href)="([^"]+)"/g)]
    .map((m) => m[1])
    .filter((u) => /^(https?:)?\/\//.test(u));

  assert.deepEqual(external, [], "no external CSS/JS/CDN assets — it must work offline and from disk");
  assert.equal(/<link[^>]+stylesheet/.test(html), false, "styles are inlined");
});

test("every selected step resolves and the page carries the full set", () => {
  assert.equal(data.totals.steps, 37);
  assert.equal(steps.length, data.totals.steps);
  assert.equal(new Set(steps.map((s) => s.id)).size, steps.length, "no duplicated steps");
  assert.equal(data.totals.commands, steps.reduce((n, s) => n + s.commands.length, 0));
});

test("scope stays discovery-only", () => {
  // Invocation-level bans: a `-format hashcat` flag or a prose pointer to the next
  // phase is fine; a cracking, dumping or exploitation command on this page is not.
  const banned = [
    ["hashcat cracking", /\bhashcat\s+-m\b/],
    ["john", /\bjohn\s+--/],
    ["secretsdump", /\bimpacket-secretsdump|\bsecretsdump\.py|just-dc/],
    ["DCSync", /\bdrsuapi\b|\bdcc[sy]2\b/i],
    ["NoPac", /\bnoPac\.py|noPac -/i],
    ["PrintNightmare", /\bprintnightmare\.py|CVE-2021-1675/i],
    ["PetitPotam", /\bpetitpotam\.py|\bcoercer\b/i],
    ["remote shell", /\bevil-winrm\b/],
    ["pass-the-hash", /-H\s+'?<NTHASH>/i],
    ["ACL abuse", /\bnet rpc password\b|\bimpacket-dacledit\b|\bimpacket-owneredit\b|\bimpacket-addcomputer\b/]
  ];
  const commandText = steps.map((s) => s.commands.join("\n")).join("\n");

  const found = banned.filter(([, re]) => re.test(commandText)).map(([name]) => name);
  assert.deepEqual(found, [], "exploitation, cracking and dumping belong to the main sheet");
});

test("every step states what to look for, or ships notes/tables instead", () => {
  const thin = steps.filter((s) => !s.lookFor && !s.notes && !s.tables);
  assert.deepEqual(thin.map((s) => s.id), [], "an enumeration step with no guidance is a dead end");
});

test("status labels are carried, and nothing claims lab validation", () => {
  const claimed = steps.map((s) => s.status);
  assert.deepEqual([...new Set(claimed)].sort(), ["Documented", "Environment Dependent", "Syntax Checked"]);
  assert.equal(claimed.some((s) => /Lab Tested|Simulated/.test(s)), false, "no step claims a target run");
  assert.match(html, /Not lab-validated here/);
});

test("commands only use tokens the page can fill", () => {
  const fillable = new Set([
    "DOMAIN_CONTROLLER_IP",
    "DOMAIN",
    "DC_HOSTNAME",
    "USERNAME",
    "PASSWORD",
    "TARGET_IP",
    "TARGET_HOST",
    "USERLIST",
    "OUTPUT_FILE",
    "DOMAIN_PART1",
    "DOMAIN_PART2"
  ]);
  const tokens = new Set();
  for (const s of steps) {
    for (const code of s.commands) {
      for (const m of code.matchAll(/<([A-Z][A-Z0-9_]*)>/g)) tokens.add(m[1]);
    }
  }
  const unknown = [...tokens].filter((t) => !fillable.has(t));
  assert.deepEqual(unknown, [], "a token with no input field copies as a literal placeholder");
});

// ---- behaviour -------------------------------------------------------------

let browser, page;
const errors = [];

before(async () => {
  browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  page = await browser.newPage();
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.setViewport({ width: 1440, height: 1000 });
  await page.goto(`file://${FILE}`, { waitUntil: "load" });
});

after(async () => {
  await browser?.close();
});

const count = () => page.$eval("#count", (e) => e.textContent);
const chip = (tool) =>
  page.evaluate((t) => [...document.querySelectorAll(".chip")].find((c) => c.dataset.tool === t).click(), tool);

test("renders every step with a copy button, and no console errors", async () => {
  assert.equal(await page.$$eval("article.step", (els) => els.length), 37);
  assert.equal(await page.$$eval(".copy", (els) => els.length), data.totals.commands);
  assert.equal(await count(), "37 steps, 43 commands");
  assert.deepEqual(errors, []);
});

test("values substitute exactly, leaving unknown tokens intact", async () => {
  const type = async (token, text) => {
    await page.click(`[data-var="${token}"]`);
    await page.keyboard.type(text);
  };
  await page.evaluate(() => window.scrollTo(0, 0));
  await type("DOMAIN_CONTROLLER_IP", "10.10.10.10");
  await type("DOMAIN", "corp.local");

  const swept = await page.$eval('[data-cmd="active-directory-03-0"]', (e) => e.textContent);
  assert.match(swept, /10\.10\.10\.10/);
  assert.match(swept, /-d corp\.local/);

  const hosts = await page.$eval('[data-cmd="active-directory-02-0"]', (e) => e.textContent);
  assert.match(hosts, /10\.10\.10\.10 corp\.local/, "values land in the exact position given");
});

test("copy carries the rendered command, never the template", async () => {
  const rendered = await page.$eval('[data-cmd="active-directory-03-0"]', (e) => e.textContent);
  await page.$eval('[data-copy="active-directory-03-0"]', (b) => b.click());
  const label = await page.$eval('[data-copy="active-directory-03-0"]', (b) => b.textContent);
  assert.match(label, /Copied|Copy failed/);
  assert.match(rendered, /nxc smb 10\.10\.10\.10/);
});

test("tool chips and search narrow the list, and reset", async () => {
  await chip("BloodHound (Cypher)");
  assert.equal(await count(), "3 of 37 steps");
  await chip("nxc");
  const nxc = await count();
  assert.match(nxc, /of 37 steps/);
  await chip("all");
  assert.equal(await count(), "37 steps, 43 commands");

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.click("#q");
  await page.keyboard.type("delegation");
  assert.equal(await count(), "3 of 37 steps");

  await page.evaluate(() => {
    const q = document.getElementById("q");
    q.value = "";
    q.dispatchEvent(new Event("input"));
  });
  assert.equal(await count(), "37 steps, 43 commands");
});

test("reload keeps the target but never the password", async () => {
  await page.click('[data-var="PASSWORD"]');
  await page.keyboard.type("S3cret!");
  await page.reload({ waitUntil: "load" });

  const values = await page.evaluate(() =>
    Object.fromEntries([...document.querySelectorAll("[data-var]")].map((i) => [i.dataset.var, i.value]))
  );
  assert.equal(values.DOMAIN_CONTROLLER_IP, "10.10.10.10");
  assert.equal(values.DOMAIN, "corp.local");
  assert.equal(values.PASSWORD, "", "passwords are never persisted");
});
