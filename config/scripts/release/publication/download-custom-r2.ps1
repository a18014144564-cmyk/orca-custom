<#
.SYNOPSIS
  Download Orca Reset custom builds from Cloudflare R2 with SHA256 verification.
.EXAMPLE
  .\download-custom-r2.ps1 -Platform windows
  .\download-custom-r2.ps1 -Platform windows -ApplyUpdate
  .\download-custom-r2.ps1 -Platform all -BaseUrl https://dl.example.com
#>
[CmdletBinding()]
param(
  [ValidateSet('windows', 'macos', 'android', 'ios', 'all')]
  [string]$Platform = 'windows',

  [string]$BaseUrl = '',

  [string]$OutDir = '',

  [switch]$ApplyUpdate,

  [switch]$Force
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Resolve-PublicBaseUrl {
  param([string]$Explicit)
  if (-not [string]::IsNullOrWhiteSpace($Explicit)) {
    return $Explicit.Trim().TrimEnd('/')
  }
  if (-not [string]::IsNullOrWhiteSpace($env:ORCA_R2_PUBLIC_BASE_URL)) {
    return $env:ORCA_R2_PUBLIC_BASE_URL.Trim().TrimEnd('/')
  }
  $configCandidates = @(
    (Join-Path $PSScriptRoot 'r2-config.json'),
    'D:\orca\releases\r2-config.json'
  )
  foreach ($candidate in $configCandidates) {
    if (Test-Path -LiteralPath $candidate) {
      $cfg = Get-Content -LiteralPath $candidate -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($cfg.publicBaseUrl -and -not [string]::IsNullOrWhiteSpace($cfg.publicBaseUrl)) {
        return $cfg.publicBaseUrl.Trim().TrimEnd('/')
      }
    }
  }
  throw "Missing R2 public base URL. Pass -BaseUrl <url>, set ORCA_R2_PUBLIC_BASE_URL, or configure publicBaseUrl in r2-config.json."
}

function Resolve-OutputDir {
  param([string]$Explicit)
  if (-not [string]::IsNullOrWhiteSpace($Explicit)) {
    return $Explicit
  }
  if (Test-Path -LiteralPath 'D:\orca\releases') {
    return 'D:\orca\releases'
  }
  return (Get-Location).Path
}

function Get-FileSha256Lower {
  param([string]$Path)
  return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Invoke-FastDownload {
  param(
    [string]$Url,
    [string]$DestPath
  )
  $aria2 = Get-Command aria2c -ErrorAction SilentlyContinue
  if ($aria2) {
    $dir = Split-Path -Parent $DestPath
    $file = Split-Path -Leaf $DestPath
    Write-Host "[r2] downloading via aria2c (16 connections): $file"
    & $aria2.Source -x 16 -s 16 -k 1M --continue=true --auto-file-renaming=false --allow-overwrite=true -d $dir -o $file $Url
    if ($LASTEXITCODE -ne 0) {
      throw "aria2c failed with exit code $LASTEXITCODE"
    }
    return
  }

  $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
  if ($curl) {
    Write-Host "[r2] downloading via curl.exe: $(Split-Path -Leaf $DestPath)"
    & $curl.Source -fL --retry 5 --retry-delay 2 -C - -o $DestPath $Url
    if ($LASTEXITCODE -ne 0) {
      throw "curl.exe failed with exit code $LASTEXITCODE"
    }
    return
  }

  Write-Host "[r2] downloading via Invoke-WebRequest: $(Split-Path -Leaf $DestPath)"
  Invoke-WebRequest -Uri $Url -OutFile $DestPath -UseBasicParsing
}

function Download-PlatformAsset {
  param(
    [string]$TargetPlatform,
    [string]$ResolvedBaseUrl,
    [string]$ResolvedOutDir,
    [bool]$ForceDownload
  )
  $node = Get-Command node -ErrorAction SilentlyContinue
  $nodeDownloader = @(
    (Join-Path $PSScriptRoot 'download-custom-r2.mjs'),
    'D:\orca\releases\download-custom-r2.mjs'
  ) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1

  if ($node -and $nodeDownloader) {
    $jsonTmp = Join-Path $env:TEMP ("orca-r2-" + [guid]::NewGuid().ToString('N').Substring(0, 8) + '.json')
    try {
      $nodeArgs = @(
        $nodeDownloader,
        '--platform', $TargetPlatform,
        '--base-url', $ResolvedBaseUrl,
        '--out-dir', $ResolvedOutDir,
        '--json-out', $jsonTmp
      )
      if ($ForceDownload) { $nodeArgs += '--force' }
      & $node.Source @nodeArgs | Out-Host
      if ($LASTEXITCODE -ne 0) {
        throw "Parallel R2 downloader failed with exit code $LASTEXITCODE"
      }
      $items = Get-Content -LiteralPath $jsonTmp -Raw -Encoding UTF8 | ConvertFrom-Json
      $item = if ($items -is [System.Array]) { $items[0] } else { $items }
      return [pscustomobject]@{
        Platform = $item.platform
        Tag      = $item.tag
        Path     = $item.path
        Sha256   = $item.sha256
      }
    } finally {
      Remove-Item -LiteralPath $jsonTmp -Force -ErrorAction SilentlyContinue
    }
  }

  $manifestUrl = "$ResolvedBaseUrl/latest/$TargetPlatform.json"
  Write-Host "[r2] fetching manifest: $manifestUrl"
  $manifest = Invoke-RestMethod -Uri $manifestUrl -TimeoutSec 20 -UseBasicParsing
  if (-not $manifest.url -or -not $manifest.filename -or -not $manifest.sha256) {
    throw "Invalid manifest returned by $manifestUrl"
  }

  if (-not (Test-Path -LiteralPath $ResolvedOutDir)) {
    New-Item -ItemType Directory -Path $ResolvedOutDir -Force | Out-Null
  }

  $destPath = Join-Path $ResolvedOutDir $manifest.filename
  $expectedHash = $manifest.sha256.ToLowerInvariant()

  if (-not $ForceDownload -and (Test-Path -LiteralPath $destPath)) {
    $existingHash = Get-FileSha256Lower -Path $destPath
    if ($existingHash -eq $expectedHash) {
      Write-Host "[r2] already up-to-date and verified: $destPath"
      return [pscustomobject]@{
        Platform = $TargetPlatform
        Tag      = $manifest.tag
        Path     = $destPath
        Sha256   = $expectedHash
      }
    }
    Write-Host "[r2] local file hash differs, re-downloading: $destPath"
  }

  Invoke-FastDownload -Url $manifest.url -DestPath $destPath

  $actualHash = Get-FileSha256Lower -Path $destPath
  if ($actualHash -ne $expectedHash) {
    Remove-Item -LiteralPath $destPath -Force -ErrorAction SilentlyContinue
    throw "SHA256 mismatch for $($manifest.filename): expected $expectedHash, got $actualHash"
  }

  Write-Host "[r2] verified OK ($($manifest.tag)): $destPath"
  return [pscustomobject]@{
    Platform = $TargetPlatform
    Tag      = $manifest.tag
    Path     = $destPath
    Sha256   = $actualHash
  }
}

function Invoke-WindowsSilentUpdate {
  param(
    [string]$InstallerPath,
    [string]$Tag,
    [string]$LogDir
  )
  $env:ORCA_BACKGROUND_LAUNCH = '1'
  $app = "$env:LOCALAPPDATA\Programs\orca\OrcaReset.exe"
  $cli = "$env:LOCALAPPDATA\Programs\orca\resources\bin\orca.exe"
  $logPath = Join-Path $LogDir 'win-update.log'

  function Write-UpdateLog([string]$message) {
    Add-Content -LiteralPath $logPath -Value "[$(Get-Date -Format s)] $Tag $message" -Encoding UTF8
  }

  Write-UpdateLog "Starting silent update from $InstallerPath"
  $install = Start-Process -FilePath $InstallerPath -ArgumentList '--updated', '/S' -WindowStyle Hidden -PassThru -Wait
  Write-UpdateLog "Installer exit $($install.ExitCode)"
  if ($install.ExitCode -ne 0) {
    throw "Windows installer failed with exit code $($install.ExitCode)"
  }

  Start-Sleep -Seconds 5
  $running = Get-Process OrcaReset -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $app }
  if (-not $running -and (Test-Path -LiteralPath $app)) {
    Start-Process -FilePath $app -WindowStyle Hidden
  }

  if (Test-Path -LiteralPath $cli) {
    for ($attempt = 0; $attempt -lt 16; $attempt++) {
      Start-Sleep -Seconds 4
      $version = (& $cli --version 2>$null) -join ''
      $state = & $cli status 2>$null
      if ($state -contains 'runtimeState: ready' -and $state -contains 'graphState: ready') {
        Write-UpdateLog "Verified $version, runtime and graph ready"
        Write-Host "[r2] Windows update applied and verified ($version)"
        return
      }
    }
    Write-UpdateLog "Update installed; runtime readiness check timed out"
  }
}

$resolvedBaseUrl = Resolve-PublicBaseUrl -Explicit $BaseUrl
$resolvedOutDir = Resolve-OutputDir -Explicit $OutDir

$targets = if ($Platform -eq 'all') { @('windows', 'macos', 'android', 'ios') } else { @($Platform) }
$results = @()

foreach ($target in $targets) {
  $results += Download-PlatformAsset -TargetPlatform $target -ResolvedBaseUrl $resolvedBaseUrl -ResolvedOutDir $resolvedOutDir -ForceDownload:$Force
}

if ($ApplyUpdate) {
  $winResult = $results | Where-Object { $_.Platform -eq 'windows' } | Select-Object -First 1
  if (-not $winResult) {
    throw '-ApplyUpdate requires downloading the windows platform.'
  }
  Invoke-WindowsSilentUpdate -InstallerPath $winResult.Path -Tag $winResult.Tag -LogDir $resolvedOutDir
}
