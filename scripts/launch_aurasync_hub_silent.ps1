$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
$bridgeDir = Join-Path $repoRoot "bridge"
$bridgeScript = Join-Path $bridgeDir "aurasync_bridge_server.py"
$bridgeUrl = "http://127.0.0.1:8765/api/status"
$webUrl = "http://127.0.0.1:5179"
$bridgeOnly = $args -contains "--bridge-only"
$showErrors = $args -contains "--show-errors"
$openBrowser = $args -notcontains "--no-browser"

function Test-PortListening([int]$port) {
    $listeners = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    return [bool]($listeners | Where-Object {
        $_.Port -eq $port -and $_.Address.ToString() -in @("127.0.0.1", "0.0.0.0", "::")
    })
}

function Test-BridgeReady {
    try {
        $status = Invoke-RestMethod -Uri $bridgeUrl -TimeoutSec 2
        return $status.keybloomProtocol -eq 1 -and $status.PSObject.Properties.Name -contains "availableDevices"
    } catch {
        return $false
    }
}

function Test-WebReady {
    try {
        $page = Invoke-WebRequest -Uri $webUrl -UseBasicParsing -TimeoutSec 2
        return $page.Content -match '<title>AuraSync Hub\b'
    } catch {
        return $false
    }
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

function Wait-Service($worker, [string]$label, [scriptblock]$ready, [string]$errorLog, [int]$timeoutSeconds) {
    $until = (Get-Date).AddSeconds($timeoutSeconds)
    do {
        if (& $ready) { return }
        if ($worker.HasExited) {
            throw "$label stopped during startup. See $errorLog. Run Setup_AuraSync_Hub.bat if dependencies are missing."
        }
        Start-Sleep -Milliseconds 300
    } while ((Get-Date) -lt $until)
    throw "$label did not become ready within $timeoutSeconds seconds. See $errorLog."
}

function Start-ServiceProcess([string]$label, [string]$exe, [string[]]$arguments, [string]$directory, [scriptblock]$ready, [int]$timeoutSeconds) {
    $folder = Join-Path ([Environment]::GetFolderPath("LocalApplicationData")) "AuraSync\Logs"
    New-Item -ItemType Directory -Path $folder -Force | Out-Null
    $stdout = Join-Path $folder "$label-$PID.out.log"
    $stderr = Join-Path $folder "$label-$PID.err.log"
    $worker = Start-Process -FilePath $exe -ArgumentList $arguments -WorkingDirectory $directory `
        -WindowStyle Hidden -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
    try {
        Wait-Service $worker "AuraSync $label" $ready $stderr $timeoutSeconds
        return $worker
    } catch {
        if (-not $worker.HasExited) { Stop-Process -InputObject $worker -ErrorAction SilentlyContinue }
        throw
    }
}

$newBridge = $null
try {
    $webRunning = $false
    if (-not $bridgeOnly -and (Test-PortListening 5179)) {
        $webRunning = Test-WebReady
        if (-not $webRunning) { throw "Port 5179 is in use by another program. Close that program and try again." }
    }
    if (-not $bridgeOnly -and -not $webRunning) {
        $vite = Join-Path $repoRoot "node_modules\vite\bin\vite.js"
        $node = Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $node) { throw "Node.js 22.12 or newer is required. Install Node.js, then run Setup_AuraSync_Hub.bat." }
        if (-not (Test-Path -LiteralPath $vite -PathType Leaf)) { throw "AuraSync dependencies are missing. Run Setup_AuraSync_Hub.bat first." }
    }

    Stop-OutdatedAuraSyncBridge
    if (Test-PortListening 8765) {
        if (-not (Test-BridgeReady)) { throw "Port 8765 is in use and is not responding as the AuraSync bridge. Close the program using it and try again." }
    } else {
        $python = Get-Command python.exe -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $python) { throw "Python 3.10 or newer is required. Install Python, then run Setup_AuraSync_Hub.bat." }
        if (-not (Test-Path -LiteralPath $bridgeScript -PathType Leaf)) { throw "AuraSync bridge files are missing. Extract the complete AuraSync ZIP first." }
        $newBridge = Start-ServiceProcess "bridge" $python.Source @("-u", "`"$bridgeScript`"") $bridgeDir ${function:Test-BridgeReady} 25
    }
    if (-not $bridgeOnly) {
        if (-not $webRunning) {
            Start-ServiceProcess "web" $node.Source @("`"$vite`"", "dev", "--host", "127.0.0.1", "--port", "5179", "--strictPort") $repoRoot ${function:Test-WebReady} 45 | Out-Null
        }
        if ($openBrowser) { Start-Process $webUrl | Out-Null }
    }
} catch {
    $reason = $_.Exception.Message
    if ($newBridge -and -not $newBridge.HasExited) {
        Stop-Process -InputObject $newBridge -ErrorAction SilentlyContinue
    }
    [Console]::Error.WriteLine($reason)
    if ($showErrors) {
        $dialog = New-Object -ComObject WScript.Shell
        $dialog.Popup($reason, 0, "AuraSync could not start", 16) | Out-Null
    }
    exit 1
}
