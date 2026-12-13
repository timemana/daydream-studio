param(
  [switch]$NoOpen
)

$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
$startScript = Join-Path $PSScriptRoot "start-dev.ps1"
$url = "http://localhost:3000/"
$networkCheckUrl = "http://localhost:3000/api/settings"
$lockPath = Join-Path $projectRoot ".vinext\dev\lock.json"

function Test-DaydreamPage {
  try {
    $response = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 2
    return $response.StatusCode -eq 200
  }
  catch {
    return $false
  }
}

function Test-DaydreamNetwork {
  try {
    $response = Invoke-WebRequest `
      -Uri $networkCheckUrl `
      -Method Post `
      -ContentType "application/json" `
      -Body '{"action":"test"}' `
      -UseBasicParsing `
      -TimeoutSec 15
    return $response.StatusCode -eq 200
  }
  catch {
    return $false
  }
}

function Stop-ExistingDaydreamServer {
  if (-not (Test-Path -LiteralPath $lockPath)) { return }

  try {
    $lock = Get-Content -LiteralPath $lockPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $lockedRoot = [IO.Path]::GetFullPath([string]$lock.cwd).TrimEnd('\')
    $expectedRoot = [IO.Path]::GetFullPath($projectRoot).TrimEnd('\')
    if (-not [string]::Equals($lockedRoot, $expectedRoot, [StringComparison]::OrdinalIgnoreCase)) {
      throw "The running server belongs to a different project."
    }

    $serverPid = [int]$lock.pid
    if ($serverPid -le 0) { throw "The server lock does not contain a valid process ID." }
    $process = Get-Process -Id $serverPid -ErrorAction SilentlyContinue
    if ($process) {
      Stop-Process -Id $serverPid -Force
      $process.WaitForExit(10000) | Out-Null
    }
  }
  catch {
    throw "Unable to safely restart the existing Daydream server: $($_.Exception.Message)"
  }
}

$pageReady = Test-DaydreamPage
$networkReady = $pageReady -and (Test-DaydreamNetwork)

if (-not $networkReady) {
  Stop-ExistingDaydreamServer
  & $startScript | Out-Null

  $deadline = [DateTime]::UtcNow.AddSeconds(45)
  while ([DateTime]::UtcNow -lt $deadline -and -not (Test-DaydreamPage)) {
    Start-Sleep -Milliseconds 500
  }

  if (-not (Test-DaydreamPage)) {
    $errorLog = Join-Path $projectRoot ".dev-server.err.log"
    $details = if (Test-Path $errorLog) {
      (Get-Content $errorLog -Tail 12) -join [Environment]::NewLine
    }
    else {
      "No server error log was created."
    }

    throw "The Daydream page did not start within 45 seconds.`n$details"
  }

  $networkDeadline = [DateTime]::UtcNow.AddSeconds(30)
  while ([DateTime]::UtcNow -lt $networkDeadline -and -not (Test-DaydreamNetwork)) {
    Start-Sleep -Seconds 2
  }

  if (-not (Test-DaydreamNetwork)) {
    throw "The Daydream page started, but its server cannot access the configured model service. Close this window and launch it again from the Windows desktop shortcut."
  }
}

if (-not $NoOpen) {
  Start-Process $url
}

Write-Output $url
