/**
 * Shared, DOM-free variable store used by BOTH:
 *   - Main OSCP Cheat Sheet (/)
 *   - HTB Vault sub-site (/vault/)
 *
 * Single source of truth for:
 * - Placeholder detection & normalization (<TOKEN>, {{TOKEN}}, known $TOKEN)
 * - Alias resolution (RHOST/TARGET -> TARGET_IP, LHOST/KALI_IP -> ATTACKER_IP, etc.)
 * - Default localStorage persistence for NON-SENSITIVE values only
 * - One-time migration from legacy keys ("htb_vault_vars_v1", "oscp.values")
 * - Session-only secret handling with explicit opt-in consent & clearSecrets()
 * - Scoped resetAll() that never touches unrelated browser storage keys
 * - Auto-derived SUBNET (<a.b.c>.0/24) from valid IPv4 TARGET_IP
 * - Live cross-tab reloadFromStorage() for instant / <-> /vault/ sync
 */
import { buildAliasIndex, validateValue, valueKind } from "./engine.js";

export const VARS_STORAGE_KEY = "oscp_shared_vars_v1";
export const TARGETS_STORAGE_KEY = "oscp_shared_targets_v1";
export const SECRETS_OPT_IN_KEY = "oscp_shared_save_secrets_v1";
const LEGACY_KEYS = ["htb_vault_vars_v1", "oscp.values"];
const LEGACY_SECRET_KEYS = ["htb_vault_save_secrets_v1"];

/** Never treat real shell env vars as user command placeholders. */
export const SHELL_ENV_ALLOWLIST = new Set([
  "PATH", "HOME", "PWD", "OLDPWD", "IFS", "SHELL", "USER_ID", "UID", "GID",
  "EUID", "TERM", "LANG", "LC_ALL", "EDITOR", "TMPDIR", "RANDOM", "LINENO",
  "SHLVL", "HOSTNAME_ENV", "APACHE_LOG_DIR", "SPLUNK_HOME", "ORACLE_HOME",
  "LS_COLORS", "PS1", "PS2", "PS4", "REPLY", "OPTARG", "OPTIND"
]);

/** Explicitly known uppercase $VAR names that map to command variables. */
export const KNOWN_DOLLAR_VARS = new Set([
  "TARGET", "TARGET_IP", "RHOST", "VICTIM", "VICTIM_IP", "IP",
  "LHOST", "ATTACKER", "ATTACKER_IP", "KALI_IP", "VPN_IP", "TUN0_IP",
  "LPORT", "LOCAL_PORT", "RPORT", "PORT", "TARGET_PORT",
  "DC_IP", "DC", "DOMAIN", "DOMAIN_SID",
  "USER", "USERNAME", "PASSWORD", "PASS",
  "NTLM_HASH", "NTHASH", "NT_HASH", "HASH", "KRBTGT_HASH",
  "WORDLIST", "URL", "TARGET_URL", "SHARE", "SHARE_NAME", "SUBNET", "CIDR",
  "TARGET_NAME", "BOX", "MACHINE"
]);

const SENSITIVE_TOKENS = new Set([
  "PASSWORD", "PASS", "NEW_PASSWORD", "NTHASH", "NTLM_HASH",
  "AES256_KEY", "ASREP_KEY", "KRBTGT_HASH", "COOKIE_VALUE", "TOKEN"
]);

export function isSensitiveToken(token, varMap = null) {
  const t = String(token || "").toUpperCase();
  if (SENSITIVE_TOKENS.has(t)) return true;
  if (varMap?.get?.(t)?.sensitive) return true;
  return /(PASS|HASH|KEY|SECRET|TOKEN|COOKIE)/.test(t);
}

/**
 * Matches <TOKEN>, {{TOKEN}}, or $TOKEN / ${TOKEN} in one pass.
 * Real shell env vars ($PATH, $HOME, $IFS, ...) and unknown $VARS are skipped.
 */
