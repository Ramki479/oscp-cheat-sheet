> **Purpose:** a proxy is where a request stops being a page and becomes something you can edit. Scope the target, trust the proxy CA so HTTPS is readable, intercept one request, then replay and mutate it. The same listener also routes `curl`, `ffuf` and `sqlmap`, so browser work and CLI work share one history that becomes your evidence.

## Detect and scope the target

### Step 01 — Start the listener and prove the route

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
ss -tulnp | grep -E "8080|8081"
curl -x http://127.0.0.1:8080 -sS -I "http://<TARGET_IP>/"
curl -x http://127.0.0.1:8080 -k -sS -I "https://<TARGET_IP>/"
```

**Look for:** the proxy port listening, and the target's headers arriving through it. Burp defaults to `8080`, ZAP to `8080` or `8090`.
**Decision:** traffic flows → Step 02. `connection refused` → the proxy is not running or the port is wrong; fix that before touching the browser.
**Next:** Step 02.
**Common mistake:** setting the browser proxy but not the scope. Out-of-scope traffic fills the history and can leave the ruleset during an exam.
**Evidence:** the listening port, the proxied request, and the scope entry for `<TARGET_IP>`.

### Step 02 — Trust the proxy CA for HTTPS

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
curl -sS http://127.0.0.1:8080/cert -o burp_cacert.der
openssl x509 -inform DER -in burp_cacert.der -out burp_cacert.pem
sudo cp burp_cacert.pem /usr/local/share/ca-certificates/burp.crt
sudo update-ca-certificates
curl --cacert burp_cacert.pem -x http://127.0.0.1:8080 -sS -I "https://<TARGET_IP>/"
```

**Look for:** no TLS warning, and a decrypted request in the proxy history. For ZAP, export the root certificate from the options and import it the same way.
**Decision:** HTTPS decrypts → Step 03. Certificate errors persist → the browser is using its own store; import the CA into the browser profile as well.
**Next:** Step 03.
**Common mistake:** installing the CA only system-wide. Firefox and Burp's embedded browser each have their own trust store.
**Evidence:** the CA fingerprint, the trust-store install, and one decrypted HTTPS request.

## Intercept and modify

### Step 03 — Intercept one request and change it

**Priority:** Core · **Run on:** Kali · **Status:** Documented

**Prerequisites:** the proxy is scoped and the CA is trusted. Intercept pauses the browser; turn it off when you are done.

```bash
# the same edit, without a GUI, is a plain curl request
curl -sS -x http://127.0.0.1:8080 -X POST "http://<TARGET_IP>/api/profile" \
  --data "role=user" -o baseline.html
curl -sS -x http://127.0.0.1:8080 -X POST "http://<TARGET_IP>/api/profile" \
  --data "role=admin" -o modified.html
diff <(grep -oE '"(role|admin|user)"' baseline.html) <(grep -oE '"(role|admin|user)"' modified.html)
```

**Look for:** the request paused in the proxy, the edited parameter forwarded, and a different response body or status.
**Decision:** the server accepts the edit → pursue the parameter (IDOR, mass assignment, access control). Rejected → note the validation and try a different field.
**Next:** Step 04.
**Common mistake:** editing a value the server ignores. Confirm the response actually changes; a 200 with identical HTML proves nothing.
**Evidence:** the original request, the modified request, and the differing response.

### Step 04 — Replay and compare

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
curl -sS -x http://127.0.0.1:8080 "http://<TARGET_IP>/item?id=1" -o id1.html
curl -sS -x http://127.0.0.1:8080 "http://<TARGET_IP>/item?id=2" -o id2.html
diff -u id1.html id2.html | head -40
curl -sS -x http://127.0.0.1:8080 -b "session=<COOKIE_VALUE>" "http://<TARGET_IP>/admin" -o admin.html -w "%{http_code}\n"
```

**Look for:** a small, meaningful difference between two identifiers, or a privileged page returning content with a borrowed cookie.
**Decision:** one field controls access → the matching page (IDOR, XSS, SQL Injection) for the full exploit. Nothing changes → the parameter is not used.
**Next:** the page for the finding, with the proxy history as evidence.
**Common mistake:** comparing full pages with timestamps and CSRF tokens. Strip those before diffing or the noise hides the change.
**Evidence:** both requests, the diff, and the status/body that differs.

## Automate and route tools

### Step 05 — Sweep a parameter with Intruder or a loop

**Priority:** Advanced · **Run on:** Kali · **Status:** Documented

```bash
for id in $(seq 1 50); do
  code=$(curl -sS -o "body_$id.html" -w "%{http_code}" "http://<TARGET_IP>/item?id=$id")
  size=$(wc -c < "body_$id.html")
  printf '%s %s %s\n' "$id" "$code" "$size"
