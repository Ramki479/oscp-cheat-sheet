/**
 * Browser acceptance tests (headless Chromium via puppeteer-core).
 * Covers: structure, variable substitution, copy, drawer, filters,
 * search, no third-party requests, offline reload, mobile nav.
 */
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer-core";

const ROOT = path.resolve(import.meta.dirname, "..");
const PORT = 8123;
const BASE = `http://127.0.0.1:${PORT}/`;
// CHROME_PATH lets CI point at the browser it provisioned; otherwise use a
// system Chromium/Chrome, and skip the browser suite when there is none.
const CHROME = [process.env.CHROME_PATH, process.env.CHROME, "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"]
  .filter(Boolean)
  .find(p => fs.existsSync(p));

const data = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "commands.json"), "utf8"));

let server, browser, page;
const external = [];
const consoleErrors = [];

const wait = (ms) => new Promise(r => setTimeout(r, ms));
async function typeQuery(t, value) {
  await t.$eval("#search", (el, v) => {
    el.value = v;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, value);
  await wait(220); // 140 ms debounce + render margin
}

// Search builds its full-text index from lazily fetched page bodies, so the
// first query in a fresh browser is asynchronous. Wait for the results header
// instead of assuming a fixed render delay.
async function waitForResults(t) {
  await t.waitForFunction(() => {
    const h1 = document.querySelector("#content h1");
    return !!h1 && /Results for/.test(h1.textContent);
  }, { timeout: 20000 });
}

before(async () => {
  if (!CHROME) return;
  server = spawn("python3", ["-m", "http.server", String(PORT)], { cwd: ROOT, stdio: "ignore" });
  await wait(700);
  browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: "new",
    args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"]
  });
  await browser.defaultBrowserContext().overridePermissions(BASE, ["clipboard-read", "clipboard-write"]);
  page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1000 });
  page.on("request", (req) => {
    const u = req.url();
    if (!u.startsWith(BASE) && !u.startsWith("data:") && !u.startsWith("blob:")) external.push(u);
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));
  await page.goto(`${BASE}#/s/smb`, { waitUntil: "networkidle0" });
  await page.waitForSelector(".step");
});

after(async () => {
  await browser?.close();
  server?.kill();
});

const skip = !CHROME;
const smb = data.pages.find(p => p.slug === "smb");
const smbSteps = smb.sections.flatMap(s => s.blocks.filter(b => b.type === "step"));

test("page structure: brand, sector sidebar, SMB service view", { skip }, async () => {
  assert.match(await page.$eval(".brand-name", el => el.textContent), /OSCP-CHEAT-SHEET/);
  assert.equal(await page.$$eval(".nav-sector-label", els => els.length), data.sectors.length);
  assert.ok(await page.$$eval(".nav-item", els => els.length) > 0, "no page links in the open sector");
  assert.equal(await page.$$eval(".nav-item", els => els.filter(e => e.classList.contains("active")).length), 0);
  const h1 = await page.$eval("h1", el => el.textContent);
  assert.match(h1, /SMB commands/);
  const steps = await page.$$eval(".step", els => els.length);
  assert.equal(steps, smbSteps.length);
  assert.ok(steps > 15, `expected a full SMB view, got ${steps}`);
  assert.equal(consoleErrors.length, 0, consoleErrors.join("\n"));
});

test("home page lists every sector and opens a sector hub", { skip }, async () => {
  const homePage = await browser.newPage();
  await homePage.setViewport({ width: 1440, height: 1000 });
  await homePage.goto(`${BASE}#/`, { waitUntil: "networkidle0" });
  await homePage.waitForSelector(".sector-card");
  assert.equal(await homePage.$$eval(".sector-card", els => els.length), data.sectors.length);
  assert.match(await homePage.$eval("h1", el => el.textContent), /Pick a sector/);

  await homePage.click(".sector-card-head");
  await homePage.waitForFunction(() => location.hash.startsWith("#/g/"));
  await homePage.waitForSelector(".page-card");
  const sectorSlug = await homePage.evaluate(() => location.hash.replace("#/g/", ""));
  const expected = data.pages.filter(p => p.sector === sectorSlug).length;
  assert.equal(await homePage.$$eval(".page-card", els => els.length), expected);

  await homePage.click(".page-card-head");
  await homePage.waitForFunction(() => location.hash.startsWith("#/p/"));
  const pageSlug = await homePage.evaluate(() => location.hash.replace("#/p/", ""));
  const pageData = data.pages.find(p => p.slug === pageSlug);
  assert.ok(pageData, `unknown page ${pageSlug}`);
  assert.equal(pageData.sector, sectorSlug);
  await homePage.close();
});

test("layout: split header, fixed sidebar and centered content container", { skip }, async () => {
  const layoutPage = await browser.newPage();
  await layoutPage.setViewport({ width: 1920, height: 1200 });
  await layoutPage.goto(`${BASE}#/p/nmap`, { waitUntil: "networkidle0" });
  await layoutPage.waitForSelector(".section-chip");

  const layout = await layoutPage.evaluate(() => {
    const rect = (sel) => {
      const r = document.querySelector(sel).getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width };
    };
    const css = (sel, prop) => getComputedStyle(document.querySelector(sel))[prop];
    const chipLefts = [...new Set([...document.querySelectorAll(".section-chip")]
      .map(c => Math.round(c.getBoundingClientRect().left)))];
    return {
      justify: css(".topbar-row", "justifyContent"),
      brand: rect(".brand"),
      actions: rect(".top-actions"),
      row: rect(".topbar-row"),
      pinned: rect(".pinned"),
      topbar: rect(".topbar"),
      serviceBar: rect(".service-bar"),
      serviceBarPosition: css(".service-bar", "position"),
      layoutDisplay: css(".main-layout", "display"),
      sidebarWidth: rect(".sidebar").width,
      panelGrow: css(".command-panel", "flexGrow"),
      panel: rect(".command-panel"),
      content: rect(".content-container"),
      contentMax: css(".content-container", "maxWidth"),
      contentPad: css(".content-container", "padding"),
      header: rect(".page-head"),
      nav: rect(".section-nav"),
      navPosition: css(".section-nav", "position"),
      chipColumns: chipLefts.length
    };
  });

  assert.equal(layout.justify, "space-between");
  assert.ok(layout.brand.right < layout.pinned.left, "inputs are not between brand and actions");
  assert.ok(layout.pinned.right < layout.actions.left, "inputs are not between brand and actions");
  assert.ok(layout.pinned.top >= layout.row.top - 1, "inputs are not in the top header row");
  assert.equal(layout.layoutDisplay, "flex");
  assert.equal(Math.round(layout.sidebarWidth), 260);
  assert.equal(layout.panelGrow, "1");
  assert.equal(layout.contentMax, "1200px");
  assert.equal(layout.contentPad, "32px");
  assert.ok(layout.chipColumns === 1, "section chips should stack in one rail column");
  assert.equal(layout.navPosition, "sticky");
  assert.ok(layout.nav.left >= layout.header.right, "section rail is not beside the document column");
  assert.equal(Math.round(layout.serviceBar.width), Math.round(layout.panel.width));
  assert.ok(layout.serviceBar.top >= layout.topbar.bottom - 1, "service bar is not below the header");
  assert.equal(layout.serviceBarPosition, "sticky");

  const leftGap = layout.content.left - layout.panel.left;
  const rightGap = layout.panel.right - layout.content.right;
  assert.ok(Math.abs(leftGap - rightGap) < 2, `content not centered: ${leftGap} vs ${rightGap}`);

  // The Reference action jumps from a service view to the first reference page.
  await layoutPage.goto(BASE, { waitUntil: "networkidle0" });
  await layoutPage.click("#referenceBtn");
  await layoutPage.waitForFunction(() => location.hash === "#/p/nmap");
  assert.equal(await layoutPage.evaluate(() => location.hash), "#/p/nmap");
  await layoutPage.close();
});

