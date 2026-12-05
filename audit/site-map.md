# Site map

Generated 2026-12-05T06:20:12.196Z from content/sectors.json and the page sidecars.

**9 sectors · 35 pages · 535 steps · 601 commands**

## 🧭 Start & Method — `#/g/start`

How to work a box and how to work the exam: the process, the clock, the notes and the evidence you keep.

- [OSCP Attack Workflow — Start Here](`#/p/attack-workflow`) — workflow · 0 steps · 0 commands
  - How to use this page
  - Setup (first 15 minutes)
  - Enumeration (60-90 minutes per machine)
  - Foothold
  - Local enumeration and privilege escalation
  - Active Directory set
  - Proof capture
  - Reporting
  - Time budget (23h45m total)
  - When you are stuck
  - Common failure modes
  - Evidence discipline
  - Verification note
- [OSCP Exam Rules & Tool Restrictions](`#/p/exam-rules`) — workflow · 0 steps · 0 commands
  - Exam shape
  - Proof rules — where most points are lost
  - Report rules
  - Tool restrictions
  - Metasploit restrictions
  - Reverts
  - Scoring disqualifiers
  - Submission mechanics
  - Before your exam — re-confirm these
  - Reference
  - Verification note
- [Exam Execution & Reporting — Proof, Timeline and Submission](`#/p/exam-execution`) — workflow · 12 steps · 9 commands
  - Scoring context
  - Workspace (2 steps)
  - Capture proof (5 steps)
  - Timeline and notes (3 steps)
  - Integrity and recovery (2 steps)
  - Report skeleton
  - Decision tree
  - Troubleshooting
  - Pre-submission checklist
  - References
  - Verification note
- [OSCP Exam Checklist & Evidence Collection](`#/p/exam-checklist`) — workflow · 0 steps · 0 commands
  - T-7 days
  - T-24 hours
  - First 30 minutes
  - Per machine
  - Per proof
  - Evidence conventions
  - Time checkpoints
  - Last 60 minutes of the exam
  - Submission (within 24 hours)
  - If something goes wrong
  - Verification note
- [OSCP Machine Notes — Template](`#/p/machine-notes`) — workflow · 2 steps · 2 commands
  - How to use it
  - Header
  - Ports
  - Credentials found
  - Enumeration log
  - Foothold (2 steps)
  - Privilege escalation
  - Proof
  - Reverts
  - Dead ends
  - Final timeline
  - Report notes
- [Troubleshooting — Complete Command Reference](`#/p/troubleshooting`) — workflow · 9 steps · 7 commands
  - Isolate the layer
  - Connectivity and routing (2 steps)
  - Ports and listeners (2 steps)
  - Application layer (1 steps)
  - Ground truth (2 steps)
  - Proxy and pivot checks (2 steps)
  - Decision tree
  - Evidence to preserve
  - References
  - Verification note

## 🔍 Recon & Enumeration — `#/g/recon`

Find the target, map the surface and turn a list of open ports into a short list of things worth attacking.

- [Nmap — Complete Command Reference](`#/p/nmap`) — workflow · 26 steps · 25 commands
  - Priority & status legend
  - Prerequisites and execution location
  - Scope and target (2 steps)
  - Host discovery (1 steps)
  - Port discovery (4 steps)
  - Service and version detection (2 steps)
  - UDP scanning (2 steps)
  - OS detection (1 steps)
  - Service-specific NSE (8 steps)
  - Output and evidence (2 steps)
  - Performance and timing (2 steps)
  - Through a pivot (1 steps)
  - Reading the results
  - Troubleshooting
  - Quick workflow
  - Evidence to preserve
  - Alternative ping sweep (1 steps)
  - References
  - Verification note
