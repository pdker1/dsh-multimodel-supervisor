<#
  Verify an actual installed DSH CLI can add/remove our existing tarball and
  compose its config, in a unique, throwaway DSH_HOME. No host installation,
  model requests, profile replacement, build scripts or online dependency
  downloads are requested. Requires an already trusted DSH 0.2.2-rc.5 and
  pnpm with a populated offline store. Not an actual LLM or Web interaction test.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$BundlePath,
    [string]$DshCommand = 'dsh',
    [string[]]$DshPrefixArgs = @(),
    [string]$WorkRoot = [IO.Path]::GetTempPath()
)
$ErrorActionPreference = 'Stop'
$bundle = Get-Item -LiteralPath $BundlePath
if ($bundle.PSIsContainer -or $bundle.Name -ne 'dsh-multimodel-supervisor-0.1.0.tgz') {
    throw 'Pass the exact local archive produced by npm run verify:bundle.'
}
$archiveManifest = (& tar -xOf $bundle.FullName package/package.json) -join "`n"
if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect the bundle archive.' }
$manifest = $archiveManifest | ConvertFrom-Json
if ($manifest.name -ne 'dsh-multimodel-supervisor' -or $manifest.version -ne '0.1.0' -or $manifest.engines.dsh -ne '0.2.2-rc.5') {
    throw 'Unexpected package name/version or DSH compatibility.'
}
$parent = (Get-Item -LiteralPath $WorkRoot).FullName
$run = Join-Path $parent ('dsh-supervisor-acceptance-' + [guid]::NewGuid().ToString('N'))
if (Test-Path -LiteralPath $run) { throw 'Unexpected existing run directory.' }
New-Item -ItemType Directory -Path $run | Out-Null
$isolatedHome = Join-Path $run 'home'
$profile = Join-Path $isolatedHome 'profiles/web/package.json'
$name = 'dsh-multimodel-supervisor'
$envNames = @('DSH_HOME', 'npm_config_offline', 'npm_config_ignore_scripts', 'npm_config_audit', 'npm_config_fund', 'npm_config_update_notifier',
    'npm_config_store_dir', 'npm_config_node_linker', 'npm_config_package_import_method', 'npm_config_auto_install_peers')
$previous = @{}
foreach ($key in $envNames) { $previous[$key] = [Environment]::GetEnvironmentVariable($key, 'Process') }

function Invoke-DshChecked([string]$Label, [string[]]$DshArguments) {
    $log = Join-Path $run "$Label.txt"
    & $DshCommand @DshPrefixArgs @DshArguments 2>&1 | Out-File -LiteralPath $log -Encoding UTF8
    if ($LASTEXITCODE -ne 0) { throw "DSH step '$Label' failed. Inspect $log; do not bypass offline/version checks." }
    Write-Host "PASS: $Label"
    return (Get-Content -LiteralPath $log -Raw -Encoding UTF8)
}

function Assert-Profile([bool]$Expected) {
    $actual = Get-Content -LiteralPath $profile -Raw -Encoding UTF8 | ConvertFrom-Json
    $hasDependency = $null -ne $actual.dependencies -and $null -ne $actual.dependencies.PSObject.Properties[$name]
    $hasBundle = @($actual.dsh.profile.bundles) -contains $name
    if ($hasDependency -ne $Expected -or $hasBundle -ne $Expected) {
        throw "Unexpected profile dependency or bundle layer registration (expected $Expected)."
    }
}

try {
    $env:DSH_HOME = $isolatedHome
    $env:npm_config_offline = 'true'
    $env:npm_config_ignore_scripts = 'true'
    $env:npm_config_audit = 'false'
    $env:npm_config_fund = 'false'
    $env:npm_config_update_notifier = 'false'
    # Keep the store within this profile. Windows may deny pnpm's directory links.
    $env:npm_config_store_dir = '.pnpm-store'
    $env:npm_config_node_linker = 'hoisted'
    $env:npm_config_package_import_method = 'copy'
    $env:npm_config_auto_install_peers = 'false'
    $version = Invoke-DshChecked '00-version' @('--version')
    if ($version.Trim() -ne '0.2.2-rc.5') { throw 'The DSH CLI must be exactly 0.2.2-rc.5; no exemption is allowed.' }
    $null = Invoke-DshChecked '01-baseline' @('--profile', 'web', '--dump-default-config')
    Assert-Profile $false
    $spec = 'file:' + $bundle.FullName.Replace('\', '/')
    $null = Invoke-DshChecked '02-install' @('plugin', '--profile', 'web', 'add', $spec, '--offline', '--ignore-scripts')
    Assert-Profile $true
    $config = Invoke-DshChecked '03-installed-config' @('--profile', 'web', '--dump-config')
    if ($config -notmatch '(?m)^\s*(?:-\s*)?id:\s+multimodel-supervisor\s*$') { throw 'Plugin row missing from composed config.' }
    # pnpm 10 remove reads npm_config_ignore_scripts but rejects the CLI flag.
    $null = Invoke-DshChecked '04-uninstall' @('plugin', '--profile', 'web', 'remove', $name)
    Assert-Profile $false
    $config = Invoke-DshChecked '05-removed-config' @('--profile', 'web', '--dump-config')
    if ($config -match '(?m)^\s*(?:-\s*)?id:\s+multimodel-supervisor\s*$') { throw 'Plugin row remains after removal.' }
    Write-Host "PASS: isolated profile install / composed config / uninstall. Evidence: $run"
    Write-Host 'No model call or live Web host test was performed.'
} finally {
    foreach ($key in $envNames) { [Environment]::SetEnvironmentVariable($key, $previous[$key], 'Process') }
    Write-Host "Evidence directory retained (safe to inspect): $run"
}
