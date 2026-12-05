> **Purpose:** SNMP is a read-only inventory protocol with a weak shared secret. One valid community string can hand over hostnames, users, processes, installed software, interfaces and routes — often enough to plan the next move without touching the target. UDP 161 is also the service most often left out of a TCP-only scan.

## Detect SNMP

### Step 01 — Find the agent on UDP 161

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
sudo nmap -sU -p161 --script snmp-info <TARGET_IP>
sudo nmap -sU -p161,162 -sV <TARGET_IP>
```

**Look for:** `161/udp open` and an SNMP version or sysDescr in the script output.
**Decision:** open → Step 02. `open|filtered` → send a real query in Step 02; UDP scans are unreliable through firewalls.
**Next:** Step 02.
**Common mistake:** scanning UDP through a SOCKS proxy. SOCKS carries TCP only; run the scan from the pivot.
**Evidence:** the nmap UDP result and the responding version.

## Anonymous access

### Step 02 — Guess the community string

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
onesixtyone -c /usr/share/seclists/Discovery/SNMP/snmp.txt <TARGET_IP>
onesixtyone -c <WORDLIST> <TARGET_IP>
braa <COMMUNITY>@<TARGET_IP>:.1.3.6.*
```

**Look for:** `[<TARGET_IP>]` lines naming a working community string.
**Decision:** a string answers → Step 03. No answer → the agent may only accept a specific source address; try from the pivot.
**Next:** Step 03.
**Common mistake:** trying only `public`. `private`, `internal`, `cisco`, `manager`, and the organisation name are all common.
**Evidence:** the working community string (redact it in a shared report) and the responses.

### Step 03 — Walk the whole tree

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
snmpwalk -v2c -c <COMMUNITY> <TARGET_IP>
snmpwalk -v2c -c <COMMUNITY> <TARGET_IP> 1.3.6.1.2.1.1
```

**Look for:** a long OID dump rather than a timeout, starting with the system group.
**Decision:** data returns → Step 04. Timeout with a string that `onesixtyone` accepted → ACL or SNMPv3-only; try from another host.
**Next:** Step 04.
**Common mistake:** dumping the whole tree into the terminal and losing the useful lines. Redirect to a file and grep it.
**Evidence:** the saved walk file and the community string used.

## Enumerate

### Step 04 — Read the system group

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
snmpwalk -v2c -c <COMMUNITY> <TARGET_IP> 1.3.6.1.2.1.1
snmpget -v2c -c <COMMUNITY> <TARGET_IP> 1.3.6.1.2.1.1.1.0
snmpget -v2c -c <COMMUNITY> <TARGET_IP> 1.3.6.1.2.1.1.5.0
```

**Look for:** `sysDescr` (OS and kernel), `sysName` (hostname), `sysContact`, `sysLocation`, and uptime.
**Decision:** the hostname or OS matches a known box → record it and move to Step 05. A version with a public CVE → check it before anything else.
**Next:** Step 05.
**Common mistake:** ignoring `sysContact` and `sysLocation`. They often contain a real name, email, or building that feeds username guessing.
**Evidence:** the five system-group values.

