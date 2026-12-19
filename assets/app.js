import {
  PINNED_VARIABLES, STATUS_ORDER, PRIORITY_ORDER,
  applyVariables, buildAliasIndex, filterBlocks, tokensFromBlocks,
  serviceGroups, isValidToken,
  valueKind, validateValue, renderCommand
} from "./engine.js";
import {
  buildSearchIndex, searchWithIndex, parseSearchQuery,
  canonicalKey, canonicalizeFacetValue
} from "./search.js";
import {
  sanitizeSensitiveText, normaliseCustomCommand, normaliseManage,
  pushLimited, makeCustomId
} from "./manage.js";
import {
  normaliseMachine, normaliseMachines, toggleStepDone as toggleMachineStep,
  makeMachineId, MACHINE_LIMITS
} from "./machines.js";
import {
  buildGuideSteps, guideProgress, firstGuideIndex,
  nextGuideIndex, prevGuideIndex
} from "./guide.js";
import {
  EVIDENCE_TYPES, EVIDENCE_LIMITS, makeEvidenceId, normaliseEvidence,
  normaliseEvidenceState, addEvidenceRecord, evidenceForScope, evidenceCounts
} from "./evidence.js";
import {
  VARS_STORAGE_KEY, TARGETS_STORAGE_KEY, SECRETS_OPT_IN_KEY,
  createVarsStore, detectPlaceholders, resolveSegments, sortTokensForDisplay
} from "./vars-store.js";

const state = {
  pages: [], services: [], sectors: [], groups: {}, variables: [], tools: [], meta: null,
  aliasIndex: {},
  // data/index.json boots the shell; data/pages/<slug>.json is fetched on route.
  pageCache: new Map(),
  pageLoads: new Map(),
  stepIndex: [],
  stepById: new Map(),
  anchorIndex: new Map(),
  serviceCounts: {},
  facetValues: {},
  knownTemplates: new Set(),
  vocabulary: new Set(),
  searchIndex: null,
  searchPromise: null,
  renderSeq: 0,
  values: {},
  varsStore: null,
  pageVarsCollapsed: false,
  custom: [],
  remember: false,
  recentSearches: [],
  commandFrequency: {},
  favorites: [],
  recentSteps: [],
  customCommands: [],
  notes: {},
  history: [],
  machines: [],
  activeMachineId: null,
  evidence: [],
  guide: { active: false, key: "", sequence: [], index: 0, sessionDone: [] },
  quickTab: "favorites",
  quickNoteId: null,
  quickEvidenceStep: null,
  route: { type: "home" },
  openSectors: [],
  navReady: false,
  filters: { priority: "all", status: "all" },
  query: "",
  showAllVars: false,
  pendingStep: null,
  previewSafe: false,
  suggestIndex: -1,
  quickOpener: null,
  drawerOpener: null
};

const $ = (sel, root = document) => root.querySelector(sel);

/* ------------------------------------------------------------------ */
/* tiny DOM helpers                                                    */
/* ------------------------------------------------------------------ */

function el(tag, props, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "dataset") Object.assign(node.dataset, v);
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

function renderInline(text) {
  const frag = document.createDocumentFragment();
  const src = String(text ?? "");
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*|\[[^\]]+\]\((?:https?:\/\/[^)\s]+|#\/(?:p|g|s)\/[A-Za-z0-9_-]+)\))/g;
  let last = 0, m;
  while ((m = re.exec(src))) {
    if (m.index > last) frag.append(document.createTextNode(src.slice(last, m.index)));
    const tok = m[0];
    if (tok.startsWith("**")) frag.append(el("strong", { text: tok.slice(2, -2) }));
    else if (tok.startsWith("`")) frag.append(el("code", { text: tok.slice(1, -1) }));
    else if (tok.startsWith("[")) {
      const mm = tok.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+|#\/(?:p|g|s)\/[A-Za-z0-9_-]+)\)$/);
      const attrs = { href: mm[2], text: mm[1] };
      if (!mm[2].startsWith("#/")) {
        attrs.target = "_blank";
        attrs.rel = "noopener noreferrer";
      }
      frag.append(el("a", attrs));
    } else frag.append(el("em", { text: tok.slice(1, -1) }));
    last = m.index + tok.length;
  }
  if (last < src.length) frag.append(document.createTextNode(src.slice(last)));
  return frag;
}

function inlineNode(text, { live = false } = {}) {
  const span = el("span");
  span.append(renderInline(text));
  if (live) {
    span.dataset.template = text;
    span.dataset.inline = "1";
  }
  return span;
}

function toast(message) {
  const t = $("#toast");
  t.textContent = message;
  t.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("show"), 1800);
}

function focusables(root) {
  if (!root) return [];
  return [...root.querySelectorAll(
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )].filter(node => node.getClientRects().length);
}

function trapFocus(event, root) {
  if (event.key !== "Tab") return;
  const nodes = focusables(root);
  if (!nodes.length) return;
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function openShortcuts() {
  const dialog = $("#shortcutsDialog");
  if (!dialog) return;
  hideSearchSuggest();
  if (!dialog.open) {
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }
  $("#closeShortcuts")?.focus();
}

function closeShortcuts() {
  const dialog = $("#shortcutsDialog");
  if (!dialog?.open) return;
  if (typeof dialog.close === "function") dialog.close();
  else dialog.removeAttribute("open");
}

/* ------------------------------------------------------------------ */
/* boot                                                                */
/* ------------------------------------------------------------------ */

async function boot() {
  try {
    const [index, vars, tools, meta] = await Promise.all([
      fetch("data/index.json").then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }),
      fetch("data/variables.json").then(r => r.json()),
      fetch("data/tools.json").then(r => r.json()),
      fetch("data/meta.json").then(r => r.json())
    ]);
    // Pages arrive as metadata only. ensurePage() swaps in the full body once a
    // route needs it, so the shell stays small and browsing stays one request.
    state.pages = (index.pages || []).map(page => ({ ...page, sections: [] }));
    state.services = index.services || [];
    state.sectors = index.sectors || [];
    state.groups = index.groups || Object.fromEntries(state.sectors.map(s => [s.id, s.label]));
    state.stepIndex = index.steps || [];
    state.stepById = new Map(state.stepIndex.map(step => [step.id, step]));
    state.anchorIndex = new Map((index.anchors || []).map(anchor => [anchor.id, anchor]));
    state.serviceCounts = index.serviceCounts || {};
    state.facetValues = index.facetValues || {};
    state.knownTemplates = new Set((index.templates || []).map(t => String(t).toLowerCase()));
    state.vocabulary = new Set(index.vocabulary || []);
    state.variables = vars.variables;
    state.tools = tools.tools || [];
    state.meta = meta;
  } catch (err) {
    $("#content").replaceChildren(el("div", { class: "empty" },
      el("h2", { text: "Could not load the command data" }),
      el("p", { class: "muted", text: String(err) }),
      el("p", { class: "muted", html: "" }, "Serve this folder over HTTP (for example ", el("code", { text: "python3 -m http.server 8000" }), "). Opening index.html with file:// blocks fetch().")
    ));
    return;
  }

  state.aliasIndex = buildAliasIndex(state.variables);
  state.varsStore = createVarsStore({ variables: state.variables });
  state.values = state.varsStore.values;
  // The full search index is built from page bodies on first search. Search
  // metadata (facets, vocabulary, templates) already came from index.json.
  loadPersisted();
  // Register any saved custom variables inside the shared store
  for (const c of state.custom) {
    if (c?.token) state.varsStore.addCustom(c.token);
  }
  state.aliasIndex = state.varsStore.aliasIndex;
  state.route = parseHash();
  if (!routeExists(state.route)) state.route = { type: "service", id: "smb" };
  if (!state.navReady) {
    const first = state.route.type === "page" ? pageBySlug(state.route.id)?.sector
      : state.route.type === "sector" ? state.route.id : state.sectors[0]?.id;
    state.openSectors = first ? [first] : [];
    state.navReady = true;
    saveNav();
  }
  revealRouteSector(state.route);

  renderPinned();
  renderSidebar();
  renderMain();
  renderNetStatus();
  syncTopbarHeight();
  bindGlobal();
  registerSW();
  window.addEventListener("hashchange", () => {
    state.route = parseHash();
    // Keep an unknown in-app route from silently rendering the first page.
    if (!routeExists(state.route)) state.route = { type: "service", id: "smb" };
    revealRouteSector(state.route);
    state.query = "";
    $("#search").value = "";
    renderSidebar();
    renderMain();
    closeNav();
  });
  window.addEventListener("online", renderNetStatus);
  window.addEventListener("offline", renderNetStatus);
}

/* ------------------------------------------------------------------ */
/* routing                                                             */
/* ------------------------------------------------------------------ */

function parseHash() {
  const h = location.hash.replace(/^#/, "");
  // A bare URL keeps the original landing behaviour (SMB service view).
  // The explicit home route is #/ and is reachable from the sidebar and logo.
  if (!h) return { type: "service", id: "smb" };
  if (h === "/") return { type: "home" };
  if (h.startsWith("/p/")) {
    const id = decodeURIComponent(h.slice(3));
    // Batch 1 replaced the combined `other-services` page with one page per
    // protocol. Keep old bookmarks working by landing them on the hub.
    if (id === "other-services") return { type: "sector", id: "network" };
    return { type: "page", id };
  }
  if (h.startsWith("/g/")) return { type: "sector", id: decodeURIComponent(h.slice(3)) };
  if (h.startsWith("/s/")) return { type: "service", id: decodeURIComponent(h.slice(3)) };
  // Legacy section and step anchors (for example #windows-privesc-services)
  // predate the /p/<slug> router. Resolve them to the page that owns the id.
  const target = findHashTarget(h);
  if (target) return { type: "page", id: target.page, anchor: decodeURIComponent(h) };
  return { type: "service", id: "smb" };
}

/* Legacy step anchors from the retired `other-services` page. */
const LEGACY_STEP_ALIASES = {
  "other-services-01": "nfs-02",
  "other-services-02": "nfs-03",
  "other-services-03": "smtp-03",
  "other-services-04": "smtp-04",
  "other-services-05": "snmp-03",
  "other-services-06": "snmp-05",
  "other-services-07": "databases-02",
  "other-services-08": "databases-06",
  "other-services-09": "rdp-04",
  "other-services-10": "winrm-03",
  "other-services-11": "ipmi-01",
  "other-services-12": "debug-ports-03"
};

function findHashTarget(hash) {
  let id = decodeURIComponent(String(hash || ""));
  if (!id) return null;
  // Old combined-page step anchors (published before the Batch 1 split) map to
  // the step that now covers the same move.
  id = LEGACY_STEP_ALIASES[id] || id;
  // index.json ships every section/alias/step anchor, so deep links resolve
  // before the owning page body has been fetched.
  const anchor = state.anchorIndex.get(id);
  return anchor ? { page: anchor.page, kind: anchor.kind, id: anchor.target } : null;
}

function routeExists(route) {
  if (route.type === "home") return true;
  if (route.type === "sector") return state.sectors.some(s => s.id === route.id);
  if (route.type === "page") return state.pages.some(p => p.slug === route.id);
  return state.services.some(s => s.id === route.id);
}

function routeSectorId(route) {
  if (route.type === "page") return pageBySlug(route.id)?.sector || null;
  if (route.type === "sector") return route.id;
  return null;
}

function revealRouteSector(route) {
  const id = routeSectorId(route);
  if (!id || state.openSectors.includes(id)) return;
  state.openSectors = [...state.openSectors, id];
  saveNav();
}

function go(route) {
  const hash = route.type === "home" ? "#/"
    : route.type === "sector" ? `#/g/${route.id}`
    : route.type === "page" ? `#/p/${route.id}`
    : `#/s/${route.id}`;
  const sectorId = route.type === "page" ? pageBySlug(route.id)?.sector
    : route.type === "sector" ? route.id : null;
  if (sectorId && !state.openSectors.includes(sectorId)) {
    state.openSectors = [...state.openSectors, sectorId];
    saveNav();
    renderSidebar();
  }
  if (location.hash === hash) {
    state.route = route;
    renderMain();
  } else location.hash = hash;
}

function serviceLabel(id) {
  return (state.services.find(s => s.id === id) || { label: id }).label;
}

function pageBySlug(slug) {
  return state.pages.find(p => p.slug === slug);
}

/* ------------------------------------------------------------------ */
/* lazy page loading                                                   */
/* ------------------------------------------------------------------ */

const PAGE_CONCURRENCY = 4;

function pageUrl(slug) {
  return `data/pages/${encodeURIComponent(slug)}.json`;
}

/** Fetch one page body once; concurrent callers share the in-flight request. */
function ensurePage(slug) {
  if (!slug) return Promise.resolve(null);
  if (state.pageCache.has(slug)) return Promise.resolve(state.pageCache.get(slug));
  const inflight = state.pageLoads.get(slug);
  if (inflight) return inflight;
  const load = fetch(pageUrl(slug))
    .then(response => {
      if (!response.ok) throw new Error(`${response.status} loading ${slug}`);
      return response.json();
    })
    .then(page => {
      state.pageCache.set(slug, page);
      state.pageLoads.delete(slug);
      const index = state.pages.findIndex(p => p.slug === slug);
      if (index >= 0) state.pages[index] = page;
      return page;
    })
    .catch(error => {
      state.pageLoads.delete(slug);
      throw error;
    });
  state.pageLoads.set(slug, load);
  return load;
}

/** Load a set of pages with a small concurrency cap, not one request per slug at once. */
async function ensurePages(slugs) {
  const queue = [...new Set(slugs)].filter(slug => slug && !state.pageCache.has(slug));
  let cursor = 0;
  const worker = async () => {
    while (cursor < queue.length) {
      const slug = queue[cursor++];
      await ensurePage(slug);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PAGE_CONCURRENCY, queue.length) }, worker));
}

function servicePageSlugs(serviceId) {
  return [...new Set(state.stepIndex
    .filter(step => (step.tags || []).includes(serviceId))
    .map(step => step.slug))];
}

function ensureServicePages(serviceId) {
  return ensurePages(servicePageSlugs(serviceId));
}

function ensureAllPages() {
  return ensurePages(state.pages.map(page => page.slug));
}

/** Build the full-text index on demand; it needs every page body. */
function ensureSearchIndex() {
  if (state.searchIndex) return Promise.resolve(state.searchIndex);
  if (!state.searchPromise) {
    state.searchPromise = ensureAllPages()
      .then(() => {
        state.searchIndex = buildSearchIndex(state.pages, state.tools);
        return state.searchIndex;
      })
      .catch(error => {
        state.searchPromise = null;
        throw error;
      });
  }
  return state.searchPromise;
}

function sectorById(id) {
  return state.sectors.find(s => s.id === id);
}

function sectorFor(page) {
  return sectorById(page?.sector || page?.group) || { id: page?.group || "", label: page?.groupLabel || "Pages", icon: "📄" };
}

function sectorPages(id) {
  return state.pages.filter(p => (p.sector || p.group) === id);
}

function sectorSteps(id) {
  return sectorPages(id).reduce((n, p) => n + (p.stepCount || 0), 0);
}

function shortTitle(title) {
  return title.split(" — ")[0];
}

/** Sidebar label: a page may supply a shorter navTitle than its full title. */
function navLabel(page) {
  return page?.navTitle || shortTitle(page?.title || "");
}

// Titles come from the source export and a few still carry Markdown link or
// code syntax. Render them as plain text so the heading stays readable.
function plainTitle(title) {
  return String(title)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1");
}

/* ------------------------------------------------------------------ */
/* header                                                              */
/* ------------------------------------------------------------------ */

function validationKind(token) {
  return valueKind(token, state.variables);
}

function isValidationToken(token) {
  return !!validationKind(token);
}

function validateField(token, raw) {
  return validateValue(validationKind(token), raw);
}

function bindFieldValidation(input, error, token, onValue) {
  const apply = () => {
    const result = validateField(token, input.value);
    const changed = input.value !== result.value;
    if (changed) input.value = result.value;
    input.classList.toggle("invalid", !result.valid);
    input.setAttribute("aria-invalid", result.valid ? "false" : "true");
    error.classList.toggle("warn", result.valid && changed);
    if (!result.valid) {
      error.hidden = false;
      error.textContent = result.message;
      input.setAttribute("aria-describedby", error.id);
    } else if (changed) {
      // Never rewrite a value without saying so on screen.
      error.hidden = false;
      error.textContent = `Normalized to "${result.value || "(empty)"}"`;
      input.setAttribute("aria-describedby", error.id);
    } else {
      error.hidden = true;
      error.textContent = "";
      input.removeAttribute("aria-describedby");
    }
    onValue(result.valid ? result.value : "");
  };
  input.addEventListener("input", apply);
  input.addEventListener("blur", apply);
  return apply;
}

function renderPinned() {
  const wrap = $("#pinnedInputs");
  if (!wrap) return;
  wrap.replaceChildren();
  for (const token of PINNED_VARIABLES) {
    const meta = state.variables.find(v => v.token === token) || { token, label: token, example: "" };
    const input = el("input", {
      id: `pin-${token}`,
      type: "text",
      inputmode: /_IP$/.test(token) ? "decimal" : "text",
      autocomplete: "off",
      spellcheck: "false",
      placeholder: meta.example || "",
      "aria-label": meta.label,
      dataset: { varInput: token }
    });
    input.value = state.varsStore ? (state.varsStore.rawInputs[token] ?? state.varsStore.values[token] ?? "") : (state.values[token] || "");
    const error = el("span", { class: "pin-error", id: `pin-error-${token}`, hidden: "hidden" });
    bindFieldValidation(input, error, meta.token, value => {
      setSharedVariable(token, value, input);
    });
    wrap.append(el("label", { class: "pin", for: `pin-${token}` },
      el("span", { class: "pin-label", text: meta.label }),
      input,
      error
    ));
  }
}

