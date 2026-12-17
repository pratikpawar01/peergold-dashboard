$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$LegacyApi = Join-Path $ProjectRoot 'api'
if (Test-Path $LegacyApi) {
  Remove-Item -LiteralPath $LegacyApi -Recurse -Force
  Write-Host 'Removed legacy api/ Vercel function handlers.' -ForegroundColor Green
} else {
  Write-Host 'No legacy api/ folder found; nothing to remove.'
}
