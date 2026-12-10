<#
  Energya Connect - e-mail through Outlook.

  Runs on the Windows PC where Outlook is open and signed in. Every few seconds it asks the server for the next
  queued notification mail and sends it with Outlook, from the signed-in mailbox. No mail password is stored or typed.

  Server side (set in the server environment, never in source control):
      MAIL_TRANSPORT=outlook
      MAIL_BRIDGE_TOKEN=<random secret, at least 32 characters>

  Run (keep the window open; Ctrl+C stops it):
      $env:MAIL_BRIDGE_TOKEN = '<the same secret>'
      .\scripts\outlook-mail-bridge.ps1 -Url https://your-app.example.com
      .\scripts\outlook-mail-bridge.ps1 -Url https://your-app.example.com -Once   # send what is waiting, then stop
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Url,
  [string]$Token = $env:MAIL_BRIDGE_TOKEN,
  [int]$IntervalSeconds = 20,
  [switch]$Once
)
$ErrorActionPreference = 'Stop'
$Url = $Url.TrimEnd('/')
if (-not $Token -or $Token.Length -lt 32) {
  throw 'Set MAIL_BRIDGE_TOKEN (at least 32 characters, the same value as on the server) or pass -Token.'
}
$headers = @{ 'X-Bridge-Token' = $Token }
$outlook = New-Object -ComObject Outlook.Application

function Send-One {
  $mail = Invoke-RestMethod -Uri ($Url + '/api/mail/bridge/next') -Headers $headers -Method Get -TimeoutSec 20
  if (-not $mail -or -not $mail.id) { return $false }
  try {
    $item = $outlook.CreateItem(0)
    $item.To = ($mail.to -join '; ')
    $item.Subject = [string]$mail.subject
    if ($mail.html) { $item.HTMLBody = [string]$mail.html } else { $item.Body = [string]$mail.text }
    $tempFiles = @()
    foreach ($att in @($mail.attachments)) {
      if (-not $att -or -not $att.filename) { continue }
      $dir = Join-Path ([IO.Path]::GetTempPath()) ('eland-mail-' + [guid]::NewGuid().ToString('N'))
      New-Item -ItemType Directory -Path $dir | Out-Null
      $file = Join-Path $dir ([IO.Path]::GetFileName([string]$att.filename))
      [IO.File]::WriteAllBytes($file, [Convert]::FromBase64String([string]$att.contentBase64))
      $item.Attachments.Add($file) | Out-Null
      $tempFiles += $dir
    }
    $item.Send()
    foreach ($dir in $tempFiles) { Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue }
    Invoke-RestMethod -Uri ($Url + '/api/mail/bridge/' + $mail.id + '/done') -Headers $headers -Method Post -ContentType 'application/json' -Body '{}' -TimeoutSec 20 | Out-Null
    Write-Host ((Get-Date -Format 'HH:mm:ss') + '  sent: ' + $mail.subject + '  ->  ' + ($mail.to -join ', '))
  } catch {
    $err = ($_.Exception.Message -replace '"', "'")
    if ($err.Length -gt 200) { $err = $err.Substring(0, 200) }
    try {
      Invoke-RestMethod -Uri ($Url + '/api/mail/bridge/' + $mail.id + '/fail') -Headers $headers -Method Post -ContentType 'application/json' -Body ('{"error":"' + $err + '"}') -TimeoutSec 20 | Out-Null
    } catch {}
    Write-Host ((Get-Date -Format 'HH:mm:ss') + '  NOT sent (will retry): ' + $mail.subject + ' - ' + $err)
  }
  return $true
}

while ($true) {
  try { while (Send-One) { } }
  catch { Write-Host ((Get-Date -Format 'HH:mm:ss') + '  cannot reach the server: ' + $_.Exception.Message) }
  if ($Once) { break }
  Start-Sleep -Seconds $IntervalSeconds
}