function syncPinned() {
  for (const token of PINNED_VARIABLES) {
    const input = $(`#pin-${token}`);
    if (!input || document.activeElement === input) continue;
    input.value = state.values[token] || "";
    input.classList.remove("invalid");
    input.setAttribute("aria-invalid", "false");
    const error = input.closest(".pin")?.querySelector(".pin-error");
    if (error) { error.hidden = true; error.textContent = ""; error.classList.remove("warn"); }
    input.removeAttribute("aria-describedby");
  }
}

function renderNetStatus() {
  const pill = $("#netStatus");
  const text = $("#netText");
  if (!navigator.onLine) {
    pill.className = "net-pill offline";
    text.textContent = "Offline";
    pill.title = "You are offline. If the page loaded, cached data is being used.";
  } else if ("serviceWorker" in navigator && navigator.serviceWorker.controller) {
    pill.className = "net-pill ready";
    text.textContent = "Offline ready";
    pill.title = "App and command data are cached for offline use.";
  } else {
    pill.className = "net-pill";
    text.textContent = "Online";
    pill.title = "Online";
  }
}

function syncTopbarHeight() {
  const topbar = $(".topbar");
  if (!topbar) return;
  const headerHeight = Math.ceil(topbar.getBoundingClientRect().height);
  if (headerHeight > 0) document.documentElement.style.setProperty("--topbar-h", `${headerHeight}px`);
}

/** Breadcrumb trail for the header. Purely presentational: links stay in the hash. */
function syncCrumbs() {
  const nav = $("#crumbs");
  if (!nav) return;
  const route = state.route;
  const parts = [];
  if (state.query.trim().length >= 2) {
    parts.push({ label: "Search" });
  } else if (route.type === "page") {
    const page = pageBySlug(route.id);
    parts.push({ label: sectorFor(page).label }, { label: navLabel(page) });
  } else if (route.type === "sector") {
    parts.push({ label: sectorById(route.id)?.label || route.id });
  } else if (route.type === "service") {
    parts.push({ label: "Services" }, { label: serviceLabel(route.id) });
  } else {
    parts.push({ label: "Handbook" });
  }
  if (state.guide.active) parts.push({ label: "Guide" });

  const nodes = [];
  parts.forEach((part, index) => {
    if (index) nodes.push(el("span", { class: "crumb-sep", "aria-hidden": "true", text: "/" }));
    const last = index === parts.length - 1;
    const attrs = { class: last ? "crumb current" : "crumb", text: part.label };
    if (last) attrs["aria-current"] = "page";
    nodes.push(el("span", attrs));
  });
  nav.replaceChildren(...nodes);
}

/* ------------------------------------------------------------------ */
/* sidebar                                                             */
/* ------------------------------------------------------------------ */

function renderSidebar() {
  const side = $("#sidebar");
  side.replaceChildren();

  const activePage = state.route.type === "page" ? pageBySlug(state.route.id) : null;
  const activeSectorId = state.route.type === "sector" ? state.route.id : activePage?.sector;
  const open = new Set(state.openSectors.length ? state.openSectors : (activeSectorId ? [activeSectorId] : [state.sectors[0]?.id]));

  side.append(el("button", {
    class: "nav-home" + (state.route.type === "home" ? " active" : ""),
    type: "button",
    onclick: () => go({ type: "home" })
  },
    el("span", { class: "nav-icon", "aria-hidden": "true", text: "⌂" }),
    el("span", { class: "nav-text", text: "Home — all sectors" })
  ));

  for (const sector of state.sectors) {
    const pages = sectorPages(sector.id);
    const isOpen = open.has(sector.id);
    const activeSector = activeSectorId === sector.id && state.route.type === "sector";
    const header = el("div", { class: "nav-sector" },
      el("button", {
        class: "nav-sector-label" + (activeSector ? " active" : ""),
        type: "button",
        title: `Open the ${sector.label} hub`,
        onclick: () => go({ type: "sector", id: sector.id })
      },
        el("span", { class: "nav-icon", "aria-hidden": "true", text: sector.icon || "•" }),
        el("span", { class: "nav-text", text: sector.label })
      ),
      el("button", {
        class: "nav-sector-toggle",
        type: "button",
        "aria-expanded": isOpen ? "true" : "false",
        "aria-label": `${isOpen ? "Collapse" : "Expand"} ${sector.label}`,
        onclick: () => toggleSector(sector.id)
      },
        el("span", { class: "nav-count", text: String(sector.pageCount ?? pages.length) }),
        el("span", { class: "nav-caret", "aria-hidden": "true", text: isOpen ? "▾" : "▸" })
      )
    );
    side.append(header);

    if (!isOpen) continue;
    for (const page of pages) {
      const active = state.route.type === "page" && state.route.id === page.slug;
      side.append(el("button", {
        class: "nav-item" + (active ? " active" : ""),
        type: "button",
        dataset: { slug: page.slug },
        onclick: () => go({ type: "page", id: page.slug })
      },
        el("span", { class: "nav-icon", "aria-hidden": "true", text: page.icon || "•" }),
        el("span", { class: "nav-text", text: navLabel(page) }),
        el("span", { class: "nav-count", text: String(page.stepCount) })
      ));
    }
  }
  side.append(el("p", { class: "nav-foot" },
    `${state.pages.length} pages · ${state.pages.reduce((n, p) => n + p.stepCount, 0)} steps`
  ));
}

function toggleSector(id) {
  const open = new Set(state.openSectors);
  if (open.has(id)) open.delete(id);
  else open.add(id);
  state.openSectors = [...open];
  saveNav();
  renderSidebar();
}

/* ------------------------------------------------------------------ */
/* main render                                                         */
/* ------------------------------------------------------------------ */

function renderServiceBar() {
  // Service banner intentionally removed. Keep Guide & active machine badge
  // refreshed cleanly inside the page/service header actions row.
  const bar = $("#serviceBar");
  if (bar) bar.replaceChildren();
  document.querySelectorAll("[data-view-actions]").forEach(host => {
    const canGuide = state.route.type === "page" || state.route.type === "service";
    const guideBtn = el("button", {
      class: `btn ghost small guide-toggle${state.guide.active ? " active" : ""}`,
      type: "button", id: "guideToggle",
      title: state.guide.active ? "Leave guided mode" : "Walk this view one step at a time",
      onclick: () => state.guide.active ? exitGuide() : startGuide()
    }, state.guide.active ? "Exit guide" : "Guide");
    host.replaceChildren(...(canGuide ? [guideBtn] : []), machineChip());
  });
}

function renderLoadError(main, label, error) {
  main.replaceChildren(el("div", { class: "empty" },
    el("h2", { text: `Could not load ${label}` }),
    el("p", { class: "muted", text: String(error?.message || error) }),
    el("p", { class: "muted small", text: "Check the connection, then reload. Offline, only pages you have already opened are available." })
  ));
}

function finishRender(main) {
  main.append(renderFooter());
  renderServiceBar();
  renderSidebarActive();
  updateAllRendered();
  syncStepControls();
  syncTopbarHeight();
  if (state.pendingStep) {
    recordRecentStep(state.pendingStep);
    const target = document.getElementById(state.pendingStep);
    state.pendingStep = null;
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      target.classList.add("flash");
      setTimeout(() => target.classList.remove("flash"), 1600);
    }
  }
  if (state.route.anchor) {
    const target = findHashTarget(state.route.anchor);
    state.route.anchor = null;
    if (target?.kind === "step") {
      const step = document.getElementById(target.id);
      if (step) {
        step.scrollIntoView({ behavior: "smooth", block: "start" });
        step.classList.add("flash");
        setTimeout(() => step.classList.remove("flash"), 1600);
      }
    } else if (target?.kind === "section") {
      scrollToSection(target.id);
    }
  }
}

function renderMain() {
  const seq = ++state.renderSeq;
  const main = $("#content");
  // A paint only lands if no newer render started while data was loading.
  const paint = (draw) => {
    if (seq !== state.renderSeq) return;
    main.replaceChildren();
    draw();
    finishRender(main);
  };
  const wait = (message) => {
    if (seq !== state.renderSeq) return;
    main.replaceChildren(el("div", { class: "empty" }, el("p", { text: message })));
  };

  renderServiceBar();
  syncCrumbs();

  if (syncGuide()) {
    paint(() => renderGuide(main));
    return;
  }
  if (state.query.trim().length >= 2) {
    if (state.searchIndex) {
      paint(() => renderSearch(main));
      return;
    }
    wait("Building the search index…");
    ensureSearchIndex()
      .then(() => {
        if (seq === state.renderSeq && state.query.trim().length >= 2) paint(() => renderSearch(main));
      })
      .catch(error => {
        if (seq === state.renderSeq) renderLoadError(main, "the search index", error);
      });
    return;
  }
  if (state.route.type === "home") {
    paint(() => renderHome(main));
    return;
  }
  if (state.route.type === "sector") {
    paint(() => renderSector(main, state.route.id));
    return;
  }
  if (state.route.type === "service") {
    const id = state.route.id;
    const label = serviceLabel(id);
    wait(`Loading ${label} steps…`);
    ensureServicePages(id)
      .then(() => paint(() => renderService(main, id)))
      .catch(error => {
        if (seq === state.renderSeq) renderLoadError(main, `${label} steps`, error);
      });
    return;
  }
  const slug = state.route.id;
  const page = pageBySlug(slug);
  wait(`Loading ${shortTitle(page?.title || slug)}…`);
  ensurePage(slug)
    .then(() => paint(() => renderPage(main, slug)))
    .catch(error => {
      if (seq === state.renderSeq) renderLoadError(main, page?.title || slug, error);
    });
}

function renderSidebarActive() {
  const activeSlug = state.route.type === "page" ? state.route.id : null;
  document.querySelectorAll(".nav-item").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.slug === activeSlug);
  });
  document.querySelectorAll(".nav-sector-label").forEach(btn => {
    btn.classList.remove("active");
  });
  document.querySelectorAll(".nav-home").forEach(btn => {
    btn.classList.toggle("active", state.route.type === "home");
  });
  if (state.route.type === "sector") {
    const sector = sectorById(state.route.id);
    if (sector) {
      const label = [...document.querySelectorAll(".nav-sector-label")]
        .find(b => b.textContent.includes(sector.label));
      label?.classList.add("active");
    }
  }
}

function serviceChips(activeId) {
  const counts = state.serviceCounts;
  const preferred = ["nmap", "smb", "ftp", "dns", "http", "ssh", "nfs", "smtp", "snmp", "mysql", "mssql", "rdp", "winrm", "ipmi", "ad", "impacket", "netexec", "bloodhound", "kerberos", "passwords", "linux", "windows", "privesc", "shells", "pivoting", "exploitation"];
  // Preferred services first, then every remaining tagged service so no view
  // is reachable only by typing its hash.
  const ids = [
    ...preferred.filter(id => counts[id]),
    ...Object.keys(counts).filter(id => !preferred.includes(id))
      .sort((a, b) => serviceLabel(a).localeCompare(serviceLabel(b)))
  ];
  const row = el("div", { class: "chips", role: "navigation", "aria-label": "Services" });
  row.append(el("button", {
    class: "chip" + (state.route.type === "home" ? " active" : ""),
    type: "button",
    onclick: () => go({ type: "home" })
  }, "Home"));
  for (const id of ids) {
    const label = serviceLabel(id);
    row.append(el("button", {
      class: "chip" + (activeId === id ? " active" : ""),
      type: "button",
      title: `${label} — ${counts[id]} page${counts[id] === 1 ? "" : "s"}`,
      onclick: () => go({ type: "service", id })
    }, label, el("span", { class: "chip-count", text: String(counts[id]) })));
  }
  return row;
}

function filterBar(total, visible, hasSteps = true) {
  if (!hasSteps) return null;
  const bar = el("div", { class: "filterbar" });
  const select = (value, options, onChange, label) => {
    const s = el("select", { "aria-label": label, onchange: e => { onChange(e.target.value); renderMain(); } });
    for (const o of options) {
      s.append(el("option", { value: o.value, selected: o.value === value ? "selected" : null }, o.label));
    }
    return s;
  };
  bar.append(el("span", { class: "filter-label", text: "Filter" }));
  bar.append(select(state.filters.priority, [{ value: "all", label: "All priorities" }, ...PRIORITY_ORDER.map(p => ({ value: p, label: p }))], v => state.filters.priority = v, "Priority"));
  bar.append(select(state.filters.status, [{ value: "all", label: "All statuses" }, ...STATUS_ORDER.map(s => ({ value: s, label: s }))], v => state.filters.status = v, "Status"));
  if (state.filters.priority !== "all" || state.filters.status !== "all") {
    bar.append(el("button", {
      class: "link-btn", type: "button",
      onclick: () => { state.filters = { priority: "all", status: "all" }; renderMain(); }
    }, "Reset"));
  }
  bar.append(el("span", { class: "filter-count", text: `${visible} of ${total} steps` }));
  return bar;
}

function matchesFilters(step) {
  return (state.filters.priority === "all" || step.priority === state.filters.priority) &&
    (state.filters.status === "all" || step.status === state.filters.status);
}

function breadcrumb(page) {
  const sector = sectorFor(page);
  return el("nav", { class: "breadcrumb", "aria-label": "Breadcrumb" },
    el("button", {
      class: "crumb", type: "button",
      onclick: () => go({ type: "home" })
    }, "Home"),
    el("span", { class: "crumb-sep", "aria-hidden": "true", text: "›" }),
    el("button", {
      class: "crumb", type: "button",
      onclick: () => go({ type: "sector", id: sector.id })
    }, `${sector.icon || ""} ${sector.label}`.trim()),
    el("span", { class: "crumb-sep", "aria-hidden": "true", text: "›" }),
    el("span", { class: "crumb current", text: navLabel(page) })
  );
}

function pageHeader(page, { serviceView = false } = {}) {
  return el("header", { class: "page-head" },
    serviceView ? null : breadcrumb(page),
    el("div", { class: "page-kicker", text: serviceView ? "Service view" : `${sectorFor(page).label} · ${page.kind || "page"}` }),
    el("h1", { id: "pageTitle" },
      el("span", { class: "page-icon", "aria-hidden": "true", text: page.icon || "📄" }),
      page.title
    ),
    page.description ? el("p", { class: "page-desc" }, page.description) : null,
    el("div", { class: "page-meta" },
      el("span", { text: `${page.stepCount} steps` }),
      el("span", { text: `${page.commandCount} commands` }),
      el("span", { class: "muted", text: page.slug })
    ),
    el("div", { class: "view-actions", dataset: { viewActions: "1" } })
  );
}

function renderHome(main) {
  const totalSteps = state.pages.reduce((n, p) => n + p.stepCount, 0);
  main.append(el("header", { class: "page-head home-head" },
    el("div", { class: "page-kicker", text: "OSCP command handbook" }),
    el("h1", { id: "pageTitle" }, el("span", { class: "page-icon", "aria-hidden": "true", text: "▚" }), "Pick a sector"),
    el("p", { class: "page-desc", text: "Every page is a working checklist: detect, enumerate, exploit and record. Fill the target values once and copy commands that already resolve them." }),
    el("div", { class: "page-meta" },
      el("span", { text: `${state.sectors.length} sectors` }),
      el("span", { text: `${state.pages.length} pages` }),
      el("span", { text: `${totalSteps} steps` })
    )
  ));

  const start = pageBySlug("attack-workflow") || state.pages[0];
  if (start) {
    main.append(el("div", { class: "start-strip" },
      el("span", { class: "start-label", text: "New to the site?" }),
      el("button", { class: "link-btn", type: "button", onclick: () => go({ type: "page", id: start.slug }) },
        `Start with ${shortTitle(start.title)} →`)
    ));
  }

  const grid = el("div", { class: "sector-grid" });
  for (const sector of state.sectors) {
    const pages = sectorPages(sector.id);
    const card = el("article", { class: "sector-card" },
      el("button", {
        class: "sector-card-head", type: "button",
        onclick: () => go({ type: "sector", id: sector.id })
      },
        el("span", { class: "sector-icon", "aria-hidden": "true", text: sector.icon || "📄" }),
        el("span", { class: "sector-name", text: sector.label }),
        el("span", { class: "sector-count", text: `${pages.length} page${pages.length === 1 ? "" : "s"}` })
      ),
      el("p", { class: "sector-desc", text: sector.description || "" })
    );
    const list = el("ul", { class: "sector-pages" });
    for (const page of pages.slice(0, 6)) {
      list.append(el("li", {},
        el("button", { class: "sector-page-link", type: "button", onclick: () => go({ type: "page", id: page.slug }) },
          el("span", { class: "sector-page-icon", "aria-hidden": "true", text: page.icon || "•" }),
          el("span", { class: "sector-page-text", text: navLabel(page) }),
          el("span", { class: "sector-page-steps", text: String(page.stepCount) })
        )
      ));
    }
    card.append(list);
    if (pages.length > 6) {
      card.append(el("button", {
        class: "link-btn sector-more", type: "button",
        onclick: () => go({ type: "sector", id: sector.id })
      }, `+ ${pages.length - 6} more in ${sector.label}`));
    }
    if (!pages.length) card.append(el("p", { class: "muted small", text: "No pages registered yet." }));
    grid.append(card);
  }
  main.append(grid);
}

