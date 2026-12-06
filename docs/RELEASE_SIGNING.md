# Release Signing & Auto-Updater Guide (`tauri-plugin-updater`)

GlassIsland Music uses Tauri v2's `tauri-plugin-updater` with **Ed25519 (Minisign)** signatures so every automatic update is cryptographically verified in Rust before installation (`FR-D03`, `NFR-04`).

> **Security Rule:** NEVER commit `.key` files, private signing keys, or key passwords to Git.

---

## 1. Generate the Ed25519 Signing Key Pair

Run once on a trusted release workstation:

```powershell
npx tauri signer generate -w $HOME/.tauri/glassisland-music.key
```

This outputs:
- **Private key:** `$HOME/.tauri/glassisland-music.key` (keep strictly offline / in GitHub Secrets).
- **Public key:** `$HOME/.tauri/glassisland-music.key.pub` (safe to embed in `src-tauri/tauri.conf.json`).

---

## 2. Configure the Public Key in `src-tauri/tauri.conf.json`

Paste the **base64 contents** of `glassisland-music.key.pub` into `plugins.updater.pubkey`:

```json
{
  "bundle": {
    "createUpdaterArtifacts": true
  },
  "plugins": {
    "updater": {
      "endpoints": [
        "https://github.com/glassisland-music/glassisland-music/releases/latest/download/latest.json"
      ],
      "pubkey": "<BASE64_PUBLIC_KEY_FROM_KEY_PUB>"
    }
  }
}
```

Until `pubkey` is populated with a valid base64 Ed25519 public key, GlassIsland Music safely returns `UpdateCheckStatus::Unconfigured` (`"Auto-update signing key will be configured in v1.0 release"`) without panicking or showing raw parser errors.

---

## 3. Configure GitHub Actions Secrets (`WBS-4.6`)

Add the following repository secrets in **Settings → Secrets and variables → Actions**:

| Secret Name | Value |
| :--- | :--- |
| `TAURI_SIGNING_PRIVATE_KEY` | Full contents of `$HOME/.tauri/glassisland-music.key` |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Password used when running `npx tauri signer generate` (leave empty if unencrypted) |

During release builds (`npm run tauri build`), Tauri automatically signs the Windows `.msi` / NSIS `.exe` updater bundles and produces `.sig` files alongside `latest.json` for GitHub Releases.