- [Directory & Virtual Host Enumeration — ffuf, Gobuster, Feroxbuster](`#/p/directory-vhost`) — workflow · 17 steps · 17 commands
  - Two different questions
  - Setup and baseline (2 steps)
  - Directory enumeration (10 steps)
  - Virtual host and subdomain enumeration (5 steps)
  - Reading the results
  - Decision tree
  - Troubleshooting
  - Evidence to preserve
  - References
  - Verification note

## 📡 Network Services — `#/g/network`

One page per service: detect it, try anonymous access, enumerate it, exploit the misconfiguration and record the result.

- [FTP — Complete Command Reference](`#/p/ftp`) — service · 12 steps · 12 commands
  - Priority & status legend
  - Prerequisites and execution location
  - Pivoting variant — internal hosts only
  - Detect FTP (2 steps)
  - Enumerate the daemon (1 steps)
  - Anonymous access (2 steps)
  - Log in and list (1 steps)
  - Download and mirror (2 steps)
  - Inspect what you pulled (1 steps)
  - Version and configuration investigation (1 steps)
  - Write access (conditional) (1 steps)
  - Authorised exploitation paths (1 steps)
  - Troubleshooting
  - Quick workflow
  - Evidence to preserve
  - References
  - Verification note
- [SSH — Complete Command Reference](`#/p/ssh`) — service · 12 steps · 13 commands
  - Priority & status legend
  - Prerequisites and execution location
  - Detection and version identification (1 steps)
  - Authentication behavior (1 steps)
  - Algorithm enumeration (1 steps)
  - Verbose connection diagnostics (1 steps)
  - Check already available credentials (1 steps)
  - Discover SSH keys
  - Validate key format and fingerprint (2 steps)
  - Prepare private-key permissions (1 steps)
  - Determine whether a passphrase is required (1 steps)
  - Conditional passphrase recovery (1 steps)
  - Connect using the key (1 steps)
  - Legacy algorithm compatibility (1 steps)
  - Troubleshooting and pivoting
  - Quick workflow
  - Evidence to preserve
  - References
  - Verification note
- [SMB — Complete Command Reference](`#/p/smb`) — service · 23 steps · 20 commands
  - Priority & status legend
  - Prerequisites and execution location
  - Pivoting variant — internal hosts only
  - Detect SMB (2 steps)
  - Version, dialect and signing (2 steps)
  - Anonymous and guest access (3 steps)
  - Enumerate shares (2 steps)
  - Access and explore shares (4 steps)
  - Authenticated enumeration (3 steps)
  - Investigate findings (3 steps)
  - Signing, relay feasibility and prerequisites (2 steps)
  - Troubleshooting
  - Quick workflow
  - Evidence to preserve
  - Secret discovery on shares (2 steps)
  - References
  - Verification note
- [DNS — Complete Command Reference](`#/p/dns`) — service · 9 steps · 9 commands
  - Priority & status legend
  - Prerequisites and execution location
  - Pivoting variant — internal hosts only
  - Detect DNS (1 steps)
  - Basic record lookups (2 steps)
  - Reverse lookups (1 steps)
  - Zone transfer (1 steps)
  - Subdomain enumeration (2 steps)
  - Hostname handling (1 steps)
  - Active Directory SRV records (1 steps)
  - Troubleshooting
  - Quick workflow
  - Evidence to preserve
  - References
  - Verification note
- [NFS — Complete Command Reference](`#/p/nfs`) — service · 9 steps · 9 commands
  - Detect NFS (2 steps)
  - Anonymous access (2 steps)
  - Enumerate (2 steps)
  - Exploit (3 steps)
  - Decision tree
  - Troubleshooting
  - Evidence
  - References
  - Verification note
- [SMTP — Complete Command Reference](`#/p/smtp`) — service · 8 steps · 9 commands
  - Detect SMTP (2 steps)
  - Anonymous access (4 steps)
  - Exploit (2 steps)
  - Decision tree
  - Troubleshooting
  - Evidence
  - References
  - Verification note
