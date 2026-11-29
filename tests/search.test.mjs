import test from "node:test";
import assert from "node:assert/strict";
import {
  parseSearchQuery, canonicalizeFacetValue, buildSearchIndex, searchWithIndex
} from "../assets/search.js";
import { searchAll } from "../assets/engine.js";

function step(id, title, code, over = {}) {
  return {
    type: "step", id, n: id.slice(-2), title,
    priority: "Core", status: "Syntax Checked", runOn: "kali",
    commands: [{ lang: "bash", code }], outputs: [],
    fields: { lookFor: "", decision: "", next: "", mistake: "", evidence: "" },
    notes: "", tags: [], ...over
  };
}

const pages = [
  {
    slug: "smb", title: "SMB — Complete Command Reference", icon: "▤",
    sections: [{ title: "Enumeration", blocks: [
      step("smb-01", "List shares", "smbclient -L <TARGET_IP>", { tags: ["smb"] }),
      step("smb-02", "Authenticated share check", "nxc smb <TARGET_IP> -u <USERNAME> -p <PASSWORD>", { tags: ["smb"] }),
      step("smb-03", "Share notes", "echo smb notes", { tags: ["smb"], priority: "Conditional" })
    ] }]
  },
  {
    slug: "windows-privesc", title: "Windows Privilege Escalation", icon: "▤",
    sections: [{ title: "Privilege escalation", blocks: [
      step("win-01", "Check privileges", "whoami /priv", {
        runOn: "windows", tags: ["windows", "privesc"],
        status: "Documented", priority: "Conditional"
      })
    ] }]
  },
  {
    slug: "tunneling", title: "Tunneling & Pivoting", icon: "▤",
    sections: [{ title: "Pivoting", blocks: [
      step("tunnel-01", "Start SOCKS proxy", "ssh -D 1080 <PIVOT_IP>", {
        tags: ["pivoting", "ssh"], priority: "Advanced"
      })
    ] }]
  }
];

const tools = [
  {
    id: "nmap", name: "Nmap", executable: "nmap", os: "Kali / Linux",
    category: "enumeration", steps: ["smb-01"]
  },
  {
    id: "netexec", name: "NetExec", executable: "nxc", os: "Kali / Linux",
    category: "enumeration", steps: ["smb-02"]
  },
  {
    id: "ssh", name: "OpenSSH", executable: "ssh", os: "Kali / Linux",
    category: "pivoting", steps: ["tunnel-01"]
  }
];

const index = buildSearchIndex(pages, tools);

test("parseSearchQuery separates text, phrases, exact commands and facets", () => {
  const p = parseSearchQuery('tool:nmap proto:smb "nmap -sCV" cmd:"nmap -sS -p 22" version');
  assert.deepEqual(p.filters.tool, ["nmap"]);
  assert.deepEqual(p.filters.proto, ["smb"]);
  assert.deepEqual(p.phrases, ["nmap -sCV"]);
  assert.deepEqual(p.exactCommands, ["nmap -sS -p 22"]);
  assert.deepEqual(p.terms, ["version"]);
  assert.equal(p.active, true);
  assert.equal(parseSearchQuery("  ").active, false);
});

test("facet aliases normalise to index labels", () => {
  assert.equal(canonicalizeFacetValue("os", "kali"), "kali / linux");
  assert.equal(canonicalizeFacetValue("os", "WIN"), "windows");
  assert.equal(canonicalizeFacetValue("phase", "privesc"), "privilege escalation");
  assert.equal(canonicalizeFacetValue("phase", "pivot"), "pivoting");
  assert.equal(canonicalizeFacetValue("priority", "Conditional"), "conditional");
});

test("exact command matching ranks a literal command above other text matches", () => {
  const r = searchWithIndex(index, 'smb cmd:"echo smb notes"', { limit: 0 });
  assert.equal(r.total, 1);
  assert.equal(r.results[0].id, "smb-03");
  assert.ok(r.results[0].reasons.includes("exact command"));
  assert.ok(r.results[0].score >= 120);
});

test("quoted phrases require an exact substring, not just all words", () => {
  const exact = searchWithIndex(index, '"Authenticated share"', { limit: 0 });
  assert.deepEqual(exact.results.map(r => r.id), ["smb-02"]);
  const loose = searchWithIndex(index, "share authenticated", { limit: 0 });
  assert.ok(loose.results.some(r => r.id === "smb-02"));
});

test("tool, protocol, OS, phase and technique facets compose", () => {
  assert.deepEqual(searchWithIndex(index, "tool:nmap", { limit: 0 }).results.map(r => r.id), ["smb-01"]);
  assert.deepEqual(searchWithIndex(index, "proto:smb tech:enumeration", { limit: 0 }).results.map(r => r.id), ["smb-01", "smb-02"]);
  assert.deepEqual(searchWithIndex(index, "os:windows phase:privesc", { limit: 0 }).results.map(r => r.id), ["win-01"]);
  assert.deepEqual(searchWithIndex(index, "tech:pivoting proto:ssh", { limit: 0 }).results.map(r => r.id), ["tunnel-01"]);
  assert.equal(searchWithIndex(index, "os:windows proto:smb", { limit: 0 }).total, 0);
});

test("repeated facet values act as OR and different facets act as AND", () => {
  const r = searchWithIndex(index, "tool:nmap,netexec proto:smb", { limit: 0 });
  assert.deepEqual(r.results.map(x => x.id).sort(), ["smb-01", "smb-02"]);
});

test("results can be capped while the total remains accurate", () => {
  const big = {
    pages: [0, 1, 2].map(i => ({
      slug: `p${i}`, title: `Page ${i}`,
      sections: [{ title: "S", blocks: Array.from({ length: 120 }, (_, n) =>
        step(`p${i}-${String(n).padStart(2, "0")}`, `Step ${n}`, `echo step ${n}`)) }]
    })),
    tools: []
  };
  const bigIndex = buildSearchIndex(big.pages, big.tools);
  const r = searchWithIndex(bigIndex, "step", { limit: 25 });
  assert.equal(r.results.length, 25);
  assert.equal(r.total, 360);
  assert.equal(searchWithIndex(bigIndex, "step", { limit: 0 }).results.length, 360);
});

test("the precomputed index handles thousands of steps without rebuilding", () => {
  const many = Array.from({ length: 2500 }, (_, i) =>
    step(`bulk-${String(i).padStart(4, "0")}`, `Bulk step ${i}`, `nmap -sV 10.0.0.${i % 254}`, { tags: ["bulk"] }));
  const bulkIndex = buildSearchIndex(
    [{ slug: "bulk", title: "Bulk", sections: [{ title: "S", blocks: many }] }],
    [{ id: "nmap", name: "Nmap", executable: "nmap", os: "Kali / Linux", category: "enumeration", steps: [] }]
  );
  const started = Date.now();
  for (let i = 0; i < 10; i++) {
    const r = searchWithIndex(bulkIndex, 'tool:nmap "nmap -sV" bulk', { limit: 50 });
    assert.equal(r.total, 2500);
    assert.equal(r.results.length, 50);
  }
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 3000, `10 searches over 2500 steps took ${elapsed}ms`);
});

test("searchAll remains compatible for callers that only pass pages", () => {
  const hits = searchAll(pages, "priv whoami");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].step.id, "win-01");
  assert.equal(searchAll(pages, "x").length, 0);
});
