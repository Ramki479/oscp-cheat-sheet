import {
  VARS_STORAGE_KEY,
  TARGETS_STORAGE_KEY,
  SECRETS_OPT_IN_KEY,
  createVarsStore,
  detectPlaceholders,
  resolveSegments,
  sortTokensForDisplay
} from "../assets/vars-store.js?v=5";

const VAULT_PINNED = [
  { token: "TARGET_IP", label: "RHOST", placeholder: "10.129.2.48" },
  { token: "ATTACKER_IP", label: "LHOST", placeholder: "10.10.14.5" },
  { token: "DOMAIN", label: "DOMAIN", placeholder: "corp.local" },
  { token: "TARGET_PORT", label: "PORT", placeholder: "80", cls: "port" },
  { token: "LOCAL_PORT", label: "LPORT", placeholder: "4444", cls: "port" },
  { token: "TARGET_NAME", label: "TITLE", placeholder: "box-name" }
];

const TABS_STORAGE_KEY = "htb_vault_open_tabs_v1";
const MAX_OPEN_TABS = 20;

const state = {
  index: null,
  store: null,
  pageCache: new Map(),
  currentPage: null,
  currentPageTokens: [],
  pageVarsCollapsed: false,
  tabs: [], // [{ slug, title }]
  draggingTabSlug: null,
  query: "",
  showAllVars: false,
  openGroups: new Set()
};

// In-place live updaters registered during renderNote() so typing never
// destroys scroll position, checked boxes, or focused inputs.
let codeBindings = [];
let inlineBindings = [];
let pageBarUpdater = null;
let targetBadgeEl = null;

const $ = (sel, root = document) => root.querySelector(sel);

function el(tag, props, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null || child === false) continue;
    node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

let toastTimer = null;
function showToast(msg) {
  const toast = $("#toast");
  toast.textContent = msg;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
}

function copyText(text, missing) {
  const done = () => {
    if (missing?.length) showToast(`Copied (missing: ${missing.join(", ")})`);
    else showToast("Command copied");
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
  } else {
    fallbackCopy(text, done);
  }
}

function fallbackCopy(text, cb) {
  const ta = el("textarea", { value: text });
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.value = text;
  ta.select();
  try { document.execCommand("copy"); } catch {}
  ta.remove();
  cb();
}

/** Sync all inputs bound to a token EXCEPT the element currently being typed in. */
function syncInputsForToken(token, sourceEl = null) {
  const store = state.store;
  const val = store.rawInputs[token] ?? store.values[token] ?? "";
  const errMsg = store.invalid[token] || "";
  const eff = store.effectiveValues();
  const isSet = Boolean(store.values[token] || (token === "SUBNET" && eff.SUBNET));

  document.querySelectorAll(`[data-var-input="${token}"]`).forEach((inp) => {
    if (inp !== sourceEl && inp.value !== val) inp.value = val;
    const wrap = inp.closest("[data-var-wrap]");
    if (wrap) {
      wrap.classList.toggle("invalid", Boolean(errMsg));
      wrap.classList.toggle("is-set", !errMsg && isSet);
      wrap.classList.toggle("is-miss", !errMsg && !isSet);
      wrap.title = errMsg || `<${token}>`;
    }
    const errEl = wrap?.querySelector("[data-var-err]");
    if (errEl) errEl.textContent = errMsg;
  });
}

function handleVarChange(token, rawValue, sourceEl = null) {
  state.store.set(token, rawValue);
  syncInputsForToken(token, sourceEl);
  if (token === "TARGET_IP") syncInputsForToken("SUBNET", sourceEl);
  updateLiveBindings();
}

const ROW_LANGS = new Set(["bash", "sh", "zsh", "shell", "powershell", "ps1", "cmd", "bat", "console"]);

/**
 * Quote-safe splitter separating an executable command from its trailing inline
 * `# comment` (never splits inside single/double quotes or comment-only lines).
 */
function splitInlineComment(line, lang = "bash") {
  const trimmed = line.trim();
  if (!trimmed) return { kind: "blank", cmd: "", comment: "" };
  if (trimmed.startsWith("#")) return { kind: "comment", cmd: "", comment: trimmed };
  if ((lang === "cmd" || lang === "bat") && /^(?:REM\b|::)/i.test(trimmed)) {
    return { kind: "comment", cmd: "", comment: trimmed };
  }

  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (escaped) { escaped = false; continue; }
    if (ch === "\\" && !inSingle) { escaped = true; continue; }
    if (ch === "'" && !inDouble) { inSingle = !inSingle; continue; }
    if (ch === '"' && !inSingle) { inDouble = !inDouble; continue; }
    if (!inSingle && !inDouble && ch === "#") {
      const prev = i > 0 ? line[i - 1] : "";
      if (prev === " " || prev === "\t") {
        const cmd = line.slice(0, i).trimEnd();
        const comment = line.slice(i).trim();
        if (cmd.trim()) return { kind: "cmd", cmd, comment };
      }
    }
  }
  return { kind: "cmd", cmd: line.trimEnd(), comment: "" };
}

function appendHighlightedSegments(targetEl, res) {
  targetEl.innerHTML = "";
  for (const seg of res.segments) {
    if (seg.type === "live") {
      targetEl.appendChild(el("mark", { class: "tok-live", title: `<${seg.token}>`, text: seg.value }));
    } else if (seg.type === "miss") {
      targetEl.appendChild(el("mark", { class: "tok-miss", title: `Set <${seg.token}> above or in Manage Variables`, text: seg.raw }));
    } else {
      targetEl.appendChild(document.createTextNode(seg.value));
    }
  }
}

function updateLiveBindings() {
  const store = state.store;
  const values = store.effectiveValues();

  // Update note header target badge
  if (targetBadgeEl) {
    if (values.TARGET_NAME) {
      targetBadgeEl.textContent = values.TARGET_NAME;
      targetBadgeEl.hidden = false;
    } else {
      targetBadgeEl.hidden = true;
    }
  }

  // Update all code blocks in place
  for (const bind of codeBindings) {
    if (bind.rowMode) {
      let totalLive = 0;
      const missingSet = new Set();
      const plainCmds = [];
      for (const r of bind.rows) {
        const res = resolveSegments(r.rawCmd, values, store.aliasIndex);
        r.lastResult = res;
        appendHighlightedSegments(r.codeEl, res);
        totalLive += res.liveCount;
        res.missing.forEach((m) => missingSet.add(m));
        plainCmds.push(res.text);
      }
      const missing = [...missingSet];
      bind.lastResult = { text: plainCmds.join("\n"), missing, liveCount: totalLive };

      bind.metaEl.innerHTML = "";
      if (totalLive > 0) bind.metaEl.appendChild(el("span", { class: "vault-pill-live", text: `${totalLive} live` }));
      if (missing.length > 0) bind.metaEl.appendChild(el("span", { class: "vault-pill-miss", text: `${missing.length} unset` }));
      bind.metaEl.appendChild(bind.copyBtn);

      if (missing.length) {
        bind.missingEl.textContent = `Unset variables: ${missing.map((t) => `<${t}>`).join(", ")}`;
        bind.missingEl.hidden = false;
      } else {
        bind.missingEl.hidden = true;
      }
      continue;
    }

    const res = resolveSegments(bind.rawCode, values, store.aliasIndex);
    bind.lastResult = res;
    appendHighlightedSegments(bind.codeEl, res);

    bind.metaEl.innerHTML = "";
    if (res.liveCount > 0) bind.metaEl.appendChild(el("span", { class: "vault-pill-live", text: `${res.liveCount} live` }));
    if (res.missing.length > 0) bind.metaEl.appendChild(el("span", { class: "vault-pill-miss", text: `${res.missing.length} unset` }));
    bind.metaEl.appendChild(bind.copyBtn);

    if (res.missing.length) {
      bind.missingEl.textContent = `Unset variables: ${res.missing.map((t) => `<${t}>`).join(", ")}`;
      bind.missingEl.hidden = false;
    } else {
      bind.missingEl.hidden = true;
    }
  }

  // Update inline markdown text (callouts, prose, lists, tables)
  for (const ib of inlineBindings) {
    fillInlineMarkdown(ib.el, ib.rawText, values);
  }

  // Update collapsible Page Variables summary badges
  if (pageBarUpdater) pageBarUpdater();
}

