<#
.SYNOPSIS
  GlassIsland Music — Native PowerShell Live Activities Helper (`FEAT-3.8.0`).
.EXAMPLE
  .\glassisland.ps1 -Action push -Id "build-1" -Title "Cargo Build" -Progress 45 -Status "45%" -Icon terminal
  .\glassisland.ps1 -Action done -Id "build-1" -Title "Build Complete"
  .\glassisland.ps1 -Action clear -Id "build-1"
#>
param(
  [ValidateSet("push", "done", "clear", "health")]
  [string]$Action = "health",
  [string]$Id = "ps-task",
  [string]$Title = "Task Running",
  [string]$Subtitle = "",
  [string]$Status = "",
  [Nullable[double]]$Progress = $null,
  [ValidateSet("active", "success", "warning", "error")]
  [string]$State = "active",
  [ValidateSet("terminal", "git", "upload", "download", "calendar", "cpu", "sparkles", "bell")]
  [string]$Icon = "terminal",
  [string]$Source = "powershell",
  [string]$AccentColor = "",
  [int]$TtlSeconds = 120,
  [string]$BaseUrl = "http://127.0.0.1:17845"
)

$ErrorActionPreference = "Stop"
$root = $BaseUrl.TrimEnd("/")

switch ($Action) {
  "health" {
    Invoke-RestMethod -Uri "$root/v1/health" -Method Get | ConvertTo-Json -Compress
  }
  "clear" {
    if ($Id -and $PSBoundParameters.ContainsKey("Id")) {
      Invoke-RestMethod -Uri "$root/v1/activities/$Id" -Method Delete | ConvertTo-Json -Compress
    } else {
      Invoke-RestMethod -Uri "$root/v1/activities/clear" -Method Post -ContentType "application/json" -Body "{}" | ConvertTo-Json -Compress
    }
  }
  "done" {
    $payload = @{
      id = $Id
      source = $Source
      title = if ($PSBoundParameters.ContainsKey("Title")) { $Title } else { "Complete" }
      statusText = if ($Status) { $Status } else { "Done" }
      progress = 100
      state = "success"
      icon = $Icon
      accentColor = "#30D158"
      ttlSeconds = if ($PSBoundParameters.ContainsKey("TtlSeconds")) { $TtlSeconds } else { 4 }
    } | ConvertTo-Json -Compress
    Invoke-RestMethod -Uri "$root/v1/activities/upsert" -Method Post -ContentType "application/json" -Body $payload | ConvertTo-Json -Compress
  }
  "push" {
    $body = @{
      id = $Id
      source = $Source
      title = $Title
      state = $State
      icon = $Icon
      ttlSeconds = $TtlSeconds
    }
    if ($Subtitle) { $body.subtitle = $Subtitle }
    if ($Status) { $body.statusText = $Status }
    if ($null -ne $Progress) { $body.progress = $Progress }
    if ($AccentColor) { $body.accentColor = $AccentColor }
    $json = $body | ConvertTo-Json -Compress
    Invoke-RestMethod -Uri "$root/v1/activities/upsert" -Method Post -ContentType "application/json" -Body $json | ConvertTo-Json -Compress
  }
}
