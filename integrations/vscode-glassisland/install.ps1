$ErrorActionPreference = "Stop"

$SourceDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ExtFolderName = "glassisland.glassisland-live-activities-4.0.0"

$Targets = @(
    @{ Name = "VS Code"; Root = Join-Path $env:USERPROFILE ".vscode\extensions"; AlwaysInstall = $true },
    @{ Name = "Cursor";  Root = Join-Path $env:USERPROFILE ".cursor\extensions"; AlwaysInstall = $false }
)

$InstalledCount = 0

foreach ($Target in $Targets) {
    if ($Target.AlwaysInstall -or (Test-Path $Target.Root)) {
        if (-not (Test-Path $Target.Root)) {
            New-Item -ItemType Directory -Path $Target.Root -Force | Out-Null
        }
        $DestDir = Join-Path $Target.Root $ExtFolderName
        if (Test-Path $DestDir) {
            Remove-Item -Path $DestDir -Recurse -Force
        }
        New-Item -ItemType Directory -Path $DestDir -Force | Out-Null

        Get-ChildItem -Path $SourceDir -File | Where-Object {
            $_.Name -notlike "*.test.js"
        } | ForEach-Object {
            Copy-Item -Path $_.FullName -Destination (Join-Path $DestDir $_.Name) -Force
        }

        Write-Host "[OK] Installed GlassIsland Live Activities into $($Target.Name): $DestDir" -ForegroundColor Green
        $InstalledCount++
    }
}

if ($InstalledCount -gt 0) {
    Write-Host ""
    Write-Host "Next step: Reload your VS Code / Cursor window (Ctrl+Shift+P -> Developer: Reload Window)." -ForegroundColor Cyan
}
