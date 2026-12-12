$ErrorActionPreference = "SilentlyContinue"
$repoRoot = Split-Path -Parent $PSScriptRoot
$bridgeDir = Join-Path $repoRoot "bridge"
$bridgeScript = Join-Path $bridgeDir "aurasync_bridge_server.py"

function Test-PortListening([int]$port) {
    return [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
}

function Stop-OutdatedAuraSyncBridge {
    $listener = Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if (-not $listener) { return }

    $bridgeProcessId = $listener.OwningProcess
    $process = Get-CimInstance Win32_Process -Filter "ProcessId = $bridgeProcessId" -ErrorAction SilentlyContinue
    $scriptPattern = '(?:^|\s)"?' + [regex]::Escape($bridgeScript) + '(?:"|\s|$)'
    if ($process.Name -notmatch '^pythonw?\.exe$' -or $process.CommandLine -notmatch $scriptPattern) {
        return
    }

    $runtime = Get-Process -Id $bridgeProcessId -ErrorAction SilentlyContinue
    $bridgeSources = Get-ChildItem -LiteralPath $bridgeDir -File | Where-Object {
        $_.Extension -eq '.py' -or $_.Name -eq 'keybloom_presets.json'
    }
    $newestSource = $bridgeSources | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
    if (-not $runtime -or -not $newestSource -or $runtime.StartTime.ToUniversalTime() -ge $newestSource.LastWriteTimeUtc) {
        return
    }

    try {
        Invoke-RestMethod -Uri 'http://127.0.0.1:8765/api/reset' -Method Post -ContentType 'application/json' -Body '{}' -TimeoutSec 2 |
            Out-Null
    } catch {
        # The verified bridge may already be shutting down.
    }
    Stop-Process -InputObject $runtime -ErrorAction SilentlyContinue
    for ($attempt = 0; $attempt -lt 15 -and (Test-PortListening 8765); $attempt++) {
        Start-Sleep -Milliseconds 120
    }
}

Stop-OutdatedAuraSyncBridge

if (-not (Test-PortListening 8765)) {
    $pythonw = (Get-Command pythonw.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source)
    if (-not $pythonw) {
        $python = (Get-Command python.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source)
        if ($python) {
            $cand = Join-Path (Split-Path $python) "pythonw.exe"
            if (Test-Path $cand) { $pythonw = $cand } else { $pythonw = $python }
        }
    }
    if ($pythonw -and (Test-Path $bridgeScript)) {
        Start-Process -FilePath $pythonw -ArgumentList "`"$bridgeScript`"" -WorkingDirectory $bridgeDir -WindowStyle Hidden | Out-Null
    }
}

if ($args -contains "--bridge-only") {
    exit 0
}

if (-not (Test-PortListening 5179)) {
    $pkgJson = Join-Path $repoRoot "package.json"
    if (Test-Path $pkgJson) {
        Start-Process -FilePath "cmd.exe" -ArgumentList "/c npx vite dev --host 127.0.0.1 --port 5179 --strictPort" -WorkingDirectory $repoRoot -WindowStyle Hidden | Out-Null
    }
}

for ($i = 0; $i -lt 50; $i++) {
    if (Test-PortListening 5179) { break }
    Start-Sleep -Milliseconds 300
}

Start-Process "http://127.0.0.1:5179" | Out-Null