export const UNIFIED_PLACEHOLDER_RE =
  /<([A-Z][A-Z0-9_]+)>|\{\{([A-Z][A-Z0-9_]+)\}\}|\$\{?([A-Z][A-Z0-9_]+)\}?(?![A-Z0-9_])/g;

export function normalizeTokenName(rawToken, aliasIndex = {}) {
  const upper = String(rawToken || "").trim().toUpperCase();
  if (!upper) return "";
  return aliasIndex[upper] || upper;
}

/**
 * Scan text for placeholders (<TOKEN>, {{TOKEN}}, or known $TOKEN) and return
 * deduplicated canonical token names.
 */
export function detectPlaceholders(text, aliasIndex = {}) {
  const found = new Set();
  const src = String(text || "");
  for (const m of src.matchAll(UNIFIED_PLACEHOLDER_RE)) {
    const angle = m[1];
    const curly = m[2];
    const dollar = m[3];
    if (dollar && (SHELL_ENV_ALLOWLIST.has(dollar) || !KNOWN_DOLLAR_VARS.has(dollar))) {
      continue;
    }
    const raw = angle || curly || dollar;
    const canonical = normalizeTokenName(raw, aliasIndex);
    if (canonical) found.add(canonical);
  }
  return [...found];
}

/**
 * Parse text into segments so callers can render highlighted DOM nodes or plain
 * copied text with identical substitution logic.
 */
export function resolveSegments(text, values = {}, aliasIndex = {}) {
  const src = String(text || "");
  const segments = [];
  const missing = new Set();
  let liveCount = 0;
  let last = 0;

  for (const m of src.matchAll(UNIFIED_PLACEHOLDER_RE)) {
    const angle = m[1];
    const curly = m[2];
    const dollar = m[3];
    if (dollar && (SHELL_ENV_ALLOWLIST.has(dollar) || !KNOWN_DOLLAR_VARS.has(dollar))) {
      continue;
    }

    if (m.index > last) {
      segments.push({ type: "text", value: src.slice(last, m.index) });
    }

    const rawMatch = m[0];
    const rawToken = angle || curly || dollar;
    const canonical = normalizeTokenName(rawToken, aliasIndex);
    const direct = values[rawToken];
    const aliased = canonical ? values[canonical] : undefined;
    const resolved =
      direct !== undefined && direct !== null && String(direct).length > 0
        ? String(direct)
        : aliased !== undefined && aliased !== null && String(aliased).length > 0
          ? String(aliased)
          : null;

    if (resolved !== null) {
      liveCount += 1;
      segments.push({ type: "live", token: canonical, raw: rawMatch, value: resolved });
    } else {
      missing.add(canonical);
      segments.push({ type: "miss", token: canonical, raw: rawMatch, value: rawMatch });
    }

    last = m.index + rawMatch.length;
  }

  if (last < src.length) {
    segments.push({ type: "text", value: src.slice(last) });
  }

  const plainText = segments.map((s) => s.value).join("");
  return { segments, text: plainText, missing: [...missing], liveCount };
}

/** Group ordering for clean, predictable page variable bars. */
const GROUP_ORDER = {
  network: 1,
  credentials: 2,
  web: 3,
  paths: 4,
  other: 5,
  custom: 6
};

const NETWORK_PRIORITY = [
  "DOMAIN", "DC_IP", "TARGET_IP", "SUBNET", "TARGET_PORT",
  "ATTACKER_IP", "LOCAL_PORT", "URL", "SHARE_NAME", "TARGET_NAME"
];

export function sortTokensForDisplay(tokens, varMap) {
  return [...new Set(tokens)].sort((a, b) => {
    const ga = GROUP_ORDER[varMap?.get?.(a)?.group || "other"] ?? 9;
    const gb = GROUP_ORDER[varMap?.get?.(b)?.group || "other"] ?? 9;
    if (ga !== gb) return ga - gb;
    const ia = NETWORK_PRIORITY.indexOf(a);
    const ib = NETWORK_PRIORITY.indexOf(b);
    if (ia !== -1 || ib !== -1) {
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    }
    return a.localeCompare(b);
  });
}