- [SNMP — Complete Command Reference](`#/p/snmp`) — service · 8 steps · 8 commands
  - Detect SNMP (1 steps)
  - Anonymous access (2 steps)
  - Enumerate (5 steps)
  - Decision tree
  - Troubleshooting
  - Evidence
  - References
  - Verification note
- [Databases — MySQL, MSSQL & PostgreSQL](`#/p/databases`) — service · 12 steps · 18 commands
  - Detect databases (1 steps)
  - MySQL (4 steps)
  - MSSQL (5 steps)
  - PostgreSQL (2 steps)
  - Decision tree
  - Troubleshooting
  - Evidence
  - References
  - Verification note
- [RDP — Complete Command Reference](`#/p/rdp`) — service · 8 steps · 8 commands
  - Detect RDP (2 steps)
  - Anonymous access (2 steps)
  - Exploit (4 steps)
  - Decision tree
  - Troubleshooting
  - Evidence
  - References
  - Verification note
- [WinRM — Complete Command Reference](`#/p/winrm`) — service · 7 steps · 7 commands
  - Detect WinRM (2 steps)
  - Anonymous access (2 steps)
  - Enumerate (3 steps)
  - Decision tree
  - Troubleshooting
  - Evidence
  - References
  - Verification note
- [IPMI — Complete Command Reference](`#/p/ipmi`) — service · 6 steps · 6 commands
  - Detect IPMI (1 steps)
  - Anonymous access (2 steps)
  - Exploit (3 steps)
  - Decision tree
  - Troubleshooting
  - Evidence
  - References
  - Verification note
- [Debug Ports — Node Inspector & Friends](`#/p/debug-ports`) — service · 4 steps · 6 commands
  - Detect a debug port (1 steps)
  - Anonymous access (1 steps)
  - Exploit (2 steps)
  - Decision tree
  - Troubleshooting
  - Evidence
  - References
  - Verification note
- [TFTP — Complete Command Reference](`#/p/tftp`) — service · 5 steps · 7 commands
  - Detect TFTP (2 steps)
  - Anonymous access (2 steps)
  - Exploit (1 steps)
  - Decision tree
  - Troubleshooting
  - Evidence
  - References
  - Verification note
- [POP3 & IMAP — Complete Command Reference](`#/p/pop3-imap`) — service · 8 steps · 12 commands
  - Detect POP3 and IMAP (1 steps)
  - Anonymous access (4 steps)
  - Exploit (3 steps)
  - Decision tree
  - Troubleshooting
  - Evidence
  - References
  - Verification note
- [Oracle TNS — Complete Command Reference](`#/p/oracle-tns`) — service · 7 steps · 8 commands
  - Detect Oracle TNS (1 steps)
  - Enumerate (1 steps)
  - Anonymous access (2 steps)
  - Exploit (3 steps)
  - Decision tree
  - Troubleshooting
  - Evidence
  - References
  - Verification note

## 🕸️ Web Attacks — `#/g/web`

The web surface in the order you meet it: directories, logins, injection, file handling and the app that is already installed.

- [HTTP & HTTPS — Complete Command Reference](`#/p/http`) — web · 16 steps · 13 commands
  - Priority & status legend
  - Prerequisites and execution location
  - Pivoting variant — internal hosts only
  - Detect and fingerprint (2 steps)
  - Headers, status codes, redirects, cookies (2 steps)
  - robots.txt, sitemap and source (1 steps)
  - TLS and certificates (2 steps)
  - Virtual-host discovery (1 steps)
  - Authentication mechanisms (2 steps)
  - JavaScript and endpoint discovery (2 steps)
  - Application-level manual testing (3 steps)
  - Burp Suite handoff (1 steps)
  - Troubleshooting
  - Quick workflow
  - Evidence to preserve
  - References
  - Verification note

## 💥 Exploitation & Payloads — `#/g/exploitation`

Turn a vulnerability into a shell: research, frameworks, payloads and getting files onto the target.

