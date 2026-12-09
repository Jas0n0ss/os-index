# vm-deploy — Windows entry point.
#
#   powershell -ExecutionPolicy Bypass -File .\scripts\deploy.ps1 `
#       -Plan .\plans\windows-11-esxi.json
#   powershell -ExecutionPolicy Bypass -File .\scripts\deploy.ps1 `
#       -Plan .\plans\windows-11-pve.json -DryRun
#
# The same plan, keys and stage order are used by scripts/deploy.sh on Linux
# and macOS.

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [string]$Plan,

    [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

. (Join-Path $PSScriptRoot 'lib/common.ps1')

try {
    Invoke-Plan -PlanPath $Plan -DryRun:$DryRun
} catch {
    [Console]::Error.WriteLine('[error] ' + $_.Exception.Message)
    exit 1
}
