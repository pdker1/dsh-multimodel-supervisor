# Windows/PowerShell acceptance-script test. Never launches or installs DSH.
[CmdletBinding()]
param([Parameter(Mandatory = $true)][string]$BundlePath,
    [string]$NodeCommand = 'node')
$ErrorActionPreference = 'Stop'
$fixture = Join-Path $PSScriptRoot 'fixtures/profile-cli.mjs'
$script = Join-Path $PSScriptRoot 'verify-profile.ps1'
$workRoot = Join-Path (Split-Path $PSScriptRoot) '.acceptance'
New-Item -ItemType Directory -Force -Path $workRoot | Out-Null
$keys = @('DSH_HOME', 'npm_config_offline', 'TEST_DSH_VERSION')
$before = @{}
foreach ($key in $keys) { $before[$key] = [Environment]::GetEnvironmentVariable($key, 'Process') }
function Assert-Restored {
    if ($env:DSH_HOME -ne 'fixture-original-not-a-real-directory' -or $env:npm_config_offline -ne 'false') {
        throw 'Original process environment was not restored.'
    }
}
try {
    Write-Host 'TEST FIXTURE ONLY — no actual DSH CLI, Web or model API.'
    $env:DSH_HOME = 'fixture-original-not-a-real-directory'
    $env:npm_config_offline = 'false'
    $env:TEST_DSH_VERSION = '0.2.2-rc.5'
    & $script -BundlePath $BundlePath -DshCommand $NodeCommand -DshPrefixArgs @($fixture) -WorkRoot $workRoot
    Assert-Restored
    $env:TEST_DSH_VERSION = '0.2.1'
    $denied = $false
    try { & $script -BundlePath $BundlePath -DshCommand $NodeCommand -DshPrefixArgs @($fixture) -WorkRoot $workRoot }
    catch { if ($_.Exception.Message -match 'exactly 0.2.2-rc.5') { $denied = $true } else { throw } }
    if (-not $denied) { throw 'Incompatible version was not rejected.' }
    Assert-Restored
    Write-Host 'PASS: fixture install / remove flow, incompatible-version denial, environment restoration.'
} finally {
    foreach ($key in $keys) { [Environment]::SetEnvironmentVariable($key, $before[$key], 'Process') }
}