- [Exploit Research & Payload Handling — Complete Command Reference](`#/p/exploit-research`) — workflow · 14 steps · 12 commands
  - Exam constraints first
  - Find the exploit (4 steps)
  - Generate a payload (5 steps)
  - Catch the shell (3 steps)
  - Compile and adapt (2 steps)
  - Decision tree
  - Troubleshooting
  - Evidence to preserve
  - References
  - Verification note
- [Shells & File Transfer — Complete Command Reference](`#/p/shells`) — workflow · 15 steps · 19 commands
  - Pick the channel first
  - Stabilise the shell (3 steps)
  - Serve files from Kali (3 steps)
  - Linux target (3 steps)
  - Windows target (5 steps)
  - Verify integrity (1 steps)
  - Decision tree
  - Troubleshooting
  - Evidence to preserve
  - References
  - Verification note

## 🏰 Active Directory — `#/g/ad`

Domain enumeration, BloodHound, delegation, ACLs and the paths that lead from a user account to Domain Admin.

- [Active Directory — Complete Command Reference](`#/p/active-directory`) — ad · 30 steps · 28 commands
  - Method summary
  - Assumptions and scope
  - Confirm the domain (3 steps)
  - Enumerate with the provided credential (5 steps)
  - Credential attacks (5 steps)
  - Read BloodHound (1 steps)
  - ACL abuse (2 steps)
  - Delegation (3 steps)
  - ADCS (2 steps)
  - Lateral movement (2 steps)
  - Domain compromise (2 steps)
  - Troubleshooting
  - Quick workflow
  - Evidence to preserve
  - Additional AD tools (5 steps)
  - References
  - Verification note
- [BloodHound — Collection and Path Analysis](`#/p/bloodhound`) — ad · 14 steps · 14 commands
  - Collection options
  - Collection (4 steps)
  - Querying (3 steps)
  - Exploiting the edges (7 steps)
  - Decision tree
  - Troubleshooting
  - Evidence to preserve
  - References
  - Verification note
- [Bleeding Edge Vulnerabilities — NoPac, PrintNightmare & PetitPotam](`#/p/bleeding-edge`) — ad · 23 steps · 31 commands
  - Scope, risk and conventions
  - NoPac — SamAccountName spoofing (5 steps)
  - PrintNightmare — spooler RCE (7 steps)
  - PetitPotam — coercion to AD CS (11 steps)
  - Mitigations
  - Cleanup and reporting
  - Verification note
- [Post-Exploitation & Lateral Movement — NetExec and Impacket](`#/p/post-exploitation`) — ad · 20 steps · 20 commands
  - Tool selection
  - NetExec: validate and enumerate (12 steps)
  - Impacket: execution and dumping (8 steps)
  - Credential type matrix
  - Decision tree
  - Troubleshooting
  - Evidence to preserve
  - References
  - Verification note

## 🔺 Privilege Escalation — `#/g/privesc`

Local escalation on Linux and Windows: identity, services, credentials, kernel exposure and the proof you need.

- [Linux Privilege Escalation — Complete Command Reference](`#/p/linux-privesc`) — privesc · 21 steps · 21 commands
  - Why manual first
  - Triage in 60 seconds (3 steps)
  - SUID and SGID (3 steps)
  - Capabilities (2 steps)
  - Cron and timers (2 steps)
  - Writable system files (4 steps)
  - NFS, credentials, and services (4 steps)
  - Kernel exploits (1 steps)
  - Automated enumeration (after manual) (2 steps)
  - Decision tree: manual to automated
  - Troubleshooting
  - Quick workflow
  - Evidence to preserve
  - References
  - Verification note