function renderSector(main, sectorId) {
  const sector = sectorById(sectorId);
  if (!sector) { renderHome(main); return; }
  const pages = sectorPages(sectorId);
  const steps = sectorSteps(sectorId);
  const commands = pages.reduce((n, p) => n + p.commandCount, 0);

  main.append(el("header", { class: "page-head" },
    el("nav", { class: "breadcrumb", "aria-label": "Breadcrumb" },
      el("button", { class: "crumb", type: "button", onclick: () => go({ type: "home" }) }, "Home"),
      el("span", { class: "crumb-sep", "aria-hidden": "true", text: "›" }),
      el("span", { class: "crumb current", text: sector.label })
    ),
    el("h1", { id: "pageTitle" },
      el("span", { class: "page-icon", "aria-hidden": "true", text: sector.icon || "📄" }),
      sector.label
    ),
    el("p", { class: "page-desc", text: sector.description || "" }),
    el("div", { class: "page-meta" },
      el("span", { text: `${pages.length} page${pages.length === 1 ? "" : "s"}` }),
      el("span", { text: `${steps} steps` }),
      el("span", { text: `${commands} commands` })
    )
  ));

  if (!pages.length) {
    main.append(el("div", { class: "empty" }, el("p", { text: "No pages are registered in this sector yet." })));
    return;
  }

  const grid = el("div", { class: "page-grid" });
  for (const page of pages) {
    grid.append(el("article", { class: "page-card" },
      el("button", { class: "page-card-head", type: "button", onclick: () => go({ type: "page", id: page.slug }) },
        el("span", { class: "page-card-icon", "aria-hidden": "true", text: page.icon || "📄" }),
        el("span", { class: "page-card-title", text: page.title })
      ),
      page.description ? el("p", { class: "page-card-desc", text: page.description }) : null,
      el("div", { class: "page-card-meta" },
        el("span", { class: "kind-badge", text: page.kind || "page" }),
        el("span", { text: `${page.stepCount} steps` }),
        el("span", { text: `${page.commandCount} commands` }),
        page.reviewed ? el("span", { class: "muted", text: `reviewed ${page.reviewed}` }) : null
      )
    ));
  }
  main.append(grid);
}

function renderPage(main, slug) {
  const page = pageBySlug(slug) || state.pages[0];
  main.append(pageHeader(page));

  const pvBar = renderPageVarsBar();
  if (pvBar) main.append(pvBar);

  // Render with the active filters first so the chip row and the sections on
  // screen never disagree about which sections still exist.
  const rendered = page.sections.map(section => ({
    section,
    blocks: filterBlocks(section.blocks, { priority: state.filters.priority, status: state.filters.status }, page.title)
  })).filter(x => x.blocks.some(b => b.type !== "table-ref"));

  const all = page.sections.flatMap(s => s.blocks.filter(b => b.type === "step"));
  const visible = all.filter(matchesFilters);
  const bar = filterBar(all.length, visible.length, all.length > 0);

  // Command pages jump between numbered command sections. Prose/reference pages
  // (and workflow pages with mixed content) expose every section. UI sections
  // (workflow cards, decision tree, checklist) are always exposed.
  const useAllSections = page.group === "workflow" || page.stepCount === 0;
  // The pivoting page uses table-only decision/troubleshooting/reference
  // sections. They have no step IDs, but their section IDs are stable anchors.
  const navEntries = rendered
    .filter(x => useAllSections || x.section.ui || x.blocks.some(b => b.type === "step") ||
      (page.slug === "tunneling" && x.blocks.some(b => b.type === "table")))
    .map(x => ({
      id: x.section.id,
      label: x.section.phaseLabel ? x.section.phaseLabel : (x.section.rawTitle || x.section.title),
      title: x.section.rawTitle || x.section.title
    }));
  const nav = sectionNav(navEntries);
  if (nav) main.append(nav);

  if (bar) main.append(bar);

  for (const b of page.intro || []) main.append(renderBlock(b, { page }));

  for (const { section, blocks } of rendered) {
    const sec = el("section", { class: "section" + (section.ui ? " ui-section" : ""), id: section.id });
    for (const alias of section.aliases || []) {
      sec.append(el("span", { class: "anchor-alias", id: alias, "aria-hidden": "true" }));
    }
    if (section.phase) {
      sec.append(el("div", { class: "phase-head" },
        el("span", { class: "phase-kicker", text: section.phaseLabel }),
        el("h2", { class: "section-title" }, section.title)
      ));
    } else {
      sec.append(el("h2", { class: "section-title" }, section.title));
    }
    for (const block of blocks) sec.append(renderBlock(block, { page }));
    main.append(sec);
  }

  if (!visible.length && page.stepCount && (state.filters.priority !== "all" || state.filters.status !== "all")) {
    main.append(el("div", { class: "empty" }, el("p", { text: "No steps match these filters." })));
  }
}

function renderService(main, serviceId) {
  const label = serviceLabel(serviceId);
  const groups = serviceGroups(state.pages, serviceId);
  const totalSteps = groups.reduce((n, g) => n + g.groups.reduce((m, x) => m + x.steps.length, 0), 0);
  const pageCount = groups.length;

  main.append(el("header", { class: "page-head" },
    el("div", { class: "page-kicker", text: "Service view" }),
    el("h1", { id: "pageTitle" }, el("span", { class: "page-icon", "aria-hidden": "true", text: "⌘" }), `${label} commands`),
    el("p", { class: "page-desc", text: `Every step tagged ${label}, across the handbook. Fill the header inputs once and copy any command.` }),
    el("div", { class: "page-meta" },
      el("span", { text: `${totalSteps} steps` }),
      el("span", { text: `${pageCount} source page${pageCount === 1 ? "" : "s"}` })
    ),
    el("div", { class: "view-actions", dataset: { viewActions: "1" } })
  ));

  const pvBar = renderPageVarsBar();
  if (pvBar) main.append(pvBar);

  const filteredGroups = groups.map(({ page, groups: pageGroups }) => ({
    page,
    groups: pageGroups
      .map(({ section, steps }) => ({ section, steps: steps.filter(matchesFilters) }))
      .filter(g => g.steps.length)
  })).filter(g => g.groups.length);

  const visible = filteredGroups.reduce((n, g) => n + g.groups.reduce((m, x) => m + x.steps.length, 0), 0);
  const navEntries = filteredGroups.flatMap(({ page, groups: pageGroups }) =>
    pageGroups.map(g => ({
      id: g.section.id,
      label: g.section.rawTitle || g.section.title,
      pageLabel: shortTitle(page.title)
    }))
  );
  const nav = sectionNav(navEntries);
  if (nav) main.append(nav);

  const bar = filterBar(totalSteps, visible, totalSteps > 0);
  if (bar) main.append(bar);

  if (!totalSteps) {
    main.append(el("div", { class: "empty" }, el("p", { text: `No steps are tagged ${label}.` })));
    return;
  }
  if (!filteredGroups.length) {
    main.append(el("div", { class: "empty" }, el("p", { text: "No steps match these filters." })));
    return;
  }

  for (const { page, groups: pageGroups } of filteredGroups) {
    const pageBlock = el("section", { class: "service-page" });
    pageBlock.append(el("div", { class: "service-page-head" },
      el("button", { class: "page-link", type: "button", onclick: () => go({ type: "page", id: page.slug }) },
        el("span", { text: page.icon || "📄" }), shortTitle(page.title), " →")
    ));
    for (const { section, steps } of pageGroups) {
      pageBlock.append(el("h2", { class: "section-title small", id: section.id }, section.title));
      for (const step of steps) pageBlock.append(renderStep(step, { page, showPage: false }));
    }
    main.append(pageBlock);
  }
}

/* ------------------------------------------------------------------ */
/* guided enumeration                                                  */
/* ------------------------------------------------------------------ */

function guideKey() {
  return `${state.route.type}:${state.route.id}|${state.filters.priority}:${state.filters.status}`;
}

function guideDoneIds() {
  return activeMachine()?.done || state.guide.sessionDone;
}

function guideGroups() {
  if (state.route.type === "service") {
    return serviceGroups(state.pages, state.route.id)
      .flatMap(({ page, groups }) => groups
        .map(({ section, steps }) => ({ page, section, steps: steps.filter(matchesFilters) })))
      .filter(g => g.steps.length);
  }
  const page = pageBySlug(state.route.id);
  if (!page) return [];
  return page.sections.map(section => ({
    page, section,
    steps: filterBlocks(section.blocks, { priority: state.filters.priority, status: state.filters.status }, page.title)
      .filter(b => b.type === "step" && matchesFilters(b))
  })).filter(g => g.steps.length);
}

function startGuide() {
  const sequence = buildGuideSteps(guideGroups());
  if (!sequence.length) { toast("No steps to guide with these filters"); return; }
  state.guide = {
    active: true,
    key: guideKey(),
    sequence,
    index: firstGuideIndex(sequence, guideDoneIds(), state.pendingStep || ""),
    sessionDone: state.guide.sessionDone
  };
  state.pendingStep = null;
  renderMain();
  window.scrollTo?.({ top: 0, behavior: "auto" });
}

function stopGuide() {
  state.guide.active = false;
  state.guide.key = "";
  state.guide.sequence = [];
  state.guide.index = 0;
}

function exitGuide() {
  stopGuide();
  renderMain();
}

function syncGuide() {
  if (!state.guide.active) return false;
  if (state.query.trim().length >= 2 || state.guide.key !== guideKey() || !state.guide.sequence.length) {
    stopGuide();
    return false;
  }
  return true;
}

// Next skips completed steps; Previous always steps back so the last action can
// be reviewed even after it was marked done.
function guideMove(direction, skipDone = direction > 0) {
  const { sequence, index } = state.guide;
  if (!sequence.length) return;
  const done = guideDoneIds();
  state.guide.index = direction < 0
    ? prevGuideIndex(sequence, index, done, skipDone)
    : nextGuideIndex(sequence, index, done, skipDone);
  renderMain();
  window.scrollTo?.({ top: 0, behavior: "auto" });
}

function guideMarkDone() {
  const item = state.guide.sequence[state.guide.index];
  if (!item) return;
  const machine = activeMachine();
  const done = guideDoneIds();
  const wasDone = done.includes(item.id);
  if (machine) {
    toggleStepDone(item.id);
  } else {
    state.guide.sessionDone = wasDone
      ? state.guide.sessionDone.filter(id => id !== item.id)
      : [...state.guide.sessionDone, item.id];
  }
  if (!wasDone) guideMove(1);
  else renderMain();
}

function renderGuide(main) {
  const { sequence, index } = state.guide;
  const item = sequence[index];
  if (!item) { exitGuide(); return; }
  const done = guideDoneIds();
  const progress = guideProgress(sequence, done);
  const label = state.route.type === "service" ? serviceLabel(state.route.id) : shortTitle(pageBySlug(state.route.id)?.title || "");

  main.append(el("header", { class: "page-head" },
    el("div", { class: "page-kicker", text: "Guided enumeration" }),
    el("h1", {}, `${label} · step ${index + 1} of ${sequence.length}`),
    el("p", { class: "page-desc", text: "One step at a time, using the handbook’s own look-for, decision and next cues. Commands are the original templates." }),
    el("div", { class: "page-meta" },
      el("span", { text: `${progress.done} done` }),
      el("span", { text: `${progress.remaining} remaining` })
    ),
    el("div", { class: "view-actions", dataset: { viewActions: "1" } })
  ));

  const bar = el("div", { class: "guide-progress", role: "progressbar",
    "aria-valuemin": "0", "aria-valuemax": String(sequence.length), "aria-valuenow": String(progress.done) });
  bar.append(el("span", { style: `width:${sequence.length ? Math.round(progress.done / sequence.length * 100) : 0}%` }));
  main.append(bar);

  main.append(el("div", { class: "guide-controls" },
    el("button", { class: "btn ghost small", type: "button", id: "guidePrev", onclick: () => guideMove(-1) }, "← Previous"),
    el("button", {
      class: `btn small${done.includes(item.id) ? "" : " primary"}`, type: "button", id: "guideDone",
      onclick: guideMarkDone
    }, done.includes(item.id) ? "✓ Done — undo" : "Mark done"),
    el("button", { class: "btn ghost small", type: "button", id: "guideSkip", onclick: () => guideMove(1, false) }, "Skip"),
    el("button", { class: "btn small", type: "button", id: "guideNext", onclick: () => guideMove(1) }, "Next →"),
    el("button", { class: "btn ghost small", type: "button", id: "guideExit", onclick: exitGuide }, "Exit guide")
  ));

  if (!activeMachine()) {
    main.append(el("p", { class: "guide-hint muted small" },
      "Progress is session-only until you select a machine in ",
      el("button", { class: "inline-link", type: "button", onclick: () => openQuick("machines") }, "Machines"),
      "."));
  }

  const card = el("article", { class: "step guide-step", id: `guide-${item.id}`, dataset: { step: item.id } });
  const isBranch = /^(Alternative|Fallback|Optional)\b/i.test(item.step.title);
  card.append(el("header", { class: "step-head" },
    el("span", { class: "step-num", text: item.step.n }),
    el("h3", { class: "step-title", text: plainTitle(item.step.title) }),
    el("div", { class: "badges" },
      el("span", { class: `badge ${priorityClass(item.step.priority)}`, text: item.step.priority }),
      isBranch ? el("span", { class: "badge b-alt", text: "Alternative" }) : null,
      el("span", { class: "badge b-run", text: item.step.runOn === "unspecified" ? "Context varies" : item.step.runOn }),
      el("span", { class: `badge ${statusClass(item.step.status)}`, text: item.step.status })
    )
  ));

  if (item.step.commands?.length) {
    const list = el("div", { class: "code-list" });
    for (const c of item.step.commands) list.append(codeBlock(c.lang, c.code, item.step.id));
    card.append(list);
  }

  const dl = el("dl", { class: "fields guide-fields" });
  for (const prompt of item.prompts) {
    dl.append(el("dt", { text: prompt.label }));
    dl.append(el("dd", {}, inlineNode(prompt.text, { live: true })));
  }
  if (item.prompts.length) card.append(dl);
  card.append(el("div", { class: "guide-source muted small", text: `${shortTitle(item.page.title)} · ${item.section.title} · ${item.step.id}` }));
  card.append(el("div", { class: "guide-step-actions" },
    el("button", {
      class: "btn ghost small", type: "button", id: "guideEvidence",
      onclick: () => openEvidence(item.step.id)
    }, `Evidence (${stepEvidenceCount(item.step.id)})`),
    el("button", {
      class: "btn ghost small", type: "button", id: "guideOpenStep",
      onclick: () => navigateToStep(item.page.slug, item.step.id)
    }, "Open full step →")
  ));
  main.append(card);
}

function scrollToSection(id, chip) {
  const target = document.getElementById(id);
  if (!target) return;
  const topbar = document.querySelector(".topbar");
  const offset = (topbar?.getBoundingClientRect().height || 0) + 14;
  const top = Math.max(0, target.getBoundingClientRect().top + window.scrollY - offset);
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top, behavior: reduced ? "auto" : "smooth" });

  const heading = target.classList.contains("section-title")
    ? target
    : target.querySelector(".section-title") || target;
  heading.classList.remove("target-flash");
  void heading.offsetWidth;
  heading.classList.add("target-flash");
  clearTimeout(heading._flashTimer);
  heading._flashTimer = setTimeout(() => heading.classList.remove("target-flash"), 1900);

  document.querySelectorAll(".section-chip.active").forEach(c => {
    c.classList.remove("active");
    c.removeAttribute("aria-current");
  });
  const activeChip = chip || document.querySelector(`.section-chip[data-section="${id}"]`);
  if (activeChip) {
    activeChip.classList.add("active");
    activeChip.setAttribute("aria-current", "location");
  }
}

function sectionNav(entries) {
  if (!entries.length) return null;
  const counts = {};
  for (const e of entries) counts[e.label] = (counts[e.label] || 0) + 1;

  const nav = el("nav", { class: "section-nav", "aria-label": "Quick navigation" });
  for (const e of entries) {
    const label = counts[e.label] > 1 && e.pageLabel ? `${e.pageLabel} · ${e.label}` : e.label;
    const chip = el("button", {
      class: "section-chip", type: "button", title: `Jump to ${e.title || label}`,
      "data-section": e.id,
      onclick: () => scrollToSection(e.id, chip)
    }, label);
    chip.dataset.target = e.id;
    nav.append(chip);
  }
  return nav;
}

/* ------------------------------------------------------------------ */
/* blocks                                                              */
/* ------------------------------------------------------------------ */

function renderBlock(block, ctx) {
  switch (block.type) {
    case "step": return renderStep(block, ctx);
    case "p": return el("p", { class: "prose" }, inlineNode(block.text, { live: true }));
    case "quote": return el("blockquote", { class: "quote" }, inlineNode(block.text, { live: true }));
    case "ul": return el("ul", { class: "prose-list" }, block.items.map(i => el("li", {}, inlineNode(i, { live: true }))));
    case "ol": return el("ol", { class: "prose-list" }, block.items.map(i => el("li", {}, inlineNode(i, { live: true }))));
    case "table": return renderTable(block);
    case "code": return codeBlock(block.lang, block.code, null);
    case "output": return outputBlock(block);
    case "h3": return el("h3", { class: "subhead" }, inlineNode(block.text));
    case "quick-workflow": return renderQuickWorkflow(block, ctx);
    case "decision-tree": return renderDecisionTree(block, ctx);
    case "finding-helper": return renderFindingHelper(block, ctx);
    case "checklist": return renderChecklist(block, ctx);
    default: return el("div");
  }
}

function pageStep(page, ref) {
  if (!page || ref === undefined || ref === null || ref === "") return null;
  const text = String(ref);
  const numeric = /^\d+$/.test(text);
  for (const section of page.sections) {
    for (const block of section.blocks) {
      if (block.type !== "step") continue;
      if (numeric ? Number(block.n) === Number(text) : block.id === text) return block;
    }
  }
  return null;
}

function uiStepLink(page, stepId, label) {
  const step = pageStep(page, stepId);
  return el("button", {
    class: "btn ghost small ui-step-link", type: "button",
    title: step ? `Step ${step.n} — ${plainTitle(step.title)}` : stepId,
    onclick: () => { if (step) navigateToStep(page.slug, step.id); }
  }, label || (step ? `Step ${step.n} →` : "Open step →"));
}

