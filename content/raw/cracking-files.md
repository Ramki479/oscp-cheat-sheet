> **Purpose:** a password on a file is still a password. Office documents, PDFs, archives, SSH keys and password-manager databases all store a verifier that John or Hashcat can attack offline, at full speed, without touching the target again. The trick is recognising the format, extracting the right hash with the matching `2john` helper, and choosing the mode before you burn hours on the wrong one.

## Find and identify

### Step 01 — Collect the protected artifacts

**Priority:** Core · **Run on:** Target · **Status:** Documented

```bash
find / -type f \( -iname "*.doc*" -o -iname "*.xls*" -o -iname "*.ppt*" -o -iname "*.pdf" \) 2>/dev/null | grep -vE "/(usr|lib|share)/" | head -50
find / -type f \( -iname "*.zip" -o -iname "*.rar" -o -iname "*.7z" -o -iname "*.kdbx" \) 2>/dev/null | head -50
grep -rlE '^-----BEGIN [A-Z0-9]+ PRIVATE KEY-----' /home /root /opt 2>/dev/null | head
```

**Look for:** documents with an obvious business name, archives of backups or code, `.kdbx` password databases, and private keys under home directories or app configs.
**Decision:** one artifact matters (a key, a DB, a finance archive) → extract and crack that. A pile of unknown files → triage by name, size and location first.
**Next:** Step 02.
**Common mistake:** cracking every encrypted file on the host. Target the artifact that unlocks the next step; the rest is noise.
**Evidence:** the artifact path, size, owner, and why it is worth attacking.

### Step 02 — Extract the hash with the matching helper

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
ssh2john <FILE> > <HASH_FILE>
office2john <FILE> > <HASH_FILE>
pdf2john <FILE> > <HASH_FILE>
zip2john <FILE> > <HASH_FILE>
rar2john <FILE> > <HASH_FILE>
7z2john <FILE> > <HASH_FILE>
keepass2john <FILE> > <HASH_FILE>
head -1 <HASH_FILE>
```

**Look for:** a hash line beginning with a format-specific prefix (`$sshng$`, `$office$`, `$pdf$`, `$zip2$`, `$rar5$`, `$7z$`, `$keepass$`).
**Decision:** the prefix matches the file → Step 03. The helper errors → check the file is really encrypted and the tool version supports that format.
**Next:** Step 03.
**Common mistake:** renaming a file to `.zip` and expecting `zip2john` to work. The container must actually be that format.
**Evidence:** the helper, the hash prefix, and the hash file's checksum (store it, not just the hash).

## Crack offline

### Step 03 — Crack with John against a wordlist

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
john --wordlist=<WORDLIST> <HASH_FILE>
john --wordlist=<WORDLIST> --rules <HASH_FILE>
john --show <HASH_FILE>
```

**Look for:** a recovered passphrase and a `1 password hash cracked` line; `--show` confirms it after the run.
**Decision:** cracked → Step 05. No result after a sensible wordlist → switch to Hashcat with a mode and rules (Step 04) or build a targeted list.
**Next:** Step 04 or 05.
**Common mistake:** running rockyou with no rules on a corporate passphrase. One rule pass (`--rules`) costs little and often wins.
**Evidence:** the wordlist, rules, time, and the recovered secret (redacted in the report).

### Step 04 — Crack with Hashcat and the correct mode

**Priority:** Advanced · **Run on:** Kali · **Status:** Documented

```bash
hashcat --example-hashes | grep -iE "office|pdf|zip|rar|7-zip|keepass|ssh" | head -30
hashcat -m 9600 <HASH_FILE> <WORDLIST> --force
hashcat -m 10500 <HASH_FILE> <WORDLIST> --force
hashcat -m 17200 <HASH_FILE> <WORDLIST> --force
hashcat -m 13400 <HASH_FILE> <WORDLIST> --force
hashcat -m 9600 <HASH_FILE> --show
```