test("variables propagate into commands and clear the missing banner", { skip }, async () => {
  await page.click("#pin-TARGET_IP");
  await page.type("#pin-TARGET_IP", "10.10.10.99");
  const result = await page.evaluate(() => {
    const codes = [...document.querySelectorAll("code[data-template]")];
    const hit = codes.find(c => c.dataset.template.includes("<TARGET_IP>"));
    return hit ? { text: hit.textContent, missing: hit.closest(".code-block").querySelector(".missing").hidden } : null;
  });
  assert.ok(result, "no command using TARGET_IP found");
  assert.match(result.text, /10\.10\.10\.99/);
  assert.doesNotMatch(result.text, /<TARGET_IP>/);
  assert.equal(result.missing, true);

  await page.$eval("#pin-TARGET_IP", (input) => {
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const cleared = await page.evaluate(() => {
    const codes = [...document.querySelectorAll("code[data-template]")];
    const hit = codes.find(c => c.dataset.template.includes("<TARGET_IP>"));
    return hit.textContent.includes("<TARGET_IP>");
  });
  assert.equal(cleared, true);
});

test("copy copies the rendered command, not the template", { skip }, async () => {
  await page.click("#pin-TARGET_IP");
  await page.type("#pin-TARGET_IP", "10.10.10.77");
  const expected = await page.evaluate(() => {
    const codes = [...document.querySelectorAll("code[data-template]")];
    const hit = codes.find(c => c.dataset.template.includes("<TARGET_IP>"));
    hit.closest(".code-block").querySelector(".copy-btn").click();
    return hit.textContent;
  });
  await wait(250);
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(clip, expected);
  assert.match(clip, /10\.10\.10\.77/);
  assert.doesNotMatch(clip, /<TARGET_IP>/);
});

test("inputs drawer edits a variable used by the page", { skip }, async () => {
  await page.click("#openInputs");
  await page.waitForSelector("#drawer:not([hidden])");
  const input = await page.$('input[aria-label^="Username"]');
  assert.ok(input, "Username input not in drawer");
  await input.click({ clickCount: 3 });
  await input.type("alice");
  await page.click("#closeInputs");
  const updated = await page.evaluate(() => {
    const codes = [...document.querySelectorAll("code[data-template]")];
    const hit = codes.find(c => c.dataset.template.includes("<USERNAME>"));
    return hit ? hit.textContent.includes("alice") : false;
  });
  assert.equal(updated, true);
});

test("pinned IP and domain inputs reject malformed values", { skip }, async () => {
  const inputPage = await browser.newPage();
  await inputPage.goto(`${BASE}#/p/nmap`, { waitUntil: "networkidle0" });
  await inputPage.waitForSelector("#pin-TARGET_IP");

  await inputPage.click("#pin-TARGET_IP");
  await inputPage.type("#pin-TARGET_IP", "10.10.10.10.10");
  const badIp = await inputPage.evaluate(() => {
    const input = document.querySelector("#pin-TARGET_IP");
    const error = document.querySelector("#pin-error-TARGET_IP");
    const code = [...document.querySelectorAll("code[data-template]")]
      .find(c => c.dataset.template.includes("<TARGET_IP>"));
    const topbar = document.querySelector(".topbar").getBoundingClientRect();
    const bar = document.querySelector(".service-bar").getBoundingClientRect();
    const errRect = error.getBoundingClientRect();
    const content = document.querySelector(".content-container").getBoundingClientRect();
    return {
      value: input.value,
      invalid: input.classList.contains("invalid"),
      aria: input.getAttribute("aria-invalid"),
      errorHidden: error.hidden,
      error: error.textContent,
      command: code?.textContent || "",
      topbarBottom: topbar.bottom,
      barTop: bar.top,
      errBottom: errRect.bottom,
      contentTop: content.top
    };
  });
  assert.equal(badIp.value, "10.10.10.10.10");
  assert.equal(badIp.invalid, true);
  assert.equal(badIp.aria, "true");
  assert.equal(badIp.errorHidden, false);
  assert.match(badIp.error, /valid IPv4/);
  assert.match(badIp.command, /<TARGET_IP>/);
  assert.ok(badIp.errBottom <= badIp.barTop + 1, "error overlaps the service bar");
  assert.ok(badIp.barTop >= badIp.topbarBottom - 1, "service bar overlaps the header");
  assert.ok(badIp.contentTop >= badIp.barTop - 1, "content overlaps the service bar");

  await inputPage.$eval("#pin-TARGET_IP", (input) => {
    input.value = "10.10.10.10";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const goodIp = await inputPage.evaluate(() => {
    const input = document.querySelector("#pin-TARGET_IP");
    const error = document.querySelector("#pin-error-TARGET_IP");
    const code = [...document.querySelectorAll("code[data-template]")]
      .find(c => c.dataset.template.includes("<TARGET_IP>"));
    return { invalid: input.classList.contains("invalid"), hidden: error.hidden, command: code?.textContent || "" };
  });
  assert.equal(goodIp.invalid, false);
  assert.equal(goodIp.hidden, true);
  assert.match(goodIp.command, /10\.10\.10\.10/);

  await inputPage.click("#pin-DOMAIN");
  await inputPage.type("#pin-DOMAIN", "corp..local");
  const badDomain = await inputPage.evaluate(() => {
    const input = document.querySelector("#pin-DOMAIN");
    const error = document.querySelector("#pin-error-DOMAIN");
    return { invalid: input.classList.contains("invalid"), error: error.textContent, hidden: error.hidden };
  });
  assert.equal(badDomain.invalid, true);
  assert.equal(badDomain.hidden, false);
  assert.match(badDomain.error, /valid domain/);

  await inputPage.$eval("#pin-DOMAIN", (input) => {
    input.value = "corp.local";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  assert.equal(await inputPage.$eval("#pin-DOMAIN", input => input.classList.contains("invalid")), false);
  await inputPage.close();
});

test("priority filter narrows the visible steps", { skip }, async () => {
  const before = await page.$$eval(".step", els => els.length);
  await page.select(".filterbar select", "Conditional");
  await page.waitForFunction((prev) => document.querySelectorAll(".step").length !== prev, {}, before);
  const after = await page.$$eval(".step", els => els.length);
  const expected = smbSteps.filter(s => s.priority === "Conditional").length;
  assert.equal(after, expected);
  await page.click(".filterbar .link-btn");
  assert.equal(await page.$$eval(".step", els => els.length), before);
});

test("search finds steps and navigates to the source page", { skip }, async () => {
  await page.click("#search");
  await page.type("#search", "kerberoast");
  await page.waitForSelector(".search-hit");
  const hits = await page.$$eval(".search-hit", els => els.length);
  assert.ok(hits >= 1);
  await page.click(".search-hit");
  await page.waitForSelector(".step");
  const h1 = await page.$eval("h1", el => el.textContent);
  assert.doesNotMatch(h1, /Results for/);
  assert.equal(await page.$eval("#search", el => el.value), "");
});

test("quick navigation chips scroll a section below the fixed header", { skip }, async () => {
  await page.goto(`${BASE}#/p/nmap`, { waitUntil: "networkidle0" });
  await page.waitForSelector("#nmap-scope-and-target");

  const labels = await page.$$eval(".section-nav .section-chip", els => els.map(e => e.textContent.trim()));
  assert.ok(labels.includes("1. Scope and target"), labels.join(" | "));
  assert.ok(labels.includes("5. UDP scanning"), labels.join(" | "));
  assert.equal(await page.$eval(".section-nav", el => getComputedStyle(el).flexWrap), "wrap");

  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await wait(200);
  const beforeY = await page.evaluate(() => window.scrollY);
  assert.ok(beforeY > 500, `expected to be scrolled down, got ${beforeY}`);

  // Click via the DOM so Puppeteer does not scroll the chip row into view first.
  await page.evaluate(() => {
    [...document.querySelectorAll(".section-chip")]
      .find(c => c.textContent.trim() === "1. Scope and target")
      .click();
  });

  await page.waitForFunction(() => {
    const target = document.getElementById("nmap-scope-and-target");
    const topbar = document.querySelector(".topbar").getBoundingClientRect().height;
    const rect = target.getBoundingClientRect();
    return rect.top >= topbar && rect.top <= topbar + 80;
  }, { timeout: 5000 });

  const state = await page.evaluate(() => {
    const target = document.getElementById("nmap-scope-and-target");
    const header = document.querySelector(".topbar").getBoundingClientRect().height;
    const heading = target.querySelector(".section-title");
    const chip = [...document.querySelectorAll(".section-chip")]
      .find(c => c.textContent.trim() === "1. Scope and target");
    return {
      y: window.scrollY,
      top: target.getBoundingClientRect().top,
      header,
      flash: heading.classList.contains("target-flash"),
      active: chip.classList.contains("active"),
      aria: chip.getAttribute("aria-current")
    };
  });

  assert.ok(state.y < beforeY, `did not scroll up: ${beforeY} -> ${state.y}`);
  assert.ok(state.top >= state.header, `section hidden under header: top ${state.top}, header ${state.header}`);
  assert.ok(state.top <= state.header + 30, `section too far below header: top ${state.top}, header ${state.header}`);
  assert.equal(state.flash, true, "landing flash not applied");
  assert.equal(state.active, true, "clicked chip not active");
  assert.equal(state.aria, "location");
});

test("SSH page shows the ordered decision workflow and key-connect step", { skip }, async () => {
  const sshPage = await browser.newPage();
  await sshPage.goto(`${BASE}#/p/ssh`, { waitUntil: "networkidle0" });
  await sshPage.waitForSelector("#ssh-detection-and-version-identification");

  const ids = await sshPage.$$eval(".step", els => els.map(e => e.id));
  assert.deepEqual(ids, [
    "ssh-01", "ssh-02", "ssh-10", "ssh-03", "ssh-04", "ssh-05",
    "ssh-06", "ssh-07", "ssh-08", "ssh-09", "ssh-12", "ssh-11"
  ]);
  const titles = await sshPage.$$eval(".step-title", els => els.map(e => e.textContent.trim()));
  assert.deepEqual(titles.slice(0, 4), [
    "Confirm the service and version", "Ask without authenticating",
    "Read the algorithm list", "Verbose connection trace"
  ]);
  assert.ok(titles.indexOf("Read the algorithm list") < titles.indexOf("One deliberate attempt, not a brute force"));

  const labels = await sshPage.$eval("#ssh-01 .fields", el =>
    [...el.querySelectorAll("dt")].map(dt => dt.textContent.trim()));
  assert.deepEqual(labels, [
    "Purpose", "Prerequisites", "Look for", "Success path", "Failure path",
    "Decision", "Next", "Common mistake", "Evidence"
  ]);

  const chips = await sshPage.$$eval(".section-nav .section-chip", els => els.map(e => e.textContent.trim()));
  assert.ok(chips.includes("1. Detection and version identification"), chips.join(" | "));
  assert.ok(chips.includes("3. Algorithm enumeration"), chips.join(" | "));
  assert.ok(chips.includes("11. Connect using the key"), chips.join(" | "));

  await sshPage.click("#pin-TARGET_IP");
  await sshPage.type("#pin-TARGET_IP", "10.10.10.55");
  const connect = await sshPage.$eval("#ssh-12 code[data-template]", el => ({
    template: el.dataset.template, text: el.textContent
  }));
  assert.equal(connect.template, "ssh -i <KEY_FILE> <USERNAME>@<TARGET_IP>");
  assert.match(connect.text, /10\.10\.10\.55/);
  assert.match(connect.text, /<KEY_FILE>/);
  const missing = await sshPage.$eval("#ssh-12 .missing", el => el.textContent);
  assert.match(missing, /KEY_FILE/);

  assert.equal(await sshPage.$eval('a[href="#/p/tunneling"]', a => a.getAttribute("href")), "#/p/tunneling");
  await sshPage.evaluate(() => document.querySelector('a[href="#/p/tunneling"]').click());
  await sshPage.waitForFunction(() => location.hash === "#/p/tunneling");
  await sshPage.waitForSelector("h1");
  assert.match(await sshPage.$eval("h1", el => el.textContent), /Tunneling/i);
  await sshPage.close();
});

test("Bleeding Edge page renders 25 ordered steps and non-copyable output", { skip }, async () => {
  const bePage = await browser.newPage();
  await bePage.goto(`${BASE}#/p/bleeding-edge`, { waitUntil: "networkidle0" });
  await bePage.waitForSelector("#bleeding-edge-nopac-samaccountname-spoofing");

  const ids = await bePage.$$eval(".step", els => els.map(e => e.id));
  assert.equal(ids.length, 25);
  assert.deepEqual(ids.slice(0, 3), ["bleeding-edge-01", "bleeding-edge-02", "bleeding-edge-03"]);
  assert.deepEqual(ids.slice(-3), ["bleeding-edge-23", "bleeding-edge-24", "bleeding-edge-25"]);

  const outputs = await bePage.$$eval(".output-block", els => els.map(e => ({
    lang: e.querySelector(".lang")?.textContent.trim(),
    copyButtons: e.querySelectorAll(".copy-btn").length,
    templates: e.querySelectorAll("code[data-template]").length,
    text: e.querySelector("code")?.textContent
  })));
  assert.equal(outputs.length, 21);
  for (const o of outputs) {
    assert.equal(o.lang, "output");
    assert.equal(o.copyButtons, 0, "output must not offer a copy button");
    assert.equal(o.templates, 0, "output must not be variable-substituted");
  }
  assert.ok(outputs.some(o => o.text.includes("<SNIP>")), "redaction marker must render literally");

  await bePage.click("#pin-ATTACKER_IP");
  await bePage.type("#pin-ATTACKER_IP", "10.10.14.9");
  const cmd = await bePage.$eval("#bleeding-edge-11 code[data-template]", el => el.textContent);
  assert.match(cmd, /10\.10\.14\.9/);
  assert.doesNotMatch(cmd, /<ATTACKER_IP>/);
  // The captured output beside it keeps the source's own addresses.
  const stepOut = await bePage.$eval("#bleeding-edge-11 .output-block code", el => el.textContent);
  assert.match(stepOut, /172\.16\.5\.225/);
  assert.doesNotMatch(stepOut, /10\.10\.14\.9/);

  const active = await bePage.$$eval(".nav-item.active", els => els.map(e => e.textContent.trim()));
  assert.equal(active.length, 1);
  assert.match(active[0], /Bleeding Edge/);
  await bePage.close();
});

test("Windows privesc page: phases, decision tree, finding helper and machine checklist", { skip }, async () => {
  const t = await browser.newPage();
  await t.setViewport({ width: 1440, height: 1000 });
  await t.goto(BASE, { waitUntil: "networkidle0" });
  await t.evaluate(() => localStorage.clear());
  await t.goto(`${BASE}#/p/windows-privesc`, { waitUntil: "networkidle0" });
  await t.waitForSelector(".step");

  // In-place upgrade: 88 steps, 11 phases, legacy IDs preserved.
  assert.equal(await t.$$eval(".step", els => els.length), 88);
  assert.deepEqual(await t.$$eval(".phase-kicker", els => els.map(e => e.textContent.trim())),
    Array.from({ length: 11 }, (_, i) => `Phase ${i + 1}`));
  assert.equal(await t.$eval("#windows-privesc-15 .step-title", e => e.textContent), "Registry key permissions");

  // Sidebar uses the short navTitle instead of the long page title.
  const nav = await t.$$eval(".nav-item.active", els => els.map(e => e.textContent.trim()));
  assert.equal(nav.length, 1);
  assert.match(nav[0], /Windows PrivEsc/);
  assert.doesNotMatch(nav[0], /Complete Command Reference/);

  // Workflow, decision tree and finding helper are rendered.
  assert.equal(await t.$$eval(".workflow-card", els => els.length), 11);
  const firstQuestion = await t.$eval(".tree-question", e => e.textContent.trim());
  assert.match(firstQuestion, /interactive or semi-interactive Windows shell/i);
  await t.evaluate(() => {
    [...document.querySelectorAll(".tree-option")].find(b => b.textContent.trim() === "Yes").click();
  });
  await t.waitForFunction(() => /SeImpersonatePrivilege/.test(document.querySelector(".tree-question")?.textContent || ""));
  assert.equal(await t.$$eval(".finding-row", els => els.length), 23);
  await t.type(".finding-filter", "ADCS");
  await wait(80);
  assert.equal(await t.$$eval(".finding-row", els => els.length), 1);
  await t.$eval(".finding-filter", e => { e.value = ""; e.dispatchEvent(new Event("input", { bubbles: true })); });

  // The checklist refuses to create progress without a machine.
  assert.match(await t.$eval(".check-warning p", e => e.textContent), /tracked per machine/i);
  assert.equal(await t.$$eval(".check-box", els => els.filter(e => e.disabled).length), 88);
  assert.equal(await t.evaluate(() => localStorage.getItem("oscp.machine")), null);

  // Create a machine, then toggle a checklist box; progress lands on that machine.
  await t.click("#openMachines");
  await t.waitForSelector("#machineName");
  await t.$eval("#machineName", e => { e.value = "WIN01"; });
  await t.click("#addMachine");
  await wait(150);
  await t.click("#closeQuick");
  await wait(120);
  assert.equal(await t.$$eval(".check-box", els => els.filter(e => e.disabled).length), 0);
  assert.ok(await t.$eval(".check-warning", e => e.hidden));
  assert.match(await t.$eval(".check-machine", e => e.textContent), /Tracking on WIN01/);
  await t.evaluate(() => document.querySelector(".check-box").click());
  await wait(150);
  assert.equal(await t.$$eval(".check-box:checked", els => els.length), 1);
  assert.ok(await t.$eval("#windows-privesc-01 .step-done", e => e.classList.contains("active")));
  assert.match(await t.$eval("#machineChip", e => e.textContent), /WIN01/);
  assert.match(await t.$eval("#machineChip", e => e.textContent), /1/);

  // Next action navigates to the referenced step.
  const nextLabel = await t.$eval("#windows-privesc-01 .next-action", e => e.textContent);
  assert.match(nextLabel, /Step 02/);
  await t.evaluate(() => document.querySelector("#windows-privesc-01 .next-action").click());
  await t.waitForFunction(() => document.getElementById("windows-privesc-02")?.classList.contains("flash"), { timeout: 3000 });

  // KALI_IP substitutes from ATTACKER_IP through the shared variable engine.
  await t.click("#openInputs");
  await t.waitForSelector("#drawerBody .drawer-group");
  const drawerText = await t.$eval("#drawerBody", e => e.innerText);
  assert.match(drawerText, /Attack IP/);
  assert.match(drawerText, /used on this view/i);
  await t.$eval("#pin-ATTACKER_IP", (e, v) => { e.value = v; e.dispatchEvent(new Event("input", { bubbles: true })); }, "10.10.14.9");
  await wait(150);
  const certutil = await t.$eval("#windows-privesc-138 code[data-template]", e => e.textContent);
  assert.match(certutil, /10\.10\.14\.9/);
  assert.doesNotMatch(certutil, /<KALI_IP>/);

  await t.close();
});

test("legacy Windows anchors route to the upgraded page", { skip }, async () => {
  const t = await browser.newPage();
  await t.setViewport({ width: 1400, height: 900 });
  await t.goto(`${BASE}#windows-privesc-services`, { waitUntil: "networkidle0" });
  await t.waitForSelector("#windows-privesc-phase-4 .step");
  const active = await t.$$eval(".nav-item.active", els => els.map(e => e.textContent.trim()));
  assert.equal(active.length, 1);
  assert.match(active[0], /Windows PrivEsc/);
  assert.ok(await t.evaluate(() => location.hash === "#windows-privesc-services"));
  assert.equal(await t.$eval(".section-chip.active", e => e.textContent.trim()), "Phase 4");

  // A legacy step anchor resolves to the same stable step inside the page.
  await t.goto(`${BASE}#windows-privesc-15`, { waitUntil: "networkidle0" });
  await t.waitForSelector("#windows-privesc-15");
  assert.equal(await t.$eval("#windows-privesc-15 .step-title", e => e.textContent), "Registry key permissions");
  await t.close();
});

test("no third-party requests", { skip }, async () => {
  assert.deepEqual(external, []);
  const notionLinks = await page.$$eval('a[href*="notion"]', els => els.map(a => a.href));
  assert.deepEqual(notionLinks, []);
});

test("offline reload works after the first visit", { skip }, async () => {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload({ waitUntil: "networkidle0" });
  await page.setOfflineMode(true);
  try {
    await page.reload({ waitUntil: "domcontentloaded" });
  } catch { /* reload can throw while offline; the SW should still answer */ }
  await page.waitForSelector(".step", { timeout: 10000 });
  const h1 = await page.$eval("h1", el => el.textContent);
  assert.ok(h1.length > 3);
  const offlinePill = await page.$eval("#netText", el => el.textContent);
  assert.match(offlinePill, /^Offline/);
  await page.setOfflineMode(false);
});

test("step titles render as plain text and alternative branches are labelled", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(`${BASE}#/p/post-exploitation`, { waitUntil: "networkidle0" });
  await t.waitForSelector("#post-exploitation-13 .step-title");
  const title = await t.$eval("#post-exploitation-13 .step-title", el => el.textContent);
  assert.equal(title, "psexec.py (SYSTEM, noisy)");
  const raw = await t.$$eval(".step-title", els => els.map(e => e.textContent).filter(x => /\]\(|`/.test(x)));
  assert.deepEqual(raw, [], "no step heading may show Markdown syntax");

  await t.goto(`${BASE}#/p/bleeding-edge`, { waitUntil: "networkidle0" });
  await t.waitForSelector("#bleeding-edge-15");
  const altBadge = await t.$eval("#bleeding-edge-15 .badges", el => el.innerText);
  assert.match(altBadge, /Alternative/i);
  const primaryBadge = await t.$eval("#bleeding-edge-16 .badges", el => el.innerText);
  assert.doesNotMatch(primaryBadge, /Alternative/i);
  await t.close();
});

test("every tagged service is reachable from the chip row", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(BASE, { waitUntil: "networkidle0" });
  await t.waitForSelector(".chip");
  const labels = await t.$$eval(".chip", els => els.map(e => e.innerText.split("\n")[0].trim()));
  for (const label of ["File Transfer", "Content Discovery", "Node Inspector", "Exam", "Notes", "Troubleshooting"]) {
    assert.ok(labels.includes(label), `chip row is missing ${label}`);
  }
  await t.goto(`${BASE}#/s/transfer`, { waitUntil: "networkidle0" });
  await t.waitForSelector("h1");
  assert.equal(await t.$$eval(".chip.active", els => els.length), 1);
  await t.close();
});

test("an unknown in-app hash falls back to a rendered service, not a mismatched page", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(`${BASE}#/p/nmap`, { waitUntil: "networkidle0" });
  await t.waitForSelector(".step");
  await t.evaluate(() => { location.hash = "#/p/does-not-exist"; });
  await t.waitForFunction(() => /SMB commands/.test(document.querySelector("h1")?.textContent || ""));
  assert.match(await t.$eval("h1", el => el.textContent), /SMB commands/);
  await t.close();
});

test("unspecified execution context is shown in readable form", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(`${BASE}#/p/active-directory`, { waitUntil: "networkidle0" });
  await t.waitForSelector("#active-directory-14");
  const badges = await t.$eval("#active-directory-14 .badges", el => el.innerText);
  assert.match(badges, /Context varies/i);
  assert.doesNotMatch(badges, /UNSPECIFIED/i);
  await t.close();
});

test("machine notes template keeps its command placeholders", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(`${BASE}#/p/machine-notes`, { waitUntil: "networkidle0" });
  await t.waitForSelector("#machine-notes-01");
  const codes = await t.$$eval(".code-block code", els => els.map(e => e.textContent));
  assert.ok(codes.includes("<command exactly as run>"));
  assert.ok(codes.every(c => c.trim().length > 0));
  await t.close();
});

test("mobile layout exposes the navigation toggle", { skip }, async () => {
  const mobile = await browser.newPage();
  await mobile.setViewport({ width: 390, height: 844, isMobile: true });
  await mobile.goto(BASE, { waitUntil: "networkidle0" });
  await mobile.waitForSelector(".step");
  const display = await mobile.$eval("#navToggle", el => getComputedStyle(el).display);
  assert.notEqual(display, "none");
  await mobile.click("#navToggle");
  assert.equal(await mobile.$eval("#sidebar", el => el.classList.contains("open")), true);
  await mobile.close();
});

test("command preview shows rendered text, risks and opt-in safe quoting", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(BASE, { waitUntil: "networkidle0" });
  await t.waitForSelector(".code-block .preview-btn");
  await t.click("#openInputs");
  await t.waitForSelector("#drawerBody .var-input input");
  const found = await t.$$eval("#drawerBody .var-input input", els => {
    const input = els.find(e => (e.getAttribute("aria-label") || "").includes("(PASSWORD)"));
    if (!input) return false;
    input.focus();
    return true;
  });
  assert.equal(found, true, "PASSWORD input not found in the drawer");
  await t.keyboard.type("p@ss 'word'");
  await t.click("#closeInputs");

  const opened = await t.evaluate(() => {
    const block = [...document.querySelectorAll(".code-block")]
      .find(b => b.querySelector("code[data-template]")?.dataset.template.includes("<PASSWORD>"));
    if (!block) return false;
    block.querySelector(".preview-btn").click();
    return true;
  });
  assert.equal(opened, true, "no command block using PASSWORD");
  await t.waitForSelector(".cmd-preview:not([hidden]) .preview-risk");
  const before = await t.evaluate(() => {
    const p = document.querySelector(".cmd-preview:not([hidden])");
    return {
      code: p.querySelector(".preview-code").textContent,
      risk: p.querySelector(".preview-risk").textContent,
      warned: !!p.querySelector(".preview-warn")
    };
  });
  assert.match(before.code, /p@ss 'word'/);
  assert.match(before.risk, /PASSWORD/);
  assert.equal(before.warned, false, "default preview must stay verbatim");

  await t.evaluate(() => document.querySelector(".cmd-preview:not([hidden]) .preview-toggle input").click());
  const after = await t.evaluate(() => {
    const p = document.querySelector(".cmd-preview:not([hidden])");
    return {
      code: p.querySelector(".preview-code").textContent,
      warn: p.querySelector(".preview-warn")?.textContent || ""
    };
  });
  assert.match(after.code, /'p@ss '\\''word'\\''/);
  assert.match(after.warn, /<PASSWORD>/);

  await t.evaluate(() => document.querySelector(".cmd-preview:not([hidden]) .btn.small").click());
  await wait(250);
  assert.equal(await t.evaluate(() => navigator.clipboard.readText()), after.code);
  await t.close();
});

test("validated inputs announce normalization instead of changing values silently", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(BASE, { waitUntil: "networkidle0" });
  await t.waitForSelector("#pin-TARGET_IP");
  await t.click("#pin-TARGET_IP");
  await t.keyboard.type("10.10.10.10x");
  await wait(80);
  const normalized = await t.evaluate(() => ({
    value: document.querySelector("#pin-TARGET_IP").value,
    warning: document.querySelector("#pin-TARGET_IP ~ .pin-error")?.textContent || "",
    shown: !document.querySelector("#pin-TARGET_IP ~ .pin-error")?.hidden,
    warnClass: document.querySelector("#pin-TARGET_IP ~ .pin-error")?.classList.contains("warn")
  }));
  assert.equal(normalized.value, "10.10.10.10");
  assert.equal(normalized.shown, true);
  assert.equal(normalized.warnClass, true);
  assert.match(normalized.warning, /Normalized to/);

  await t.click("#pin-TARGET_IP");
  await t.keyboard.down("Control");
  await t.keyboard.press("KeyA");
  await t.keyboard.up("Control");
  await t.keyboard.press("Backspace");
  await wait(80);
  const cleared = await t.evaluate(() => {
    const e = document.querySelector("#pin-TARGET_IP ~ .pin-error");
    return { value: document.querySelector("#pin-TARGET_IP").value, hidden: e?.hidden };
  });
  assert.equal(cleared.value, "");
  assert.equal(cleared.hidden, true);
  await t.close();
});

test("advanced search facets compose and drive the query box", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(BASE, { waitUntil: "networkidle0" });
  await typeQuery(t, "tool:nmap");
  await waitForResults(t);
  assert.match(await t.$eval("h1", e => e.textContent), /Results for/);
  assert.equal(await t.$eval("#facet-tool", e => e.value), "nmap");
  assert.ok(await t.$$eval(".search-hit", els => els.length) > 0);
  assert.ok(await t.$$eval(".search-hit .hit-reason", els => els.length) > 0);

  await t.select("#facet-proto", "smb");
  await wait(120);
  assert.match(await t.$eval("#search", e => e.value), /proto:"smb"/);
  assert.ok(await t.$$eval(".search-hit", els => els.length) > 0);
  assert.equal(await t.$eval("#facet-proto", e => e.value), "smb");
  await t.close();
});

test("exact command search navigates directly to the step", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(BASE, { waitUntil: "networkidle0" });
  await typeQuery(t, 'cmd:"nmap -sCV -p139,445 <TARGET_IP>"');
  await waitForResults(t);
  const hits = await t.$$eval(".search-hit", els => els.map(e => e.innerText));
  assert.ok(hits.length >= 1);
  assert.match(hits[0], /Confirm SMB and grab the version/);
  await t.click(".search-hit");
  await wait(350);
  assert.equal(await t.evaluate(() => location.hash), "#/p/smb");
  assert.equal(await t.evaluate(() => !!document.getElementById("smb-01")), true);
  assert.equal(await t.$eval("#smb-01", e => e.classList.contains("flash")), true);
  await t.close();
});

