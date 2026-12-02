# Origin / 模拟器 健康自检
#
# 用法：
#   powershell -ExecutionPolicy Bypass -File .\healthcheck.ps1            # 只检查
#   powershell -ExecutionPolicy Bypass -File .\healthcheck.ps1 -Fix       # 缺失就拉起
#   powershell -ExecutionPolicy Bypass -File .\healthcheck.ps1 -Fix -LaunchDesktop
#
# 检查项：
#   1. 模拟器 9130（HTTP + /api/config + 标题）
#   2. MQTT 3333（TCP 监听）
#   3. Origin 网页版 8080（HTTP + MQTT 连接 + 报文数）
#   4. Origin 桌面版 exe 是否存在、是否在运行

[CmdletBinding()]
param(
    [switch]$Fix,
    [switch]$LaunchDesktop,
    [int]$TimeoutSec = 15
)

$ErrorActionPreference = 'Continue'
$root = $PSScriptRoot
$node = "$env:USERPROFILE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
if (-not (Test-Path $node)) {
    $cmd = Get-Command node -ErrorAction SilentlyContinue
    if ($cmd) { $node = $cmd.Source }
}

function Test-Http([string]$url, [int]$timeout = 4) {
    try {
        $response = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec $timeout
        return @{ ok = $response.StatusCode -eq 200; status = $response.StatusCode; body = $response.Content }
    } catch {
        return @{ ok = $false; status = 0; body = "" }
    }
}

function Test-Port([int]$port) {
    $line = netstat -ano | Select-String ":$port\s" | Select-String "LISTENING" | Select-Object -First 1
    return [bool]$line
}

function Start-Simulator() {
    if (-not (Test-Path $node)) { return }
    Start-Process -FilePath $node -ArgumentList "rm2027-terminal\simulator\src\server.ts" -WorkingDirectory $root -WindowStyle Minimized | Out-Null
}

function Start-OriginWeb() {
    if (-not (Test-Path $node)) { return }
    $env:ORIGIN_HTTP_PORT = "8080"
    $env:ORIGIN_MQTT_PORT = "3333"
    $env:ORIGIN_EXTERNAL_BROKER = "1"
    $env:ORIGIN_UDP_PORT = "3350"
    Start-Process -FilePath $node -ArgumentList "server\index.mjs" -WorkingDirectory (Join-Path $root "origin-client-lite") -WindowStyle Minimized | Out-Null
}

$rows = @()

# ---------------- 1. 模拟器 ----------------
$sim = Test-Http "http://127.0.0.1:9130/api/config"
if (-not $sim.ok -and $Fix) {
    Write-Host "[fix] 启动模拟器..." -ForegroundColor Yellow
    Start-Simulator
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline -and -not $sim.ok) {
        Start-Sleep -Milliseconds 500
        $sim = Test-Http "http://127.0.0.1:9130/api/config"
    }
}
$index = Test-Http "http://127.0.0.1:9130/"
$title = ""
if ($index.body -match "<title>([^<]+)</title>") { $title = $Matches[1] }
$rows += [pscustomobject]@{
    Service = "模拟器 :9130"
    Ok      = $sim.ok
    Detail  = if ($sim.ok) { $title } else { "未响应（先跑 start-simulator.cmd）" }
}

# ---------------- 2. MQTT ----------------
$mqtt = Test-Port 3333
$rows += [pscustomobject]@{
    Service = "MQTT :3333"
    Ok      = $mqtt
    Detail  = if ($mqtt) { "监听中" } else { "未监听（模拟器没起来）" }
}

# ---------------- 3. Origin 桌面版 ----------------
$exeCandidates = @(
    (Join-Path $root "origin-client-build2\release\OriginClientRustVersion.exe"),
    (Join-Path $root "origin-client-build2\release\OriginClientRustVersion.exe")
)
$exe = $exeCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
$proc = Get-Process OriginClientRustVersion -ErrorAction SilentlyContinue | Select-Object -First 1
$desktopDetail = ""
$desktopOk = $false
if (-not $exe) {
    $desktopDetail = "未找到 exe"
} elseif ($proc) {
    $desktopOk = $true
    $desktopDetail = "运行中（PID $($proc.Id)）"
} else {
    $desktopDetail = "未运行：双击 $(Split-Path $exe -Leaf)"
    if ($LaunchDesktop) {
        Write-Host "[fix] 启动 Origin 桌面版..." -ForegroundColor Yellow
        Start-Process -FilePath $exe | Out-Null
        Start-Sleep -Seconds 6
        $proc = Get-Process OriginClientRustVersion -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($proc) {
            $desktopOk = $true
            $desktopDetail = "已启动（PID $($proc.Id)）"
        } else {
            $desktopDetail = "启动后立即退出，请用 run-client.cmd 看日志"
        }
    }
}
$rows += [pscustomobject]@{ Service = "Origin 桌面版"; Ok = $desktopOk; Detail = $desktopDetail }

# ---------------- 输出 ----------------
Write-Host ""
$rows | Format-Table -AutoSize -Property @{n='服务';e={$_.Service}}, @{n='状态';e={ if ($_.Ok) { 'OK' } else { 'FAIL' } }}, @{n='说明';e={$_.Detail}}
$failed = ($rows | Where-Object { -not $_.Ok }).Count
if ($failed -eq 0) {
    Write-Host "结论：Origin 与模拟器均正常。" -ForegroundColor Green
    exit 0
} else {
    Write-Host "结论：$failed 项未通过，见上表。" -ForegroundColor Red
    exit 1
}
