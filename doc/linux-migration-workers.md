# PingMail Linux Migration Workers (`.pst` & `.msg`)

## Current Architecture Status

- **Rust Mail Engine (`engine/`)**: Handles internal mail delivery (`POST /internal/mail/deliver`), spam evaluation, DKIM, and queue stats. It does **not** include `readpst` or `extract-msg`.
- **Next.js Control Plane (`web/`)**:
  - Directly parses and imports **PingMail JSON, MBOX, EML, ZIP, TAR, GZ, and Maildir** without external tools (`src/lib/universal-import.ts`, `src/app/api/v1/mail/import/route.ts`).
  - Detects **Outlook `.pst`** (`!BDN` magic header) and **Outlook `.msg`** (OLE2 magic header) and requires `readpst` (`libpst`) and Python `extract-msg` on the Linux host to convert them into EML/MBOX.

## Quick Auto-Install (All Major Linux Distros)

Run on your Linux mail/control-plane server:

```bash
sudo bash scripts/install-migration-workers.sh
```

### Supported Distributions
| Distribution | Package Manager | PST Package | Python / `extract-msg` |
|---|---|---|---|
| Ubuntu / Debian | `apt-get` | `pst-utils` (`readpst`) | `/opt/pingmail/migration-venv` |
| RHEL / Rocky / Alma / CentOS | `dnf` / `yum` + EPEL | `libpst` (`readpst`) | `/opt/pingmail/migration-venv` |
| Fedora | `dnf` | `libpst` (`readpst`) | `/opt/pingmail/migration-venv` |
| Alpine Linux | `apk` | `libpst` (`readpst`) | `/opt/pingmail/migration-venv` |
| Arch / Manjaro | `pacman` | `libpst` (`readpst`) | `/opt/pingmail/migration-venv` |

> Uses an isolated Python virtual environment at `/opt/pingmail/migration-venv` and installs a wrapper at `/usr/local/bin/pingmail-extract-msg` so PEP 668 (`externally-managed-environment`) on Ubuntu 24.04+ and Debian 12+ works cleanly.

## Manual Verification

```bash
readpst -V
pingmail-extract-msg --help
```

## Notes on `.pst` and `.msg` Conversion

1. `readpst -e -o <out_dir> <file.pst>` extracts Outlook `.pst` folders into standard `.eml` files.
2. `pingmail-extract-msg --eml -o <out_dir> <file.msg>` converts Outlook `.msg` files into standard `.eml` files.
3. Temporary extraction directories should always be cleaned up after import.
