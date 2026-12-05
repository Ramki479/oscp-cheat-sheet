> **Purpose:** VNC and X11 are the graphical remote-access services: VNC on 5900+ and X11 on 6000+. VNC sometimes has no password and sometimes accepts an eight-character one you can crack; X11 with `xhost +` needs no authentication at all and lets you query and screenshot the desktop. Both are quick wins when a scan shows them, and both are easy to miss because they live on high ports.

## Detect VNC and X11

### Step 01 — Scan the display ports

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
sudo nmap -sV -p5900-5903,6000-6003 <TARGET_IP>
nmap -p5900 --script vnc-info <TARGET_IP>
nmap -p6000 --script x11-access <TARGET_IP>
```

**Look for:** `5900/tcp open` with `RFB`, `6000/tcp open` with `X11`, and the security types reported by `vnc-info`.
**Decision:** VNC answers → Step 02. X11 answers → Step 06. Both → do VNC first, it is usually quicker to prove.
**Next:** Step 02 or Step 06.
**Common mistake:** scanning only 5900/6000. Each extra display adds one to both ranges (5901/6001 for `:1`), so scan a small block.
**Evidence:** the open ports, service names, and protocol versions.

## Anonymous access

### Step 02 — Read the VNC security type

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
nmap -p5900 --script vnc-info <TARGET_IP>
nc -nv <TARGET_IP> 5900
```

**Look for:** `RFB 003.008`, then the security types; `None (1)` means no authentication.
**Decision:** `None` → Step 03. `VNC Authentication (2)` → Step 04. `Tight`/`RealVNC` with a banner → Step 05.
**Next:** Step 03, Step 04, or Step 05.
**Common mistake:** treating the `RFB` banner as proof of access. The banner only proves the port is VNC; the security type decides whether you can get in.
**Evidence:** the banner and the security-type list.

### Step 03 — Connect without a password

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
vncviewer <TARGET_IP>:5900
vncviewer <TARGET_IP>:0
```

**Look for:** a desktop with no password prompt.
**Decision:** desktop appears → Step 07. Prompt appears → go to Step 04. Connection closes immediately → the server rejected your client version; try `-encodings` or another viewer.
**Next:** Step 07.
**Common mistake:** confusing `:5900` with display `:0`. `vncviewer <IP>:5900` and `vncviewer <IP>:0` reach the same display; `:5901` is the next one.
**Evidence:** a screenshot of the desktop and the host identity.

## Enumerate

### Step 04 — Brute-force the VNC password

**Priority:** Conditional · **Run on:** Kali · **Status:** Documented

**Prerequisites:** VNC authentication is enabled and the target is not protected by a lockout you have not read. VNC passwords are truncated to eight characters, so a long wordlist is wasted effort.

```bash
hydra -P <WORDLIST> <TARGET_IP> vnc
hydra -P <WORDLIST> -s 5900 <TARGET_IP> vnc
hydra -P <WORDLIST> -s 5901 <TARGET_IP> vnc
vncviewer <TARGET_IP>:5900
```

**Look for:** a `[5900][vnc] host: ... password: ...` line from hydra.
**Decision:** a password is found → connect with Step 03. No hit → the password is not in the list; try a targeted list from the organisation.
**Next:** Step 03.
**Common mistake:** using a password longer than eight characters in the list. VNC compares only the first eight, so `Password123` and `Password456` are the same guess.
**Evidence:** the hydra output and the successful connection.

### Step 05 — Check the RealVNC bypass

**Priority:** Advanced · **Run on:** Kali · **Status:** Documented

```bash
nmap -p5900 --script realvnc-auth-bypass <TARGET_IP>
vncviewer <TARGET_IP>:5900
```

**Look for:** `VULNERABLE` from the script and a desktop without a password.
**Decision:** vulnerable and the viewer connects → Step 07. Not vulnerable → return to Step 04 or move on.
**Next:** Step 07.
**Common mistake:** firing this at every VNC server. The bypass is specific to old RealVNC builds; confirm the product and version first.
**Evidence:** the script result and the desktop screenshot.

### Step 06 — Query X11 without authentication

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
nmap -p6000 --script x11-access <TARGET_IP>
xdpyinfo -display <TARGET_IP>:0
xwininfo -root -display <TARGET_IP>:0
```

**Look for:** `X server allows access` from nmap and a long `xdpyinfo` capability dump.
**Decision:** `xdpyinfo` returns → Step 07. `unable to open display` → X11 requires a cookie; the port is open but access is denied.
**Next:** Step 07.
**Common mistake:** using display `:6000`. The TCP port is 6000 but the display name is `:0`; `xdpyinfo -display <IP>:6000` is wrong.
**Evidence:** the nmap access result and the `xdpyinfo` output.

### Step 07 — Capture the screen and enumerate

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
xwd -root -display <TARGET_IP>:0 -out screen.xwd
xwininfo -root -display <TARGET_IP>:0
```

**Look for:** a non-empty `screen.xwd`, a desktop with a logged-in user, open terminals, or a password manager.
**Decision:** the screenshot shows a session → capture it as proof and look for credentials on screen. If VNC gave a shell-capable desktop, enumerate locally.
**Next:** local enumeration from the desktop.
**Common mistake:** treating the screenshot as a shell. It is proof of access; to act, use the VNC session or the X11 keyboard path if the tooling supports it.
**Evidence:** the screenshot file, the `xwininfo` tree, and what it proves.

## Decision tree

| Finding | Do this | Do not |
| --- | --- | --- |
| 5900 open | Read the security type (Step 02) | Assume a password |
| Security type `None` | Connect (Step 03) | Brute-force an open server |
| VNC auth enabled | Crack with hydra (Step 04) | Use >8-character guesses |
| Old RealVNC | Check the bypass (Step 05) | Try it on every version |
| 6000 open | Test X11 access (Step 06) | Use `:6000` as the display |
| X11 allows access | Screenshot and enumerate (Step 07) | Stop at `xdpyinfo` |

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `No password configured` | VNC server has no auth | Connect and capture proof |
| Viewer disconnects | Protocol or encoding mismatch | Try another viewer or `-encodings` |
| Hydra finds nothing | Long password or lockout | Use an 8-character list |
| `unable to open display` | X11 cookie required | Try another display or move on |
| `xwd` empty file | Wrong display or access denied | Confirm with `xdpyinfo` first |

## Evidence

- The open ports and the VNC/X11 banners.
- The VNC security type and how access was obtained.
- A desktop screenshot showing host identity.
- For X11: `xdpyinfo`/`xwininfo` output and the captured screen.
- Any credential visible on screen (redacted in a shared report).

## References

- `man vncviewer`, `man xdpyinfo`, `man xwd`.
- RFC 6143, the RFB protocol: <https://www.rfc-editor.org/rfc/rfc6143>

## Verification note

VNC and X11 material is original to this page, with commands checked against the locally installed `vncviewer`, `xdpyinfo`, `xwininfo`, `xwd` and `hydra` help output. No display server was contacted, so every step is **Documented**. `ImageMagick` is not installed here; convert `screen.xwd` on a host that has it. RealVNC bypass and X11 access are version and configuration dependent.