**Look for:** `Status: Cracked` and the plaintext in the potfile. Mode numbers differ by file version: Office 2013+ is commonly 9600, PDF 1.7 level 8 is 10500, ZIP is 17200, KeePass is 13400. Confirm with `--example-hashes` rather than guessing.
**Decision:** cracked → Step 05. `No hashes loaded` → the mode is wrong for the extracted hash; re-check the prefix and the example.
**Next:** Step 05.
**Common mistake:** using one mode for every Office file. The version changes the mode, and a wrong mode silently finds nothing.
**Evidence:** the mode, the hash type, the wordlist/rules, and the cracked value.

## Use the result

### Step 05 — Use the recovered secret

**Priority:** Core · **Run on:** Target or Kali · **Status:** Documented

```bash
ssh-keygen -y -f <FILE>
ssh -i <FILE> <USERNAME>@<TARGET_IP>
unzip -P '<PASSWORD>' <FILE> -d <PATH>
keepass2john -k <KEY_FILE> <FILE> > <HASH_FILE>   # database with a key file
```

**Look for:** a public key printed by `ssh-keygen` (proving the passphrase), a successful SSH login, an extracted archive, or an opened KeePass database.
**Decision:** the secret unlocks the artifact → use it and record the path. It unlocks something else (a reused password) → test it against the services you found, carefully.
**Next:** the matching service or credential page.
**Common mistake:** assuming the file passphrase is the account password. It may be reused, but prove it on one service before spraying.
**Evidence:** the unlocked artifact, the login or extraction output, and the reuse path if any.

### Step 06 — Clean up and preserve the chain

**Priority:** Core · **Run on:** Kali · **Status:** Documented

```bash
sha256sum <FILE> > <FILE>.sha256
rm -f <HASH_FILE>
ls -la | grep -Ei "\.hash$|\.potfile$" || true
```

**Look for:** the original artifact hash recorded, extracted hash files removed, and the recovered secret stored only where the engagement rules allow.
**Decision:** the report needs the finding → quote the artifact, the format and the wordlist, not the plaintext. Legal hold → keep the artifact and hash, not the cracked secret in plain text.
**Next:** reporting.
**Common mistake:** leaving hash files and potfiles in a shared directory. They are offline credentials and easy to overlook.
**Evidence:** the artifact hash, the cracking command, the result, and the cleanup.

## Decision tree

| Finding | Do this | Do not |
| --- | --- | --- |
| Encrypted SSH key | `ssh2john` → John (Steps 02/03) | Try the key as a password |
| Office document | `office2john`, then mode 9600 (Step 04) | Use the PDF mode |
| PDF | `pdf2john`, then mode 10500 (Step 04) | Assume every PDF is the same version |
| ZIP/RAR/7z | Container-specific `2john` (Step 02) | Rename the extension |
| KeePass `.kdbx` | `keepass2john` → mode 13400 (Step 04) | Brute force the app login |
| Crack fails quickly | Rules or targeted list (Step 03) | Jump to a huge mask |

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `No hashes loaded` | Wrong mode | Match the hash prefix in `--example-hashes` |
| Helper prints nothing | File not encrypted or wrong format | Confirm with `file` and the app |
| John is very slow | CPU-only | Move to Hashcat on GPU |
| KeePass hash rejected | Database uses a key file | Add `-k <KEY_FILE>` |
| SSH key still asks for a passphrase | Wrong passphrase | Re-run `--show`, check the wordlist |
| Archive extracts but files are corrupt | Wrong password or split archive | Verify the password and all parts |

## Evidence

- Artifact path, owner, size and SHA-256.
- The helper used and the hash prefix.
- John/Hashcat command, mode, wordlist and rules.
- The recovered secret, stored according to the engagement rules.
- The unlocked artifact or login that proves the secret.

## References

- `john --help`, `hashcat --help`, `hashcat --example-hashes`.
- John the Ripper: <https://www.openwall.com/john/>
- Hashcat: <https://hashcat.net/wiki/>
- Hashcat example hashes: <https://hashcat.net/wiki/doku.php?id=example_hashes>

## Verification note

Commands were adapted from the private lotus-vault field notes and checked against the locally installed `john`, `hashcat`, `ssh2john`, `office2john`, `pdf2john`, `zip2john`, `rar2john`, `7z2john` and `keepass2john`. No artifact was cracked, so every step is **Documented**. Hash modes and helper behaviour depend on the file version; Step 04 is **Advanced** only because it consumes significant compute.
