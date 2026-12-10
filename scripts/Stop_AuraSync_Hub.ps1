$ErrorActionPreference = "SilentlyContinue"
foreach ($port in @(8765, 5179)) {
    Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
        Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue
    }
}
Write-Output "AuraSync Hub background bridge (8765) and web server (5179) stopped."
