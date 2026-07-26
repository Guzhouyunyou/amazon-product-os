$projectRoot = Split-Path -Parent $PSScriptRoot

function Test-LocalPort {
  param([int]$Port)
  return [bool](Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1)
}

if (-not (Test-LocalPort 8789)) {
  Start-Process -FilePath "node.exe" -ArgumentList "server/server.mjs" -WorkingDirectory $projectRoot -WindowStyle Hidden
}

if (-not (Test-LocalPort 5175)) {
  Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "npm run dev" -WorkingDirectory $projectRoot -WindowStyle Hidden
}

for ($attempt = 0; $attempt -lt 20; $attempt++) {
  if ((Test-LocalPort 8789) -and (Test-LocalPort 5175)) { break }
  Start-Sleep -Milliseconds 500
}

if (Test-LocalPort 5175) {
  Start-Process "http://127.0.0.1:5175"
}