test("recent searches and frequent commands are sanitised before persistence", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(BASE, { waitUntil: "networkidle0" });
  await t.evaluate(() => localStorage.clear());
  await t.reload({ waitUntil: "networkidle0" });
  await t.click("#openInputs");
  await t.waitForSelector("#remember");
  await t.click("#remember");
  await t.click("#closeInputs");

  await typeQuery(t, '"Summer2026!SuperSecret"');
  await t.focus("#search");
  await t.keyboard.press("Enter");
  await typeQuery(t, "tool:nmap");
  await t.focus("#search");
  await t.keyboard.press("Enter");

  await t.evaluate(() => { location.hash = "#/p/smb"; });
  await wait(350);
  await t.waitForSelector(".code-block .copy-btn");
  await t.click(".code-block .copy-btn");
  await wait(200);

  await typeQuery(t, "");
  await t.click("#search");
  await wait(120);
  const suggestions = await t.$eval("#searchSuggest", e => e.innerText);
  assert.match(suggestions, /recent searches/i);
  assert.match(suggestions, /tool:nmap/);
  assert.match(suggestions, /frequent commands/i);
  assert.match(suggestions, /nmap -sCV/);
  assert.doesNotMatch(suggestions, /Summer2026/);

  const stored = await t.evaluate(() => localStorage.getItem("oscp.search") || "");
  assert.match(stored, /tool:nmap/);
  assert.match(stored, /nmap -sCV/);
  assert.doesNotMatch(stored, /Summer2026/);
  await t.close();
});