function defaultStorage() {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Create a centralized variable store backed by an injectable storage object
 * (defaults to window.localStorage in the browser; pass a mock in unit tests).
 */
export function createVarsStore({ variables = [], storage = defaultStorage() } = {}) {
  const varList = variables.map((v) => ({ ...v }));
  const varMap = new Map(varList.map((v) => [v.token, v]));
  let aliasIndex = buildAliasIndex(varList);

  let saveSecrets = false;
  const values = {};     // validated canonical values (in-memory)
  const rawInputs = {};  // raw text typed by user (for inline correction)
  const invalid = {};    // token -> error message
  const customTokens = new Set();
  const targets = [];    // [{ id, label, ip, valid }]
  let activeTargetId = null;

  function makeTargetId() {
    return `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function persistTargets() {
    if (!storage) return;
    try {
      if (!targets.length) {
        storage.removeItem(TARGETS_STORAGE_KEY);
        return;
      }
      storage.setItem(TARGETS_STORAGE_KEY, JSON.stringify({
        activeId: activeTargetId,
        items: targets.map(({ id, label, ip }) => ({ id, label, ip }))
      }));
    } catch {
      // Ignore storage errors
    }
  }

  function loadTargets() {
    targets.length = 0;
    activeTargetId = null;
    if (!storage) return;
    try {
      const raw = storage.getItem(TARGETS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      const items = Array.isArray(parsed?.items) ? parsed.items : [];
      for (const item of items) {
        if (!item || typeof item !== "object" || !item.id) continue;
        const ipRaw = String(item.ip ?? "");
        const check = validateValue("ip", ipRaw);
        targets.push({
          id: String(item.id),
          label: String(item.label || `IP ${targets.length + 1}`).slice(0, 24),
          ip: ipRaw,
          valid: check.valid
        });
      }
      if (parsed?.activeId && targets.some((t) => t.id === parsed.activeId)) {
        activeTargetId = parsed.activeId;
      } else if (targets.length) {
        activeTargetId = targets[0].id;
      }
    } catch {
      // Ignore malformed targets payload
    }
  }

  function addTarget(label = "", ip = "", { activate = false } = {}) {
    const nextNum = targets.length + 1;
    const rawIp = String(ip ?? "");
    const check = validateValue("ip", rawIp);
    const entry = {
      id: makeTargetId(),
      label: String(label || `IP ${nextNum}`).trim().slice(0, 24) || `IP ${nextNum}`,
      ip: rawIp,
      valid: check.valid
    };
    targets.push(entry);
    if (activate || !activeTargetId) {
      activeTargetId = entry.id;
      if (check.valid && check.value) set("TARGET_IP", check.value);
    }
    persistTargets();
    return entry;
  }

  function updateTarget(id, patch = {}) {
    const entry = targets.find((t) => t.id === id);
    if (!entry) return null;
    if (typeof patch.label === "string") {
      entry.label = patch.label.slice(0, 24);
    }
    if (typeof patch.ip === "string") {
      const check = validateValue("ip", patch.ip);
      entry.ip = check.value;
      entry.valid = check.valid;
      if (activeTargetId === entry.id) {
        set("TARGET_IP", check.valid ? check.value : patch.ip);
      }
    }
    persistTargets();
    return entry;
  }

  function selectTarget(id) {
    const entry = targets.find((t) => t.id === id);
    if (!entry) return null;
    activeTargetId = entry.id;
    const check = validateValue("ip", entry.ip);
    set("TARGET_IP", check.valid ? check.value : "");
    persistTargets();
    return entry;
  }

  function removeTarget(id) {
    const idx = targets.findIndex((t) => t.id === id);
    if (idx === -1) return false;
    targets.splice(idx, 1);
    if (activeTargetId === id) {
      const next = targets[idx] || targets[idx - 1] || null;
      activeTargetId = next ? next.id : null;
      if (next) {
        const check = validateValue("ip", next.ip);
        set("TARGET_IP", check.valid ? check.value : "");
      }
    }
    persistTargets();
    return true;
  }

  function applyRecord(parsed, allowSecrets) {
    if (!parsed || typeof parsed !== "object") return false;
    let applied = false;
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v !== "string" || !v.length) continue;
      const canonical = normalizeTokenName(k, aliasIndex);
      if (isSensitiveToken(canonical, varMap) && !allowSecrets) continue;
      set(canonical, v, { persist: false });
      applied = true;
    }
    return applied;
  }

  function load({ migrateLegacy = true } = {}) {
    if (!storage) return;
    try {
      const secretFlag = storage.getItem(SECRETS_OPT_IN_KEY);
      if (secretFlag !== null) {
        saveSecrets = secretFlag === "1";
      } else if (migrateLegacy) {
        for (const lk of LEGACY_SECRET_KEYS) {
          if (storage.getItem(lk) === "1") {
            saveSecrets = true;
            break;
          }
        }
      }

      const raw = storage.getItem(VARS_STORAGE_KEY);
      loadTargets();
      if (raw) {
        applyRecord(JSON.parse(raw), saveSecrets);
        return;
      }

      if (migrateLegacy) {
        let migrated = false;
        // Read legacy oscp.values first, then htb_vault_vars_v1 so Vault's latest wins
        for (const lk of [...LEGACY_KEYS].reverse()) {
          const legacyRaw = storage.getItem(lk);
          if (!legacyRaw) continue;
          try {
            if (applyRecord(JSON.parse(legacyRaw), saveSecrets)) migrated = true;
          } catch {
            // Ignore malformed legacy entry
          }
        }
        if (migrated) persist();
      }
    } catch {
      // Ignore corrupt or unavailable storage
    }
  }

  function persist() {
    if (!storage) return;
    try {
      storage.setItem(SECRETS_OPT_IN_KEY, saveSecrets ? "1" : "0");
      const payload = {};
      for (const [k, v] of Object.entries(values)) {
        if (!v) continue;
        if (isSensitiveToken(k, varMap) && !saveSecrets) continue;
        payload[k] = v;
      }
      if (Object.keys(payload).length) {
        storage.setItem(VARS_STORAGE_KEY, JSON.stringify(payload));
      } else {
        storage.removeItem(VARS_STORAGE_KEY);
      }
    } catch {
      // Ignore quota / privacy mode errors
    }
  }

  function set(token, rawValue, { persist: shouldPersist = true } = {}) {
    const canonical = normalizeTokenName(token, aliasIndex);
    if (!canonical) return { valid: false, value: "", message: "Empty token" };
    rawInputs[canonical] = String(rawValue ?? "");

    const kind = valueKind(canonical, varList);
    const check = validateValue(kind, rawValue);
    if (check.valid) {
      delete invalid[canonical];
      if (check.value) values[canonical] = check.value;
      else delete values[canonical];
    } else {
      invalid[canonical] = check.message;
      delete values[canonical];
    }
    if (shouldPersist) persist();
    return check;
  }

  function clearOne(token) {
    const canonical = normalizeTokenName(token, aliasIndex);
    delete values[canonical];
    delete rawInputs[canonical];
    delete invalid[canonical];
    persist();
  }

  function clearSecrets() {
    for (const key of Object.keys(values)) {
      if (isSensitiveToken(key, varMap)) {
        delete values[key];
        delete rawInputs[key];
        delete invalid[key];
      }
    }
    for (const key of Object.keys(rawInputs)) {
      if (isSensitiveToken(key, varMap)) {
        delete rawInputs[key];
        delete invalid[key];
      }
    }
    persist();
  }

  function setSaveSecrets(enabled) {
    saveSecrets = Boolean(enabled);
    persist();
  }

  /** Delete ONLY saved variable data; never calls storage.clear(). */
  function resetAll() {
    for (const key of Object.keys(values)) delete values[key];
    for (const key of Object.keys(rawInputs)) delete rawInputs[key];
    for (const key of Object.keys(invalid)) delete invalid[key];
    if (storage) {
      try {
        storage.removeItem(VARS_STORAGE_KEY);
        storage.removeItem(TARGETS_STORAGE_KEY);
        storage.removeItem(SECRETS_OPT_IN_KEY);
        for (const lk of LEGACY_KEYS) storage.removeItem(lk);
        for (const lk of LEGACY_SECRET_KEYS) storage.removeItem(lk);
      } catch {
        // Ignore storage errors
      }
    }
    targets.length = 0;
    activeTargetId = null;
    saveSecrets = false;
  }

  /** Re-sync non-secret values from shared localStorage (used by cross-tab storage event). */
  function reloadFromStorage() {
    if (!storage) return;
    try {
      saveSecrets = storage.getItem(SECRETS_OPT_IN_KEY) === "1";
      const raw = storage.getItem(VARS_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      // Clear non-sensitive keys that were removed in another tab
      for (const key of Object.keys(values)) {
        if (isSensitiveToken(key, varMap) && !saveSecrets) continue;
        if (!parsed[key]) {
          delete values[key];
          delete rawInputs[key];
          delete invalid[key];
        }
      }
      applyRecord(parsed, saveSecrets);
      loadTargets();
    } catch {
      // Ignore storage errors
    }
  }

  function addCustom(token, value = "") {
    const name = String(token || "").trim().toUpperCase().replace(/[^A-Z0-9_]/g, "_");
    if (!/^[A-Z][A-Z0-9_]*$/.test(name)) return null;
    if (!varMap.has(name)) {
      const meta = {
        token: name,
        label: name.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()),
        group: "custom",
        example: "",
        sensitive: isSensitiveToken(name),
        kind: /_IP$/.test(name) ? "ip" : /_PORT$/.test(name) ? "port" : "",
        aliases: []
      };
      varList.push(meta);
      varMap.set(name, meta);
      aliasIndex = buildAliasIndex(varList);
    }
    customTokens.add(name);
    if (value !== "") set(name, value);
    return name;
  }

  /**
   * Effective values passed into command rendering: includes auto-derived
   * SUBNET (<a.b.c>.0/24) when TARGET_IP is valid IPv4 and SUBNET is blank.
   */
  function effectiveValues() {
    const out = { ...values };
    // Expose numbered AD target aliases (<TARGET_IP_1>, <TARGET_IP_2>, ...)
    targets.forEach((t, idx) => {
      if (t.valid && t.ip) out[`TARGET_IP_${idx + 1}`] = t.ip;
    });
    if (!out.SUBNET && out.TARGET_IP && /^\d{1,3}(?:\.\d{1,3}){3}$/.test(out.TARGET_IP)) {
      const parts = out.TARGET_IP.split(".");
      out.SUBNET = `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
    }
    return out;
  }

  load({ migrateLegacy: true });

  return {
    variables: varList,
    varMap,
    get aliasIndex() { return aliasIndex; },
    values,
    rawInputs,
    invalid,
    customTokens,
    targets,
    get activeTargetId() { return activeTargetId; },
    get saveSecrets() { return saveSecrets; },
    set,
    clearOne,
    clearSecrets,
    setSaveSecrets,
    resetAll,
    reloadFromStorage,
    addCustom,
    addTarget,
    updateTarget,
    selectTarget,
    removeTarget,
    effectiveValues,
    isSensitive: (token) => isSensitiveToken(normalizeTokenName(token, aliasIndex), varMap)
  };
}