function fillInlineMarkdown(container, rawText, values = state.store.effectiveValues()) {
  container.innerHTML = "";
  const resolved = resolveSegments(rawText, values, state.store.aliasIndex).text;
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
  let last = 0;
  for (const m of String(resolved || "").matchAll(re)) {
    if (m.index > last) container.appendChild(document.createTextNode(resolved.slice(last, m.index)));
    const tok = m[0];
    if (tok.startsWith("**")) container.appendChild(el("strong", { text: tok.slice(2, -2) }));
    else if (tok.startsWith("`")) container.appendChild(el("code", { text: tok.slice(1, -1) }));
    else container.appendChild(el("em", { text: tok.slice(1, -1) }));
    last = m.index + tok.length;
  }
  if (last < String(resolved || "").length) container.appendChild(document.createTextNode(resolved.slice(last)));
}

function createInlineNode(tag, rawText, className = "") {
  const node = el(tag, className ? { class: className } : {});
  fillInlineMarkdown(node, rawText);
  inlineBindings.push({ el: node, rawText });
  return node;
}

function renderPinnedInputs() {
  const host = $("#pinnedInputs");
  if (!host) return;
  host.innerHTML = "";
  const store = state.store;

  for (const p of VAULT_PINNED) {
    const val = store.rawInputs[p.token] ?? store.values[p.token] ?? "";
    const err = store.invalid[p.token] || "";
    const inp = el("input", {
      id: `pin-${p.token}`,
      type: "text",
      class: p.cls || "",
      value: val,
      placeholder: p.placeholder,
      autocomplete: "off",
      spellcheck: "false",
      "data-var-input": p.token,
      oninput: (e) => handleVarChange(p.token, e.target.value, e.target),
      onchange: (e) => handleVarChange(p.token, e.target.value, e.target)
    });
    const wrap = el(
      "div",
      {
        class: `vault-pin-field${err ? " invalid" : ""}`,
        "data-var-wrap": "1",
        title: err || `<${p.token}>`
      },
      el("label", { for: `pin-${p.token}`, text: p.label }),
      inp
    );
    host.appendChild(wrap);
  }
}

function openResetDialog() {
  const dlg = $("#resetDialog");
  if (dlg?.showModal) dlg.showModal();
  else if (window.confirm("Reset all saved command-variable values? Unrelated browser settings will not be affected.")) {
    performReset();
  }
}

function performReset() {
  state.store.resetAll();
  renderPinnedInputs();
  updateLiveBindings();
  if (!$("#drawer").hidden) renderDrawer();
  if (!state.currentPage && state.index) renderHome();
  else if (state.currentPage) {
    state.currentPageTokens.forEach((t) => syncInputsForToken(t));
    document.querySelectorAll("[data-pv-grid]").forEach(renderInlineTargetFields);
  }
  showToast("All variable values reset");
}

function collectPageTokens(page) {
  const set = new Set();
  const alias = state.store.aliasIndex;
  for (const t of page.tokens || []) {
    const norm = alias[t] || t;
    if (norm) set.add(norm);
  }
  for (const line of page.callout || []) {
    for (const t of detectPlaceholders(line, alias)) set.add(t);
  }
  for (const b of page.blocks || []) {
    if (b.type === "code") {
      for (const t of detectPlaceholders(b.code, alias)) set.add(t);
    } else if (b.type === "p") {
      for (const t of detectPlaceholders(b.text, alias)) set.add(t);
    } else if (b.type === "list") {
      for (const it of b.items || []) {
        for (const t of detectPlaceholders(it.text, alias)) set.add(t);
      }
    } else if (b.type === "table") {
      for (const row of b.rows || []) {
        for (const cell of row) {
          for (const t of detectPlaceholders(cell, alias)) set.add(t);
        }
      }
    }
  }
  return sortTokensForDisplay([...set], state.store.varMap);
}

const ROLE_PRESETS = ["DC01", "MS01", "MS02", "WS01", "WEB"];

function closeAllIpPopovers() {
  document.querySelectorAll(".pv-ip-popover").forEach((p) => { p.hidden = true; });
  document.querySelectorAll(".pv-ip-dd-btn").forEach((b) => {
    b.classList.remove("open");
    b.setAttribute("aria-expanded", "false");
  });
}

function updateIpDdBadge() {
  const store = state.store;
  if (!store) return;
  const count = store.targets.length;
  const active = store.targets.find((t) => t.id === store.activeTargetId);
  document.querySelectorAll("[data-ip-dd-btn]").forEach((btn) => {
    btn.textContent = count > 0 ? `▾ ${count}` : "▾";
    btn.title = count > 0 ? `Switch between ${count} saved IPs (Alt+1..${Math.min(count, 9)})` : "View saved IPs";
  });
  document.querySelectorAll("[data-ip-role-tag]").forEach((tag) => {
    if (active?.label && !/^IP \d+$/.test(active.label)) {
      tag.textContent = active.label;
      tag.hidden = false;
    } else {
      tag.hidden = true;
    }
  });
}

