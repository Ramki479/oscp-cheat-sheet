> **Purpose:** external recon is the part of enumeration you can do before touching the target. Registration records, DNS, certificate logs and cloud indexes describe the organisation's real estate without sending a packet to its hosts. The output is a short, de-duplicated list of hosts and people you own the right to test — not a dump of everything with the company's name on it.

## Collect passively

### Step 01 — Read the registration and DNS records

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
whois <DOMAIN> | grep -Ei "registrar:|creation date:|expiry|updated date:|name server:"
dig <DOMAIN> NS +short
dig <DOMAIN> MX +short
dig <DOMAIN> TXT +short
dig <DOMAIN> SOA +noall +answer
whois <TARGET_IP> | grep -Ei "netrange|cidr|orgname|asnumber"
```

**Look for:** the registrar and dates, authoritative name servers, mail providers, SPF/verification TXT records, and the netblock owner for the target IP.
**Decision:** TXT records name a cloud or SaaS provider → Step 04. The domain uses third-party mail → keep those hosts out of scope.
**Next:** Step 02.
**Common mistake:** treating every MX or TXT host as target infrastructure. Google, Microsoft and Atlassian addresses are third parties.
**Evidence:** the registrar, name servers, SPF/verification strings, and the IP netblock owner.

### Step 02 — Harvest subdomains from passive sources

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
curl -sS "https://crt.sh/?q=%25.<DOMAIN>&output=json" \
  | jq -r '.[].name_value' | sed 's/\*\.//g' | sort -u > subdomains.txt
subfinder -d <DOMAIN> -silent >> subdomains.txt
sort -u subdomains.txt -o subdomains.txt
wc -l subdomains.txt
```

**Look for:** new hostnames from certificate transparency and passive DNS — dev, staging, vpn, git, jenkins, internal-looking names.
**Decision:** a host resolves → Step 03. Nothing new → try the web archive and search engines in Step 06 before active brute force.
**Next:** Step 03.
**Common mistake:** skipping the wildcard entry `*.domain`. Strip it, or every later lookup confirms a host that does not exist.
**Evidence:** the source of each name (crt.sh, subfinder) and the final unique list.

### Step 03 — Resolve and separate owned from third-party

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
while read -r h; do host "$h" | grep "has address"; done < subdomains.txt | sort -u > resolved.txt
awk '{print $4}' resolved.txt | sort -u > ips.txt
while read -r ip; do echo "== $ip"; whois "$ip" | grep -Ei "orgname|netrange"; done < ips.txt
```

**Look for:** hosts that resolve into the target's own netblock versus a CDN or SaaS provider. The same IP appearing for many names is usually a shared front end.
**Decision:** in-scope host → add it to the target list and scan it (Nmap page). Third-party host → record it as out of scope.
**Next:** Step 04 for cloud, or the Nmap page for the in-scope hosts.
**Common mistake:** scanning a CDN edge because a subdomain pointed at it. Confirm the netblock owner first.
**Evidence:** the host → IP → owner mapping and the in-scope shortlist.

## Expand the footprint

### Step 04 — Look for exposed cloud storage

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
curl -sS "https://<DOMAIN>/" \
  | grep -Eo "https?://[A-Za-z0-9.\-]+(amazonaws\.com|blob\.core\.windows\.net|storage\.googleapis\.com)" | sort -u
aws s3 ls "s3://<DOMAIN>-backup" --no-sign-request
curl -sS "https://<DOMAIN>-backup.s3.amazonaws.com/" | head
```

**Look for:** a bucket name derived from the domain, a public listing, or a `AccessDenied` that still confirms the bucket exists. In a browser, search engines also index public buckets with `site:s3.amazonaws.com "<DOMAIN>"`.
**Decision:** listing works → record the exposed objects and their sensitivity. `AccessDenied` → the name is taken but private; note it and move on.
**Next:** Step 05.
**Common mistake:** downloading everything in a public bucket. List a few objects, record the exposure, and stop; bulk copying is rarely necessary and easy to mis-handle.
**Evidence:** the bucket URL, the listing or denial response, and a sample of exposed object names.

