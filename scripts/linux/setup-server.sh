#!/usr/bin/env bash
# Sets up an Ubuntu Server 24.04 machine for Mainframe, the same way the home server was set up
# by hand. Safe to run again: every step checks first and only changes what is missing.
#
#   sudo bash scripts/linux/setup-server.sh [--hdd-uuid UUID] [--hdd-mount /mnt/hdd]
#                                           [--with-monitor] [--with-firewall]
#
#   --hdd-uuid UUID   mount this NTFS disk (see: sudo blkid). It is never formatted.
#   --hdd-mount DIR   where to mount it (default /mnt/hdd)
#   --with-monitor    also set up the screen on the server (costs about one CPU core)
#   --with-firewall   turn on ufw: only the home network and Tailscale get in
#
# Not done on purpose: sudo without password (a manual choice, it weakens security).
set -euo pipefail

REPO_URL=https://github.com/Jonas-404x/Mainframe.git
APP_DIR=/opt/mainframe
DATA_DIR=/srv/mainframe
PORT=80
HDD_UUID=
HDD_MOUNT=/mnt/hdd
WITH_MONITOR=0
WITH_FIREWALL=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --hdd-uuid) HDD_UUID="$2"; shift 2 ;;
    --hdd-mount) HDD_MOUNT="$2"; shift 2 ;;
    --with-monitor) WITH_MONITOR=1; shift ;;
    --with-firewall) WITH_FIREWALL=1; shift ;;
    -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
    *) echo "Unbekannte Option: $1 (Hilfe: --help)" >&2; exit 1 ;;
  esac
done

# Only plain paths: they go into fstab and the systemd unit without quoting.
if [[ ! "$HDD_MOUNT" =~ ^/[A-Za-z0-9._/-]+$ ]]; then
  echo "--hdd-mount darf nur Buchstaben, Ziffern, . _ - und / enthalten." >&2
  exit 1
fi

if [[ $EUID -ne 0 ]]; then
  echo "Bitte mit sudo starten: sudo bash $0" >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
SHARE_CONF=/etc/samba/mainframe-share.conf
SHARE_USER=mainframe-share

log() { printf '\n== %s\n' "$*"; }
ok() { printf '   ok: %s\n' "$*"; }
did() { printf '   neu: %s\n' "$*"; }

# The person who ran sudo (their SSH key decides whether password login may be turned off).
# Empty when run as root directly: then nobody is guessed.
admin_user() {
  if [[ -n "${SUDO_USER:-}" && "${SUDO_USER}" != root ]]; then
    echo "$SUDO_USER"
  fi
}

# Writes a file only when its content differs. Returns 0 if it changed.
write_if_changed() {
  local file="$1" content="$2"
  if [[ -f "$file" ]] && [[ "$(cat "$file")" == "$content" ]]; then
    return 1
  fi
  if ! printf '%s\n' "$content" > "$file"; then
    echo "   Fehler: $file ließ sich nicht schreiben." >&2
    exit 1
  fi
  return 0
}

preflight() {
  log "Vorbereitung"
  if ! grep -q 'VERSION_ID="24.04"' /etc/os-release; then
    echo "   Achtung: gebaut für Ubuntu Server 24.04, das hier ist etwas anderes."
  fi
  apt-get update -qq
  apt-get install -y -qq ca-certificates curl git gnupg ethtool >/dev/null
  ok "Grundwerkzeuge"
}

grow_root() {
  log "SSD ganz nutzen"
  local lv vg free
  lv=$(findmnt -no SOURCE /)
  command -v lvs >/dev/null 2>&1 || { ok "kein LVM, nichts zu tun"; return; }
  if ! vg=$(lvs --noheadings -o vg_name "$lv" 2>/dev/null | tr -d ' ') || [[ -z "$vg" ]]; then
    ok "kein LVM, nichts zu tun"
    return
  fi
  free=$(vgs --noheadings -o vg_free_count "$vg" | tr -d ' ')
  if [[ "$free" -gt 0 ]]; then
    lvextend -r -l +100%FREE "$lv"
    did "$lv vergrößert"
  else
    ok "$lv nutzt schon die ganze SSD"
  fi
}