function renderIpPopoverList(popover, ddBtn, targetInput, editingId = null) {
  const store = state.store;
  if (!store || !popover) return;
  popover.innerHTML = "";

  popover.appendChild(
    el(
      "div",
      { class: "pv-ip-pop-head" },
      el("span", { text: `Saved IPs (${store.targets.length})` }),
      el("span", { text: store.targets.length ? "Click row to switch" : "" })
    )
  );

  const list = el("div", { class: "pv-ip-list" });
  if (!store.targets.length) {
    list.appendChild(el("div", { class: "pv-ip-hint", text: "No saved IPs yet. Click + to add your first host." }));
  } else {
    store.targets.forEach((t, idx) => {
      const isActive = store.activeTargetId === t.id;
      const num = idx + 1;
      const row = el("div", { class: `pv-ip-row${isActive ? " active" : ""}` });

      if (editingId === t.id) {
        const editInp = el("input", {
          type: "text",
          class: "pv-ip-row-edit-inp",
          value: t.label,
          placeholder: `IP ${num}`,
          "aria-label": `Rename IP ${num}`,
          spellcheck: "false"
        });
        const commit = () => {
          store.updateTarget(t.id, { label: editInp.value.trim() || `IP ${num}` });
          updateIpDdBadge();
          renderIpPopoverList(popover, ddBtn, targetInput, null);
        };
        editInp.addEventListener("keydown", (e) => {
          e.stopPropagation();
          if (e.key === "Enter") { e.preventDefault(); commit(); }
          else if (e.key === "Escape") { e.preventDefault(); renderIpPopoverList(popover, ddBtn, targetInput, null); }
        });
        editInp.addEventListener("blur", commit);

        row.appendChild(el("span", { class: "pv-ip-dot", text: isActive ? "●" : "○" }));
        row.appendChild(editInp);
        row.appendChild(el("span", { class: `pv-ip-row-val${t.ip ? "" : " empty"}`, text: t.ip || "(empty)" }));
        list.appendChild(row);
        setTimeout(() => { editInp.focus(); editInp.select(); }, 0);
        return;
      }

      const mainBtn = el(
        "button",
        {
          type: "button",
          class: "pv-ip-row-main",
          title: isActive ? `${t.label || `IP ${num}`} is active` : `Switch active <TARGET_IP> to ${t.ip || t.label}`,
          onclick: () => {
            store.selectTarget(t.id);
            syncInputsForToken("TARGET_IP");
            syncInputsForToken("SUBNET");
            updateLiveBindings();
            updateIpDdBadge();
            closeAllIpPopovers();
            showToast(`Active IP: ${t.label || `IP ${num}`}${t.ip ? ` (${t.ip})` : ""}`);
          }
        },
        el("span", { class: "pv-ip-dot", text: isActive ? "●" : "○" }),
        el("span", { class: "pv-ip-row-badge", text: t.label || `IP ${num}` }),
        el("span", { class: `pv-ip-row-val${t.ip ? "" : " empty"}`, text: t.ip || "(empty)" })
      );

      const editBtn = el("button", {
        type: "button",
        class: "pv-ip-row-icon",
        text: "✎",
        title: `Rename ${t.label || `IP ${num}`}`,
        "aria-label": `Rename ${t.label || `IP ${num}`}`,
        onclick: (e) => {
          e.stopPropagation();
          renderIpPopoverList(popover, ddBtn, targetInput, t.id);
        }
      });

      const delBtn = el("button", {
        type: "button",
        class: "pv-ip-row-icon del",
        text: "✕",
        title: `Delete ${t.label || `IP ${num}`}`,
        "aria-label": `Delete ${t.label || `IP ${num}`}`,
        onclick: (e) => {
          e.stopPropagation();
          store.removeTarget(t.id);
          syncInputsForToken("TARGET_IP");
          syncInputsForToken("SUBNET");
          updateLiveBindings();
          updateIpDdBadge();
          renderIpPopoverList(popover, ddBtn, targetInput, null);
        }
      });

      row.appendChild(mainBtn);
      row.appendChild(editBtn);
      row.appendChild(delBtn);
      list.appendChild(row);
    });
  }
  popover.appendChild(list);

  if (store.activeTargetId) {
    const presetRow = el(
      "div",
      { class: "pv-ip-presets" },
      el("span", { class: "pv-ip-presets-label", text: "Tag active:" })
    );
    for (const role of ROLE_PRESETS) {
      presetRow.appendChild(
        el("button", {
          type: "button",
          class: "pv-ip-preset",
          text: role,
          title: `Label active IP as ${role}`,
          onclick: (e) => {
            e.stopPropagation();
            store.updateTarget(store.activeTargetId, { label: role });
            updateIpDdBadge();
            renderIpPopoverList(popover, ddBtn, targetInput, null);
          }
        })
      );
    }
    popover.appendChild(presetRow);
  }

  popover.appendChild(
    el("button", {
      type: "button",
      class: "pv-ip-add-row",
      text: "+ Add new IP",
      onclick: (e) => {
        e.stopPropagation();
        addNewIpSlot(targetInput);
        closeAllIpPopovers();
      }
    })
  );

  if (store.targets.length > 1) {
    popover.appendChild(el("div", { class: "pv-ip-hint", text: "Shortcut: Alt+1 … Alt+9 switches IPs" }));
  }
}

function addNewIpSlot(targetInput) {
  const store = state.store;
  if (!store) return;
  if (!store.targets.length) {
    store.addTarget("IP 1", store.values.TARGET_IP || "", { activate: true });
  }
  const added = store.addTarget("", "", { activate: true });
  syncInputsForToken("TARGET_IP");
  syncInputsForToken("SUBNET");
  updateLiveBindings();
  updateIpDdBadge();
  const inp = targetInput || document.querySelector('[data-var-field="TARGET_IP"] [data-var-input="TARGET_IP"]');
  if (inp) {
    inp.value = "";
    inp.focus();
  }
  showToast(`Added ${added.label} — type IP now`);
}

function renderInlineTargetFields() {
  updateIpDdBadge();
}

function renderTargetsStrip() {
  updateIpDdBadge();
}