function renderQuickWorkflow(block, ctx) {
  const wrap = el("div", { class: "ui-block quick-workflow" });
  if (block.title) wrap.append(el("h3", { class: "ui-title" }, block.title));
  if (block.intro) wrap.append(el("p", { class: "prose ui-intro" }, inlineNode(block.intro, { live: true })));
  const grid = el("div", { class: "workflow-grid" });
  for (const card of block.cards || []) {
    const step = pageStep(ctx.page, card.step);
    grid.append(el("button", {
      class: "workflow-card", type: "button",
      title: step ? `Step ${step.n} — ${plainTitle(step.title)}` : "",
      onclick: () => { if (step) navigateToStep(ctx.page.slug, step.id); }
    },
      el("span", { class: "workflow-phase", text: `Phase ${card.phase}` }),
      el("span", { class: "workflow-name", text: card.title }),
      el("span", { class: "workflow-goal", text: card.goal }),
      el("span", { class: "workflow-link", text: step ? `Step ${step.n} →` : "Open →" })
    ));
  }
  wrap.append(grid);
  return wrap;
}

function renderDecisionTree(block, ctx) {
  const wrap = el("div", { class: "ui-block decision-tree" });
  if (block.title) wrap.append(el("h3", { class: "ui-title" }, block.title));
  if (block.intro) wrap.append(el("p", { class: "prose ui-intro" }, inlineNode(block.intro, { live: true })));
  const panel = el("div", { class: "tree-panel" });
  const draw = (key) => {
    const node = block.nodes?.[key];
    panel.replaceChildren();
    if (!node) {
      panel.append(el("p", { class: "muted" }, "This branch is not defined."));
      return;
    }
    if (node.result) {
      panel.append(el("div", { class: "tree-result" },
        el("p", {}, inlineNode(node.result, { live: true })),
        node.step ? uiStepLink(ctx.page, node.step, "Open the matching step →") : null,
        el("button", { class: "link-btn", type: "button", onclick: () => draw(block.start) }, "Start over")
      ));
      return;
    }
    panel.append(el("p", { class: "tree-question" }, inlineNode(node.question, { live: true })));
    const options = el("div", { class: "tree-options" });
    for (const option of node.options || []) {
      options.append(el("button", {
        class: "btn tree-option", type: "button",
        onclick: () => {
          if (option.next) draw(option.next);
          else if (option.step) {
            panel.replaceChildren(el("div", { class: "tree-result" },
              el("p", {}, inlineNode(option.note || "Open the matching step to confirm the finding.", { live: true })),
              uiStepLink(ctx.page, option.step, "Open step →"),
              el("button", { class: "link-btn", type: "button", onclick: () => draw(block.start) }, "Start over")
            ));
          }
        }
      }, option.label));
    }
    panel.append(options);
    panel.append(el("button", { class: "link-btn", type: "button", onclick: () => draw(block.start) }, "Start over"));
  };
  draw(block.start);
  wrap.append(panel);
  return wrap;
}

function renderFindingHelper(block, ctx) {
  const wrap = el("div", { class: "ui-block finding-helper" });
  if (block.title) wrap.append(el("h3", { class: "ui-title" }, block.title));
  if (block.intro) wrap.append(el("p", { class: "prose ui-intro" }, inlineNode(block.intro, { live: true })));
  const input = el("input", {
    type: "search", class: "finding-filter",
    placeholder: "Filter findings — e.g. SeImpersonate, writable, ADCS",
    "aria-label": "Filter findings"
  });
  const body = el("div", { class: "finding-rows" });
  const draw = (query) => {
    const needle = String(query || "").trim().toLowerCase();
    body.replaceChildren();
    const rows = (block.entries || []).filter(row =>
      !needle || `${row.finding} ${row.action}`.toLowerCase().includes(needle));
    if (!rows.length) {
      body.append(el("p", { class: "muted" }, "No finding matches that filter."));
      return;
    }
    for (const row of rows) {
      const step = pageStep(ctx.page, row.step);
      body.append(el("div", { class: "finding-row" },
        el("div", { class: "finding-cell" },
          el("span", { class: "finding-label", text: "Finding" }),
          el("span", { class: "finding-text", text: row.finding })),
        el("div", { class: "finding-cell" },
          el("span", { class: "finding-label", text: "Next action" }),
          el("span", { class: "finding-text", text: row.action })),
        el("button", {
          class: "btn ghost small", type: "button",
          onclick: () => { if (step) navigateToStep(ctx.page.slug, step.id); }
        }, step ? `Step ${step.n} →` : "Open →")
      ));
    }
  };
  input.addEventListener("input", () => draw(input.value));
  draw("");
  wrap.append(input, body);
  return wrap;
}

function renderChecklist(block, ctx) {
  const wrap = el("div", { class: "ui-block checklist" });
  if (block.title) wrap.append(el("h3", { class: "ui-title" }, block.title));
  if (block.intro) wrap.append(el("p", { class: "prose ui-intro" }, inlineNode(block.intro, { live: true })));
  const machine = activeMachine();
  const warning = el("div", { class: "check-warning" },
    el("p", {}, "Progress is tracked per machine. Select or create a machine to enable these checkboxes — this page will not create a second progress store."),
    el("button", { class: "btn", type: "button", onclick: () => openQuick("machines") }, "Select a machine")
  );
  warning.hidden = !!machine;
  wrap.append(warning);
  const note = el("p", {
    class: "check-machine muted small",
    text: machine ? `Tracking on ${machine.name} — ${machine.done.length} steps done` : ""
  });
  note.hidden = !machine;
  wrap.append(note);
  const groups = ctx.page.sections
    .filter(section => section.phase)
    .map(section => ({ section, steps: section.blocks.filter(b => b.type === "step") }))
    .filter(group => group.steps.length);
  for (const { section, steps } of groups) {
    const group = el("div", { class: "check-group" });
    group.append(el("h3", { class: "check-group-title" }, `${section.phaseLabel} — ${section.title}`));
    for (const step of steps) {
      const done = !!machine?.done.includes(step.id);
      const box = el("input", { type: "checkbox", class: "check-box", "data-step": step.id, "aria-label": `Done ${step.id}` });
      box.checked = done;
      box.disabled = !machine;
      box.addEventListener("change", () => {
        if (!state.activeMachineId) {
          box.checked = false;
          openQuick("machines");
          toast("Select a machine first");
          return;
        }
        toggleStepDone(step.id);
      });
      group.append(el("label", { class: "check-item" + (done ? " done" : "") },
        box,
        el("span", { class: "check-num", text: step.n }),
        el("span", { class: "check-title", text: plainTitle(step.title) }),
        el("span", { class: `badge ${priorityClass(step.priority)}`, text: step.priority })
      ));
    }
    wrap.append(group);
  }
  return wrap;
}

function syncChecklistControls() {
  const machine = activeMachine();
  document.querySelectorAll(".checklist .check-box[data-step]").forEach(box => {
    const done = !!machine?.done.includes(box.dataset.step);
    box.checked = done;
    box.disabled = !machine;
    box.closest(".check-item")?.classList.toggle("done", done);
  });
  document.querySelectorAll(".checklist .check-warning").forEach(w => { w.hidden = !!machine; });
  document.querySelectorAll(".checklist .check-machine").forEach(note => {
    note.hidden = !machine;
    if (machine) note.textContent = `Tracking on ${machine.name} — ${machine.done.length} steps done`;
  });
}

function renderTable(table) {
  const tbl = el("div", { class: "table-wrap" }, el("table"));
  const t = tbl.firstChild;
  if (table.headers?.length) {
    t.append(el("thead", {}, el("tr", {}, table.headers.map(h => el("th", {}, inlineNode(h, { live: true }))))));
  }
  t.append(el("tbody", {}, table.rows.map(row =>
    el("tr", {}, row.map(cell => el("td", {}, inlineNode(cell, { live: true })))))));
  return tbl;
}

function codeBlock(lang, code, stepId = null) {
  const shell = lang || "bash";
  const codeEl = el("code", { dataset: { template: code, highlight: "1" } });
  const missing = el("div", { class: "missing", hidden: "hidden" });
  const statusWrap = el("span", { class: "code-var-pills" });
  const preview = el("div", { class: "cmd-preview", hidden: "hidden", dataset: { template: code, lang: shell } });
  const copy = el("button", {
    class: "copy-btn", type: "button",
    onclick: () => copyText(code, missing, { stepId, lang: shell })
  }, "Copy");
  const previewBtn = el("button", {
    class: "preview-btn", type: "button", "aria-expanded": "false",
    "aria-label": "Preview rendered command before copying",
    onclick: () => togglePreview(previewBtn, preview, code, shell)
  }, "Preview");
  return el("div", { class: "code-block" },
    el("div", { class: "code-head" },
      el("span", { class: "lang", text: shell }),
      statusWrap,
      previewBtn,
      copy
    ),
    el("pre", {}, codeEl),
    missing,
    preview
  );
}

function togglePreview(button, panel, template, lang) {
  const open = panel.hidden;
  panel.hidden = !open;
  button.setAttribute("aria-expanded", String(open));
  if (open) renderPreview(panel, template, lang);
}

function renderPreview(panel, template, lang) {
  const safe = state.previewSafe;
  const result = renderCommand(template, effectiveVarValues(), {
    lang, aliasIndex: state.aliasIndex, escape: safe
  });
  const check = el("input", { type: "checkbox" });
  check.checked = !!safe;
  check.addEventListener("change", () => {
    state.previewSafe = check.checked;
    renderPreview(panel, template, lang);
  });
  panel.replaceChildren(
    el("div", { class: "preview-head" },
      el("span", { text: "Rendered command preview" }),
      el("span", { class: "muted small", text: safe ? `Safe quoting · ${lang}` : `Verbatim · ${lang}` })
    ),
    el("label", { class: "preview-toggle" }, check, el("span", { text: "Safe quoting (opt-in, preview only)" })),
    el("pre", { class: "preview-code" }, result.text)
  );
  for (const w of result.warnings) panel.append(el("p", { class: "preview-warn", text: w }));
  for (const r of result.risks) {
    panel.append(el("p", { class: "preview-risk", text: `Risk in <${r.token}>: ${r.issues.join(", ")}. Default copy inserts the value exactly as provided.` }));
  }
  for (const t of result.missing) {
    panel.append(el("p", { class: "preview-missing", text: `Unresolved <${t}> — fill this variable before copying.` }));
  }
  panel.append(el("button", {
    class: "btn small", type: "button", onclick: () => copyRendered(result.text)
  }, "Copy this preview"));
}

// Captured terminal output is evidence, not a command: no copy button, no
// variable substitution, so the source's real values stay visible.
function outputBlock(block) {
  return el("div", { class: "output-block" },
    el("div", { class: "output-head" },
      el("span", { class: "lang", text: "output" }),
      el("span", { class: "output-src", text: "source excerpt" })
    ),
    el("pre", {}, el("code", { text: block.code }))
  );
}

async function copyText(template, missingEl, meta = {}) {
  const { text, missing } = resolveSegments(template, effectiveVarValues(), state.aliasIndex);
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = el("textarea", { class: "sr-only" });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
  if (missing.length) {
    toast(`Copied with unresolved: ${missing.join(", ")}`);
    if (missingEl) showMissing(missingEl, missing);
  } else {
    toast("Copied");
  }
  recordFrequent(template);
  recordHistory(template, meta.lang || "bash", meta.stepId || meta.customId || "");
  if (meta.stepId) recordRecentStep(meta.stepId);
}

async function copyRendered(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = el("textarea", { class: "sr-only" });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
  toast("Copied preview");
}

function showMissing(node, missing) {
  if (!missing.length) { node.hidden = true; node.textContent = ""; return; }
  node.hidden = false;
  node.replaceChildren(el("span", { class: "missing-label", text: "Missing values: " }),
    ...missing.map(t => el("code", { text: `<${t}>` })));
}

function priorityClass(p) {
  return p === "Core" ? "p-core" : p === "Conditional" ? "p-cond" : "p-adv";
}
function statusClass(s) {
  if (s === "Lab Tested") return "s-lab";
  if (s === "Simulated") return "s-sim";
  if (s === "Syntax Checked") return "s-syntax";
  if (s === "Environment Dependent") return "s-env";
  return "s-doc";
}

function renderStep(step, ctx) {
  const fields = [
    ["purpose", "Purpose"], ["prereqs", "Prerequisites"], ["initiator", "Initiator"],
    ["lookFor", "Look for"], ["success", "Success path"], ["failure", "Failure path"],
    ["decision", "Decision"], ["next", "Next"],
    ["mistake", "Common mistake"], ["evidence", "Evidence"]
  ].filter(([k]) => step.fields?.[k]);

  const article = el("article", { class: "step", id: step.id, dataset: { step: step.id } });
  const isBranch = /^(Alternative|Fallback|Optional)\b/i.test(step.title);
  const runOnLabel = step.runOn === "unspecified" ? "Context varies" : step.runOn;

  const head = el("header", { class: "step-head" },
    el("span", { class: "step-num", text: step.n }),
    el("h3", { class: "step-title", text: plainTitle(step.title) }),
    el("div", { class: "badges" },
      el("span", { class: `badge ${priorityClass(step.priority)}`, title: step.priorityRaw || step.priority, text: step.priority }),
      isBranch ? el("span", { class: "badge b-alt", text: "Alternative" }) : null,
      el("span", { class: "badge b-run", text: runOnLabel }),
      el("span", { class: `badge ${statusClass(step.status)}`, title: step.statusRaw || step.status, text: step.status })
    )
  );
  const machine = activeMachine();
  const isDone = !!machine?.done.includes(step.id);
  const actions = el("div", { class: "step-actions" },
    el("button", {
      class: `icon-btn step-done${isDone ? " active" : ""}`, type: "button",
      title: machine
        ? (isDone ? `Mark not done on ${machine.name}` : `Mark done on ${machine.name}`)
        : "Select a machine first",
      "aria-label": `Done ${step.id}`,
      onclick: () => toggleStepDone(step.id)
    }, isDone ? "✓" : "○"),
    el("button", {
      class: "icon-btn step-fav", type: "button",
      title: state.favorites.includes(step.id) ? "Remove from favorites" : "Add to favorites",
      "aria-label": `Favorite ${step.id}`,
      onclick: () => toggleFavorite(step.id)
    }, state.favorites.includes(step.id) ? "★" : "☆"),
    el("button", {
      class: "icon-btn step-note", type: "button",
      title: state.notes[step.id] ? "Edit your note" : "Add a personal note",
      "aria-label": `Note for ${step.id}`,
      onclick: () => { recordRecentStep(step.id); openQuick("notes", step.id); }
    }, state.notes[step.id] ? "✎•" : "✎"),
    el("button", {
      class: `icon-btn step-evidence${stepEvidenceCount(step.id) ? " active" : ""}`, type: "button",
      title: `Evidence for ${step.id}`,
      "aria-label": `Evidence for ${step.id}`,
      onclick: () => openEvidence(step.id)
    }, stepEvidenceCount(step.id) ? `▣${stepEvidenceCount(step.id)}` : "▣")
  );
  head.append(actions);

  if (ctx?.page && ctx.showPage !== false && ctx.page.slug !== state.route.id) {
    head.append(el("button", {
      class: "page-link small", type: "button",
      onclick: () => go({ type: "page", id: ctx.page.slug })
    }, shortTitle(ctx.page.title), " →"));
  }
  article.append(head);

  if (step.commands?.length) {
    const list = el("div", { class: "code-list" });
    for (const c of step.commands) list.append(codeBlock(c.lang, c.code, step.id));
    article.append(list);
  }

  for (const o of step.outputs || []) article.append(outputBlock(o));

  if (fields.length) {
    const dl = el("dl", { class: "fields" });
    for (const [key, label] of fields) {
      dl.append(el("dt", { text: label }));
      dl.append(el("dd", {}, inlineNode(step.fields[key], { live: true })));
    }
    article.append(dl);
  }

  const nextStep = step.nextStep ? pageStep(ctx?.page, step.nextStep) : null;
  if (nextStep) {
    article.append(el("div", { class: "step-next" },
      el("button", {
        class: "btn next-action", type: "button",
        onclick: () => navigateToStep(ctx.page.slug, nextStep.id)
      }, `Next action → Step ${nextStep.n} · ${plainTitle(nextStep.title)}`)
    ));
  }

  if (step.notes) article.append(el("div", { class: "step-notes" }, inlineNode(step.notes, { live: true })));
  for (const t of step.tables || []) article.append(renderTable(t));
  return article;
}

/* ------------------------------------------------------------------ */
/* search                                                              */
/* ------------------------------------------------------------------ */

const FACET_LABELS = {
  tool: "Tool", proto: "Protocol", os: "OS", phase: "Attack phase",
  tech: "Technique", priority: "Priority", status: "Status"
};

function facetLabel(key, value) {
  if (key === "os" || key === "phase") {
    return String(value).replace(/\b\w/g, c => c.toUpperCase());
  }
  return String(value);
}

