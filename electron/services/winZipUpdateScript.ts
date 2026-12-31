// Keep the update helper testable without starting or replacing Electron.
export const winZipUpdateScript = String.raw`$ErrorActionPreference = 'Stop'
$pidToWait = [int]$env:DESKISLE_UPD_PID
$src = $env:DESKISLE_UPD_SRC
$dir = $env:DESKISLE_UPD_DIR
$stage = $env:DESKISLE_UPD_STAGE
$bak = "$stage-bak"
$launch = $env:DESKISLE_UPD_LAUNCH
for ($i = 0; $i -lt 50; $i++) {
  if (-not (Get-Process -Id $pidToWait -ErrorAction SilentlyContinue)) { break }
  Start-Sleep -Milliseconds 500
}
Start-Sleep -Milliseconds 500
if ((Test-Path -LiteralPath $stage) -or (Test-Path -LiteralPath $bak)) { throw "Stage already exists" }
[System.IO.Directory]::CreateDirectory($stage) | Out-Null
[System.IO.Directory]::CreateDirectory($bak) | Out-Null
$extracted = $false
try {
  & tar.exe -xf $src -C $stage 2>$null
  if ($LASTEXITCODE -eq 0) { $extracted = $true }
} catch {}
if (-not $extracted) {
  Expand-Archive -LiteralPath $src -DestinationPath $stage -Force
}
$payloadRoot = $stage
$stageItems = @(Get-ChildItem -LiteralPath $stage -Force)
if ($stageItems.Count -eq 1 -and $stageItems[0].PSIsContainer) {
  $innerExe = Join-Path $stageItems[0].FullName (Split-Path -Leaf $launch)
  if (Test-Path -LiteralPath $innerExe) { $payloadRoot = $stageItems[0].FullName }
}
$files = @(Get-ChildItem -LiteralPath $payloadRoot -Recurse -File -Force)
$changes = New-Object System.Collections.Stack
$entryPoint = Join-Path $payloadRoot (Split-Path -Leaf $launch)
if (-not (Test-Path -LiteralPath $entryPoint -PathType Leaf)) { throw "Missing application executable" }
try {
  foreach ($f in $files) {
    $rel = $f.FullName.Substring($payloadRoot.Length).TrimStart("\", "/")
    $destFile = Join-Path $dir $rel
    $destParent = Split-Path -Parent $destFile
    if (-not (Test-Path -LiteralPath $destParent)) {
      [System.IO.Directory]::CreateDirectory($destParent) | Out-Null
    }
    $existed = Test-Path -LiteralPath $destFile
    if ($existed) {
      $bakFile = Join-Path $bak $rel
      $bakParent = Split-Path -Parent $bakFile
      if (-not (Test-Path -LiteralPath $bakParent)) {
        [System.IO.Directory]::CreateDirectory($bakParent) | Out-Null
      }
      Copy-Item -LiteralPath $destFile -Destination $bakFile -Force
    }
    $changes.Push(@{ Rel = $rel; Existed = $existed })
    $written = $false
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
      try {
        Copy-Item -LiteralPath $f.FullName -Destination $destFile -Force
        $written = $true
        break
      } catch {
        Start-Sleep -Milliseconds 300
      }
    }
    if (-not $written) { throw "Failed to replace $rel" }
  }
  Start-Process -FilePath $launch -ErrorAction Stop
  Remove-Item -LiteralPath $bak -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $src -Force -ErrorAction SilentlyContinue
} catch {
  $restored = $true
  foreach ($change in $changes) {
    $rel = $change.Rel
    $destFile = Join-Path $dir $rel
    $bakFile = Join-Path $bak $rel
    try {
      if ($change.Existed) {
        Copy-Item -LiteralPath $bakFile -Destination $destFile -Force -ErrorAction Stop
      } elseif (Test-Path -LiteralPath $destFile -PathType Leaf) {
        Remove-Item -LiteralPath $destFile -Force -ErrorAction Stop
      }
    } catch { $restored = $false }
  }
  if (-not $restored) { throw "Rollback incomplete. Backup retained at $bak" }
  Remove-Item -LiteralPath $bak -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
  if ($launch -and (Test-Path -LiteralPath $launch)) { Start-Process -FilePath $launch -ErrorAction SilentlyContinue }
  exit 1
}`.replace(/\r?\n/g, '\r\n');