### Step 05 — Read processes and installed software

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
snmpwalk -v2c -c <COMMUNITY> <TARGET_IP> 1.3.6.1.2.1.25.4.2.1.2
snmpwalk -v2c -c <COMMUNITY> <TARGET_IP> 1.3.6.1.2.1.25.6.3.1.2
snmpwalk -v2c -c <COMMUNITY> <TARGET_IP> 1.3.6.1.2.1.25.4.2.1.4
```

**Look for:** a database, web server, backup agent, or remote-access tool running as a service; installed packages with versions.
**Decision:** an old service with a known exploit → research it. A service running as a privileged account → local escalation target.
**Next:** Step 06.
**Common mistake:** reading only the process names. The command line and installed-version OIDs are where the exploitable detail is.
**Evidence:** the process list and the package versions.

### Step 06 — Map interfaces, routes, and neighbours

**Priority:** Conditional · **Run on:** Kali · **Status:** Documented

```bash
snmpwalk -v2c -c <COMMUNITY> <TARGET_IP> 1.3.6.1.2.1.2.2.1.2
snmpwalk -v2c -c <COMMUNITY> <TARGET_IP> 1.3.6.1.2.1.4.20.1.1
snmpwalk -v2c -c <COMMUNITY> <TARGET_IP> 1.3.6.1.2.1.4.21.1.1
snmpwalk -v2c -c <COMMUNITY> <TARGET_IP> 1.3.6.1.2.1.4.22.1.2
```

**Look for:** a second NIC on an internal subnet, routes to networks you have not seen, and ARP entries naming live neighbours.
**Decision:** an internal subnet appears → that is a pivot target. A neighbour hostname appears → add it to the scan list.
**Next:** Step 07 or the Tunneling page.
**Common mistake:** assuming the target has one interface. Dual-homed servers are exactly why SNMP is worth the query.
**Evidence:** the interface, route, and ARP tables.

### Step 07 — Read vendor and host OIDs

**Priority:** Conditional · **Run on:** Kali · **Status:** Documented

```bash
snmpwalk -v2c -c <COMMUNITY> <TARGET_IP> 1.3.6.1.4.1
snmpwalk -v2c -c <COMMUNITY> <TARGET_IP> 1.3.6.1.4.1.77.1.2.25
snmpwalk -v2c -c <COMMUNITY> <TARGET_IP> 1.3.6.1.4.1.77.1.4.1.0
```

**Look for:** vendor-specific model and firmware strings, Windows usernames, and share names.
**Decision:** usernames appear → use them for spraying (Passwords page). A firmware version appears → search for a default credential or CVE.
**Next:** Step 08.
**Common mistake:** walking the entire `1.3.6.1.4.1` subtree on a large device; it can take minutes. Start with the vendor OID you identified in `sysDescr`.
**Evidence:** the vendor string and any user or share names.

### Step 08 — Turn SNMP data into access

**Priority:** Conditional · **Run on:** Kali · **Status:** Documented

```bash
nxc smb <TARGET_IP> -u <USERNAME> -p '<PASSWORD>'
nxc ssh <TARGET_IP> -u <USERNAME> -p '<PASSWORD>'
snmpwalk -v2c -c <COMMUNITY> <TARGET_IP> 1.3.6.1.2.1.25.6.3.1.2 | grep -iE "ssh|vpn|backup|db"
```

**Look for:** a credential or username lifted from `sysContact`, a process command line, or an installed application that also works on SSH/SMB.
**Decision:** login works → you have a foothold; move to local enumeration. Nothing works → keep the inventory as reconnaissance and move on.
**Next:** the relevant service page.
**Common mistake:** treating SNMP as read-only and stopping. The inventory is the input to credential reuse, not the end.
**Evidence:** the source OID, the credential, and the service it opened.

## Decision tree

| Finding | Do this | Do not |
| --- | --- | --- |
| 161/udp open | Guess a community (Step 02) | Scan UDP through SOCKS |
| A community answers | Walk the tree (Step 03) | Stop at `public` |
| `sysDescr` returns a version | Check it for a CVE (Step 04) | Assume the device is patched |
| Process list shows a backup agent | Look for its config or credentials (Step 05) | Ignore command-line OIDs |
| A second subnet appears | Pivot (Step 06) | Keep scanning only the first subnet |
| Usernames appear | Spray carefully (Step 08) | Lock out the accounts |

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `Timeout: No Response` | Wrong community, ACL, or UDP filtered | Try from the pivot; confirm with `onesixtyone` |
| `onesixtyone` finds a string but `snmpwalk` times out | Source-address ACL | Run the walk from the same host as the scan |
| Only the system group returns | Agent restricts the view | Try vendor OIDs; some devices expose little |
| UDP scan shows `open|filtered` | No response to the probe | Send a real `snmpget` instead |

## Evidence

- The working community string and the host that answered.
- `sysDescr`, `sysName`, `sysContact`, and `sysLocation`.
- The process and package inventory.
- Interface, route, and ARP tables showing a second network.
- Any username or credential and the service it opened.

## References

- `man snmpwalk`, `man onesixtyone`, `man braa`.
- HackTricks, SNMP pentesting: <https://book.hacktricks.wiki/en/network-services-pentesting/pentesting-snmp/index.html>

## Verification note

Commands were adapted from the private lotus-vault field notes and checked against the local `snmpwalk`, `onesixtyone`, and `braa` help output. No agent was queried, so every step is **Documented**. UDP reachability is environment dependent; a TCP-only pivot cannot carry these queries.