/** Quote a query value for the parser without breaking on embedded quotes. */
function queryLiteral(value) {
  const v = String(value || "").trim();
  if (!v.includes('"')) return `"${v}"`;
  if (!v.includes("'")) return `'${v}'`;
  return v.replace(/["']/g, " ").replace(/\s+/g, " ").trim();
}

function setSearchValue(value) {
  const next = String(value || "");
  $("#search").value = next;
  state.query = next;
  hideSearchSuggest();
  renderMain();
  rememberSearch(next);
}

function navigateToStep(pageSlug, stepId) {
  state.query = "";
  $("#search").value = "";
  hideSearchSuggest();
  state.pendingStep = stepId;
  // go() re-renders only when the hash is unchanged; otherwise the hashchange
  // handler renders once. Calling renderMain() here too would consume the
  // pending highlight before the second render rebuilt the DOM.
  go({ type: "page", id: pageSlug });
}

function applyFacet(key, value) {
  const re = new RegExp(`\\b${key}\\s*:\\s*(?:"[^"]*"|'[^']*'|[^\\s,]+)`, "gi");
  const cleaned = state.query.replace(re, " ").replace(/\s+/g, " ").trim();
  const next = value ? `${cleaned} ${key}:"${String(value).replace(/["']/g, "")}"`.trim() : cleaned;
  setSearchValue(next);
}

function renderSearchFilters(parsed, facets) {
  const wrap = el("details", { class: "search-filters" });
  if (Object.keys(facets).length) wrap.open = true;
  wrap.append(el("summary", {}, "Advanced filters", el("span", { class: "muted small" }, " — combine with text or quoted phrases")));
  const grid = el("div", { class: "filter-grid" });
  for (const key of Object.keys(FACET_LABELS)) {
    const label = FACET_LABELS[key];
    const select = el("select", {
      id: `facet-${key}`,
      "aria-label": `Filter by ${label.toLowerCase()}`,
      onchange: e => applyFacet(key, e.target.value)
    });
    select.append(el("option", { value: "", text: `All ${label.toLowerCase()}` }));
    const values = state.facetValues[key] || [];
    for (const value of values) {
      select.append(el("option", { value, text: facetLabel(key, value) }));
    }
    const current = canonicalizeFacetValue(key, facets[key]?.[0] || "");
    if (current && values.includes(current)) select.value = current;
    grid.append(el("label", { class: "filter-field" },
      el("span", { text: label }), select
    ));
  }
  wrap.append(grid);
  wrap.append(el("p", { class: "filter-hint muted small" },
    "Try tool:nmap, proto:smb, os:windows, phase:pivoting, tech:privesc, cmd:\"nmap -sCV\", or an exact phrase in quotes."
  ));
  return wrap;
}

function suggestionItems() {
  return [...($("#searchSuggest")?.querySelectorAll(".suggest-item") || [])];
}

function moveSuggestion(delta) {
  const items = suggestionItems();
  if (!items.length) return;
  state.suggestIndex = (state.suggestIndex + delta + items.length) % items.length;
  items.forEach((node, i) => node.classList.toggle("active", i === state.suggestIndex));
  items[state.suggestIndex].scrollIntoView?.({ block: "nearest" });
}

function activateSuggestion() {
  const item = suggestionItems()[state.suggestIndex];
  if (!item) return false;
  item.click();
  return true;
}

function renderSearchSuggest() {
  const box = $("#searchSuggest");
  if (!box) return;
  // Recent searches and frequent commands come from persisted state, so the
  // dropdown renders before any page body or the full search index loads.
  const parts = [];
  if (state.recentSearches.length) {
    const list = el("div", { class: "suggest-group" }, el("div", { class: "suggest-head", text: "Recent searches" }));
    for (const query of state.recentSearches.slice(0, 5)) {
      list.append(el("button", {
        class: "suggest-item", type: "button", title: query,
        onclick: () => setSearchValue(query)
      }, el("span", { text: query.length > 64 ? `${query.slice(0, 61)}…` : query })));
    }
    parts.push(list);
  }
  const frequent = Object.entries(state.commandFrequency).sort((a, b) => b[1] - a[1]).slice(0, 5);
  if (frequent.length) {
    const list = el("div", { class: "suggest-group" }, el("div", { class: "suggest-head", text: "Frequent commands" }));
    for (const [template, count] of frequent) {
      list.append(el("button", {
        class: "suggest-item", type: "button", title: template,
        onclick: () => setSearchValue(`cmd:${queryLiteral(template)}`)
      },
        el("span", { class: "suggest-command", text: template.length > 62 ? `${template.slice(0, 59)}…` : template }),
        el("span", { class: "suggest-count", text: `×${count}` })
      ));
    }
    parts.push(list);
  }
  if (!parts.length) {
    parts.push(el("div", { class: "suggest-empty", text: "Type 2+ characters, or try tool:nmap / \"smbclient\"." }));
  }
  box.replaceChildren(...parts);
  box.hidden = false;
  state.suggestIndex = -1;
  $("#search").setAttribute("aria-expanded", "true");
}

function hideSearchSuggest() {
  const box = $("#searchSuggest");
  if (!box) return;
  box.hidden = true;
  state.suggestIndex = -1;
  $("#search")?.setAttribute("aria-expanded", "false");
}

function renderSearch(main) {
  const { results, total, parsed, facets } = searchWithIndex(state.searchIndex, state.query, { limit: 300 });
  const count = `${total} matching step${total === 1 ? "" : "s"}`;
  main.append(el("header", { class: "page-head" },
    el("div", { class: "page-kicker", text: "Search" }),
    el("h1", {}, `Results for “${state.query}”`),
    el("p", { class: "page-desc", text: `${count} across ${state.pages.length} pages${total > results.length ? ` · showing the first ${results.length}` : ""}.` })
  ));

  main.append(renderSearchFilters(parsed, facets));

  if (!results.length) {
    main.append(el("div", { class: "empty" },
      el("p", { text: "No matches. Try a tool name, port, error message, or a quoted command phrase." }),
      el("p", { class: "muted small", text: "Examples: tool:nmap proto:smb · phase:privesc os:windows · cmd:\"nmap -sCV\"" })
    ));
    return;
  }

  const list = el("div", { class: "search-results" });
  for (const hit of results) {
    const { page, section, step } = hit;
    const first = step.commands?.[0];
    const rendered = first ? applyVariables(first.code, state.values, state.aliasIndex).text : "";
    const preview = rendered.split("\n").slice(0, 2).join("\n");
    list.append(el("button", {
      class: "search-hit", type: "button",
      onclick: () => navigateToStep(page.slug, step.id)
    },
      el("div", { class: "hit-top" },
        el("span", { class: "hit-page", text: `${page.icon || "📄"} ${shortTitle(page.title)}` }),
        el("span", { class: "badge " + priorityClass(step.priority), text: step.priority }),
        el("span", { class: "badge " + statusClass(step.status), text: step.status }),
        hit.reasons.length ? el("span", { class: "hit-reason", text: hit.reasons.slice(0, 2).join(" · ") }) : null
      ),
      el("div", { class: "hit-title", text: `${step.n} · ${step.title}` }),
      preview ? el("pre", { class: "hit-code" }, preview) : null,
      el("div", { class: "hit-section", text: section.title }),
      el("div", { class: "hit-nav muted small", text: "Open step →" })
    ));
  }
  main.append(list);
}

/* ------------------------------------------------------------------ */
/* command management + quick access                                   */
/* ------------------------------------------------------------------ */

const QUICK_TABS = [
  ["machines", "Machines"], ["evidence", "Evidence"], ["favorites", "Favorites"],
  ["recent", "Recent"], ["custom", "Custom"], ["notes", "Notes"], ["history", "History"]
];

function sensitiveValues() {
  return state.variables.filter(v => v.sensitive && state.values[v.token]).map(v => state.values[v.token]);
}

function idLabel(id) {
  const step = state.stepById.get(id);
  if (step) {
    const page = pageBySlug(step.slug);
    return {
      label: `${step.n} · ${plainTitle(step.title)}`,
      sub: `${shortTitle(page?.title || step.slug)} · ${step.id}`,
      page: step.slug
    };
  }
  const custom = state.customCommands.find(c => c.id === id);
  if (custom) return { label: custom.title, sub: `Custom command · ${custom.lang}`, custom };
  return { label: String(id), sub: "No longer available" };
}

function navigateId(id) {
  const info = idLabel(id);
  closeQuick();
  if (info.page) navigateToStep(info.page, id);
  else if (info.custom) setSearchValue(`cmd:${queryLiteral(info.custom.code)}`);
  else toast("That item is no longer available");
}

function openQuick(tab = "favorites", noteId = null) {
  if ($("#quickPanel").hidden) state.quickOpener = document.activeElement;
  state.quickTab = QUICK_TABS.some(([key]) => key === tab) ? tab : "favorites";
  if (noteId) {
    state.quickNoteId = noteId;
    state.quickTab = "notes";
  }
  hideSearchSuggest();
  $("#quickPanel").hidden = false;
  $("#quickScrim").hidden = false;
  document.body.classList.add("drawer-open");
  $("#openQuick").setAttribute("aria-expanded", "true");
  renderQuick();
  $("#closeQuick").focus();
}

function closeQuick() {
  if ($("#quickPanel").hidden) return;
  $("#quickPanel").hidden = true;
  $("#quickScrim").hidden = true;
  document.body.classList.remove("drawer-open");
  $("#openQuick").setAttribute("aria-expanded", "false");
  const opener = state.quickOpener;
  state.quickOpener = null;
  if (opener?.isConnected) opener.focus();
  else $("#openQuick").focus();
}

function renderQuickTabs() {
  const tabs = $("#quickTabs");
  tabs.replaceChildren(...QUICK_TABS.map(([key, label]) => {
    const count = key === "machines" ? state.machines.length
      : key === "evidence" ? state.evidence.length
      : key === "favorites" ? state.favorites.length
      : key === "custom" ? state.customCommands.length
      : key === "notes" ? Object.keys(state.notes).length
      : key === "history" ? state.history.length
      : state.recentSteps.length;
    return el("button", {
      class: `quick-tab${state.quickTab === key ? " active" : ""}`,
      type: "button", role: "tab", dataset: { tab: key },
      "aria-selected": String(state.quickTab === key),
      onclick: () => { state.quickTab = key; renderQuick(); }
    }, el("span", { text: label }), count ? el("span", { class: "tab-count", text: String(count) }) : null);
  }));
}

function quickEmpty(text) {
  return el("div", { class: "quick-empty", text });
}

function quickItem(label, sub, buttons) {
  return el("div", { class: "quick-item" },
    el("div", { class: "quick-item-text" },
      el("strong", { text: label }),
      el("span", { class: "muted small", text: sub })
    ),
    el("div", { class: "quick-item-actions" }, buttons)
  );
}

function renderQuick() {
  renderQuickTabs();
  const body = $("#quickBody");
  body.replaceChildren();

  if (state.quickTab === "machines") {
    renderMachineTab();
    return;
  }

  if (state.quickTab === "evidence") {
    renderEvidenceTab();
    return;
  }

  if (state.quickTab === "favorites") {
    if (!state.favorites.length) body.append(quickEmpty("Star any step with ☆ to pin it here."));
    for (const id of state.favorites) {
      const info = idLabel(id);
      body.append(quickItem(info.label, info.sub, [
        el("button", { class: "btn small", type: "button", onclick: () => navigateId(id) }, "Open"),
        el("button", { class: "icon-btn", type: "button", title: "Remove favorite", "aria-label": "Remove favorite", onclick: () => toggleFavorite(id) }, "✕")
      ]));
    }
    return;
  }

  if (state.quickTab === "recent") {
    if (!state.recentSteps.length) body.append(quickEmpty("Steps you open or copy will appear here."));
    for (const id of state.recentSteps) {
      const info = idLabel(id);
      body.append(quickItem(info.label, info.sub, [
        el("button", { class: "btn small", type: "button", onclick: () => navigateId(id) }, "Open")
      ]));
    }
    if (state.recentSteps.length) {
      body.append(el("button", {
        class: "btn ghost small", type: "button", onclick: () => {
          state.recentSteps = []; saveManage(); renderQuick(); toast("Recent steps cleared");
        }
      }, "Clear recent"));
    }
    return;
  }

  if (state.quickTab === "custom") {
    const title = el("input", { type: "text", id: "customTitle", placeholder: "My command", "aria-label": "Custom command title", maxlength: "80" });
    const lang = el("select", { id: "customLang", "aria-label": "Command shell" });
    for (const shell of ["bash", "powershell", "cmd", "text"]) lang.append(el("option", { value: shell, text: shell }));
    const code = el("textarea", { id: "customCode", rows: "3", placeholder: "nmap -sV <TARGET_IP>", "aria-label": "Custom command template", spellcheck: "false" });
    body.append(el("div", { class: "custom-form" },
      el("label", {}, el("span", { text: "Title" }), title),
      el("label", {}, el("span", { text: "Shell" }), lang),
      el("label", { class: "custom-code-field" }, el("span", { text: "Command template" }), code),
      el("p", { class: "muted small", text: "Use <TOKENS> for values. Literal secrets are redacted before saving." }),
      el("button", {
        class: "btn small", id: "addCustom", type: "button", onclick: () => {
          const rawTitle = title.value;
          const rawCode = code.value;
          const item = normaliseCustomCommand(
            { title: rawTitle, code: rawCode, lang: lang.value }, sensitiveValues(), makeCustomId()
          );
          if (!item) { toast("Add a title and a command"); return; }
          state.customCommands = [item, ...state.customCommands].slice(0, 50);
          saveManage();
          renderQuick();
          toast(rawTitle !== item.title || rawCode !== item.code ? "Added with secrets redacted" : "Custom command added");
        }
      }, "Add command")
    ));

    if (!state.customCommands.length) body.append(quickEmpty("No custom commands yet."));
    for (const item of state.customCommands) {
      body.append(quickItem(item.title, `${item.lang} · ${item.code}`, [
        el("button", {
          class: "btn small", type: "button",
          onclick: () => copyText(item.code, null, { customId: item.id, lang: item.lang })
        }, "Copy"),
        el("button", {
          class: "icon-btn", type: "button", title: "Toggle favorite", "aria-label": "Toggle favorite",
          onclick: () => toggleFavorite(item.id)
        }, state.favorites.includes(item.id) ? "★" : "☆"),
        el("button", {
          class: "icon-btn", type: "button", title: "Delete custom command", "aria-label": "Delete custom command",
          onclick: () => deleteCustom(item.id)
        }, "✕")
      ]));
    }
    return;
  }

  if (state.quickTab === "notes") {
    const id = state.quickNoteId && idLabel(state.quickNoteId).page !== undefined
      ? state.quickNoteId
      : (state.recentSteps.find(x => idLabel(x).page) || null);
    if (!id) {
      body.append(quickEmpty("Open a step and use its ✎ button to write a note."));
    } else {
      const area = el("textarea", { id: "noteEditor", rows: "6", "aria-label": `Note for ${id}`, spellcheck: "false" });
      area.value = state.notes[id] || "";
      body.append(el("div", { class: "note-editor" },
        el("div", { class: "quick-item-title", text: idLabel(id).label }),
        area,
        el("p", { class: "muted small", text: "Notes stay in this tab unless you opt in. Secrets are redacted before saving." }),
        el("button", { class: "btn small", id: "saveNote", type: "button", onclick: () => saveNote(id, area.value) }, "Save note")
      ));
    }
    const saved = Object.keys(state.notes).filter(x => state.notes[x]);
    if (!saved.length) {
      if (id) body.append(el("div", { class: "quick-subhead", text: "Saved notes" }), quickEmpty("No saved notes yet."));
    } else {
      body.append(el("div", { class: "quick-subhead", text: "Saved notes" }));
      for (const noteId of saved) {
        body.append(quickItem(idLabel(noteId).label, state.notes[noteId].slice(0, 90), [
          el("button", { class: "btn small", type: "button", onclick: () => { state.quickNoteId = noteId; renderQuick(); } }, "Edit"),
          el("button", {
            class: "icon-btn", type: "button", title: "Delete note", "aria-label": "Delete note",
            onclick: () => { delete state.notes[noteId]; saveManage(); syncStepControls(); renderQuick(); }
          }, "✕")
        ]));
      }
    }
    return;
  }

  if (!state.history.length) body.append(quickEmpty("Copied commands will appear here with a timestamp."));
  for (const h of state.history) {
    const when = h.at ? (new Date(h.at).toLocaleString?.() || h.at) : "unknown time";
    body.append(quickItem(h.template.slice(0, 110), `${h.lang} · ${when}`, [
      el("button", {
        class: "btn small", type: "button",
        onclick: () => copyText(h.template, null, { lang: h.lang, stepId: h.ref || undefined })
      }, "Copy again")
    ]));
  }
  if (state.history.length) {
    body.append(el("button", {
      class: "btn ghost small", type: "button", onclick: () => {
        state.history = []; saveManage(); renderQuick(); toast("History cleared");
      }
    }, "Clear history"));
  }
}

function syncStepControls() {
  const machine = activeMachine();
  for (const article of document.querySelectorAll(".step[data-step]")) {
    const id = article.dataset.step;
    const doneBtn = article.querySelector(".step-done");
    if (doneBtn) {
      const done = !!machine?.done.includes(id);
      doneBtn.textContent = done ? "✓" : "○";
      doneBtn.classList.toggle("active", done);
      doneBtn.title = machine
        ? (done ? `Mark not done on ${machine.name}` : `Mark done on ${machine.name}`)
        : "Select a machine first";
    }
    const fav = article.querySelector(".step-fav");
    if (fav) {
      const active = state.favorites.includes(id);
      fav.textContent = active ? "★" : "☆";
      fav.classList.toggle("active", active);
      fav.title = active ? "Remove from favorites" : "Add to favorites";
    }
    const note = article.querySelector(".step-note");
    if (note) {
      note.textContent = state.notes[id] ? "✎•" : "✎";
      note.classList.toggle("active", !!state.notes[id]);
      note.title = state.notes[id] ? "Edit your note" : "Add a personal note";
    }
    const evidence = article.querySelector(".step-evidence");
    if (evidence) {
      const count = stepEvidenceCount(id);
      evidence.textContent = count ? `▣${count}` : "▣";
      evidence.classList.toggle("active", count > 0);
      evidence.title = `Evidence for ${id}`;
    }
  }
}

function toggleFavorite(id) {
  state.favorites = state.favorites.includes(id)
    ? state.favorites.filter(x => x !== id)
    : pushLimited(state.favorites, id, 100);
  saveManage();
  syncStepControls();
  if (!$("#quickPanel").hidden) renderQuick();
  toast(state.favorites.includes(id) ? "Added to favorites" : "Removed from favorites");
}

function deleteCustom(id) {
  state.customCommands = state.customCommands.filter(c => c.id !== id);
  state.favorites = state.favorites.filter(x => x !== id);
  delete state.notes[id];
  saveManage();
  syncStepControls();
  renderQuick();
  toast("Custom command deleted");
}

function saveNote(id, raw) {
  const safe = sanitizeSensitiveText(raw, sensitiveValues()).trim().slice(0, 2000);
  if (safe) state.notes[id] = safe;
  else delete state.notes[id];
  saveManage();
  syncStepControls();
  renderQuick();
  toast(raw !== safe ? "Saved with secrets redacted" : "Note saved");
}

function recordRecentStep(id) {
  if (!id) return;
  state.recentSteps = pushLimited(state.recentSteps, id, 10);
  saveManage();
}

function recordHistory(template, lang, ref) {
  const safe = sanitizeSensitiveText(template, sensitiveValues()).trim();
  if (!safe) return;
  state.history = [
    { template: safe, lang: lang || "bash", ref: ref || "", at: new Date().toISOString() },
    ...state.history
  ].slice(0, 25);
  saveManage();
  if (!$("#quickPanel").hidden && state.quickTab === "history") renderQuick();
}

/* ------------------------------------------------------------------ */
/* machine workspace                                                   */
/* ------------------------------------------------------------------ */

function activeMachine() {
  return state.machines.find(m => m.id === state.activeMachineId) || null;
}

function saveMachines() {
  if (!state.remember) return;
  try {
    localStorage.setItem(LS.machine, JSON.stringify({
      machines: state.machines, active: state.activeMachineId
    }));
  } catch { /* storage disabled */ }
}

function setActiveMachine(id) {
  if (id && !state.machines.some(m => m.id === id)) return;
  state.activeMachineId = id || null;
  saveMachines();
  syncStepControls();
  syncChecklistControls();
  renderServiceBar();
  if (!$("#quickPanel").hidden) renderQuick();
}

function toggleStepDone(stepId) {
  if (!state.activeMachineId) {
    openQuick("machines");
    toast("Select a machine first");
    return;
  }
  state.machines = state.machines.map(m =>
    m.id === state.activeMachineId ? toggleMachineStep(m, stepId) : m
  );
  saveMachines();
  syncStepControls();
  syncChecklistControls();
  renderServiceBar();
  if (!$("#quickPanel").hidden && state.quickTab === "machines") renderQuick();
}

function useMachineHost() {
  const machine = activeMachine();
  if (!machine?.host) { toast("Add a host or IP to this machine first"); return; }
  const result = validateValue("host", machine.host);
  if (!result.valid || !result.value) { toast("Machine host is not a valid target value"); return; }
  setSharedVariable("TARGET_IP", result.value);
  syncPinned();
  updateAllRendered();
  afterValueChange({ token: "TARGET_IP", sensitive: false });
  toast(`TARGET_IP set to ${result.value}`);
}

function machineChip() {
  const machine = activeMachine();
  return el("button", {
    class: `machine-chip${machine ? " active" : ""}`, type: "button",
    id: "machineChip",
    title: machine
      ? `${machine.name}${machine.host ? ` · ${machine.host}` : ""} — ${machine.done.length} steps done`
      : "Create or select a machine",
    onclick: () => openQuick("machines")
  },
    el("span", { class: "machine-dot", "aria-hidden": "true" }),
    el("span", { text: machine ? machine.name : "No machine" }),
    machine ? el("span", { class: "tab-count", text: String(machine.done.length) }) : null
  );
}

function renderMachineTab() {
  const body = $("#quickBody");
  const machine = activeMachine();

  const select = el("select", {
    id: "activeMachine", "aria-label": "Active machine",
    onchange: e => setActiveMachine(e.target.value)
  });
  select.append(el("option", { value: "", text: "No machine selected" }));
  for (const m of state.machines) select.append(el("option", { value: m.id, text: m.name }));
  select.value = state.activeMachineId || "";
  body.append(el("div", { class: "machine-picker" },
    el("label", {}, el("span", { text: "Active machine" }), select)));

  const name = el("input", {
    id: "machineName", type: "text", placeholder: "DC01", "aria-label": "Machine name",
    maxlength: String(MACHINE_LIMITS.name)
  });
  const host = el("input", {
    id: "machineHost", type: "text", placeholder: "10.10.10.10", "aria-label": "Machine host",
    maxlength: String(MACHINE_LIMITS.host), spellcheck: "false", autocomplete: "off"
  });
  const role = el("input", {
    id: "machineRole", type: "text", placeholder: "AD DC", "aria-label": "Machine role",
    maxlength: String(MACHINE_LIMITS.role)
  });
  body.append(el("div", { class: "machine-form" },
    el("label", {}, el("span", { text: "New machine" }), name),
    el("label", {}, el("span", { text: "Host / IP" }), host),
    el("label", {}, el("span", { text: "Role" }), role),
    el("button", {
      class: "btn small", id: "addMachine", type: "button", onclick: () => {
        const item = normaliseMachine(
          { name: name.value, host: host.value, role: role.value }, sensitiveValues(), makeMachineId()
        );
        if (!item) { toast("Give the machine a name"); return; }
        if (state.machines.length >= MACHINE_LIMITS.machines) { toast("Machine limit reached"); return; }
        state.machines = [item, ...state.machines];
        setActiveMachine(item.id);
        renderQuick();
        toast(`Machine ${item.name} added`);
      }
    }, "Add machine")
  ));

  if (!machine) {
    body.append(quickEmpty("Add a machine, then use ○ on a step to track progress for it."));
    return;
  }

  const editName = el("input", { id: "machineEditName", type: "text", "aria-label": "Edit machine name", maxlength: String(MACHINE_LIMITS.name) });
  editName.value = machine.name;
  const editHost = el("input", { id: "machineEditHost", type: "text", "aria-label": "Edit machine host", maxlength: String(MACHINE_LIMITS.host), spellcheck: "false", autocomplete: "off" });
  editHost.value = machine.host;
  const editRole = el("input", { id: "machineEditRole", type: "text", "aria-label": "Edit machine role", maxlength: String(MACHINE_LIMITS.role) });
  editRole.value = machine.role;
  const notes = el("textarea", { id: "machineEditNotes", rows: "5", "aria-label": "Machine notes", spellcheck: "false" });
  notes.value = machine.notes;

  body.append(el("div", { class: "machine-detail" },
    el("div", { class: "quick-item-title", text: machine.name }),
    el("label", {}, el("span", { text: "Name" }), editName),
    el("label", {}, el("span", { text: "Host / IP" }), editHost),
    el("label", {}, el("span", { text: "Role" }), editRole),
    el("label", {}, el("span", { text: "Notes" }), notes),
    el("p", { class: "muted small", text: "Notes are redacted before saving. Nothing here is sent anywhere." }),
    el("div", { class: "machine-actions" },
      el("button", {
        class: "btn small", id: "saveMachine", type: "button", onclick: () => {
          const updated = normaliseMachine({
            name: editName.value, host: editHost.value, role: editRole.value,
            notes: notes.value, createdAt: machine.createdAt
          }, sensitiveValues(), machine.id);
          if (!updated) { toast("A machine needs a name"); return; }
          updated.done = machine.done;
          state.machines = state.machines.map(m => m.id === machine.id ? updated : m);
          saveMachines();
          renderServiceBar();
          renderQuick();
          toast(notes.value !== updated.notes ? "Saved with secrets redacted" : "Machine saved");
        }
      }, "Save machine"),
      el("button", { class: "btn ghost small", id: "useMachineHost", type: "button", onclick: useMachineHost }, "Use host as TARGET_IP"),
      el("button", {
        class: "btn ghost small danger", id: "deleteMachine", type: "button", onclick: () => {
          state.machines = state.machines.filter(m => m.id !== machine.id);
          state.activeMachineId = state.machines[0]?.id || null;
          saveMachines();
          syncStepControls();
          renderServiceBar();
          renderQuick();
          toast("Machine deleted");
        }
      }, "Delete")
    )
  ));

  const total = state.stepIndex.length;
  body.append(el("div", { class: "quick-subhead", text: `Progress · ${machine.done.length}/${total} steps` }));
  if (!machine.done.length) {
    body.append(quickEmpty("No steps marked yet. Use ○ on a step header to mark it done."));
  } else {
    for (const id of machine.done) {
      const info = idLabel(id);
      body.append(quickItem(info.label, info.sub, [
        el("button", { class: "btn small", type: "button", onclick: () => navigateId(id) }, "Open"),
        el("button", {
          class: "icon-btn", type: "button", title: "Mark not done", "aria-label": `Mark ${id} not done`,
          onclick: () => toggleStepDone(id)
        }, "✕")
      ]));
    }
  }
}

/* ------------------------------------------------------------------ */
/* evidence tracking                                                  */
/* ------------------------------------------------------------------ */

function evidenceScopeId() {
  return state.activeMachineId || "";
}

function stepEvidenceCount(stepId) {
  return evidenceCounts(state.evidence, evidenceScopeId())[stepId] || 0;
}

function saveEvidence() {
  if (!state.remember) return;
  try {
    const keep = state.evidence.filter(r => r.machineId && state.machines.some(m => m.id === r.machineId));
    localStorage.setItem(LS.evidence, JSON.stringify({ records: keep }));
  } catch { /* storage disabled */ }
}

function openEvidence(stepId = "") {
  const valid = state.stepById;
  state.quickEvidenceStep = valid.has(stepId)
    ? stepId
    : (valid.has(state.quickEvidenceStep) ? state.quickEvidenceStep : (state.recentSteps.find(id => valid.has(id)) || state.stepIndex[0]?.id || ""));
  recordRecentStep(state.quickEvidenceStep);
  openQuick("evidence");
}

function addEvidence(stepId, type, detail) {
  const record = normaliseEvidence({
    stepId, type, detail, machineId: evidenceScopeId()
  }, {
    sensitiveValues: sensitiveValues(),
    validStepIds: state.stepIndex.map(step => step.id),
    validMachineIds: [...state.machines.map(m => m.id), ""]
  }, makeEvidenceId());
  if (!record) { toast("Choose a step and write a short observation"); return; }
  state.evidence = addEvidenceRecord(state.evidence, record, EVIDENCE_LIMITS.records);
  if (record.machineId) saveEvidence();
  syncStepControls();
  renderQuick();
  toast(detail.trim() !== record.detail ? "Evidence saved with secrets redacted" : "Evidence saved");
}

function deleteEvidence(id) {
  state.evidence = state.evidence.filter(r => r.id !== id);
  saveEvidence();
  syncStepControls();
  renderQuick();
  toast("Evidence deleted");
}

function renderEvidenceTab() {
  const body = $("#quickBody");
  const machine = activeMachine();
  if (!state.stepById.has(state.quickEvidenceStep)) state.quickEvidenceStep = state.stepIndex[0]?.id || "";

  body.append(el("p", { class: "muted small", text: machine
    ? `Attaching evidence to ${machine.name}. It stays on this device and is never treated as proof of execution.`
    : "No machine selected. Evidence stays in this session only; choose a machine in the Machines tab to keep it." }));

  const stepSelect = el("select", {
    id: "evidenceStep", "aria-label": "Evidence step"
  });
  for (const step of state.stepIndex) {
    const info = idLabel(step.id);
    stepSelect.append(el("option", { value: step.id, text: info.label }));
  }
  stepSelect.value = state.quickEvidenceStep;
  stepSelect.addEventListener("change", () => { state.quickEvidenceStep = stepSelect.value; });

  const typeSelect = el("select", { id: "evidenceType", "aria-label": "Evidence type" });
  for (const [key, label] of EVIDENCE_TYPES) typeSelect.append(el("option", { value: key, text: label }));

  const detail = el("textarea", {
    id: "evidenceDetail", rows: "4", placeholder: "What did you observe? Keep it short.",
    "aria-label": "Evidence detail", maxlength: String(EVIDENCE_LIMITS.detail), spellcheck: "false"
  });

  body.append(el("div", { class: "evidence-form" },
    el("label", {}, el("span", { text: "Step" }), stepSelect),
    el("label", {}, el("span", { text: "Type" }), typeSelect),
    el("label", {}, el("span", { text: "Observation" }), detail),
    el("p", { class: "muted small", text: "Do not paste live credentials, hashes, tokens or cookies. Text is redacted before storage, but this is not a guarantee." }),
    el("button", {
      class: "btn small", id: "addEvidence", type: "button",
      onclick: () => addEvidence(stepSelect.value, typeSelect.value, detail.value)
    }, "Add evidence")
  ));

  const records = evidenceForScope(state.evidence, { machineId: evidenceScopeId() });
  body.append(el("div", { class: "quick-subhead", text: `Evidence · ${records.length}` }));
  if (!records.length) {
    body.append(quickEmpty("No evidence for this machine yet. Use ▣ on a step to add some."));
    return;
  }
  for (const record of records) {
    const info = idLabel(record.stepId);
    const typeLabel = EVIDENCE_TYPES.find(([key]) => key === record.type)?.[1] || "Observation";
    const when = record.at ? (new Date(record.at).toLocaleString?.() || record.at) : "unknown time";
    body.append(quickItem(`${typeLabel} · ${info.label}`, `${info.sub} · ${when}`, [
      el("button", { class: "btn small", type: "button", onclick: () => navigateId(record.stepId) }, "Open"),
      el("button", {
        class: "icon-btn", type: "button", title: "Delete evidence", "aria-label": "Delete evidence",
        onclick: () => deleteEvidence(record.id)
      }, "✕")
    ]));
    body.append(el("p", { class: "evidence-detail", text: record.detail }));
  }
}

/* ------------------------------------------------------------------ */
/* variables + drawer                                                  */
/* ------------------------------------------------------------------ */

function effectiveVarValues() {
  return state.varsStore ? state.varsStore.effectiveValues() : state.values;
}

function setSharedVariable(token, rawValue, sourceEl = null) {
  if (!state.varsStore) {
    state.values[token] = rawValue;
    updateAllRendered();
    return;
  }
  state.varsStore.set(token, rawValue);
  syncVarInputs(token, sourceEl);
  if (token === "TARGET_IP") syncVarInputs("SUBNET", sourceEl);
  updateAllRendered();
}

function syncVarInputs(token, sourceEl = null) {
  if (!state.varsStore) return;
  const store = state.varsStore;
  const val = store.rawInputs[token] ?? store.values[token] ?? "";
  const errMsg = store.invalid[token] || "";
  const eff = store.effectiveValues();
  const isSet = Boolean(store.values[token] || (token === "SUBNET" && eff.SUBNET));

  document.querySelectorAll(`[data-var-input="${token}"]`).forEach(inp => {
    if (inp !== sourceEl && document.activeElement !== inp && inp.value !== val) {
      inp.value = val;
    }
    const wrap = inp.closest("[data-var-wrap]");
    if (wrap) {
      wrap.classList.toggle("invalid", Boolean(errMsg));
      wrap.classList.toggle("is-set", !errMsg && isSet);
      wrap.classList.toggle("is-miss", !errMsg && !isSet);
      const errEl = wrap.querySelector("[data-var-err]");
      if (errEl) errEl.textContent = errMsg;
    }
  });
}

function openResetDialog() {
  const dlg = $("#resetDialog");
  if (dlg?.showModal) dlg.showModal();
  else if (window.confirm("Reset all saved command-variable values across OSCP Cheat Sheet and HTB Vault? Unrelated settings will not be affected.")) {
    performReset();
  }
}

function performReset() {
  if (state.varsStore) {
    state.varsStore.resetAll();
  } else {
    state.values = {};
    clearValues();
  }
  renderPinned();
  document.querySelectorAll("[data-var-input]").forEach(inp => {
    inp.value = "";
    const wrap = inp.closest("[data-var-wrap]");
    if (wrap) {
      wrap.classList.remove("invalid", "is-set");
      wrap.classList.add("is-miss");
      const errEl = wrap.querySelector("[data-var-err]");
      if (errEl) errEl.textContent = "";
    }
  });
  updateAllRendered();
  document.querySelectorAll("[data-pv-grid]").forEach(renderInlineTargetFields);
  if (!$("#drawer").hidden) renderDrawer();
  toast("All shared variable values reset");
}

function usedTokens() {
  const blocks = state.route.type === "service"
    ? serviceGroups(state.pages, state.route.id).flatMap(g => g.groups.flatMap(x => x.steps))
    : (pageBySlug(state.route.id)?.sections.flatMap(s => s.blocks) || []);
  const tokens = tokensFromBlocks(blocks);
  for (const b of blocks) {
    for (const c of b?.commands || []) {
      for (const t of detectPlaceholders(c.code, state.aliasIndex)) tokens.add(t);
    }
    for (const f of Object.values(b?.fields || {})) {
      for (const t of detectPlaceholders(f, state.aliasIndex)) tokens.add(t);
    }
  }
  // A command may use an alias such as <KALI_IP>; surface its canonical input
  // so the page bar and drawer offer the field the user actually needs to fill.
  for (const token of [...tokens]) {
    const canonical = state.aliasIndex?.[token];
    if (canonical) {
      tokens.delete(token);
      tokens.add(canonical);
    }
  }
  return tokens;
}

const ROLE_PRESETS = ["DC01", "MS01", "MS02", "WS01", "WEB"];

function closeAllIpPopovers() {
  document.querySelectorAll(".pv-ip-popover").forEach(p => { p.hidden = true; });
  document.querySelectorAll(".pv-ip-dd-btn").forEach(b => {
    b.classList.remove("open");
    b.setAttribute("aria-expanded", "false");
  });
}

function updateIpDdBadge() {
  const store = state.varsStore;
  if (!store) return;
  const count = store.targets.length;
  const active = store.targets.find(t => t.id === store.activeTargetId);
  document.querySelectorAll("[data-ip-dd-btn]").forEach(btn => {
    btn.textContent = count > 0 ? `▾ ${count}` : "▾";
    btn.title = count > 0 ? `Switch between ${count} saved IPs (Alt+1..${Math.min(count, 9)})` : "View saved IPs";
  });
  document.querySelectorAll("[data-ip-role-tag]").forEach(tag => {
    if (active?.label && !/^IP \d+$/.test(active.label)) {
      tag.textContent = active.label;
      tag.hidden = false;
    } else {
      tag.hidden = true;
    }
  });
}

function renderIpPopoverList(popover, ddBtn, targetInput, editingId = null) {
  const store = state.varsStore;
  if (!store || !popover) return;
  popover.replaceChildren();

  popover.append(el("div", { class: "pv-ip-pop-head" },
    el("span", { text: `Saved IPs (${store.targets.length})` }),
    el("span", { text: store.targets.length ? "Click row to switch" : "" })
  ));

  const list = el("div", { class: "pv-ip-list" });
  if (!store.targets.length) {
    list.append(el("div", { class: "pv-ip-hint", text: "No saved IPs yet. Click + to add your first host." }));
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
        editInp.value = t.label;
        const commit = () => {
          store.updateTarget(t.id, { label: editInp.value.trim() || `IP ${num}` });
          updateIpDdBadge();
          renderIpPopoverList(popover, ddBtn, targetInput, null);
        };
        editInp.addEventListener("keydown", e => {
          e.stopPropagation();
          if (e.key === "Enter") { e.preventDefault(); commit(); }
          else if (e.key === "Escape") { e.preventDefault(); renderIpPopoverList(popover, ddBtn, targetInput, null); }
        });
        editInp.addEventListener("blur", commit);

        row.append(
          el("span", { class: "pv-ip-dot", text: isActive ? "●" : "○" }),
          editInp,
          el("span", { class: `pv-ip-row-val${t.ip ? "" : " empty"}`, text: t.ip || "(empty)" })
        );
        list.append(row);
        setTimeout(() => { editInp.focus(); editInp.select(); }, 0);
        return;
      }

      // Full-width clickable main button so clicking anywhere selects this IP cleanly
      const mainBtn = el("button", {
        type: "button",
        class: "pv-ip-row-main",
        title: isActive ? `${t.label || `IP ${num}`} is active` : `Switch active <TARGET_IP> to ${t.ip || t.label}`,
        onclick: () => {
          store.selectTarget(t.id);
          syncVarInputs("TARGET_IP");
          syncVarInputs("SUBNET");
          updateAllRendered();
          updateIpDdBadge();
          closeAllIpPopovers();
          toast(`Active IP: ${t.label || `IP ${num}`}${t.ip ? ` (${t.ip})` : ""}`);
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
        onclick: e => {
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
        onclick: e => {
          e.stopPropagation();
          store.removeTarget(t.id);
          syncVarInputs("TARGET_IP");
          syncVarInputs("SUBNET");
          updateAllRendered();
          updateIpDdBadge();
          renderIpPopoverList(popover, ddBtn, targetInput, null);
        }
      });

      row.append(mainBtn, editBtn, delBtn);
      list.append(row);
    });
  }
  popover.append(list);

  // Quick role label presets for the currently active target
  if (store.activeTargetId) {
    const presetRow = el("div", { class: "pv-ip-presets" },
      el("span", { class: "pv-ip-presets-label", text: "Tag active:" })
    );
    for (const role of ROLE_PRESETS) {
      presetRow.append(el("button", {
        type: "button",
        class: "pv-ip-preset",
        text: role,
        title: `Label active IP as ${role}`,
        onclick: e => {
          e.stopPropagation();
          store.updateTarget(store.activeTargetId, { label: role });
          updateIpDdBadge();
          renderIpPopoverList(popover, ddBtn, targetInput, null);
        }
      }));
    }
    popover.append(presetRow);
  }

  popover.append(el("button", {
    type: "button",
    class: "pv-ip-add-row",
    text: "+ Add new IP",
    onclick: e => {
      e.stopPropagation();
      addNewIpSlot(targetInput);
      closeAllIpPopovers();
    }
  }));

  if (store.targets.length > 1) {
    popover.append(el("div", { class: "pv-ip-hint", text: "Shortcut: Alt+1 … Alt+9 switches IPs" }));
  }
}

function addNewIpSlot(targetInput) {
  const store = state.varsStore;
  if (!store) return;
  if (!store.targets.length) {
    store.addTarget("IP 1", store.values.TARGET_IP || "", { activate: true });
  }
  const added = store.addTarget("", "", { activate: true });
  syncVarInputs("TARGET_IP");
  syncVarInputs("SUBNET");
  updateAllRendered();
  updateIpDdBadge();
  const inp = targetInput || document.querySelector('[data-var-field="TARGET_IP"] [data-var-input="TARGET_IP"]');
  if (inp) {
    inp.value = "";
    inp.focus();
  }
  toast(`Added ${added.label} — type IP now`);
}

function renderInlineTargetFields() {
  updateIpDdBadge();
}

function renderTargetsStrip() {
  updateIpDdBadge();
}

function renderPageVarsBar() {
  const store = state.varsStore;
  if (!store) return null;
  const tokens = sortTokensForDisplay([...usedTokens()], store.varMap);
  if (!tokens.length && !store.targets.length) return null;

  const container = el("section", {
    class: `page-vars-bar${state.pageVarsCollapsed ? " collapsed" : ""}`,
    "aria-label": "Page variables",
    dataset: { pageVarsBar: "1" }
  });

  const chevron = el("span", { text: state.pageVarsCollapsed ? "▸" : "▾" });
  const summaryLive = el("span", { class: "pill-live", dataset: { pvLive: "1" } });
  const summaryMiss = el("span", { class: "pill-miss", dataset: { pvMiss: "1" } });

  const toggleBtn = el("button", {
    type: "button",
    class: "pv-toggle",
    "aria-expanded": String(!state.pageVarsCollapsed),
    onclick: () => {
      state.pageVarsCollapsed = !state.pageVarsCollapsed;
      container.classList.toggle("collapsed", state.pageVarsCollapsed);
      chevron.textContent = state.pageVarsCollapsed ? "▸" : "▾";
      toggleBtn.setAttribute("aria-expanded", String(!state.pageVarsCollapsed));
    }
  }, chevron, el("span", { text: `Page Variables (${tokens.length})` }), summaryLive, summaryMiss);

  const grid = el("div", { class: "pv-grid", dataset: { pvGrid: "1" } });

  const actions = el("div", { class: "pv-actions" },
    el("span", { class: "pill-saved-local", text: "Shared & auto-saved" }),
    el("button", { type: "button", class: "mini-btn", text: "Manage", onclick: () => { closeQuick(); openDrawer(); } }),
    el("button", { type: "button", class: "mini-btn danger", text: "Reset Values", onclick: openResetDialog })
  );

  container.append(el("div", { class: "pv-head" }, toggleBtn, actions));

  const eff = store.effectiveValues();
  for (const token of tokens) {
    const meta = store.varMap.get(token) || allVariables().find(v => v.token === token) || { token, label: token, example: "" };
    const isSecret = store.isSensitive(token);
    const val = store.rawInputs[token] ?? store.values[token] ?? "";
    const err = store.invalid[token] || "";
    const isAutoSubnet = token === "SUBNET" && !store.values.SUBNET && Boolean(eff.SUBNET);
    const isSet = Boolean(store.values[token] || isAutoSubnet);

    const badge = isSecret
      ? el("span", { class: "pv-badge-secret", text: store.saveSecrets ? "Saved" : "Session" })
      : isAutoSubnet
        ? el("span", { class: "pv-badge-auto", text: "Auto /24" })
        : null;

    const inp = el("input", {
      type: isSecret ? "password" : "text",
      inputmode: /_IP$/.test(token) ? "decimal" : "text",
      value: val,
      placeholder: isAutoSubnet ? eff.SUBNET : (meta.example || token),
      autocomplete: "off",
      spellcheck: "false",
      "aria-label": `${meta.label || token} (${token})`,
      dataset: { varInput: token }
    });
    inp.value = val;
    inp.addEventListener("input", () => {
      if (token === "TARGET_IP" && state.varsStore?.activeTargetId) {
        state.varsStore.updateTarget(state.varsStore.activeTargetId, { ip: inp.value });
      }
      setSharedVariable(token, inp.value, inp);
      if (token === "TARGET_IP") updateIpDdBadge();
    });
    inp.addEventListener("change", () => {
      if (token === "TARGET_IP" && state.varsStore?.activeTargetId) {
        state.varsStore.updateTarget(state.varsStore.activeTargetId, { ip: inp.value });
      }
      setSharedVariable(token, inp.value, inp);
      if (token === "TARGET_IP") updateIpDdBadge();
    });

    if (token === "TARGET_IP") {
      const activeTarget = store.targets.find(t => t.id === store.activeTargetId);
      const roleTag = el("span", {
        class: "pv-ip-role-tag",
        dataset: { ipRoleTag: "1" },
        text: activeTarget?.label && !/^IP \d+$/.test(activeTarget.label) ? activeTarget.label : ""
      });
      if (!roleTag.textContent) roleTag.hidden = true;

      const popoverEl = el("div", { class: "pv-ip-popover", hidden: "hidden" });
      const ddBtn = el("button", {
        type: "button",
        class: "pv-ip-combo-btn",
        "aria-expanded": "false",
        dataset: { ipDdBtn: "1" },
        text: store.targets.length > 0 ? `▾ ${store.targets.length}` : "▾",
        title: "Switch between saved IPs",
        onclick: e => {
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
        onclick: e => {
          e.stopPropagation();
          closeAllIpPopovers();
          addNewIpSlot(inp);
        }
      });

      grid.append(el("div", {
        class: `pv-field pv-ip-field${err ? " invalid" : isSet ? " is-set" : " is-miss"}`,
        dataset: { varWrap: "1", varField: token },
        title: err || `<${token}>`
      },
        el("label", {}, el("span", {}, meta.label || token, roleTag), el("code", { text: `<${token}>` })),
        el("div", { class: "pv-ip-combo" }, inp, ddBtn, addBtn),
        el("div", { class: "var-error", dataset: { varErr: "1" }, text: err }),
        popoverEl
      ));
    } else {
      grid.append(el("div", {
        class: `pv-field${err ? " invalid" : isSet ? " is-set" : " is-miss"}`,
        dataset: { varWrap: "1", varField: token },
        title: err || `<${token}>`
      },
        el("label", {}, el("span", { text: meta.label || token }), badge || el("code", { text: `<${token}>` })),
        inp,
        el("div", { class: "var-error", dataset: { varErr: "1" }, text: err })
      ));
    }
  }
  renderInlineTargetFields(grid);
  container.append(grid);
  return container;
}

function updatePageVarsSummary() {
  const bar = document.querySelector("[data-page-vars-bar]");
  if (!bar || !state.varsStore) return;
  const inputs = [...bar.querySelectorAll("[data-var-input]")];
  const total = inputs.length;
  const eff = state.varsStore.effectiveValues();
  const setCount = inputs.filter(inp => Boolean(eff[inp.dataset.varInput])).length;
  const missCount = total - setCount;
  const liveEl = bar.querySelector("[data-pv-live]");
  const missEl = bar.querySelector("[data-pv-miss]");
  if (liveEl) liveEl.textContent = `${setCount}/${total} set`;
  if (missEl) {
    if (missCount > 0) {
      missEl.textContent = `${missCount} missing`;
      missEl.hidden = false;
    } else {
      missEl.hidden = true;
    }
  }
}

function allVariables() {
  const map = new Map(state.variables.map(v => [v.token, v]));
  for (const c of state.custom) if (!map.has(c.token)) map.set(c.token, c);
  return [...map.values()];
}

function afterValueChange(meta) {
  updateAllRendered();
  if (state.varsStore && meta?.token) syncVarInputs(meta.token);
}

function updateAllRendered() {
  const values = effectiveVarValues();
  for (const node of document.querySelectorAll("[data-template]:not(.cmd-preview)")) {
    const res = resolveSegments(node.dataset.template, values, state.aliasIndex);
    const block = node.closest(".code-block");
    if (node.dataset.inline === "1") {
      node.replaceChildren(renderInline(res.text));
    } else if (node.dataset.highlight === "1") {
      node.replaceChildren(...res.segments.map(seg => {
        if (seg.type === "live") {
          return el("mark", { class: "tok-live", title: `<${seg.token}>`, text: seg.value });
        }
        if (seg.type === "miss") {
          return el("mark", { class: "tok-miss", title: `Set <${seg.token}> in Page Variables or Manage Variables`, text: seg.raw });
        }
        return document.createTextNode(seg.value);
      }));
    } else {
      node.textContent = res.text;
    }
    if (block) {
      const m = block.querySelector(".missing");
      if (m) showMissing(m, res.missing);
      const pills = block.querySelector(".code-var-pills");
      if (pills) {
        const nodes = [];
        if (res.liveCount > 0) nodes.push(el("span", { class: "pill-live", text: `${res.liveCount} live` }));
        if (res.missing.length > 0) nodes.push(el("span", { class: "pill-miss", text: `${res.missing.length} unset` }));
        pills.replaceChildren(...nodes);
      }
    }
  }
  for (const panel of document.querySelectorAll(".cmd-preview:not([hidden])")) {
    renderPreview(panel, panel.dataset.template, panel.dataset.lang);
  }
  updatePageVarsSummary();
}

function openDrawer() {
  if ($("#drawer").hidden) state.drawerOpener = document.activeElement;
  state.showAllVars = false;
  renderDrawer();
  hideSearchSuggest();
  const drawer = $("#drawer");
  drawer.hidden = false;
  $("#drawerScrim").hidden = false;
  document.body.classList.add("drawer-open");
  $("#closeInputs").focus();
}

function closeDrawer() {
  if ($("#drawer").hidden) return;
  $("#drawer").hidden = true;
  $("#drawerScrim").hidden = true;
  document.body.classList.remove("drawer-open");
  const opener = state.drawerOpener;
  state.drawerOpener = null;
  if (opener?.isConnected) opener.focus();
  else $("#openInputs").focus();
}

function renderDrawer() {
  const body = $("#drawerBody");
  body.replaceChildren();
  const store = state.varsStore;
  const used = usedTokens();
  const vars = allVariables();

  // 1. Saved & active variables with per-variable Clear
  const savedKeys = Object.keys(state.values).filter(k => Boolean(state.values[k])).sort();
  body.append(el("h3", { class: "drawer-group", text: `Saved & active variables (${savedKeys.length})` }));
  if (!savedKeys.length) {
    body.append(el("p", { class: "muted small", text: "No variables set yet. Values entered here stay shared with HTB Vault." }));
  } else {
    for (const key of savedKeys) {
      const secret = store ? store.isSensitive(key) : /(PASS|HASH|KEY|SECRET|TOKEN|COOKIE)/.test(key);
      body.append(el("div", { class: "saved-var-row" },
        el("div", { class: "saved-var-info" },
          el("code", { text: `<${key}>` }),
          el("div", { class: "saved-var-val", text: secret ? "••••••••" : state.values[key] })
        ),
        el("button", {
          type: "button", class: "mini-btn", title: `Clear <${key}>`, text: "Clear",
          onclick: () => {
            if (store) store.clearOne(key);
            else delete state.values[key];
            syncVarInputs(key);
            if (key === "TARGET_IP") syncVarInputs("SUBNET");
            updateAllRendered();
            renderDrawer();
          }
        })
      ));
    }
  }

  // 2. Privacy & Secrets controls
  const secretKeys = savedKeys.filter(k => store ? store.isSensitive(k) : /(PASS|HASH|KEY|SECRET|TOKEN|COOKIE)/.test(k));
  const persistSecrets = el("input", { type: "checkbox", id: "persistSecrets" });
  persistSecrets.checked = Boolean(store?.saveSecrets);
  persistSecrets.addEventListener("change", () => {
    if (!store) return;
    store.setSaveSecrets(persistSecrets.checked);
    toast(persistSecrets.checked ? "Warning: secrets will persist in localStorage" : "Secrets set to session-only");
    updateAllRendered();
    renderDrawer();
  });
  body.append(el("h3", { class: "drawer-group", text: "Privacy & Secrets" }));
  body.append(el("label", { class: "check-row", for: "persistSecrets" }, persistSecrets,
    el("span", {}, "Persist sensitive values (passwords/hashes) in localStorage",
      el("em", { class: "muted small block", text: "Off by default. Non-secret values always auto-save." }))));
  if (secretKeys.length && store) {
    body.append(el("button", {
      type: "button", class: "btn ghost small",
      style: "width:100%;margin:4px 0 8px;color:var(--purple);",
      text: `Clear Secrets (${secretKeys.length})`,
      onclick: () => {
        store.clearSecrets();
        secretKeys.forEach(k => syncVarInputs(k));
        updateAllRendered();
        renderDrawer();
        toast("Sensitive values cleared");
      }
    }));
  }

  // 3. Editable variable groups
  const grouped = { used: [], credentials: [], network: [], paths: [], other: [], custom: [] };
  for (const v of vars) {
    if (used.has(v.token)) grouped.used.push(v);
    else if (v.custom || v.group === "custom") grouped.custom.push(v);
    else (grouped[v.group] || grouped.other).push(v);
  }

  const labels = { used: "Used on this view", credentials: "Credentials", network: "Network", paths: "Files & paths", other: "Other", custom: "Custom" };
  for (const [key, list] of Object.entries(grouped)) {
    if (!list.length) continue;
    if (!state.showAllVars && key !== "used" && key !== "custom") continue;
    body.append(el("h3", { class: "drawer-group", text: labels[key] }));
    for (const v of list) body.append(variableRow(v));
  }

  if (!used.size) body.append(el("p", { class: "muted small", text: "Open a page or service to see the variables it uses." }));

  const showAll = el("input", { type: "checkbox", id: "showAll" });
  showAll.checked = state.showAllVars;
  showAll.addEventListener("change", () => { state.showAllVars = showAll.checked; renderDrawer(); });
  body.append(el("label", { class: "check-row", for: "showAll" }, showAll, el("span", { text: "Show every variable" })));

  const remember = el("input", { type: "checkbox", id: "remember" });
  remember.checked = state.remember;
  remember.addEventListener("change", () => {
    state.remember = remember.checked;
    try { localStorage.setItem(LS.remember, state.remember ? "1" : "0"); } catch { /* ignore */ }
    if (state.remember) {
      persistSearchMeta();
      saveManage();
      saveMachines();
      saveEvidence();
    } else {
      try { localStorage.removeItem(LS.search); } catch { /* ignore */ }
      try { localStorage.removeItem(LS.manage); } catch { /* ignore */ }
      try { localStorage.removeItem(LS.machine); } catch { /* ignore */ }
      try { localStorage.removeItem(LS.evidence); } catch { /* ignore */ }
      state.recentSearches = [];
      state.commandFrequency = {};
      state.favorites = [];
      state.recentSteps = [];
      state.customCommands = [];
      state.notes = {};
      state.history = [];
      state.machines = [];
      state.activeMachineId = null;
      state.evidence = [];
      state.quickEvidenceStep = null;
      syncStepControls();
      renderServiceBar();
      if (!$("#quickPanel").hidden) renderQuick();
    }
    renderDrawer();
  });
  body.append(el("label", { class: "check-row", for: "remember" }, remember,
    el("span", {}, "Remember machines, notes, evidence & history",
      el("em", { class: "muted small block", text: "Command variables auto-save independently under oscp_shared_vars_v1." }))));

  // add custom
  const nameInput = el("input", { type: "text", placeholder: "NEW_VARIABLE", "aria-label": "New variable name", spellcheck: "false" });
  const addBtn = el("button", { class: "btn small", type: "button" }, "Add");
  const add = () => {
    const token = nameInput.value.trim().toUpperCase();
    if (!isValidToken(token)) { toast("Use A-Z, 0-9 and _ (start with a letter)"); return; }
    if (allVariables().some(v => v.token === token)) { toast("That variable exists"); return; }
    state.custom.push({ token, label: token, group: "custom", custom: true, example: "" });
    if (state.varsStore) state.varsStore.addCustom(token);
    else state.values[token] = "";
    nameInput.value = "";
    saveCustom();
    renderDrawer();
    updateAllRendered();
  };
  addBtn.addEventListener("click", add);
  nameInput.addEventListener("keydown", e => { if (e.key === "Enter") add(); });
  body.append(el("h3", { class: "drawer-group", text: "Add a variable" }),
    el("div", { class: "add-row" }, nameInput, addBtn));

  const clear = el("button", { class: "btn ghost danger", type: "button" }, "Reset All Values");
  clear.addEventListener("click", openResetDialog);
  body.append(el("div", { class: "drawer-actions" }, clear));

  body.append(el("p", { class: "drawer-note" },
    "Commands are templates. Non-secret values auto-save locally and stay shared across / and /vault/. Nothing is sent anywhere."));
}

function variableRow(v) {
  const input = el("input", {
    type: v.sensitive ? "password" : "text",
    inputmode: /_IP$/.test(v.token) ? "decimal" : "text",
    autocomplete: "off",
    spellcheck: "false",
    placeholder: v.sensitive ? "••••••••" : (v.example || ""),
    "aria-label": `${v.label} (${v.token})`,
    dataset: { varInput: v.token }
  });
  input.value = state.varsStore ? (state.varsStore.rawInputs[v.token] ?? state.varsStore.values[v.token] ?? "") : (state.values[v.token] || "");
  const error = el("span", { class: "var-error", id: `var-error-${v.token}`, hidden: "hidden" });
  const onValue = value => {
    setSharedVariable(v.token, value, input);
    if (PINNED_VARIABLES.includes(v.token)) syncPinned();
  };
  if (isValidationToken(v.token)) {
    bindFieldValidation(input, error, v.token, onValue);
  } else {
    input.addEventListener("input", () => onValue(input.value));
    input.addEventListener("change", () => onValue(input.value));
  }
  const row = el("div", { class: "var-row", dataset: { varWrap: "1" } },
    el("label", { class: "var-label" },
      el("span", { class: "var-name", text: v.label || v.token }),
      el("code", { class: "var-token", text: `<${v.token}>` })
    ),
    el("div", { class: "var-input" }, input, error)
  );
  if (v.custom) {
    row.append(el("button", {
      class: "icon-btn tiny", type: "button", title: `Remove ${v.token}`, "aria-label": `Remove ${v.token}`,
      onclick: () => {
        state.custom = state.custom.filter(c => c.token !== v.token);
        if (state.varsStore) state.varsStore.clearOne(v.token);
        else delete state.values[v.token];
        saveCustom();
        renderDrawer();
        updateAllRendered();
      }
    }, "✕"));
  }
  return row;
}

/* ------------------------------------------------------------------ */
/* persistence (non-secret only)                                       */
/* ------------------------------------------------------------------ */

const LS = {
  remember: "oscp.remember", values: "oscp.values", custom: "oscp.custom",
  search: "oscp.search", manage: "oscp.manage", machine: "oscp.machine",
  evidence: "oscp.evidence", nav: "oscp.nav"
};

function loadPersisted() {
  try {
    const raw = localStorage.getItem(LS.nav);
    if (raw) {
      const nav = JSON.parse(raw);
      state.openSectors = Array.isArray(nav.open) ? nav.open.filter(id => state.sectors.some(s => s.id === id)) : [];
      state.navReady = true;
    }
  } catch { /* corrupt storage: ignore */ }
  try {
    state.remember = localStorage.getItem(LS.remember) === "1";
    state.custom = JSON.parse(localStorage.getItem(LS.custom) || "[]");
    if (state.remember) {
      const search = JSON.parse(localStorage.getItem(LS.search) || "{}");
      state.recentSearches = Array.isArray(search.recent) ? search.recent.slice(0, 8) : [];
      state.commandFrequency = search.frequent && typeof search.frequent === "object" && !Array.isArray(search.frequent)
        ? search.frequent : {};
      const manage = normaliseManage(JSON.parse(localStorage.getItem(LS.manage) || "{}"), {
        stepIds: state.stepIndex.map(step => step.id),
        sensitiveValues: sensitiveValues()
      });
      state.favorites = manage.favorites;
      state.recentSteps = manage.recent;
      state.customCommands = manage.custom;
      state.notes = manage.notes;
      state.history = manage.history;
      const workspace = normaliseMachines(JSON.parse(localStorage.getItem(LS.machine) || "{}"), {
        sensitiveValues: sensitiveValues(),
        validStepIds: state.stepIndex.map(step => step.id)
      });
      state.machines = workspace.machines;
      state.activeMachineId = workspace.active;
      state.evidence = normaliseEvidenceState(JSON.parse(localStorage.getItem(LS.evidence) || "{}"), {
        sensitiveValues: sensitiveValues(),
        validStepIds: state.stepIndex.map(step => step.id),
        validMachineIds: [...state.machines.map(m => m.id), ""]
      });
    }
  } catch { /* corrupt storage: ignore */ }
}

function savePersisted() {
  // Command variables now auto-save directly via state.varsStore under oscp_shared_vars_v1.
  if (state.varsStore) {
    for (const [k, v] of Object.entries(state.values)) {
      state.varsStore.set(k, v);
    }
  }
}

function clearValues() {
  if (state.varsStore) state.varsStore.resetAll();
  else {
    try { localStorage.removeItem(LS.values); } catch { /* ignore */ }
  }
}

function saveNav() {
  try { localStorage.setItem(LS.nav, JSON.stringify({ open: state.openSectors })); } catch { /* storage disabled */ }
}

function saveCustom() {
  try { localStorage.setItem(LS.custom, JSON.stringify(state.custom)); } catch { /* ignore */ }
}

function saveManage() {
  if (!state.remember) return;
  try {
    localStorage.setItem(LS.manage, JSON.stringify({
      favorites: state.favorites,
      recent: state.recentSteps,
      custom: state.customCommands,
      notes: state.notes,
      history: state.history
    }));
  } catch { /* storage disabled */ }
}

/**
 * Only dataset-known words, facets and command templates may be remembered.
 * Anything else (a pasted password, hash, cookie or free-text guess) becomes
 * [redacted], and the redacted fragment is dropped by rememberSearch().
 */
function sanitizeQueryForStorage(raw) {
  if (!state.knownTemplates.size) return "";
  const parsed = parseSearchQuery(raw);
  const parts = [];
  for (const command of parsed.exactCommands) {
    const key = command.trim().toLowerCase();
    parts.push(state.knownTemplates.has(key) ? `cmd:${queryLiteral(command.trim())}` : "[redacted]");
  }
  for (const phrase of parsed.phrases) {
    const key = phrase.trim().toLowerCase();
    parts.push(state.knownTemplates.has(key) ? queryLiteral(phrase.trim()) : "[redacted]");
  }
  for (const [rawKey, values] of Object.entries(parsed.filters)) {
    const key = canonicalKey(rawKey);
    if (!key) continue;
    const allowed = [];
    for (const value of values) {
      const rawValue = String(value).trim().replace(/^['"]|['"]$/g, "");
      const canonical = canonicalizeFacetValue(key, rawValue);
      const known = (state.facetValues[key] || []).some(v => v === canonical || v.includes(canonical));
      const shapeOk = /^[a-z0-9][a-z0-9 ._/-]{0,39}$/i.test(rawValue);
      allowed.push(known && shapeOk ? rawValue.replace(/\s+/g, " ").slice(0, 40) : "[redacted]");
    }
    const kept = allowed.filter(v => v !== "[redacted]");
    if (kept.length) parts.push(`${key}:${kept.join(",")}`);
  }
  for (const term of parsed.terms) {
    parts.push(state.vocabulary.has(term) ? term : "[redacted]");
  }
  return parts.filter(p => p && p !== "[redacted]").join(" ").replace(/\s+/g, " ").trim().slice(0, 200);
}

function persistSearchMeta() {
  if (!state.remember) return;
  try {
    localStorage.setItem(LS.search, JSON.stringify({
      recent: state.recentSearches.slice(0, 8),
      frequent: state.commandFrequency
    }));
  } catch { /* storage disabled */ }
}

function rememberSearch(raw) {
  const safe = sanitizeQueryForStorage(raw);
  if (safe.length < 2) return;
  state.recentSearches = [safe, ...state.recentSearches.filter(q => q.toLowerCase() !== safe.toLowerCase())].slice(0, 8);
  persistSearchMeta();
}

function recordFrequent(template) {
  if (!state.knownTemplates.has(String(template).trim().toLowerCase())) return;
  state.commandFrequency[template] = (state.commandFrequency[template] || 0) + 1;
  const keys = Object.keys(state.commandFrequency);
  if (keys.length > 40) {
    for (const key of keys.sort((a, b) => state.commandFrequency[a] - state.commandFrequency[b]).slice(0, keys.length - 40)) {
      delete state.commandFrequency[key];
    }
  }
  persistSearchMeta();
}

/* ------------------------------------------------------------------ */
/* global events                                                       */
/* ------------------------------------------------------------------ */

function bindGlobal() {
  $("#openInputs").addEventListener("click", () => { closeQuick(); openDrawer(); });
  $("#closeInputs").addEventListener("click", closeDrawer);
  $("#drawerScrim").addEventListener("click", closeDrawer);
  $("#cancelResetBtn")?.addEventListener("click", () => $("#resetDialog")?.close());
  $("#confirmResetBtn")?.addEventListener("click", () => {
    $("#resetDialog")?.close();
    performReset();
  });
  window.addEventListener("storage", e => {
    if (!state.varsStore) return;
    if (e.key === VARS_STORAGE_KEY || e.key === TARGETS_STORAGE_KEY || e.key === SECRETS_OPT_IN_KEY || e.key === null) {
      state.varsStore.reloadFromStorage();
      syncPinned();
      document.querySelectorAll("[data-var-input]").forEach(inp => syncVarInputs(inp.dataset.varInput));
      document.querySelectorAll("[data-pv-grid]").forEach(renderInlineTargetFields);
      updateAllRendered();
      if (!$("#drawer").hidden) renderDrawer();
    }
  });
  window.addEventListener("pagehide", () => {
    if (!state.varsStore) return;
    document.querySelectorAll("[data-var-input]").forEach(inp => {
      const tok = inp.dataset.varInput;
      if (tok && inp.value !== (state.varsStore.rawInputs[tok] ?? "")) {
        state.varsStore.set(tok, inp.value);
      }
    });
  });
  $("#drawer").addEventListener("click", e => { if (e.target.id === "drawer") closeDrawer(); });
  $("#openQuick").addEventListener("click", () => {
    if ($("#quickPanel").hidden) { closeDrawer(); openQuick(); }
    else closeQuick();
  });
  $("#openMachines").addEventListener("click", () => {
    closeDrawer();
    if ($("#quickPanel").hidden) openQuick("machines");
    else { closeQuick(); openQuick("machines"); }
  });
  $("#closeQuick").addEventListener("click", closeQuick);
  $("#quickScrim").addEventListener("click", closeQuick);
  $("#closeShortcuts").addEventListener("click", closeShortcuts);
  $("#shortcutsDialog").addEventListener("click", e => {
    if (e.target.id === "shortcutsDialog") closeShortcuts();
  });
  $("#referenceBtn").addEventListener("click", () => {
    const first = state.pages.find(p => p.slug === "nmap") || state.pages[0];
    if (first) go({ type: "page", id: first.slug });
  });
  window.addEventListener("resize", syncTopbarHeight);
  if ("ResizeObserver" in window) {
    const observer = new ResizeObserver(syncTopbarHeight);
    observer.observe($(".topbar"));
  }

  let timer;
  $("#search").addEventListener("focus", () => {
    if (!$("#search").value.trim()) renderSearchSuggest();
  });
  $("#search").addEventListener("input", e => {
    clearTimeout(timer);
    hideSearchSuggest();
    const value = e.target.value;
    timer = setTimeout(() => {
      state.query = value;
      renderMain();
    }, 140);
  });
  $("#search").addEventListener("keydown", e => {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !$("#searchSuggest").hidden) {
      e.preventDefault();
      moveSuggestion(e.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (state.suggestIndex >= 0 && activateSuggestion()) return;
      clearTimeout(timer);
      state.query = e.target.value;
      rememberSearch(state.query);
      hideSearchSuggest();
      renderMain();
    }
  });
  document.addEventListener("click", e => {
    if (!e.target.closest(".search-wrap")) hideSearchSuggest();
    if (!e.target.closest(".pv-ip-field")) closeAllIpPopovers();
  });

  document.addEventListener("keydown", e => {
    // Alt+1 .. Alt+9 quick-switch saved AD target IPs
    if (e.altKey && !e.ctrlKey && !e.metaKey && /^[1-9]$/.test(e.key) && state.varsStore?.targets?.length) {
      const idx = Number(e.key) - 1;
      const target = state.varsStore.targets[idx];
      if (target) {
        e.preventDefault();
        state.varsStore.selectTarget(target.id);
        syncVarInputs("TARGET_IP");
        syncVarInputs("SUBNET");
        updateAllRendered();
        updateIpDdBadge();
        toast(`Active IP: ${target.label || `IP ${idx + 1}`}${target.ip ? ` (${target.ip})` : ""}`);
      }
      return;
    }
    const shortcuts = $("#shortcutsDialog");
    if (shortcuts?.open) {
      if (e.key === "Escape") { e.preventDefault(); closeShortcuts(); }
      trapFocus(e, shortcuts);
      return;
    }
    if (e.key === "Escape") {
      closeAllIpPopovers();
      hideSearchSuggest();
      if (!$("#quickPanel").hidden) closeQuick();
      else if (!$("#drawer").hidden) closeDrawer();
      else if (state.guide.active) exitGuide();
      else if (state.query) { state.query = ""; $("#search").value = ""; renderMain(); }
      return;
    }
    if (!$("#quickPanel").hidden) trapFocus(e, $("#quickPanel"));
    else if (!$("#drawer").hidden) trapFocus(e, $("#drawer"));
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;

    const inField = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if (inField) return;
    if (state.guide.active && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
      e.preventDefault();
      guideMove(e.key === "ArrowRight" ? 1 : -1);
      return;
    }
    if (e.key === "/") {
      e.preventDefault();
      $("#search").focus();
      return;
    }
    if (e.key === "?") {
      e.preventDefault();
      openShortcuts();
      return;
    }
    const key = e.key.toLowerCase();
    if (key === "m") {
      e.preventDefault();
      closeDrawer();
      if ($("#quickPanel").hidden) openQuick("machines");
      else { closeQuick(); openQuick("machines"); }
    } else if (key === "q") {
      e.preventDefault();
      closeDrawer();
      if ($("#quickPanel").hidden) openQuick();
      else closeQuick();
    } else if (key === "i") {
      e.preventDefault();
      closeQuick();
      openDrawer();
    }
  });

  $("#navToggle").addEventListener("click", () => {
    const sidebar = $("#sidebar");
    const open = sidebar.classList.toggle("open");
    $("#scrim").hidden = !open;
    $("#navToggle").setAttribute("aria-expanded", String(open));
  });
  $("#scrim").addEventListener("click", closeNav);

  navigator.serviceWorker?.addEventListener("controllerchange", renderNetStatus);
}

function closeNav() {
  $("#sidebar").classList.remove("open");
  $("#scrim").hidden = true;
  $("#navToggle").setAttribute("aria-expanded", "false");
}

function renderFooter() {
  const meta = state.meta;
  return el("footer", { class: "foot" },
    el("p", {},
      `${state.pages.length} pages · ${state.pages.reduce((n, p) => n + p.stepCount, 0)} steps · `,
      `${state.pages.reduce((n, p) => n + p.commandCount, 0)} commands`,
      meta ? ` · ${meta.warnings.length} extraction notes` : ""
    ),
    el("p", { class: "muted small" },
      "Status labels: Syntax Checked means flags were verified against the installed tool. No command is marked Lab Tested — nothing here was run against a live exam target."
    )
  );
}

async function registerSW() {
  if (!("serviceWorker" in navigator)) return;
  if (!(location.protocol === "https:" || ["localhost", "127.0.0.1"].includes(location.hostname))) return;
  try {
    await navigator.serviceWorker.register("sw.js", { scope: "./" });
    renderNetStatus();
  } catch (e) {
    console.warn("Service worker registration failed", e);
  }
}

boot();