done
ffuf -x http://127.0.0.1:8080 -u "http://<TARGET_IP>/item?id=FUZZ" -w ids.txt -mc all -fs 0
```

**Look for:** a status or body size that stands out from the rest. In Burp Intruder, Sniper on one parameter with a numbers payload does the same.
**Decision:** an outlier returns other users' data → IDOR. A different error appears → injection; switch to the matching page.
**Next:** the matching exploit page, or Step 06 to route the exploit through the proxy.
**Common mistake:** using Intruder's default 10 threads against a fragile app. Lower it and set a delay; a crashed service ends the test.
**Evidence:** the payload list, the response table, and the outlier body.

### Step 06 — Route CLI tools through the proxy

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
export http_proxy="http://127.0.0.1:8080" https_proxy="http://127.0.0.1:8080"
curl -sS -x http://127.0.0.1:8080 "http://<TARGET_IP>/"
sqlmap -u "http://<TARGET_IP>/item?id=1" --proxy="http://127.0.0.1:8080" --batch
ffuf -x http://127.0.0.1:8080 -u "http://<TARGET_IP>/FUZZ" -w /usr/share/seclists/Discovery/Web-Content/common.txt -mc 200
```

**Look for:** the tool's requests appearing in the proxy history next to the browser's, so the whole engagement sits in one place.
**Decision:** the tool honours the proxy → keep it on for the rest of the web work. A tool ignores env vars → pass its explicit proxy flag.
**Next:** Step 07.
**Common mistake:** exporting `http_proxy` for an HTTPS target without also exporting `https_proxy`, or expecting a tool that speaks raw sockets to use it.
**Evidence:** the proxy history showing the tool's traffic, and the command with its proxy flag.

### Step 07 — Save the evidence and clean up

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
# CLI-side evidence is the request/response pair itself
curl -sS -i -x http://127.0.0.1:8080 "http://<TARGET_IP>/item?id=1" > evidence-request.txt
unset http_proxy https_proxy
ss -tulnp | grep 8080
```

**Look for:** a saved request/response with the finding, the proxy project exported, and the proxy switched off afterwards.
**Decision:** evidence captured → write the finding with the request, the response, and the impact. Still testing → re-enable the scope entry and continue.
**Next:** reporting, or the next target.
**Common mistake:** leaving intercept on and wondering why the browser hangs, or leaving the proxy configured while scanning unrelated hosts.
**Evidence:** the saved request/response, the exported project, and confirmation the proxy is off.

## Decision tree

| Finding | Do this | Do not |
| --- | --- | --- |
| Traffic not in history | Proxy or port mismatch | Reinstall the CA first |
| HTTPS shows a warning | CA not trusted in that browser | Ignore the warning |
| Edited request changes response | Pursue the parameter (Step 03) | Stop at the observation |
| Two IDs differ only in content | Replay and diff (Step 04) | Assume it is IDOR yet |
| Outlier in a sweep | Match the bug class | Dump every response |
| Tool ignores the proxy | Use its explicit flag | Assume it is unproxyable |

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `connection refused` | Proxy not running | Start Burp/ZAP, check the port |
| Browser hangs | Intercept is on | Forward or turn intercept off |
| TLS error on every site | CA missing | Import the proxy CA into the browser |
| Empty history | Scope excludes the host | Add `<TARGET_IP>` to scope |
| Intruder hits a wall | Rate limiting or lockout | Lower threads, add delay |
| `sqlmap` bypasses the proxy | Env only, no flag | Add `--proxy=` |

## Evidence

- The proxy port, scope entry, and trusted CA.
- The original and modified request/response pair.
- The replay diff or Intruder/ffuf result table.
- The tool command with its proxy flag and the matching history entry.
- The exported project or saved request/response file.

## References

- `curl --help`, `man curl`.
- Burp Suite documentation: <https://portswigger.net/burp/documentation>
- OWASP ZAP: <https://www.zaproxy.org/docs/>
- ffuf: <https://github.com/ffuf/ffuf>
- sqlmap: <https://github.com/sqlmapproject/sqlmap/wiki/Usage>

## Verification note

Commands were adapted from the private lotus-vault field notes and checked against the locally installed `curl`, `ffuf`, `sqlmap`, `burpsuite` and `zaproxy` packages. The GUI steps name the Burp and ZAP actions; the CLI equivalents are shown so the page stays usable without a browser. No target was contacted, so every step is **Documented**. Proxy ports, CA paths and tool flags are environment dependent; Step 05 is **Advanced** and generates many requests.