function renderPageVarsBar(tokens) {
  if (!tokens.length && !state.store.targets.length) return null;
  const store = state.store;

  const container = el("section", {
    class: `vault-page-vars${state.pageVarsCollapsed ? " collapsed" : ""}`,
    "aria-label": "Page variables"
  });

  const chevron = el("span", { text: state.pageVarsCollapsed ? "▸" : "▾" });
  const summaryLive = el("span", { class: "vault-pill-live" });
  const summaryMiss = el("span", { class: "vault-pill-miss" });

  const toggleBtn = el(
    "button",
    {
      type: "button",
      class: "vault-pv-toggle",
      "aria-expanded": String(!state.pageVarsCollapsed),
      onclick: () => {
        state.pageVarsCollapsed = !state.pageVarsCollapsed;
        container.classList.toggle("collapsed", state.pageVarsCollapsed);
        chevron.textContent = state.pageVarsCollapsed ? "▸" : "▾";
        toggleBtn.setAttribute("aria-expanded", String(!state.pageVarsCollapsed));
      }
    },
    chevron,
    el("span", { text: `Page Variables (${tokens.length})` }),
    summaryLive,
    summaryMiss
  );

  const grid = el("div", { class: "vault-pv-grid", "data-pv-grid": "1" });

  const actions = el(
    "div",
    { class: "vault-pv-actions" },
    el("span", { class: "vault-stat", style: "font-size:10.5px;padding:2px 8px;", text: "Auto-saved locally" }),
    el("button", {
      type: "button",
      class: "vault-mini-btn",
      text: "Manage",
      onclick: () => {
        renderDrawer();
        $("#drawer").hidden = false;
        $("#drawerScrim").hidden = false;
      }
    }),
    el("button", {
      type: "button",
      class: "vault-mini-btn vault-btn-danger",
      text: "Reset Values",
      onclick: openResetDialog
    })
  );

  container.appendChild(el("div", { class: "vault-pv-head" }, toggleBtn, actions));

  for (const token of tokens) {
    const meta = store.varMap.get(token) || { token, label: token, example: "", sensitive: false };
    const isSecret = store.isSensitive(token);
    const val = store.rawInputs[token] ?? store.values[token] ?? "";
    const err = store.invalid[token] || "";
    const eff = store.effectiveValues();
    const isAutoSubnet = token === "SUBNET" && !store.values.SUBNET && Boolean(eff.SUBNET);
    const isSet = Boolean(store.values[token] || isAutoSubnet);

    const badge = isSecret
      ? el("span", { class: "vault-pv-badge-secret", text: store.saveSecrets ? "Saved" : "Session" })
      : isAutoSubnet
        ? el("span", { class: "vault-pv-badge-auto", text: "Auto /24" })
        : null;

    const inp = el("input", {
      type: isSecret ? "password" : "text",
      value: val,
      placeholder: isAutoSubnet ? eff.SUBNET : (meta.example || token),
      autocomplete: "off",
      spellcheck: "false",
      "data-var-input": token,
      oninput: (e) => {
        if (token === "TARGET_IP" && store.activeTargetId) {
          store.updateTarget(store.activeTargetId, { ip: e.target.value });
        }
        handleVarChange(token, e.target.value, e.target);
        if (token === "TARGET_IP") updateIpDdBadge();
      },
      onchange: (e) => {
        if (token === "TARGET_IP" && store.activeTargetId) {
          store.updateTarget(store.activeTargetId, { ip: e.target.value });
        }
        handleVarChange(token, e.target.value, e.target);
        if (token === "TARGET_IP") updateIpDdBadge();
      }
    });

    let wrap;
    if (token === "TARGET_IP") {
      const activeTarget = store.targets.find((t) => t.id === store.activeTargetId);
      const roleTag = el("span", {
        class: "pv-ip-role-tag",
        "data-ip-role-tag": "1",
        text: activeTarget?.label && !/^IP \d+$/.test(activeTarget.label) ? activeTarget.label : ""
      });
      if (!roleTag.textContent) roleTag.hidden = true;

      const popoverEl = el("div", { class: "pv-ip-popover", hidden: "hidden" });
      const ddBtn = el("button", {
        type: "button",
        class: "pv-ip-combo-btn",
        "aria-expanded": "false",
        "data-ip-dd-btn": "1",
        text: store.targets.length > 0 ? `▾ ${store.targets.length}` : "▾",
        title: "Switch between saved IPs",
        onclick: (e) => {
          e.stopPropagation();
          const opening = popoverEl.hidden;
          closeAllIpPopovers();
          if (opening) {
            renderIpPopoverList(popoverEl, ddBtn, inp, null);
            popoverEl.hidden = false;
            ddBtn.classList.add("open");
            ddBtn.setAttribute("aria-expanded", "true");
          }
        }
      });
      const addBtn = el("button", {
        type: "button",
        class: "pv-ip-combo-btn add",
        title: "Save current IP and add a new one",
        "aria-label": "Save current IP and add a new one",
        text: "+",
        onclick: (e) => {
          e.stopPropagation();
          closeAllIpPopovers();
          addNewIpSlot(inp);
        }
      });

      wrap = el(
        "div",
        {
          class: `vault-pv-field pv-ip-field${err ? " invalid" : isSet ? " is-set" : " is-miss"}`,
          "data-var-wrap": "1",
          "data-var-field": token,
          title: err || `<${token}>`
        },
        el("label", {}, el("span", {}, meta.label || token, roleTag), el("code", { text: `<${token}>` })),
        el("div", { class: "pv-ip-combo" }, inp, ddBtn, addBtn),
        el("div", { class: "vault-var-err", "data-var-err": "1", text: err }),
        popoverEl
      );
    } else {
      wrap = el(
        "div",
        {
          class: `vault-pv-field${err ? " invalid" : isSet ? " is-set" : " is-miss"}`,
          "data-var-wrap": "1",
          "data-var-field": token,
          title: err || `<${token}>`
        },
        el("label", {}, el("span", { text: meta.label || token }), badge || el("code", { text: `<${token}>` })),
        inp,
        el("div", { class: "vault-var-err", "data-var-err": "1", text: err })
      );
    }
    grid.appendChild(wrap);
  }
  renderInlineTargetFields(grid);
  container.appendChild(grid);

  pageBarUpdater = () => {
    const eff = store.effectiveValues();
    const setCount = tokens.filter((t) => Boolean(eff[t])).length;
    const missCount = tokens.length - setCount;
    summaryLive.textContent = `${setCount}/${tokens.length} set`;
    if (missCount > 0) {
      summaryMiss.textContent = `${missCount} missing`;
      summaryMiss.hidden = false;
    } else {
      summaryMiss.hidden = true;
    }
  };
  pageBarUpdater();

  return container;
}

/**
 * Search ranking priority:
 *   0 = TOOLS_COMMANDS (highest)
 *   1 = MASTER_PAGES
 *   2 = Normal module pages / other suites
 * Within the same tier, title matches rank ahead of body/tag matches.
 */
function searchTier(page) {
  if (page.group === "tools-commands") return 0;
  if (page.group === "master-pages") return 1;
  return 2;
}

function rankSearchResults(pages, terms) {
  const tierLabels = ["TOOLS", "MASTER", "MODULE"];
  return pages
    .filter((p) => terms.every((t) => p.searchText.includes(t)))
    .map((p) => {
      const titleLower = String(p.title || "").toLowerCase();
      const titleMatch = terms.every((t) => titleLower.includes(t)) ? 0 : 1;
      const tier = searchTier(p);
      return { page: p, tier, titleMatch, tierLabel: tierLabels[tier] };
    })
    .sort((a, b) =>
      a.tier - b.tier ||
      a.titleMatch - b.titleMatch ||
      a.page.title.localeCompare(b.page.title, undefined, { numeric: true })
    );
}

function renderSidebar() {
  const sidebar = $("#sidebar");
  sidebar.innerHTML = "";
  if (!state.index) return;

  const q = state.query.trim().toLowerCase();
  const terms = q ? q.split(/\s+/).filter(Boolean) : [];
  const activeSlug = currentRoute().slug || "";

  sidebar.appendChild(
    el("a", {
      href: "#/",
      class: `vault-nav-link${!activeSlug ? " active" : ""}`,
      text: "🏠 All Modules Overview",
      style: "margin-bottom:8px;font-weight:600;"
    })
  );

  // When searching, order groups: TOOLS_COMMANDS -> MASTER_PAGES -> normal pages
  const orderedGroups = terms.length
    ? [...state.index.groups].sort((a, b) => {
        const ta = a.id === "tools-commands" ? 0 : a.id === "master-pages" ? 1 : 2;
        const tb = b.id === "tools-commands" ? 0 : b.id === "master-pages" ? 1 : 2;
        return ta - tb || a.order - b.order;
      })
    : state.index.groups;

  for (const group of orderedGroups) {
    const notes = state.index.pages.filter((p) => {
      if (p.group !== group.id) return false;
      if (!terms.length) return true;
      return terms.every((t) => p.searchText.includes(t));
    });
    if (!notes.length) continue;

    const isOpen =
      Boolean(terms.length) ||
      state.openGroups.has(group.id) ||
      notes.some((n) => n.slug === activeSlug);

    const details = el("details", { class: "vault-group" });
    if (isOpen) details.open = true;
    details.addEventListener("toggle", () => {
      if (details.open) state.openGroups.add(group.id);
      else state.openGroups.delete(group.id);
    });

    details.appendChild(
      el(
        "summary",
        {},
        el("span", { text: `${group.icon} ${group.label}` }),
        el("span", { class: "vault-group-count", text: String(notes.length) })
      )
    );

    const list = el("div", { class: "vault-nav-list" });
    for (const note of notes) {
      const link = el("a", {
        href: `#/n/${note.slug}`,
        class: `vault-nav-link${note.slug === activeSlug ? " active" : ""}`,
        title: note.title,
        text: note.title
      });
      link.addEventListener("click", () => {
        document.body.classList.remove("nav-open");
        $("#scrim").hidden = true;
      });
      list.appendChild(link);
    }
    details.appendChild(list);
    sidebar.appendChild(details);
  }
}

