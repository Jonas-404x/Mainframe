# Schickt das Wake-on-LAN-Signal an den Mainframe-Server.
# Die MAC-Adresse kommt aus der Windows-App (sie merkt sie sich, solange der Server läuft)
# oder als Parameter: server-einschalten.ps1 -Mac aa:bb:cc:dd:ee:ff [-Broadcast 192.168.1.255]
param([string]$Mac, [string]$Broadcast)

if (-not $Mac) {
  foreach ($dir in @('Mainframe', '@mainframe\desktop')) {
    $file = Join-Path $env:APPDATA "$dir\config.json"
    if (Test-Path $file) {
      try {
        $wake = (Get-Content $file -Raw -Encoding UTF8 | ConvertFrom-Json).wake
      } catch {
        Write-Host "Konnte $file nicht lesen: $($_.Exception.Message)"
        continue
      }
      if ($wake) { $Mac = $wake.mac; if (-not $Broadcast) { $Broadcast = $wake.broadcast }; break }
    }
  }
}
if (-not $Mac -or $Mac -notmatch '^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$') {
  Write-Host 'Keine MAC-Adresse bekannt. Einmal die Windows-App öffnen, solange der Server läuft, oder -Mac angeben.'
  exit 1
}

$bytes = $Mac -split '[:-]' | ForEach-Object { [Convert]::ToByte($_, 16) }
$packet = [byte[]](@(0xFF) * 6 + $bytes * 16)
$udp = New-Object System.Net.Sockets.UdpClient
$sent = 0
try {
  $udp.EnableBroadcast = $true
  foreach ($target in @($Broadcast, '255.255.255.255') | Where-Object { $_ }) {
    try {
      [void]$udp.Send($packet, $packet.Length, $target, 9)
      $sent++
    } catch {
      Write-Host "Senden an $target fehlgeschlagen: $($_.Exception.Message)"
    }
  }
} finally {
  $udp.Close()
}
if ($sent -eq 0) {
  Write-Host 'Das Weck-Signal ließ sich nicht schicken.'
  exit 1
}
Write-Host 'Weck-Signal geschickt. Der Server braucht etwa eine Minute.'