test("quick access favorites and notes persist only with opt-in", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(BASE, { waitUntil: "networkidle0" });
  await t.evaluate(() => localStorage.clear());
  await t.reload({ waitUntil: "networkidle0" });
  await t.evaluate(() => { location.hash = "#/p/smb"; });
  await wait(350);
  await t.waitForSelector(".step .step-fav");

  await t.click(".step .step-fav");
  assert.equal(await t.$eval(".step .step-fav", e => e.textContent), "★");
  assert.equal(await t.evaluate(() => localStorage.getItem("oscp.manage")), null);

  await t.click("#openInputs");
  await t.waitForSelector("#remember");
  await t.click("#remember");
  await t.click("#closeInputs");
  await wait(100);
  let stored = await t.evaluate(() => localStorage.getItem("oscp.manage") || "");
  assert.match(stored, /smb-01/);

  await t.click(".step .step-note");
  await t.waitForSelector("#noteEditor");
  await t.$eval("#noteEditor", (e, v) => { e.value = v; }, "password=Summer2026! next");
  await t.click("#saveNote");
  await wait(120);
  stored = await t.evaluate(() => localStorage.getItem("oscp.manage") || "");
  assert.match(stored, /password=\[redacted\]/);
  assert.doesNotMatch(stored, /Summer2026/);

  await t.click("#closeQuick");
  assert.equal(await t.$eval("#quickPanel", e => e.hidden), true);
  await t.click("#openQuick");
  await t.click('[data-tab="notes"]');
  await wait(120);
  assert.match(await t.$eval("#noteEditor", e => e.value), /password=\[redacted\]/);
  await t.close();
});