function renderHome() {
  state.currentPage = null;
  state.currentPageTokens = [];
  codeBindings = [];
  inlineBindings = [];
  pageBarUpdater = null;

  const content = $("#content");
  content.innerHTML = "";
  const q = state.query.trim().toLowerCase();
  const terms = q ? q.split(/\s+/).filter(Boolean) : [];
  const eff = state.store.effectiveValues();

  targetBadgeEl = el("span", {
    class: "vault-target-badge",
    text: eff.TARGET_NAME ? `Target: ${eff.TARGET_NAME}` : ""
  });
  if (!eff.TARGET_NAME) targetBadgeEl.hidden = true;

  const savedCount = Object.keys(state.store.values).filter((k) => Boolean(state.store.values[k])).length;

  content.appendChild(
    el(
      "div",
      { class: "page-head" },
      el("h1", {}, "HTB CPTS & Lotus Vault", targetBadgeEl),
      el(
        "p",
        { class: "page-desc muted" },
        "All command sheets from your Lotus Vault with smart page-aware variables. Enter your values once — non-secret values persist across pages and refreshes, while secrets stay in session memory by default."
      ),
      el(
        "div",
        { class: "vault-stats" },
        el("span", { class: "vault-stat" }, el("b", { text: String(state.index.groupCount) }), " modules"),
        el("span", { class: "vault-stat" }, el("b", { text: String(state.index.pageCount) }), " notes"),
        el("span", { class: "vault-stat" }, el("b", { text: String(state.index.commandBlockCount) }), " command blocks"),
        el("span", { class: "vault-stat" }, el("b", { text: String(savedCount) }), " saved vars")
      )
    )
  );

  if (terms.length) {
    const ranked = rankSearchResults(state.index.pages, terms);
    content.appendChild(
      el("h2", { class: "section-title", style: "margin-top:20px;", text: `Search results (${ranked.length})` })
    );
    if (!ranked.length) {
      content.appendChild(el("div", { class: "empty" }, el("h2", { text: "No matching notes" }), el("p", { class: "muted", text: "Try a shorter keyword or tool name." })));
      return;
    }

    const groupsToShow = [
      { tier: 0, heading: "🧰 Tools Commands" },
      { tier: 1, heading: "📘 Master Pages" },
      { tier: 2, heading: "📂 Module Pages" }
    ];

    for (const section of groupsToShow) {
      const items = ranked.filter((r) => r.tier === section.tier);
      if (!items.length) continue;
      content.appendChild(
        el("h3", { class: "subhead", style: "margin:18px 0 8px;", text: `${section.heading} (${items.length})` })
      );
      const grid = el("div", { class: "vault-grid", style: "margin-top:6px;" });
      for (const { page: note } of items.slice(0, 60)) {
        const grp = state.index.groups.find((g) => g.id === note.group);
        grid.appendChild(
          el(
            "a",
            { class: "vault-card", href: `#/n/${note.slug}` },
            el("div", { class: "vault-card-title", text: note.title }),
            el("div", { class: "vault-card-meta", text: `${grp ? grp.label : note.group} · ${note.codeBlockCount} cmd blocks` })
          )
        );
      }
      content.appendChild(grid);
    }
    return;
  }

  const grid = el("div", { class: "vault-grid" });
  for (const group of state.index.groups) {
    const first = state.index.pages.find((p) => p.group === group.id);
    grid.appendChild(
      el(
        "a",
        { class: "vault-card", href: first ? `#/n/${first.slug}` : "#/" },
        el("div", { class: "vault-card-title", text: `${group.icon} ${group.label}` }),
        el("div", { class: "vault-card-meta", text: `${group.pageCount} notes · ${group.commandCount} command blocks` })
      )
    );
  }
  content.appendChild(grid);
}

function renderCodeBlock(block) {
  const lang = (block.lang || "bash").toLowerCase();
  const metaEl = el("div", { class: "vault-code-meta" });
  const missingEl = el("div", { class: "vault-missing" });

  // Use separated command + comment rows with per-line Copy for shell/command blocks
  const lines = String(block.code || "").split("\n");
  const isRowBlock = ROW_LANGS.has(lang) && lines.some((l) => splitInlineComment(l, lang).kind === "cmd");

  if (isRowBlock) {
    const rowsWrap = el("div", { class: "vault-code-rows" });
    const rowBindings = [];

    for (const line of lines) {
      const parsed = splitInlineComment(line, lang);
      if (parsed.kind === "blank") {
        rowsWrap.appendChild(el("div", { class: "cmd-row blank" }));
        continue;
      }
      if (parsed.kind === "comment") {
        rowsWrap.appendChild(el("div", { class: "cmd-row comment-only", text: parsed.comment }));
        continue;
      }

      const codeEl = el("code", { class: "cmd-row-code" });
      const rowBind = { rawCmd: parsed.cmd, codeEl, lastResult: null };
      rowBindings.push(rowBind);

      const main = el("div", { class: "cmd-row-main" }, codeEl);
      if (parsed.comment) {
        main.appendChild(el("span", { class: "cmd-row-comment", text: parsed.comment }));
      }

      const copyRowBtn = el("button", {
        type: "button",
        class: "cmd-row-copy",
        title: "Copy only this command (without comment)",
        text: "Copy",
        onclick: () => copyText(rowBind.lastResult?.text || parsed.cmd, rowBind.lastResult?.missing || [])
      });

      rowsWrap.appendChild(
        el("div", { class: `cmd-row${parsed.comment ? " has-comment" : ""}` }, main, copyRowBtn)
      );
    }

    const binding = {
      rowMode: true,
      rows: rowBindings,
      rawCode: block.code,
      metaEl,
      missingEl,
      copyBtn: null,
      lastResult: null
    };

    binding.copyBtn = el("button", {
      type: "button",
      class: "vault-copy-btn",
      title: "Copy all commands (without comments)",
      text: rowBindings.length > 1 ? "Copy All" : "Copy",
      onclick: () => copyText(binding.lastResult?.text || block.code, binding.lastResult?.missing || [])
    });

    codeBindings.push(binding);

    return el(
      "div",
      { class: "vault-code-card" },
      el("div", { class: "vault-code-head" }, el("span", { text: lang }), metaEl),
      rowsWrap,
      missingEl
    );
  }

  const codeEl = el("code");
  const binding = {
    rowMode: false,
    rawCode: block.code,
    codeEl,
    metaEl,
    missingEl,
    copyBtn: null,
    lastResult: null
  };

  binding.copyBtn = el("button", {
    type: "button",
    class: "vault-copy-btn",
    text: "Copy",
    onclick: () => copyText(binding.lastResult?.text || block.code, binding.lastResult?.missing || [])
  });

  codeBindings.push(binding);

  return el(
    "div",
    { class: "vault-code-card" },
    el("div", { class: "vault-code-head" }, el("span", { text: lang }), metaEl),
    el("pre", { class: "vault-code-pre" }, codeEl),
    missingEl
  );
}

