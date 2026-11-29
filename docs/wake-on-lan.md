# Wake-on-LAN, restart and shutdown

Switch the server off in Mainframe and wake it again from your PC or phone, without walking to it.

## Once: BIOS (at the server, with keyboard and screen)

On a Dell OptiPlex:

1. Switch the server on and press **F2** right away (several times) until the BIOS opens.
2. **Power Management › Wake on LAN/WLAN**: choose **LAN Only**.
3. **Power Management › Deep Sleep Control**: choose **Disabled**. With deep sleep on, the network card has no power when the PC is off.
4. **Apply**, then **Exit**. The server starts normally.

Other makers call it "Wake on LAN", "Power On by PCI-E" or "Resume by LAN".

## Once: on the server

`sudo bash scripts/linux/setup-server.sh` turns Wake-on-LAN on in the network card at every boot
(`mainframe-wol.service`, `ethtool -s <card> wol g`). Check: Mainframe › Settings › System ›
Gerät › Wake-on-LAN shows **An** and the MAC address.

## Shut down and restart

Mainframe › Settings › System › Gerät › **Neu starten…** or **Herunterfahren…**. Both ask for your
Mainframe password (and the 2FA code if it is on).

## Switch on

- **Windows app:** right-click the Mainframe icon in the taskbar › **Server einschalten**. The app
  remembers the server's MAC address once it has been open while the server was running.
- **Double-click:** `scripts/windows/server-einschalten.cmd` (uses the MAC address the Windows app
  remembered, or `server-einschalten.ps1 -Mac aa:bb:cc:dd:ee:ff`).
- **Phone:** any free Wake-on-LAN app (for example "Mocha WOL" on the iPhone). Enter the MAC
  address from Mainframe, the broadcast address of your home network (e.g. `192.168.1.255`) and
  port 9. Works while the phone is in your home Wi-Fi.

The server needs about a minute until Mainframe answers again.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Mainframe shows "Aus – Setup-Skript ausführen" | Run the setup script again |
| Nothing happens after the signal | BIOS steps above; the network cable must stay plugged in and the server on mains power |
| Works after shutdown, not after a power cut | Normal for many PCs; in the BIOS set "AC Recovery" to "Power On" if you want it to start after a power cut |
