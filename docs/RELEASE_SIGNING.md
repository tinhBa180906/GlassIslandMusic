# Release Signing & Auto-Updater Guide (`tauri-plugin-updater`)

GlassIsland Music uses Tauri v2's `tauri-plugin-updater` with **Ed25519 (Minisign)** signatures so every automatic update is cryptographically verified in Rust before installation (`FR-D03`, `NFR-04`).

> **Security Rule:** NEVER commit `.key` files, private signing keys, or key passwords to Git.

---

## 1. Local Unsigned Builds vs. Signed Release Builds

GlassIsland Music uses a dual-mode Tauri v2 configuration so local developer builds never fail when `TAURI_SIGNING_PRIVATE_KEY` is absent:

| Mode | Command | Updater Artifacts |
| :--- | :--- | :--- |
| **Local Unsigned Build** | `npx tauri build` | Disabled (`createUpdaterArtifacts: false` in `src-tauri/tauri.conf.json`) |
| **Signed CI Release Build** | `npx tauri build --config src-tauri/tauri.release.conf.json` | Enabled (`createUpdaterArtifacts: true` in `src-tauri/tauri.release.conf.json`) |

---

## 2. Generate the Ed25519 Signing Key Pair

Run once on a trusted release workstation:

```powershell
npx tauri signer generate -w $HOME/.tauri/glassisland-music.key
```

This outputs:
- **Private key:** `$HOME/.tauri/glassisland-music.key` (keep strictly offline / in GitHub Secrets).
- **Public key:** `$HOME/.tauri/glassisland-music.key.pub` (safe to embed in `src-tauri/tauri.conf.json`).

---

## 3. Configure the Public Key in `src-tauri/tauri.conf.json`

Paste the **base64 contents** of `glassisland-music.key.pub` into `plugins.updater.pubkey`:

```json
{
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

## 4. Automated GitHub Actions Release Pipeline

The workflow at `.github/workflows/release.yml` automates verification (`tsc`, `node --test`, `cargo fmt`, `cargo clippy -- -D warnings`, `cargo test`) and signed Windows x64 MSI/NSIS builds on every `v*` tag push (or manual `workflow_dispatch`).

Add the following repository secrets in **Settings → Secrets and variables → Actions**:

| Secret Name | Value |
| :--- | :--- |
| `TAURI_SIGNING_PRIVATE_KEY` | Full contents of `$HOME/.tauri/glassisland-music.key` |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Password used when running `npx tauri signer generate` (leave empty if unencrypted) |

When a tag such as `v1.0.0` is pushed, `tauri-apps/tauri-action@v0` runs `tauri build --config src-tauri/tauri.release.conf.json`, signs the `.msi` and NSIS `-setup.exe` installers, and uploads the installers, `.sig` files, and `latest.json` to a draft GitHub Release.
