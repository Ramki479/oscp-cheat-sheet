> **Purpose:** TFTP is FTP with the safety rails removed: UDP 69, no authentication, no directory listing, and often a writable directory. When it is open you can usually read a device config or boot image by guessing the filename, and sometimes upload a replacement. There is nothing to log in to — the whole protocol is the misconfiguration.

## Detect TFTP

### Step 01 — Probe UDP 69

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
sudo nmap -sU -p69 -sV <TARGET_IP>
sudo nmap -sU -p69 --script tftp-enum <TARGET_IP>
```

**Look for:** `69/udp open` and filenames returned by `tftp-enum`.
**Decision:** open and a filename returns → Step 02. `open|filtered` with no data → send a real read in Step 02; a UDP scan alone is not proof.
**Next:** Step 02.
**Common mistake:** scanning UDP through a SOCKS proxy. SOCKS carries TCP only; run the probe from the pivot.
**Evidence:** the nmap UDP result and the filename list.

### Step 02 — Read a file you can name

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
tftp <TARGET_IP> -c get config.txt
tftp <TARGET_IP> -c get running-config
tftp -m binary <TARGET_IP> -c get firmware.bin
ls -l config.txt running-config firmware.bin
```

```text
tftp <TARGET_IP>
binary
get config.txt
get running-config
quit
```

**Look for:** a file that arrives locally and is non-empty, especially a device configuration or backup.
**Decision:** `running-config` or `config.txt` arrives → Step 03. `File not found` → the filename is wrong; go to Step 03 and enumerate.
**Next:** Step 03.
**Common mistake:** leaving the client in ASCII mode for a binary image. Run `binary` (or `-m binary`) or the download is corrupted.
**Evidence:** the exact filename, the byte size, and a hash of the file.

## Anonymous access

### Step 03 — Enumerate filenames

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
nmap -sU -p69 --script tftp-enum --script-args tftp-enum.filelist=<WORDLIST> <TARGET_IP>
tftp <TARGET_IP> -c get <FILE>
tftp <TARGET_IP> -c get backup.cfg
tftp <TARGET_IP> -c get startup-config
```

**Look for:** any filename the server accepts. TFTP has no listing, so every hit is a guess that landed.
**Decision:** a config or backup returns → Step 04. Nothing returns → the directory may be write-only or the service is a honeypot; test Step 05 carefully.
**Next:** Step 04.
**Common mistake:** assuming a failed `get` means the service is closed. TFTP returns an error packet per filename; only the UDP port state tells you it is listening.
**Evidence:** the wordlist used and every filename that returned data.

### Step 04 — Harvest the file

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
strings config.txt | grep -iE "pass|secret|community|key|user"
grep -iE "enable|username|password|snmp-server" running-config
file firmware.bin
binwalk firmware.bin
```

**Look for:** an enable password, SNMP community, VPN key, or a firmware image with embedded credentials.
**Decision:** a credential appears → validate it on SSH, SMB, or the device's management interface. No credential but firmware → extract it offline.
**Next:** the relevant service page or credential reuse.
**Common mistake:** reading only the first screen of a long config. Pipe it through a search and keep the whole file as evidence.
**Evidence:** the filename, the matching line, and the credential (redacted in a shared report).

## Exploit

### Step 05 — Test unauthenticated write

**Priority:** Conditional · **Run on:** Kali · **Status:** Documented

```bash
echo test > shell.txt
tftp <TARGET_IP> -c put shell.txt
tftp <TARGET_IP> -c get shell.txt
```

```text
tftp <TARGET_IP>
binary
put shell.txt
get shell.txt
quit
```

**Look for:** a successful `put`, then the same bytes on `get`.
**Decision:** write works → record it as an impact finding. On a network device, a writable config path can change the running configuration; get explicit authorisation before touching it.
**Next:** evidence capture.
**Common mistake:** overwriting a live device config as a "test". Upload a harmless canary filename and remove it afterwards.
**Evidence:** the upload command, the read-back, and the cleanup.

## Decision tree

| Finding | Do this | Do not |
| --- | --- | --- |
| 69/udp open | Try a known filename (Step 02) | Expect a directory listing |
| Filename returns data | Read the config (Step 04) | Stop at the first file |
| `File not found` | Enumerate names (Step 03) | Conclude the service is closed |
| Write succeeds | Record impact (Step 05) | Change a live config without approval |
| Credential in a config | Reuse it (Step 04) | Leave it unrecorded |

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `Timeout` on every get | Wrong filename or filtered UDP | Confirm the port from the pivot |
| Download corrupt | ASCII mode for a binary | `binary` / `-m binary` |
| `Permission denied` on put | Directory is read-only | Record read access and move on |
| Works locally, not through a pivot | SOCKS has no UDP | Run TFTP from the pivot |

## Evidence

- The UDP port state and the filename list.
- Every file retrieved, with size and hash.
- The exact line containing a credential or config weakness.
- For write access: the canary name, the read-back, and the cleanup.

## References

- `man tftp`, `nmap --script-help tftp-enum`.
- RFC 1350, the TFTP protocol: <https://www.rfc-editor.org/rfc/rfc1350>

## Verification note

Commands were adapted from the private lotus-vault field notes and checked against the locally installed `tftp` client and `nmap` script list. No TFTP server was contacted, so every step is **Documented**. Write access and credential reuse are environment dependent and must be authorised before testing.
