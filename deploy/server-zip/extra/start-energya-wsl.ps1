# For Docker installed inside a WSL distribution (not Docker Desktop). Run as Administrator, normally by a scheduled task
# at Windows start. It keeps the distribution running (so its Docker engine and containers stay up) and forwards the
# port of this Windows machine to it, so other computers on the network can open the app.
param([string]$Distro = 'Ubuntu', [int]$Port = 3860)

$keep = Start-Process wsl.exe -ArgumentList '-d', $Distro, '--exec', 'sleep', 'infinity' -PassThru -WindowStyle Hidden

$mirrored = Select-String -Path "$env:USERPROFILE\.wslconfig" -Pattern '^\s*networkingMode\s*=\s*mirrored' -Quiet -ErrorAction SilentlyContinue
if ($mirrored) {
  Write-Host "WSL uses mirrored networking: no port forwarding is added. Open port $Port in the Hyper-V firewall instead."
} else {
  $ip = $null
  for ($i = 0; $i -lt 30 -and -not $ip; $i++) {
    Start-Sleep -Seconds 3
    $ip = (wsl.exe -d $Distro --exec hostname -I) -split '\s+' | Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' } | Select-Object -First 1
  }
  if (-not $ip) { throw "No address for the WSL distribution $Distro" }
  netsh interface portproxy delete v4tov4 listenport=$Port listenaddress=0.0.0.0 | Out-Null
  netsh interface portproxy add v4tov4 listenport=$Port listenaddress=0.0.0.0 connectport=$Port connectaddress=$ip
  Write-Host "Port $Port of this machine now reaches $Distro at $ip"
}

Wait-Process -Id $keep.Id