function renderNote(page) {
  state.currentPage = page;
  codeBindings = [];
  inlineBindings = [];
  pageBarUpdater = null;

  const content = $("#content");
  content.innerHTML = "";
  const tokens = collectPageTokens(page);
  state.currentPageTokens = tokens;

  targetBadgeEl = el("span", { class: "vault-target-badge", text: "" });
  targetBadgeEl.hidden = true;

  const head = el(
    "div",
    { class: "page-head" },
    el("div", { class: "small muted", style: "margin-bottom:6px;" }, el("a", { href: "#/", text: "← Vault Home" }), ` / ${page.groupLabel}${page.subFolder ? ` / ${page.subFolder}` : ""}`),
    el("h1", {}, page.title, targetBadgeEl)
  );

  if (page.tags?.length) {
    const tagRow = el("div", { class: "vault-tags" });
    for (const tag of page.tags) tagRow.appendChild(el("span", { class: "vault-tag", text: `#${tag}` }));
    head.appendChild(tagRow);
  }

  // Collapsible page-aware variable bar right at the top of the note
  const pvBar = renderPageVarsBar(tokens);
  if (pvBar) head.appendChild(pvBar);

  if (page.callout?.length) {
    const box = el("div", { class: "vault-callout" });
    for (const line of page.callout) box.appendChild(createInlineNode("p", line));
    head.appendChild(box);
  }

  const h2s = page.blocks.filter((b) => b.type === "heading" && b.level === 2);
  content.appendChild(head);

  if (h2s.length > 0) {
    const nav = el("nav", { class: "section-nav", "aria-label": "On this page" });
    h2s.forEach((h, idx) => {
      const chip = el(
        "button",
        {
          type: "button",
          class: `section-chip${idx === 0 ? " active" : ""}`,
          title: `Jump to ${h.text}`,
          "data-section": h.id,
          onclick: () => scrollToVaultSection(h.id, chip)
        },
        h.text
      );
      if (idx === 0) chip.setAttribute("aria-current", "location");
      nav.appendChild(chip);
    });
    content.appendChild(nav);
  }

  for (const b of page.blocks) {
    switch (b.type) {
      case "hr":
        content.appendChild(el("hr", { class: "vault-hr" }));
        break;
      case "heading": {
        const tag = b.level === 2 ? "h2" : b.level === 3 ? "h3" : "h4";
        const cls = b.level === 2 ? "section-title" : b.level === 3 ? "subhead" : "";
        content.appendChild(el(tag, { id: b.id, class: cls, style: "scroll-margin-top:96px;margin:18px 0 8px;", text: b.text }));
        break;
      }
      case "p":
        content.appendChild(createInlineNode("p", b.text, "prose"));
        break;
      case "quote": {
        const q = el("blockquote", { class: "quote" });
        b.lines.forEach((line, idx) => {
          if (idx > 0) q.appendChild(el("br"));
          q.appendChild(createInlineNode("span", line));
        });
        content.appendChild(q);
        break;
      }
      case "diagram":
        content.appendChild(
          el("div", { class: "vault-code-card" }, el("pre", { class: "vault-code-pre diagram" }, el("code", { text: b.code })))
        );
        break;
      case "code":
        content.appendChild(renderCodeBlock(b));
        break;
      case "table": {
        const table = el("table", { class: "vault-table" });
        const thead = el("thead");
        const hr = el("tr");
        for (const h of b.headers) hr.appendChild(createInlineNode("th", h));
        thead.appendChild(hr);
        table.appendChild(thead);

        const tbody = el("tbody");
        for (const row of b.rows) {
          const tr = el("tr");
          for (const cell of row) tr.appendChild(createInlineNode("td", cell));
          tbody.appendChild(tr);
        }
        table.appendChild(tbody);
        content.appendChild(el("div", { class: "vault-table-wrap" }, table));
        break;
      }
      case "list": {
        const hasChecks = b.items.some((it) => typeof it.checked === "boolean");
        const ul = el("ul", { class: `vault-list prose-list${hasChecks ? " vault-checklist" : ""}` });
        for (const it of b.items) {
          if (typeof it.checked === "boolean") {
            const cb = el("input", { type: "checkbox" });
            cb.checked = it.checked;
            ul.appendChild(el("li", { class: "vault-check-item" }, cb, createInlineNode("span", it.text)));
          } else {
            ul.appendChild(createInlineNode("li", it.text));
          }
        }
        content.appendChild(ul);
        break;
      }
      default:
        break;
    }
  }

  updateLiveBindings();
  setupSectionScrollSpy(h2s);
}

let sectionObserver = null;
function scrollToVaultSection(id, chip) {
  const target = document.getElementById(id);
  if (!target) return;
  const topbar = $("#topbar");
  const tabsBar = $("#tabsBar");
  const tabsH = tabsBar && !tabsBar.hidden ? tabsBar.getBoundingClientRect().height : 0;
  const offset = (topbar?.getBoundingClientRect().height || 0) + tabsH + 14;
  const top = Math.max(0, target.getBoundingClientRect().top + window.scrollY - offset);
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top, behavior: reduced ? "auto" : "smooth" });

  target.classList.remove("target-flash");
  void target.offsetWidth;
  target.classList.add("target-flash");
  clearTimeout(target._flashTimer);
  target._flashTimer = setTimeout(() => target.classList.remove("target-flash"), 1900);

  document.querySelectorAll(".section-nav .section-chip.active").forEach((c) => {
    c.classList.remove("active");
    c.removeAttribute("aria-current");
  });
  const activeChip = chip || document.querySelector(`.section-nav .section-chip[data-section="${id}"]`);
  if (activeChip) {
    activeChip.classList.add("active");
    activeChip.setAttribute("aria-current", "location");
  }
}

function setupSectionScrollSpy(h2s) {
  if (sectionObserver) {
    sectionObserver.disconnect();
    sectionObserver = null;
  }
  if (!h2s?.length || !("IntersectionObserver" in window)) return;
  sectionObserver = new IntersectionObserver(
    (entries) => {
      const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (!visible.length) return;
      const id = visible[0].target.id;
      const chip = document.querySelector(`.section-nav .section-chip[data-section="${id}"]`);
      if (!chip) return;
      document.querySelectorAll(".section-nav .section-chip.active").forEach((c) => {
        c.classList.remove("active");
        c.removeAttribute("aria-current");
      });
      chip.classList.add("active");
      chip.setAttribute("aria-current", "location");
    },
    { rootMargin: "-110px 0px -65% 0px", threshold: 0 }
  );
  for (const h of h2s) {
    const elNode = document.getElementById(h.id);
    if (elNode) sectionObserver.observe(elNode);
  }
}