### Step 05 — Harvest names and email patterns

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
theHarvester -d <DOMAIN> -b bing,duckduckgo -l 200 -f harvest
cat harvest.json | jq -r '.emails[]?' | sort -u | head
```

**Look for:** a consistent email pattern (`first.last@`, `f.last@`, `first@`) and names that map to usernames. Public profiles confirm the pattern; do not scrape private data.
**Decision:** a pattern is clear → generate a small user list (Login Brute Forcing page). No pattern → use the names you found and test both common forms.
**Next:** authenticated testing or password spraying, once you have a login surface.
**Common mistake:** building a huge user list from a guessed pattern and spraying it. A handful of verified names is safer and less noisy.
**Evidence:** the source of each name, the inferred pattern, and the resulting user list.

### Step 06 — Check archives and indexed pages

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
curl -sS "http://web.archive.org/cdx/search/cdx?url=<DOMAIN>/*&output=json&collapse=urlkey&limit=200" \
  | jq -r '.[1:][] | .[2]' | sort -u | head -50
curl -sS "https://<DOMAIN>/robots.txt"
curl -sS "https://<DOMAIN>/.well-known/security.txt"
```

**Look for:** old admin panels, backup files, API paths and parameters that no longer appear on the live site. Archived JavaScript often keeps endpoints that were later hidden.
**Decision:** an old path still resolves → add it to content discovery. It 404s → search the archive snapshot for the response body.
**Next:** the Directory & Virtual Host page or the HTTP page.
**Common mistake:** trusting an archived URL as live. Always re-request it against the current target.
**Evidence:** the archive URL and snapshot date, plus the live status of anything you reuse.

### Step 07 — Automate the pipeline and record scope

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
mkdir -p recon/<DOMAIN>
whois <DOMAIN> > recon/<DOMAIN>/whois.txt
dig <DOMAIN> ANY > recon/<DOMAIN>/dns.txt
subfinder -d <DOMAIN> -silent | sort -u > recon/<DOMAIN>/subdomains.txt
while read -r h; do host "$h" | grep "has address"; done < recon/<DOMAIN>/subdomains.txt > recon/<DOMAIN>/resolved.txt
```

**Look for:** one directory per domain with raw output, so every later claim can be traced to a command.
**Decision:** the in-scope list is stable → move to active scanning. Still finding hosts → repeat the passive sources after a few days; certificate logs update continuously.
**Next:** Nmap and the Vulnerability Assessment page.
**Common mistake:** mixing passive and active results in one file without labels. Keep the raw output and a separate, human-reviewed scope list.
**Evidence:** the recon directory, the scope list, and the date each source was queried.

## Decision tree

| Finding | Do this | Do not |
| --- | --- | --- |
| TXT reveals a SaaS provider | Note it, keep it out of scope (Step 01) | Scan the provider |
| Certificate log shows new hosts | Resolve and classify (Step 03) | Scan every name blindly |
| Host resolves to a CDN | Check the netblock owner (Step 03) | Assume it is the origin |
| S3 bucket lists objects | Record the exposure (Step 04) | Download the whole bucket |
| Email pattern is clear | Small verified user list (Step 05) | Spray a guessed pattern |
| Archive shows an old path | Re-request it live (Step 06) | Report it as current |

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `crt.sh` times out | Large result or rate limit | Query the apex without `%25.` and add `&limit=` |
| Every subdomain resolves | Wildcard DNS | Strip `*.` and test a random name |
| `whois` is rate limited | Too many queries | Space them out or use the RIR's web form |
| `theHarvester` returns nothing | Source blocked or no index | Try another `-b` source, check the domain spelling |
| Bucket returns `AccessDenied` | Name exists, private | Record it and stop |
| Archived URL 404s | Snapshot only | Read the snapshot body for the old response |

## Evidence

- WHOIS and DNS output with the query date.
- The subdomain list and each source it came from.
- The host → IP → owner classification, with out-of-scope hosts marked.
- Cloud buckets found and whether they listed, denied or did not exist.
- Names/emails and the inferred pattern, with the source.
- Archive URLs, snapshot dates, and live status.

## References

- `whois(1)`, `dig(1)`, `host(1)`.
- crt.sh: <https://crt.sh/>
- Subfinder: <https://github.com/projectdiscovery/subfinder>
- theHarvester: <https://github.com/laramies/theHarvester>
- Wayback CDX API: <https://archive.org/help/wayback_api.php>

## Verification note

Commands were adapted from the private lotus-vault field notes and checked against the locally installed `whois`, `dig`, `host`, `subfinder`, `theHarvester`, `jq` and `curl`. `amass`, `waybackurls` and the `aws` CLI are not installed here, so the page uses `subfinder`, the Wayback CDX API and a `curl` bucket check, with the `aws s3 ls` line kept as the documented alternative. No target was contacted, so every step is **Documented**. Passive sources can be stale or rate limited; scope classification is environment dependent.