test("custom commands are sanitised, copied and recorded in history", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(BASE, { waitUntil: "networkidle0" });
  await t.evaluate(() => localStorage.clear());
  await t.reload({ waitUntil: "networkidle0" });
  await t.click("#openInputs");
  await t.waitForSelector("#remember");
  await t.click("#remember");
  await t.click("#closeInputs");

  await t.click("#openQuick");
  await t.waitForSelector('[data-tab="custom"]');
  await t.click('[data-tab="custom"]');
  await t.waitForSelector("#customTitle");
  await t.$eval("#customTitle", (e, v) => { e.value = v; }, "My check");
  await t.$eval("#customCode", (e, v) => { e.value = v; }, "password=Summer2026! whoami");
  await t.click("#addCustom");
  await wait(120);
  assert.match(await t.$eval("#quickBody", e => e.innerText), /My check/);
  const stored = await t.evaluate(() => localStorage.getItem("oscp.manage") || "");
  assert.match(stored, /My check/);
  assert.doesNotMatch(stored, /Summer2026/);

  await t.click(".quick-item .btn.small");
  await wait(150);
  await t.click('[data-tab="history"]');
  await wait(120);
  assert.match(await t.$eval("#quickBody", e => e.innerText), /password=/);
  await t.close();
});

test("turning opt-in off clears quick-access metadata", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(BASE, { waitUntil: "networkidle0" });
  await t.evaluate(() => localStorage.clear());
  await t.reload({ waitUntil: "networkidle0" });
  await t.evaluate(() => { location.hash = "#/p/smb"; });
  await wait(350);
  await t.waitForSelector(".step .step-fav");

  await t.click("#openInputs");
  await t.waitForSelector("#remember");
  await t.click("#remember");
  await t.click("#closeInputs");
  await t.click(".step .step-fav");
  await wait(100);
  assert.ok(await t.evaluate(() => localStorage.getItem("oscp.manage")));

  await t.click("#openInputs");
  await t.waitForSelector("#remember");
  await t.click("#remember");
  await t.click("#closeInputs");
  await wait(100);
  assert.equal(await t.evaluate(() => localStorage.getItem("oscp.manage")), null);
  assert.equal(await t.$eval(".step .step-fav", e => e.textContent), "☆");
  await t.close();
});