function renderDrawer() {
  const body = $("#drawerBody");
  body.innerHTML = "";
  const store = state.store;

  // 1. Saved / active variables summary with individual Clear
  const savedKeys = Object.keys(store.values).filter((k) => Boolean(store.values[k])).sort();
  const savedSec = el("div", { class: "vault-drawer-section" }, el("h3", { text: `Saved & active variables (${savedKeys.length})` }));
  if (!savedKeys.length) {
    savedSec.appendChild(el("p", { class: "muted small", text: "No variables set yet. Fill values in the top bar, Page Variables bar, or below." }));
  } else {
    for (const key of savedKeys) {
      const secret = store.isSensitive(key);
      savedSec.appendChild(
        el(
          "div",
          { class: "vault-saved-row" },
          el(
            "div",
            { class: "vault-saved-info" },
            el("code", { text: `<${key}>` }),
            el("div", { class: "vault-saved-val", text: secret ? "••••••••" : store.values[key] })
          ),
          el("button", {
            type: "button",
            class: "vault-mini-btn",
            title: `Clear <${key}>`,
            text: "Clear",
            onclick: () => {
              store.clearOne(key);
              syncInputsForToken(key);
              if (key === "TARGET_IP") syncInputsForToken("SUBNET");
              updateLiveBindings();
              renderDrawer();
            }
          })
        )
      );
    }
  }
  body.appendChild(savedSec);

  // 2. Security & secrets controls
  const secretKeys = savedKeys.filter((k) => store.isSensitive(k));
  const secBox = el("div", { class: "vault-drawer-section" }, el("h3", { text: "Privacy & Secrets" }));
  const consentLabel = el("label", { class: "vault-check-row", style: "margin:4px 0 8px;" });
  const consentCb = el("input", {
    type: "checkbox",
    onchange: (e) => {
      store.setSaveSecrets(e.target.checked);
      showToast(e.target.checked ? "Warning: secrets will persist in localStorage" : "Secrets set to session-only");
      if (state.currentPage) renderNote(state.currentPage);
      renderDrawer();
    }
  });
  consentCb.checked = store.saveSecrets;
  consentLabel.appendChild(consentCb);
  consentLabel.appendChild(document.createTextNode("Persist sensitive values (passwords/hashes) in localStorage"));
  secBox.appendChild(consentLabel);

  if (secretKeys.length) {
    secBox.appendChild(
      el("button", {
        type: "button",
        class: "btn ghost",
        style: "width:100%;margin-bottom:6px;color:var(--purple);",
        text: `Clear Secrets (${secretKeys.length})`,
        onclick: () => {
          store.clearSecrets();
          secretKeys.forEach((k) => syncInputsForToken(k));
          updateLiveBindings();
          renderDrawer();
          showToast("Sensitive values cleared");
        }
      })
    );
  }
  body.appendChild(secBox);

  // 3. Editable inputs (current page or all)
  const pageSet = new Set([
    ...VAULT_PINNED.map((p) => p.token),
    ...state.currentPageTokens,
    ...store.customTokens
  ]);
  const list = state.showAllVars
    ? store.variables
    : store.variables.filter((v) => pageSet.has(v.token) || store.values[v.token]);

  const section = el("div", { class: "vault-drawer-section" }, el("h3", { text: state.showAllVars ? `All variables (${list.length})` : `Page & active variables (${list.length})` }));
  for (const v of list) {
    const val = store.rawInputs[v.token] ?? store.values[v.token] ?? "";
    const err = store.invalid[v.token] || "";
    const isSecret = store.isSensitive(v.token);
    const inp = el("input", {
      type: isSecret ? "password" : "text",
      value: val,
      placeholder: v.example || v.token,
      class: err ? "invalid" : "",
      autocomplete: "off",
      spellcheck: "false",
      "data-var-input": v.token,
      oninput: (e) => handleVarChange(v.token, e.target.value, e.target)
    });
    const wrap = el(
      "div",
      { class: `vault-var-row${err ? " invalid" : ""}`, "data-var-wrap": "1" },
      el("label", {}, el("span", { text: `${v.label}${isSecret ? " (secret)" : ""}` }), el("code", { text: `<${v.token}>` })),
      inp,
      el("div", { class: "vault-var-err", "data-var-err": "1", text: err })
    );
    section.appendChild(wrap);
  }
  body.appendChild(section);

  body.appendChild(
    el("button", {
      type: "button",
      class: "btn ghost",
      style: "width:100%;margin-bottom:8px;",
      text: state.showAllVars ? "Show only page variables" : `Show all ${store.variables.length} variables`,
      onclick: () => {
        state.showAllVars = !state.showAllVars;
        renderDrawer();
      }
    })
  );

  // 4. Add custom variable
  const tokInput = el("input", { type: "text", placeholder: "TOKEN_NAME" });
  const valInput = el("input", { type: "text", placeholder: "value" });
  body.appendChild(
    el(
      "div",
      { class: "vault-drawer-section" },
      el("h3", { text: "Add custom variable" }),
      el(
        "div",
        { class: "vault-custom-add" },
        tokInput,
        valInput,
        el("button", {
          type: "button",
          class: "btn",
          text: "Add",
          onclick: () => {
            const added = store.addCustom(tokInput.value, valInput.value);
            if (!added) {
              showToast("Use A-Z, 0-9, _ starting with a letter");
              return;
            }
            updateLiveBindings();
            renderDrawer();
            showToast(`Added <${added}>`);
          }
        })
      )
    )
  );

  // 5. Reset All Values (with confirmation)
  body.appendChild(
    el("button", {
      type: "button",
      class: "btn vault-btn-danger",
      style: "width:100%;margin-top:8px;",
      text: "Reset All Values",
      onclick: openResetDialog
    })
  );
}

function loadTabs() {
  try {
    const raw = JSON.parse(localStorage.getItem(TABS_STORAGE_KEY) || "[]");
    if (!Array.isArray(raw)) return;
    const validSlugs = new Set((state.index?.pages || []).map((p) => p.slug));
    state.tabs = raw
      .filter((t) => t && typeof t.slug === "string" && validSlugs.has(t.slug))
      .slice(0, MAX_OPEN_TABS)
      .map((t) => ({ slug: t.slug, title: String(t.title || t.slug) }));
  } catch {
    state.tabs = [];
  }
}

function saveTabs() {
  try {
    localStorage.setItem(TABS_STORAGE_KEY, JSON.stringify(state.tabs));
  } catch {
    // Ignore storage errors
  }
}

function openTab(slug, title) {
  if (!slug) return;
  const existing = state.tabs.find((t) => t.slug === slug);
  if (existing) {
    if (title) existing.title = title;
  } else {
    state.tabs.push({ slug, title: title || slug });
    if (state.tabs.length > MAX_OPEN_TABS) state.tabs.shift();
  }
  saveTabs();
  renderTabsBar();
}

function closeTab(slug) {
  const idx = state.tabs.findIndex((t) => t.slug === slug);
  if (idx === -1) return;
  const wasActive = currentRoute().slug === slug;
  state.tabs.splice(idx, 1);
  saveTabs();
  if (wasActive) {
    const next = state.tabs[idx] || state.tabs[idx - 1] || null;
    location.hash = next ? `#/n/${next.slug}` : "#/";
  } else {
    renderTabsBar();
  }
}

function closeAllTabs() {
  state.tabs = [];
  saveTabs();
  renderTabsBar();
}

function moveTab(dragSlug, toIndex) {
  const from = state.tabs.findIndex((t) => t.slug === dragSlug);
  if (from === -1) return;
  const [moved] = state.tabs.splice(from, 1);
  const target = toIndex > from ? toIndex - 1 : toIndex;
  state.tabs.splice(Math.max(0, Math.min(target, state.tabs.length)), 0, moved);
  saveTabs();
  renderTabsBar();
}

