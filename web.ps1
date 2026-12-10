# MVCanvas Web 服务一键管理：.\web.ps1 start|stop|restart|status
#
# 为什么不用 Start-Process 直接起 node：
#   从命令行/工具会话里 Start-Process 出来的 node 会继承当前 console，
#   会话结束时收到的 Ctrl+C 会把 node 一起带走（日志里只留一行 banner + ^C）。
#   这里统一走 wscript + 隐藏窗口，node 有自己独立的 console，跟调用方彻底脱钩。
param([ValidateSet('start', 'stop', 'restart', 'status')][string]$Action = 'restart')

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root
$port = 8788
$vbs = Join-Path $root 'workspace\start_web.vbs'

function Get-WebPid {
  $c = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
  if ($c) { return ($c | Select-Object -First 1).OwningProcess }
  return $null
}

function Stop-Web {
  $p = Get-WebPid
  if ($p) {
    Write-Host "停止 node (pid=$p)"
    Stop-Process -Id $p -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 2
  } else {
    Write-Host "端口 $port 上没有进程"
  }
  # 顺手清掉可能残留的、正在跑 server.js 的 node（避免端口被别的实例占着）
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -like '*server/server.js*' } |
    ForEach-Object { Write-Host "清理残留 node pid=$($_.ProcessId)"; Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

function Start-Web {
  if (-not (Test-Path $vbs)) { throw "缺少启动器 $vbs" }
  foreach ($f in 'server_out.log', 'server_err.log') {
    $p = Join-Path $root $f
    if ((Test-Path $p) -and (Get-Item $p).Length -gt 0) { Copy-Item $p "$p.prev" -Force; Clear-Content $p }
  }
  & wscript.exe $vbs
  for ($i = 0; $i -lt 12; $i++) {
    Start-Sleep -Seconds 1
    if (Get-WebPid) { break }
  }
  $p = Get-WebPid
  if ($p) {
    Write-Host "已启动 http://127.0.0.1:$port  (pid=$p)"
    try {
      $r = Invoke-WebRequest "http://127.0.0.1:$port/" -TimeoutSec 5
      Write-Host "健康检查: HTTP $($r.StatusCode)"
    } catch { Write-Host "健康检查失败: $($_.Exception.Message)" -ForegroundColor Yellow }
  } else {
    Write-Host "启动失败，看 server_err.log（尾部常有 ^C 说明又被别的会话带走了）" -ForegroundColor Red
  }
}

function Show-Status {
  $p = Get-WebPid
  if ($p) {
    $uptime = [math]::Round(((Get-Date) - (Get-Process -Id $p).StartTime).TotalMinutes, 1)
    Write-Host "运行中 http://127.0.0.1:$port  pid=$p  已跑 $uptime 分钟"
    try {
      $s = Invoke-RestMethod "http://127.0.0.1:$port/api/tela/status" -TimeoutSec 5
      Write-Host "出片档位: $($s.profile)  lora=$($s.lora)"
    } catch { Write-Host "API 无响应: $($_.Exception.Message)" -ForegroundColor Yellow }
  } else {
    Write-Host "未运行（端口 $port 无监听）"
  }
}

switch ($Action) {
  'start' { Start-Web }
  'stop' { Stop-Web }
  'restart' { Stop-Web; Start-Web }
  'status' { Show-Status }
}