test("machine workspace tracks step progress and survives reload with opt-in", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(BASE, { waitUntil: "networkidle0" });
  await t.evaluate(() => localStorage.clear());
  await t.reload({ waitUntil: "networkidle0" });
  await t.evaluate(() => { location.hash = "#/p/smb"; });
  await wait(350);
  await t.waitForSelector("#openMachines");

  await t.click("#openMachines");
  await t.waitForSelector("#machineName");
  await t.$eval("#machineName", (e, v) => { e.value = v; }, "DC01");
  await t.$eval("#machineHost", (e, v) => { e.value = v; }, "10.10.10.10");
  await t.$eval("#machineRole", (e, v) => { e.value = v; }, "AD DC");
  await t.click("#addMachine");
  await wait(120);
  assert.match(await t.$eval("#machineChip", e => e.innerText), /DC01/);
  assert.equal(await t.evaluate(() => localStorage.getItem("oscp.machine")), null);

  await t.click("#closeQuick");
  await t.click(".step .step-done");
  await wait(120);
  assert.equal(await t.$eval(".step .step-done", e => e.textContent), "✓");
  assert.match(await t.$eval("#machineChip", e => e.innerText), /1/);

  await t.click("#openInputs");
  await t.waitForSelector("#remember");
  await t.click("#remember");
  await t.click("#closeInputs");
  await wait(120);
  const stored = await t.evaluate(() => localStorage.getItem("oscp.machine") || "");
  assert.match(stored, /smb-01/);

  await t.reload({ waitUntil: "networkidle0" });
  await wait(350);
  assert.match(await t.$eval("#machineChip", e => e.innerText), /DC01/);
  assert.equal(await t.$eval(".step .step-done", e => e.textContent), "✓");
  await t.close();
});

test("machine notes are sanitised and the host can prime TARGET_IP", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(BASE, { waitUntil: "networkidle0" });
  await t.evaluate(() => localStorage.clear());
  await t.reload({ waitUntil: "networkidle0" });
  await t.evaluate(() => { location.hash = "#/p/smb"; });
  await wait(350);
  await t.click("#openInputs");
  await t.waitForSelector("#remember");
  await t.click("#remember");
  await t.click("#closeInputs");

  await t.click("#openMachines");
  await t.waitForSelector("#machineName");
  await t.$eval("#machineName", (e, v) => { e.value = v; }, "WS01");
  await t.$eval("#machineHost", (e, v) => { e.value = v; }, "10.10.10.20");
  await t.click("#addMachine");
  await wait(120);
  await t.$eval("#machineEditNotes", (e, v) => { e.value = v; }, "password=Summer2026! next");
  await t.click("#saveMachine");
  await wait(120);
  const stored = await t.evaluate(() => localStorage.getItem("oscp.machine") || "");
  assert.match(stored, /password=\[redacted\]/);
  assert.doesNotMatch(stored, /Summer2026/);

  await t.click("#useMachineHost");
  await wait(150);
  assert.equal(await t.$eval("#pin-TARGET_IP", e => e.value), "10.10.10.20");
  assert.match(await t.$eval("#smb-01 code", e => e.textContent), /10\.10\.10\.20/);
  await t.close();
});