setup_ssh() {
  log "SSH nur mit Schlüssel"
  local user home keys conf=/etc/ssh/sshd_config.d/10-keys-only.conf
  user=$(admin_user)
  if [[ -z "$user" ]]; then
    echo "   Übersprungen: bitte als normaler Benutzer mit sudo starten, nicht direkt als root."
    return
  fi
  home=$(getent passwd "$user" | cut -d: -f6)
  keys="$home/.ssh/authorized_keys"
  # ssh-keygen -l liest nur gültige Schlüssel; Kommentare allein reichen nicht. sshd verlangt
  # außerdem, dass die Datei dem Benutzer gehört und für andere nicht beschreibbar ist.
  if [[ ! -s "$keys" ]] || ! ssh-keygen -l -f "$keys" >/dev/null 2>&1 \
    || [[ "$(stat -c %U "$keys")" != "$user" ]] || (( 8#$(stat -c %a "$keys") & 8#022 )); then
    echo "   Übersprungen: kein gültiger SSH-Schlüssel in $keys (oder falsche Rechte). Sonst sperrst du dich aus."
    return
  fi
  if write_if_changed "$conf" "PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no"; then
    sshd -t
    systemctl reload ssh
    did "Passwort- und root-Login aus"
  else
    ok "schon eingestellt"
  fi
}

setup_docker() {
  log "Docker"
  if ! command -v docker >/dev/null 2>&1; then
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
    chmod a+r /etc/apt/keyrings/docker.asc
    # shellcheck disable=SC1091
    . /etc/os-release
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
      > /etc/apt/sources.list.d/docker.list
    apt-get update -qq
    apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin >/dev/null
    did "Docker installiert"
  else
    ok "$(docker --version)"
  fi
  systemctl enable --now docker >/dev/null 2>&1
}

setup_node() {
  log "Node 24"
  if [[ "$(node -v 2>/dev/null)" == v24.* ]]; then
    ok "$(node -v)"
    return
  fi
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
  did "Node $(node -v)"
}

setup_tailscale() {
  log "Tailscale"
  if ! command -v tailscale >/dev/null 2>&1; then
    curl -fsSL https://tailscale.com/install.sh | sh
    did "installiert"
  else
    ok "installiert"
  fi
  systemctl enable --now tailscaled >/dev/null
}

setup_mainframe() {
  log "Mainframe"
  local before=none after unit changed=0
  if [[ -d "$APP_DIR/.git" ]]; then
    before=$(git -C "$APP_DIR" rev-parse HEAD)
    if [[ -z "$(git -C "$APP_DIR" status --porcelain --untracked-files=no)" ]]; then
      git -C "$APP_DIR" pull -q --ff-only || echo "   Achtung: git pull ging nicht, Stand bleibt."
    else
      echo "   Achtung: $APP_DIR hat eigene Änderungen, kein Update."
    fi
  else
    git clone -q "$REPO_URL" "$APP_DIR"
    did "nach $APP_DIR geholt"
  fi
  after=$(git -C "$APP_DIR" rev-parse HEAD)
  # Merkt sich den zuletzt fertig gebauten Stand, damit ein abgebrochener Build nachgeholt wird.
  local marker="$APP_DIR/.mainframe-built"
  if [[ "$before" != "$after" || "$(cat "$marker" 2>/dev/null)" != "$after" || ! -d "$APP_DIR/node_modules" || ! -d "$APP_DIR/apps/web/dist" ]]; then
    (cd "$APP_DIR" && npm ci --no-audit --no-fund >/dev/null && npm run build -w apps/web >/dev/null)
    echo "$after" > "$marker"
    did "gebaut ($(git -C "$APP_DIR" log --oneline -1))"
    changed=1
  else
    ok "aktuell ($(git -C "$APP_DIR" log --oneline -1))"
  fi

  install -d -m 0755 "$DATA_DIR"
  unit="[Unit]
Description=Mainframe home server
After=network-online.target docker.service
Wants=network-online.target docker.service

[Service]
WorkingDirectory=$APP_DIR
Environment=MAINFRAME_PORT=$PORT
Environment=MAINFRAME_DATA_ROOT=$DATA_DIR
Environment=MAINFRAME_WEB_DIST=$APP_DIR/apps/web/dist
Environment=MAINFRAME_SHARE_MOUNT=$HDD_MOUNT
Environment=MAINFRAME_SHARE_ROOT=$HDD_MOUNT/Mainframe
ExecStart=/usr/bin/node apps/server/src/index.ts
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target"
  if write_if_changed /etc/systemd/system/mainframe.service "$unit"; then
    systemctl daemon-reload
    did "mainframe.service geschrieben"
    changed=1
  fi
  systemctl enable mainframe >/dev/null 2>&1
  if [[ $changed -eq 1 ]] || ! systemctl is-active --quiet mainframe; then
    systemctl restart mainframe
    did "Mainframe neu gestartet"
  else
    ok "Mainframe läuft"
  fi
}

setup_hdd() {
  log "Festplatte"
  if [[ -z "$HDD_UUID" ]]; then
    ok "keine angegeben (--hdd-uuid), übersprungen"
    return
  fi
  local dev type line
  dev=$(blkid -U "$HDD_UUID" || true)
  if [[ -z "$dev" ]]; then
    echo "   Fehler: keine Platte mit UUID $HDD_UUID gefunden (sudo blkid)." >&2
    exit 1
  fi
  type=$(blkid -s TYPE -o value "$dev")
  if [[ "$type" != ntfs ]]; then
    echo "   Fehler: $dev ist $type, nicht NTFS. Das Skript bindet nur NTFS-Platten ein und formatiert nie." >&2
    exit 1
  fi
  install -d "$HDD_MOUNT"
  line="UUID=$HDD_UUID $HDD_MOUNT ntfs3 defaults,nofail,x-systemd.device-timeout=10s,uid=1000,gid=1000,umask=022 0 0"
  local target
  target=$(awk -v u="UUID=$HDD_UUID" '$1 == u {print $2; exit}' /etc/fstab)
  if [[ -n "$target" && "$target" != "$HDD_MOUNT" ]]; then
    echo "   Fehler: /etc/fstab hängt die Platte schon unter $target ein, nicht unter $HDD_MOUNT. Bitte von Hand klären." >&2
    exit 1
  elif [[ -n "$target" ]]; then
    ok "steht in /etc/fstab"
  else
    printf '%s\n' "$line" >> /etc/fstab
    systemctl daemon-reload
    did "in /etc/fstab eingetragen"
  fi
  if mountpoint -q "$HDD_MOUNT"; then
    if [[ "$(findmnt -no UUID "$HDD_MOUNT")" != "$HDD_UUID" ]]; then
      echo "   Fehler: unter $HDD_MOUNT hängt eine andere Platte." >&2
      exit 1
    fi
    ok "eingehängt unter $HDD_MOUNT"
  else
    mount "$HDD_MOUNT"
    did "eingehängt unter $HDD_MOUNT"
  fi

  # USB-Stromsparen aus, sonst fällt die Platte im Leerlauf weg.
  local vendor product
  vendor=$(udevadm info --query=property --name="$dev" | sed -n 's/^ID_USB_VENDOR_ID=//p')
  product=$(udevadm info --query=property --name="$dev" | sed -n 's/^ID_USB_MODEL_ID=//p')
  if [[ -n "$vendor" && -n "$product" ]]; then
    if write_if_changed /etc/udev/rules.d/90-mainframe-hdd.rules \
      "ACTION==\"add\", SUBSYSTEM==\"usb\", ATTR{idVendor}==\"$vendor\", ATTR{idProduct}==\"$product\", TEST==\"power/control\", ATTR{power/control}=\"on\""; then
      udevadm control --reload
      udevadm trigger --action=add --subsystem-match=usb --attr-match=idVendor="$vendor" --attr-match=idProduct="$product"
      did "USB-Stromsparen für $vendor:$product aus"
    else
      ok "USB-Stromsparen schon aus"
    fi
  else
    ok "keine USB-Platte, kein Stromsparen nötig"
  fi
}

setup_wol() {
  log "Wake-on-LAN"
  local iface
  iface=$(ip -o route show default | awk '{print $5; exit}')
  if [[ -z "$iface" ]]; then
    echo "   Übersprungen: keine Netzwerkkarte mit Standard-Route."
    return
  fi
  # Erst einlesen, dann prüfen: mit pipefail kann ethtool | grep -q sonst an SIGPIPE scheitern.
  local out
  out=$(ethtool "$iface" 2>/dev/null || true)
  if ! grep -q 'Supports Wake-on:.*g' <<<"$out"; then
    ok "$iface kann kein Wake-on-LAN, übersprungen"
    return
  fi
  # Die Karte vergisst die Einstellung bei jedem Start, darum ein kleiner Dienst.
  if write_if_changed /etc/systemd/system/mainframe-wol.service "[Unit]
Description=Mainframe: Wake-on-LAN (magic packet) on $iface
After=network.target

[Service]
Type=oneshot
ExecStart=/usr/sbin/ethtool -s $iface wol g

[Install]
WantedBy=multi-user.target"; then
    systemctl daemon-reload
    did "mainframe-wol.service geschrieben"
  fi
  systemctl enable mainframe-wol >/dev/null 2>&1
  if grep -qE '^\s*Wake-on: .*g' <<<"$out"; then
    ok "an auf $iface (im BIOS muss es auch an sein)"
  elif systemctl start mainframe-wol; then
    did "an auf $iface (im BIOS muss es auch an sein)"
  else
    echo "   Warnung: Wake-on-LAN ließ sich nicht einschalten (systemctl status mainframe-wol)."
  fi
}

setup_samba() {
  log "Samba (Netzwerkfreigabe)"
  if ! command -v smbd >/dev/null 2>&1; then
    apt-get install -y -qq samba >/dev/null
    did "installiert"
  fi

  # Keep Ubuntu's original once, then use a short config: globals only, the share comes from
  # Mainframe via the include, which must stay the last line.
  if [[ ! -f /etc/samba/smb.conf.dist && -f /etc/samba/smb.conf ]]; then
    mv /etc/samba/smb.conf /etc/samba/smb.conf.dist
  fi
  write_if_changed /etc/samba/smb.conf "# Written by Mainframe's setup-server.sh. Ubuntu's original is smb.conf.dist.
# The share itself lives in mainframe-share.conf and is managed by Mainframe.
[global]
   server role = standalone server
   server min protocol = SMB3
   map to guest = never
   disable netbios = yes
   smb ports = 445
   load printers = no
   printing = bsd
   printcap name = /dev/null
   disable spoolss = yes
   usershare max shares = 0
   log file = /var/log/samba/log.%m
   max log size = 1000
   include = $SHARE_CONF" || true
  [[ -f $SHARE_CONF ]] || install -m 644 /dev/null "$SHARE_CONF"

  if ! id "$SHARE_USER" >/dev/null 2>&1; then
    useradd --system --no-create-home --shell /usr/sbin/nologin "$SHARE_USER"
    did "Konto $SHARE_USER angelegt"
  fi

  testparm -s --suppress-prompt >/dev/null 2>&1

  # NetBIOS is off; nmbd is not needed. smbd only runs while the share is switched on.
  systemctl disable --now nmbd >/dev/null 2>&1 || true
  setup_wsdd
  if grep -q '^\[Mainframe\]' "$SHARE_CONF"; then
    systemctl enable --now smbd >/dev/null 2>&1
    smbcontrol smbd reload-config || true
    ok "Freigabe ist an"
  else
    systemctl disable --now smbd >/dev/null 2>&1 || true
    ok "Freigabe ist aus (einschalten in Mainframe › Einstellungen › Netzwerk)"
  fi
}

# Without NetBIOS, Windows only finds the server under "Netzwerk" through WS-Discovery.
# Ubuntu 24.04's wsdd package has no service, so Mainframe brings its own unit. It is bound to
# smbd: it starts and stops with the share and only answers on the home network card.
WSDD_UNIT=/etc/systemd/system/mainframe-wsdd.service
setup_wsdd() {
  local iface
  iface=$(ip -o route show default | awk '{print $5; exit}')
  if [[ -z "$iface" ]]; then
    echo "   Übersprungen: Windows-Netzwerkansicht (keine Netzwerkkarte mit Standard-Route)."
    return
  fi
  if ! command -v wsdd >/dev/null 2>&1; then
    apt-get install -y -qq wsdd >/dev/null
    did "wsdd installiert"
  fi
  if write_if_changed "$WSDD_UNIT" "# Written by Mainframe's setup-server.sh: shows the share in the Windows Explorer under Netzwerk.
[Unit]
Description=Mainframe: show the network share in the Windows Explorer (wsdd)
After=network-online.target smbd.service
Wants=network-online.target
BindsTo=smbd.service

[Service]
ExecStart=/usr/bin/wsdd --shortlog -i $iface
DynamicUser=yes
Restart=on-failure

[Install]
WantedBy=smbd.service"; then
    systemctl daemon-reload
    did "Windows-Netzwerkansicht über $iface"
  fi
  systemctl enable mainframe-wsdd >/dev/null 2>&1
  if systemctl is-active --quiet smbd; then
    systemctl restart mainframe-wsdd || echo "   Warnung: wsdd startet nicht (systemctl status mainframe-wsdd)."
  fi
}

setup_monitor() {
  log "Server-Monitor"
  # Mainframe legt den Monitor-Schlüssel beim Start an; kurz darauf warten.
  local i
  for i in $(seq 30); do [[ -f "$DATA_DIR/kiosk-key" ]] && break; sleep 1; done
  bash "$APP_DIR/scripts/linux/mainframe-monitor.sh" --port "$PORT" --data "$DATA_DIR"
}

# Only the home network and Tailscale get in. SSH is allowed before ufw is switched on.
# Note: ports published by Docker containers bypass ufw (Docker writes its own iptables rules).
setup_firewall() {
  log "Firewall (ufw)"
  local cidr
  cidr=$(ip -o -4 route show scope link | awk '!/docker|br-|tailscale/ {print $1; exit}')
  if [[ -z "$cidr" ]]; then
    echo "   Übersprungen: Heimnetz nicht erkannt."
    return
  fi
  apt-get install -y -qq ufw >/dev/null
  # Die laufende SSH-Verbindung und alle echten SSH-Ports zuerst erlauben, damit niemand rausfliegt.
  local client="${SSH_CLIENT%% *}" sshports p
  sshports=$(sshd -T 2>/dev/null | awk '$1 == "port" {print $2}' | sort -u)
  for p in ${sshports:-22}; do
    if [[ -n "$client" ]]; then ufw allow from "$client" to any port "$p" proto tcp >/dev/null; fi
    ufw allow from "$cidr" to any port "$p" proto tcp >/dev/null
    ufw allow in on tailscale0 to any port "$p" proto tcp >/dev/null
  done
  for port in 80/tcp 445/tcp; do
    ufw allow from "$cidr" to any port "${port%/*}" proto "${port#*/}" >/dev/null
    ufw allow in on tailscale0 to any port "${port%/*}" proto "${port#*/}" >/dev/null
  done
  # WS-Discovery (Windows "Netzwerk") only on the home network: multicast never crosses Tailscale.
  ufw allow from "$cidr" to any port 3702 proto udp >/dev/null
  ufw allow from "$cidr" to any port 5357 proto tcp >/dev/null
  ufw default deny incoming >/dev/null
  ufw default allow outgoing >/dev/null
  ufw --force enable >/dev/null
  ok "an: $cidr und Tailscale dürfen auf SSH (${sshports:-22}), 80 und 445; $cidr auch auf 3702/udp und 5357 (Netzwerkansicht)"
}

tailscale_login() {
  if command -v tailscale >/dev/null 2>&1 && ! tailscale status >/dev/null 2>&1; then
    log "Tailscale anmelden"
    echo "   Öffne gleich den Link, der erscheint, und melde dich an."
    tailscale up --hostname="$(hostname)"
  fi
}

preflight
grow_root
setup_ssh
setup_docker
setup_node
setup_tailscale
setup_hdd
setup_wol
setup_samba
setup_mainframe
[[ $WITH_MONITOR -eq 1 ]] && setup_monitor
[[ $WITH_FIREWALL -eq 1 ]] && setup_firewall
tailscale_login

log "Fertig. Mainframe: http://$(hostname -I | awk '{print $1}')"
