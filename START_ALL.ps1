# Starts all CivicSense AI tiers locally:
#   1. AI Server (Flask / stdlib fallback) -> http://localhost:5001
#   2. Node.js / Express Backend          -> http://localhost:5000
#   3. React.js Frontend                  -> http://localhost:3000

$root = Split-Path -Parent $MyInvocation.MyCommand.Path

Write-Host "Starting CivicSense AI (3 Local Tiers)..." -ForegroundColor Cyan

Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$root\ai-server'; py -3 app.py"
Start-Sleep -Seconds 1

Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$root\Backend'; npm.cmd run dev"
Start-Sleep -Seconds 1

Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$root\Frontend'; `$env:REACT_APP_API_URL='http://localhost:5000/api'; npm.cmd start"

Write-Host "Launched AI Server (:5001), Backend (:5000), and Frontend (:3000)." -ForegroundColor Green