test("turning opt-in off clears the machine workspace", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(BASE, { waitUntil: "networkidle0" });
  await t.evaluate(() => localStorage.clear());
  await t.reload({ waitUntil: "networkidle0" });
  await t.evaluate(() => { location.hash = "#/p/smb"; });
  await wait(350);
  await t.click("#openInputs");
  await t.waitForSelector("#remember");
  await t.click("#remember");
  await t.click("#closeInputs");
  await t.click("#openMachines");
  await t.waitForSelector("#machineName");
  await t.$eval("#machineName", (e, v) => { e.value = v; }, "DC01");
  await t.click("#addMachine");
  await wait(100);
  await t.click("#closeQuick");
  assert.ok(await t.evaluate(() => localStorage.getItem("oscp.machine")));

  await t.click("#openInputs");
  await t.waitForSelector("#remember");
  await t.click("#remember");
  await t.click("#closeInputs");
  await wait(120);
  assert.equal(await t.evaluate(() => localStorage.getItem("oscp.machine")), null);
  assert.match(await t.$eval("#machineChip", e => e.innerText), /No machine/);
  assert.equal(await t.$eval(".step .step-done", e => e.textContent), "○");
  await t.close();
});

test("guided mode walks the service one step at a time using handbook prompts", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(BASE, { waitUntil: "networkidle0" });
  await t.waitForSelector("#guideToggle");
  await t.click("#guideToggle");
  await t.waitForSelector("#guideNext");

  assert.match(await t.$eval("h1", e => e.textContent), /step 1 of \d+/);
  assert.equal(await t.evaluate(() => !!document.getElementById("guide-smb-01")), true);
  const labels = await t.$$eval(".guide-fields dt", els => els.map(e => e.textContent));
  assert.ok(labels.includes("Look for"));
  assert.ok(labels.includes("Decision"));
  assert.ok(labels.includes("Next"));
  assert.match(await t.$eval(".guide-step .code-block code", e => e.textContent), /nmap/);

  await t.click("#guideNext");
  await wait(120);
  assert.match(await t.$eval("h1", e => e.textContent), /step 2 of \d+/);
  assert.equal(await t.evaluate(() => !!document.getElementById("guide-smb-02")), true);
  await t.click("#guidePrev");
  await wait(120);
  assert.match(await t.$eval("h1", e => e.textContent), /step 1 of \d+/);

  await t.keyboard.press("ArrowRight");
  await wait(120);
  assert.match(await t.$eval("h1", e => e.textContent), /step 2 of \d+/);
  await t.keyboard.press("ArrowLeft");
  await wait(120);
  assert.match(await t.$eval("h1", e => e.textContent), /step 1 of \d+/);

  await t.click("#guideExit");
  await wait(120);
  assert.equal(await t.evaluate(() => !!document.getElementById("guideNext")), false);
  assert.equal(await t.evaluate(() => !!document.getElementById("pageTitle")), true);
  await t.close();
});

test("guided mode uses machine progress and auto-advances on done", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(BASE, { waitUntil: "networkidle0" });
  await t.evaluate(() => localStorage.clear());
  await t.reload({ waitUntil: "networkidle0" });
  await t.click("#openInputs");
  await t.waitForSelector("#remember");
  await t.click("#remember");
  await t.click("#closeInputs");
  await t.click("#openMachines");
  await t.waitForSelector("#machineName");
  await t.$eval("#machineName", (e, v) => { e.value = v; }, "DC01");
  await t.click("#addMachine");
  await wait(120);
  await t.click("#closeQuick");

  await t.click("#guideToggle");
  await t.waitForSelector("#guideDone");
  assert.match(await t.$eval("#machineChip", e => e.innerText), /0/);
  await t.click("#guideDone");
  await wait(150);
  assert.match(await t.$eval("h1", e => e.textContent), /step 2 of \d+/);
  assert.match(await t.$eval("#machineChip", e => e.innerText), /1/);

  await t.click("#guidePrev");
  await wait(120);
  assert.match(await t.$eval("#guideDone", e => e.textContent), /Done — undo/);
  await t.click("#guideDone");
  await wait(120);
  assert.match(await t.$eval("h1", e => e.textContent), /step 1 of \d+/);
  assert.match(await t.$eval("#machineChip", e => e.innerText), /0/);
  await t.close();
});

test("searching exits guided mode instead of mixing two views", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(BASE, { waitUntil: "networkidle0" });
  await t.waitForSelector("#guideToggle");
  await t.click("#guideToggle");
  await t.waitForSelector("#guideNext");
  await typeQuery(t, "tool:nmap");
  await waitForResults(t);
  await wait(120);
  assert.equal(await t.evaluate(() => !!document.getElementById("guideNext")), false);
  assert.match(await t.$eval("h1", e => e.textContent), /Results for/);
  await t.close();
});

test("evidence attaches to a machine, shows on its step and survives reload with opt-in", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(BASE, { waitUntil: "networkidle0" });
  await t.evaluate(() => localStorage.clear());
  await t.reload({ waitUntil: "networkidle0" });
  await t.evaluate(() => { location.hash = "#/p/smb"; });
  await wait(350);

  await t.click("#openInputs");
  await t.waitForSelector("#remember");
  await t.click("#remember");
  await t.click("#closeInputs");
  await t.click("#openMachines");
  await t.waitForSelector("#machineName");
  await t.$eval("#machineName", (e, v) => { e.value = v; }, "DC01");
  await t.click("#addMachine");
  await wait(120);
  await t.click("#closeQuick");

  await t.click(".step .step-evidence");
  await t.waitForSelector("#evidenceStep");
  assert.equal(await t.$eval("#evidenceStep", e => e.value), "smb-01");
  await t.$eval("#evidenceType", e => { e.value = "result"; });
  await t.$eval("#evidenceDetail", (e, v) => { e.value = v; }, "Share list returned two entries");
  await t.click("#addEvidence");
  await wait(150);

  assert.match(await t.$eval(".step .step-evidence", e => e.textContent), /▣1/);
  const stored = await t.evaluate(() => localStorage.getItem("oscp.evidence") || "");
  assert.match(stored, /Share list returned two entries/);
  assert.match(stored, /DC01|m-[a-z0-9-]+/);
  assert.equal(await t.evaluate(() => JSON.parse(localStorage.getItem("oscp.evidence") || "{}").records[0].stepId), "smb-01");

  await t.click("#closeQuick");
  await t.reload({ waitUntil: "networkidle0" });
  await wait(350);
  assert.match(await t.$eval("#machineChip", e => e.innerText), /DC01/);
  assert.match(await t.$eval(".step .step-evidence", e => e.textContent), /▣1/);
  await t.close();
});

test("evidence redacts secrets before storage and does not change step status", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(BASE, { waitUntil: "networkidle0" });
  await t.evaluate(() => localStorage.clear());
  await t.reload({ waitUntil: "networkidle0" });
  await t.evaluate(() => { location.hash = "#/p/smb"; });
  await wait(350);

  const before = await t.$eval(".step .badge.b-run + .badge", e => e.textContent);
  await t.click("#openInputs");
  await t.waitForSelector("#remember");
  await t.click("#remember");
  await t.click("#closeInputs");
  await t.click("#openMachines");
  await t.waitForSelector("#machineName");
  await t.$eval("#machineName", (e, v) => { e.value = v; }, "WS01");
  await t.click("#addMachine");
  await wait(120);
  await t.click("#closeQuick");

  await t.click(".step .step-evidence");
  await t.waitForSelector("#evidenceDetail");
  await t.$eval("#evidenceDetail", (e, v) => {
    e.value = v;
  }, "password=Summer2026! token=abcdef1234567890 hash=AABBCCDDEEFF00112233445566778899 Authorization: Bearer secretvalue");
  await t.click("#addEvidence");
  await wait(150);

  const stored = await t.evaluate(() => localStorage.getItem("oscp.evidence") || "");
  assert.doesNotMatch(stored, /Summer2026/);
  assert.doesNotMatch(stored, /AABBCC/);
  assert.doesNotMatch(stored, /Bearer secretvalue/i);
  assert.match(stored, /\[redacted\]/);
  assert.equal(await t.$eval(".step .badge.b-run + .badge", e => e.textContent), before);
  await t.close();
});

