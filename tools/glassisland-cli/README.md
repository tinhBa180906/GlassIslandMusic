# GlassIsland Live Activities CLI & Local API (`v3.8.0`)

GlassIsland Music exposes a strictly loopback-only (`127.0.0.1:17845`) HTTP & RFC 6455 WebSocket API so any local script, IDE task, CI poller, or transfer tool can display live progress directly on your Dynamic Island notch.

## Endpoints

| Protocol | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `http://127.0.0.1:17845/v1/health` | Check server health & active count |
| `GET` | `http://127.0.0.1:17845/v1/activities` | List active Live Activities |
| `POST` | `http://127.0.0.1:17845/v1/activities/upsert` | Create or update an activity |
| `DELETE` | `http://127.0.0.1:17845/v1/activities/:id` | Dismiss a specific activity |
| `POST` | `http://127.0.0.1:17845/v1/activities/clear` | Clear all activities |
| `WS` | `ws://127.0.0.1:17845/v1/ws` | Push `{ "action": "upsert" | "remove" | "clear", ... }` & subscribe to live updates |

---

## Copy-Paste Integration Examples

### 1. VS Code Build / Compile Task Wrapper
Wrap any build command with live elapsed time and automatic green/red completion status:
```powershell
node tools/glassisland-cli/glassisland.mjs run --title "Vite Build" --icon terminal -- npm run build
```

### 2. GitHub Actions Workflow Status Push
```powershell
node tools/glassisland-cli/glassisland.mjs push `
  --id "gh-ci-main" --source "github-actions" --icon git `
  --title "Deploy Production" --status "Running" --progress 60 --ttl 180
```

### 3. Meeting Countdown Push
```powershell
.\tools\glassisland-cli\glassisland.ps1 -Action push `
  -Id "standup" -Source "calendar" -Icon calendar `
  -Title "Daily Standup" -Status "In 5m" -State warning -TtlSeconds 300
```

### 4. LAN File Transfer Progress (HTTP or WebSocket JSON)
```json
{
  "action": "upsert",
  "activity": {
    "id": "lan-copy-1",
    "source": "lan-transfer",
    "title": "Sending release.zip",
    "subtitle": "192.168.1.42",
    "statusText": "42 MB/s",
    "progress": 68,
    "state": "active",
    "icon": "upload",
    "accentColor": "#38BDF8",
    "ttlSeconds": 60
  }
}
```
