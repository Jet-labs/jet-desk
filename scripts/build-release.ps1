$ErrorActionPreference = "Stop"

# Get the directory of the script and resolve the root workspace
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
$WorkspaceRoot = (Resolve-Path (Join-Path $ScriptDir "..")).Path
$DownloadablesDir = Join-Path $WorkspaceRoot "downloadables"

Write-Host "JetDesk Universal Builder" -ForegroundColor Magenta
Write-Host "--------------------------" -ForegroundColor Magenta

if (!(Test-Path $DownloadablesDir)) {
    Write-Host "Creating downloadables directory..." -ForegroundColor Gray
    New-Item -ItemType Directory -Force -Path $DownloadablesDir | Out-Null
} else {
    Write-Host "Cleaning downloadables directory..." -ForegroundColor Gray
    Remove-Item -Path "$DownloadablesDir\*" -Force -Recurse
}

# ==========================================
# 1. Compile Daemon executable
# ==========================================
Write-Host "`n[1/2] Building Daemon Executable..." -ForegroundColor Cyan
Push-Location (Join-Path $WorkspaceRoot "daemon")
try {
    & cmd.exe /c "npm run build:exe"
    if ($LASTEXITCODE -ne 0) { throw "daemon build failed with exit code $LASTEXITCODE" }

    $DaemonExeSrc = Join-Path $WorkspaceRoot "daemon\JetDeskDaemon.exe"
    if (!(Test-Path $DaemonExeSrc)) { throw "JetDeskDaemon.exe was not produced" }
    Copy-Item -Path $DaemonExeSrc -Destination $DownloadablesDir -Force
    Write-Host "SUCCESS: Copied JetDeskDaemon.exe to downloadables" -ForegroundColor Green
} finally {
    Pop-Location
}

# ==========================================
# 2. Compile Mobile App APK
# ==========================================
Write-Host "`n[2/2] Building Mobile App APK..." -ForegroundColor Cyan
Push-Location (Join-Path $WorkspaceRoot "app\android")
try {
    & .\gradlew.bat assembleRelease
    if ($LASTEXITCODE -ne 0) { throw "Gradle build failed with exit code $LASTEXITCODE" }

    $AppApkSrc = Join-Path $WorkspaceRoot "app\android\app\build\outputs\apk\release\app-release.apk"
    if (Test-Path $AppApkSrc) {
        Copy-Item -Path $AppApkSrc -Destination (Join-Path $DownloadablesDir "JetDeskApp.apk") -Force
        Write-Host "SUCCESS: Copied JetDeskApp.apk to downloadables" -ForegroundColor Green
    } else {
        $AppApkSrcDebug = Join-Path $WorkspaceRoot "app\android\app\build\outputs\apk\release\app-release-unsigned.apk"
        if (Test-Path $AppApkSrcDebug) {
            Copy-Item -Path $AppApkSrcDebug -Destination (Join-Path $DownloadablesDir "JetDeskApp.apk") -Force
            Write-Host "SUCCESS: Copied JetDeskApp.apk (unsigned release) to downloadables" -ForegroundColor Yellow
        } else {
            throw "APK build succeeded but no release APK was found"
        }
    }
} finally {
    Pop-Location
}

# ==========================================
# 3. Checksums for the GitHub release
# ==========================================
$ApkPath = Join-Path $DownloadablesDir "JetDeskApp.apk"
$ExePath = Join-Path $DownloadablesDir "JetDeskDaemon.exe"
$ApkHash = (Get-FileHash -Path $ApkPath -Algorithm SHA256).Hash.ToLower()
$ExeHash = (Get-FileHash -Path $ExePath -Algorithm SHA256).Hash.ToLower()
@(
    "SHA256 (JetDeskApp.apk) = $ApkHash"
    "SHA256 (JetDeskDaemon.exe) = $ExeHash"
) | Set-Content -Path (Join-Path $DownloadablesDir "SHA256SUMS.txt") -Encoding ASCII

Write-Host "`nBuild process complete! Files are available in the ./downloadables/ directory." -ForegroundColor Magenta
Write-Host "SHA256 (JetDeskApp.apk) = $ApkHash" -ForegroundColor Gray
Write-Host "SHA256 (JetDeskDaemon.exe) = $ExeHash" -ForegroundColor Gray
Write-Host "Upload both files plus SHA256SUMS.txt to the GitHub release." -ForegroundColor Gray
explorer.exe $DownloadablesDir