test("evidence without a machine stays in session and opt-out clears stored records", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(BASE, { waitUntil: "networkidle0" });
  await t.evaluate(() => localStorage.clear());
  await t.reload({ waitUntil: "networkidle0" });
  await t.evaluate(() => { location.hash = "#/p/smb"; });
  await wait(350);

  await t.click(".step .step-evidence");
  await t.waitForSelector("#evidenceDetail");
  await t.$eval("#evidenceDetail", (e, v) => { e.value = v; }, "Session note only");
  await t.click("#addEvidence");
  await wait(120);
  assert.match(await t.$eval(".step .step-evidence", e => e.textContent), /▣1/);
  assert.equal(await t.evaluate(() => localStorage.getItem("oscp.evidence")), null);

  await t.click("#closeQuick");
  await t.click("#openInputs");
  await t.waitForSelector("#remember");
  await t.click("#remember");
  await t.click("#closeInputs");
  await t.click("#openMachines");
  await t.waitForSelector("#machineName");
  await t.$eval("#machineName", (e, v) => { e.value = v; }, "DC01");
  await t.click("#addMachine");
  await wait(120);
  await t.click("#closeQuick");
  await t.click(".step .step-evidence");
  await t.waitForSelector("#evidenceDetail");
  await t.$eval("#evidenceDetail", (e, v) => { e.value = v; }, "Persisted note");
  await t.click("#addEvidence");
  await wait(120);
  assert.ok(await t.evaluate(() => localStorage.getItem("oscp.evidence")));

  await t.click("#closeQuick");
  await t.click("#openInputs");
  await t.waitForSelector("#remember");
  await t.click("#remember");
  await t.click("#closeInputs");
  await wait(120);
  assert.equal(await t.evaluate(() => localStorage.getItem("oscp.evidence")), null);
  assert.equal(await t.$eval(".step .step-evidence", e => e.textContent), "▣");
  await t.close();
});

test("keyboard shortcuts expose help and open panels outside fields", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(BASE, { waitUntil: "networkidle0" });
  await t.evaluate(() => { document.activeElement?.blur?.(); });

  await t.keyboard.type("?");
  await t.waitForSelector("#shortcutsDialog[open]");
  assert.match(await t.$eval("#shortcutsDialog", e => e.innerText), /Focus search/);
  await t.keyboard.press("Escape");
  await wait(100);
  assert.equal(await t.evaluate(() => document.getElementById("shortcutsDialog").open), false);

  await t.keyboard.press("m");
  await wait(100);
  assert.equal(await t.evaluate(() => !document.getElementById("quickPanel").hidden), true);
  await t.waitForSelector("#machineName");
  await t.keyboard.press("Escape");
  await wait(100);
  assert.equal(await t.evaluate(() => document.getElementById("quickPanel").hidden), true);

  await t.keyboard.press("i");
  await wait(100);
  assert.equal(await t.evaluate(() => !document.getElementById("drawer").hidden), true);
  await t.waitForSelector("#remember");
  await t.keyboard.press("Escape");
  await wait(100);
  assert.equal(await t.evaluate(() => document.getElementById("drawer").hidden), true);
  await t.close();
});

test("closing Quick access returns focus to the button that opened it", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(BASE, { waitUntil: "networkidle0" });
  await t.evaluate(() => { location.hash = "#/p/smb"; });
  await wait(350);
  await t.click(".step .step-evidence");
  await t.waitForSelector("#quickPanel:not([hidden])");
  await t.keyboard.press("Escape");
  await wait(100);
  assert.match(await t.evaluate(() => document.activeElement.className), /step-evidence/);
  await t.close();
});

test("search suggestions can be selected with ArrowDown and Enter", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(BASE, { waitUntil: "networkidle0" });
  await t.evaluate(() => {
    localStorage.clear();
    localStorage.setItem("oscp.remember", "1");
    localStorage.setItem("oscp.search", JSON.stringify({ recent: ["tool:nmap"], frequent: {} }));
  });
  await t.reload({ waitUntil: "networkidle0" });
  await t.focus("#search");
  await t.waitForSelector(".suggest-item");
  assert.match(await t.$eval(".suggest-item", e => e.textContent), /tool:nmap/);

  await t.keyboard.press("ArrowDown");
  await wait(80);
  assert.equal(await t.$eval(".suggest-item.active", e => e.textContent), "tool:nmap");
  await t.keyboard.press("Enter");
  await waitForResults(t);
  assert.equal(await t.$eval("#search", e => e.value), "tool:nmap");
  assert.match(await t.$eval("h1", e => e.textContent), /Results for/);
  await t.close();
});

test("service shortcuts remain visible while reading a long page", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(BASE, { waitUntil: "networkidle0" });
  await t.evaluate(() => { location.hash = "#/p/smb"; });
  await wait(350);
  assert.equal(await t.$eval("#serviceBar", e => getComputedStyle(e).position), "sticky");
  await t.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await wait(180);
  const state = await t.$eval("#serviceBar", e => ({
    top: e.getBoundingClientRect().top,
    bar: parseFloat(document.documentElement.style.getPropertyValue("--topbar-h") || "0")
  }));
  assert.ok(state.top >= 0 && state.top <= state.bar + 2, `service bar top ${state.top}, topbar ${state.bar}`);
  await t.close();
});

test("pivoting page keeps 75 stable steps and exposes its reference sections", { skip }, async () => {
  const t = await browser.newPage();
  await t.goto(`${BASE}#/p/tunneling`, { waitUntil: "networkidle0" });
  await t.waitForSelector("#tunneling-01");

  const ids = await t.$$eval(".step", els => els.map(e => e.id));
  assert.equal(ids.length, 75);
  assert.equal(ids[0], "tunneling-12");
  assert.equal(ids[ids.length - 1], "tunneling-75");

  const chips = await t.$$eval(".section-nav .section-chip", els => els.map(e => e.textContent.trim()));
  for (const label of [
    "1. Quick Pivoting Decision Tree", "13. Troubleshooting", "15. Quick Reference Table"
  ]) assert.ok(chips.includes(label), `${label} missing from ${chips.join(" | ")}`);

  const fieldMap = await t.$eval("#tunneling-01 .fields", dl => {
    const out = {};
    const nodes = [...dl.children];
    for (let i = 0; i < nodes.length; i += 2) out[nodes[i].textContent] = nodes[i + 1].textContent;
    return out;
  });
  assert.ok("Initiator" in fieldMap, Object.keys(fieldMap).join(" | "));
  assert.match(fieldMap.Initiator, /PIVOT_IP/);
  assert.doesNotMatch(fieldMap.Prerequisites, /Initiator/);

  await t.click("#openInputs");
  await t.waitForSelector("#drawerBody .drawer-group");
  const used = await t.$eval("#drawerBody", e => e.innerText);
  assert.match(used, /used on this view/i);
  assert.match(used, /<SOCKS_PORT>/);
  assert.match(used, /<INTERNAL_SUBNET>/);
  await t.close();
});
