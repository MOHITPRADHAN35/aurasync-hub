$ErrorActionPreference = "SilentlyContinue"
$repoRoot = Split-Path -Parent $PSScriptRoot
$bridgeDir = Join-Path $repoRoot "bridge"
$bridgeScript = Join-Path $bridgeDir "aurasync_bridge_server.py"

function Test-PortListening([int]$port) {
    return [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
}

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
