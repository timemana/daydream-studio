$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
$nodePath = "C:\Program Files\nodejs\node.exe"
$cliPath = Join-Path $projectRoot "node_modules\vinext\dist\cli.js"
$stdoutPath = Join-Path $projectRoot ".dev-server.out.log"
$stderrPath = Join-Path $projectRoot ".dev-server.err.log"

$startInfo = [System.Diagnostics.ProcessStartInfo]::new()
$startInfo.FileName = Join-Path $env:SystemRoot "System32\cmd.exe"
$startInfo.Arguments = "/d /c `"`"$nodePath`" `"$cliPath`" dev --host 127.0.0.1 1>`"$stdoutPath`" 2>`"$stderrPath`"`""
$startInfo.WorkingDirectory = $projectRoot
$startInfo.UseShellExecute = $false
$startInfo.CreateNoWindow = $true

$process = [System.Diagnostics.Process]::new()
$process.StartInfo = $startInfo
if (-not $process.Start()) { throw "Unable to start development server" }
$process.Id
