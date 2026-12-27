param(
    [string]$Workspace = "",
    [int]$Port = 4321,
    [switch]$AppWindow = $true
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path

# Ensure MSVC linker environment if available
$vcvars = @(
    "C:\Program Files\Microsoft Visual Studio\18\Community\VC\Auxiliary\Build\vcvars64.bat",
    "C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Auxiliary\Build\vcvars64.bat",
    "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
) | Where-Object { Test-Path $_ } | Select-Object -First 1

$ExePath = Join-Path $Root "target\release\ferro-ide.exe"
if (-not (Test-Path $ExePath)) {
    Write-Host "Building FerroIDE release binary..." -ForegroundColor Cyan
    if ($vcvars) {
        cmd /c "`"$vcvars`" >nul && cargo build --release --manifest-path `"$Root\Cargo.toml`""
    } else {
        cargo build --release --manifest-path "$Root\Cargo.toml"
    }
}

$FrontendDist = Join-Path $Root "frontend\dist\index.html"
if (-not (Test-Path $FrontendDist)) {
    Write-Host "Building FerroIDE frontend bundle..." -ForegroundColor Cyan
    npm.cmd --prefix (Join-Path $Root "frontend") run build
}

$ArgsList = @("--port", "$Port")
if ($Workspace -ne "") {
    $ArgsList += @("--workspace", $Workspace)
}

Write-Host "Starting FerroIDE on http://127.0.0.1:$Port ..." -ForegroundColor Green
$proc = Start-Process -FilePath $ExePath -ArgumentList $ArgsList -WorkingDirectory $Root -PassThru

Start-Sleep -Milliseconds 800

$Url = "http://127.0.0.1:$Port"
$Edge = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
if ($AppWindow -and (Test-Path $Edge)) {
    Start-Process -FilePath $Edge -ArgumentList "--app=$Url"
} else {
    Start-Process $Url
}

Write-Host "FerroIDE running (PID $($proc.Id)). Close that window or press Ctrl+C to stop." -ForegroundColor Yellow
Wait-Process -Id $proc.Id