- [Windows Privilege Escalation](`#/p/windows-privesc`) — privesc · 88 steps · 119 commands
  - Start here — workflow, decision tree and finding helper · UI
  - Confirm the shell and context (6 steps)
  - Automated enumeration (7 steps)
  - Credential hunting (9 steps)
  - Service misconfigurations (11 steps)
  - Scheduled tasks and startup (7 steps)
  - Windows-specific misconfigurations (8 steps)
  - Kernel and patch exploitation (6 steps)
  - Application software (6 steps)
  - Advanced local techniques (10 steps)
  - Active Directory privilege escalation (separate track) (12 steps)
  - Prove the flag and preserve evidence (6 steps)
  - Manual checklist · UI

## 🚇 Credentials & Pivoting — `#/g/tradecraft`

Reuse what you find and move through the network: hashes, passwords, tunnels, port forwards and SOCKS.

- [Passwords & Hashes — Complete Command Reference](`#/p/passwords`) — workflow · 15 steps · 15 commands
  - Mode cheat sheet
  - Identify and organise (2 steps)
  - Crack the common types (5 steps)
  - Improve the attack (3 steps)
  - Use a password without cracking (2 steps)
  - Decision tree
  - Troubleshooting
  - Evidence to preserve
  - Capture and reuse without cracking (3 steps)
  - References
  - Verification note
- [Tunneling & Pivoting — Complete Command Reference](`#/p/tunneling`) — workflow · 75 steps · 97 commands
  - Quick Pivoting Decision Tree
  - Network Discovery (6 steps)
  - SSH Tunneling (8 steps)
  - Chisel (8 steps)
  - Ligolo-ng (8 steps)
  - Windows Native Pivoting (7 steps)
  - Socat and Netcat (7 steps)
  - Linux Network Forwarding (6 steps)
  - Metasploit Pivoting (7 steps)
  - Proxychains and SOCKS Routing (6 steps)
  - Additional Tools (5 steps)
  - Complete Practical Scenarios (6 steps)
  - Troubleshooting
  - Cleanup and Rollback (1 steps)
  - Quick Reference Table

## 📚 Reference — `#/g/reference`

Generated lookup material that stays in sync with the commands: tools, packages, status labels and naming traps.

- [Tool Reference — Executables, Packages & Verification Status](`#/p/tool-reference`) — reference · 0 steps · 0 commands
  - Verification status
  - Enumeration & Network
  - SMB & Remote Execution
  - Active Directory & Kerberos
  - Web & TLS
  - Credentials & Cracking
  - Shells, Transfer & Pivoting
  - Windows Host Tools
  - Names that trip people up
  - Assumed present

## Cross-page topic views

- Nmap — `#/s/nmap`
- SMB — `#/s/smb`
- FTP — `#/s/ftp`
- DNS — `#/s/dns`
- HTTP / HTTPS — `#/s/http`
- SSH — `#/s/ssh`
- NFS — `#/s/nfs`
- SMTP — `#/s/smtp`
- SNMP — `#/s/snmp`
- MySQL — `#/s/mysql`
- MSSQL — `#/s/mssql`
- PostgreSQL — `#/s/postgres`
- RDP — `#/s/rdp`
- WinRM — `#/s/winrm`
- IPMI — `#/s/ipmi`
- Active Directory — `#/s/ad`
- TFTP — `#/s/tftp`
- POP3 — `#/s/pop3`
- IMAP — `#/s/imap`
- Oracle TNS — `#/s/oracle`
- Impacket — `#/s/impacket`
- NetExec — `#/s/netexec`
- BloodHound — `#/s/bloodhound`
- Passwords & Hashes — `#/s/passwords`
- Linux PrivEsc — `#/s/linux`
- Windows PrivEsc — `#/s/windows`
- PrivEsc — `#/s/privesc`
- Shells — `#/s/shells`
- File Transfer — `#/s/transfer`
- Pivoting — `#/s/pivoting`
- Exploitation — `#/s/exploitation`
- Content Discovery — `#/s/fuzzing`
- Kerberos — `#/s/kerberos`
- Node Inspector — `#/s/node`
- Exam — `#/s/exam`
- Notes — `#/s/notes`
- Troubleshooting — `#/s/troubleshooting`