function renderTabsBar() {
  const bar = $("#tabsBar");
  if (!bar) return;
  if (!state.tabs.length) {
    bar.hidden = true;
    bar.innerHTML = "";
    return;
  }
  bar.hidden = false;
  bar.innerHTML = "";

  const activeSlug = currentRoute().slug || "";
  const list = el("div", { class: "vault-tabbar-list" });

  for (const tab of state.tabs) {
    const active = tab.slug === activeSlug;
    const node = el(
      "div",
      {
        class: `vault-tab${active ? " is-active" : ""}${state.draggingTabSlug === tab.slug ? " is-dragging" : ""}`,
        role: "tab",
        "aria-selected": String(active),
        tabindex: active ? "0" : "-1",
        title: tab.title,
        draggable: "true",
        "data-tab-slug": tab.slug,
        onclick: () => {
          if (location.hash !== `#/n/${tab.slug}`) location.hash = `#/n/${tab.slug}`;
        },
        onmousedown: (e) => {
          if (e.button === 1) {
            e.preventDefault();
            closeTab(tab.slug);
          }
        },
        onkeydown: (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            location.hash = `#/n/${tab.slug}`;
          }
        },
        ondragstart: (e) => {
          state.draggingTabSlug = tab.slug;
          node.classList.add("is-dragging");
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", tab.slug);
        },
        ondragover: (e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          if (!state.draggingTabSlug || state.draggingTabSlug === tab.slug) return;
          const rect = node.getBoundingClientRect();
          const insertAfter = e.clientX >= rect.left + rect.width / 2;
          const to = state.tabs.findIndex((t) => t.slug === tab.slug) + (insertAfter ? 1 : 0);
          const from = state.tabs.findIndex((t) => t.slug === state.draggingTabSlug);
          if (from === -1 || from === to || from + 1 === to) return;
          moveTab(state.draggingTabSlug, to);
        },
        ondrop: () => {
          state.draggingTabSlug = null;
          renderTabsBar();
        },
        ondragend: () => {
          state.draggingTabSlug = null;
          renderTabsBar();
        }
      },
      el("span", { class: "vault-tab-icon", text: "📄" }),
      el("span", { class: "vault-tab-title", text: tab.title }),
      el("button", {
        type: "button",
        class: "vault-tab-close",
        text: "✕",
        title: `Close ${tab.title}`,
        "aria-label": `Close ${tab.title}`,
        onclick: (e) => {
          e.stopPropagation();
          closeTab(tab.slug);
        }
      })
    );
    list.appendChild(node);
  }
  bar.appendChild(list);

  if (state.tabs.length >= 2) {
    bar.appendChild(
      el("button", {
        type: "button",
        class: "vault-tabbar-clear",
        text: "Close all",
        title: "Close all open tabs",
        onclick: closeAllTabs
      })
    );
  }

  // Keep the active tab smoothly visible inside horizontal scroll
  const activeEl = bar.querySelector(".vault-tab.is-active");
  if (activeEl?.scrollIntoView) {
    activeEl.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
  }
  syncTopbarHeight();
}

function syncTopbarHeight() {
  const topbar = $("#topbar");
  if (!topbar) return;
  const h = Math.ceil(topbar.getBoundingClientRect().height);
  if (h > 0) document.documentElement.style.setProperty("--topbar-h", `${h}px`);
  const tabsBar = $("#tabsBar");
  const th = tabsBar && !tabsBar.hidden ? Math.ceil(tabsBar.getBoundingClientRect().height) : 0;
  document.documentElement.style.setProperty("--tabs-h", `${th}px`);
}

function currentRoute() {
  const hash = location.hash || "#/";
  const m = /^#\/n\/([a-z0-9-]+)$/.exec(hash);
  if (m) return { type: "note", slug: m[1] };
  return { type: "home" };
}

async function handleRoute() {
  if (!state.index) return;
  const route = currentRoute();
  renderSidebar();
  if (route.type === "home") {
    renderTabsBar();
    renderHome();
    return;
  }
  const slug = route.slug;
  if (!state.pageCache.has(slug)) {
    $("#content").innerHTML = `<div class="empty"><h2>Loading note…</h2></div>`;
    try {
      const res = await fetch(`data/pages/${slug}.json`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      state.pageCache.set(slug, await res.json());
    } catch (err) {
      $("#content").innerHTML = `<div class="empty"><h2>Note not found</h2><p class="muted">${err.message}</p></div>`;
      return;
    }
  }
  const page = state.pageCache.get(slug);
  openTab(slug, page.title);
  renderNote(page);
  window.scrollTo({ top: 0 });
}

function wireEvents() {
  $("#openInputs").addEventListener("click", () => {
    renderDrawer();
    $("#drawer").hidden = false;
    $("#drawerScrim").hidden = false;
  });
  const closeDrawer = () => {
    $("#drawer").hidden = true;
    $("#drawerScrim").hidden = true;
  };
  $("#closeInputs").addEventListener("click", closeDrawer);
  $("#drawerScrim").addEventListener("click", closeDrawer);

  // Confirmation modal
  const dlg = $("#resetDialog");
  $("#cancelResetBtn")?.addEventListener("click", () => dlg?.close());
  $("#confirmResetBtn")?.addEventListener("click", () => {
    dlg?.close();
    performReset();
  });

  $("#navToggle").addEventListener("click", () => {
    const open = document.body.classList.toggle("nav-open");
    $("#scrim").hidden = !open;
    $("#navToggle").setAttribute("aria-expanded", String(open));
  });
  $("#scrim").addEventListener("click", () => {
    document.body.classList.remove("nav-open");
    $("#scrim").hidden = true;
    $("#navToggle").setAttribute("aria-expanded", "false");
  });

  $("#search").addEventListener("input", (e) => {
    state.query = e.target.value;
    renderSidebar();
    if (!state.currentPage) renderHome();
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".pv-ip-field")) closeAllIpPopovers();
  });

  document.addEventListener("keydown", (e) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && /^[1-9]$/.test(e.key) && state.store?.targets?.length) {
      const idx = Number(e.key) - 1;
      const target = state.store.targets[idx];
      if (target) {
        e.preventDefault();
        state.store.selectTarget(target.id);
        syncInputsForToken("TARGET_IP");
        syncInputsForToken("SUBNET");
        updateLiveBindings();
        updateIpDdBadge();
        showToast(`Active IP: ${target.label || `IP ${idx + 1}`}${target.ip ? ` (${target.ip})` : ""}`);
      }
      return;
    }
    const inField = /INPUT|TEXTAREA/.test(document.activeElement?.tagName || "");
    if (e.key === "/" && !inField) {
      e.preventDefault();
      $("#search").focus();
    } else if (e.key === "Escape") {
      closeAllIpPopovers();
      closeDrawer();
      if (state.query) {
        state.query = "";
        $("#search").value = "";
        renderSidebar();
        if (!state.currentPage) renderHome();
      }
    }
  });

  window.addEventListener("hashchange", handleRoute);
  // Live cross-tab sync between / (OSCP Cheat Sheet) and /vault/ (HTB Vault)
  window.addEventListener("storage", (e) => {
    if (!state.store) return;
    if (e.key === VARS_STORAGE_KEY || e.key === TARGETS_STORAGE_KEY || e.key === SECRETS_OPT_IN_KEY || e.key === null) {
      state.store.reloadFromStorage();
      document.querySelectorAll("[data-var-input]").forEach((inp) => syncInputsForToken(inp.dataset.varInput));
      document.querySelectorAll("[data-pv-grid]").forEach(renderInlineTargetFields);
      updateLiveBindings();
      if (!$("#drawer").hidden) renderDrawer();
    }
  });
  // Extra safety flush so browser autofill or rapid reloads never drop entered values
  window.addEventListener("pagehide", () => {
    if (!state.store) return;
    document.querySelectorAll("[data-var-input]").forEach((inp) => {
      const tok = inp.getAttribute("data-var-input");
      if (tok && inp.value !== (state.store.rawInputs[tok] ?? "")) {
        state.store.set(tok, inp.value);
      }
    });
  });
}

async function init() {
  wireEvents();
  try {
    const [idxRes, varRes] = await Promise.all([
      fetch("data/index.json"),
      fetch("data/variables.json")
    ]);
    state.index = await idxRes.json();
    const varsData = await varRes.json();
    state.store = createVarsStore({ variables: varsData.variables || [] });
    loadTabs();
    renderPinnedInputs();
    syncTopbarHeight();
    if ("ResizeObserver" in window && $("#topbar")) {
      new ResizeObserver(syncTopbarHeight).observe($("#topbar"));
    }
    window.addEventListener("resize", syncTopbarHeight);
    await handleRoute();
  } catch (err) {
    $("#content").innerHTML = `<div class="empty"><h2>Failed to load Vault data</h2><p class="muted">Run <code>npm run build:vault</code> and serve over HTTP. (${err.message})</p></div>`;
  }
}

init();
