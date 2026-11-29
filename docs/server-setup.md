# Server setup (Ubuntu Server 24.04)

One script sets up a fresh Ubuntu Server 24.04 box for Mainframe. You can run it again at any
time: every step checks first and only changes what is missing.

## Fresh install

1. Install Ubuntu Server 24.04 and choose "Install OpenSSH server". Give the server a fixed
   address in your router (DHCP reservation).
2. From your PC, copy your SSH key once: `ssh-copy-id <user>@192.168.1.x`
3. On the server:

   ```bash
   sudo apt-get install -y git
   sudo git clone https://github.com/Jonas-404x/Mainframe.git /opt/mainframe
   sudo blkid                      # find the UUID of your USB disk (TYPE="ntfs")
   sudo bash /opt/mainframe/scripts/linux/setup-server.sh --hdd-uuid <UUID>
   ```

4. At the end the script shows a Tailscale link. Open it and log in.
5. Open `http://192.168.1.x` and choose your Mainframe user and password.

## What it does

| Step | What |
| --- | --- |
| SSD | Grows the root volume to the whole SSD (LVM), only if space is free |
| SSH | Key login only, no root login. Skipped if you have no SSH key yet, so you cannot lock yourself out |
| Docker | Docker CE with compose from download.docker.com |
| Node | Node 24 from NodeSource |
| Tailscale | Installs it; you log in through the link |
| Disk | With `--hdd-uuid`: adds the NTFS disk to `/etc/fstab` (`nofail`, so the server still boots without it) and turns off USB power saving for it. **Never formats** |
| Samba | Prepares the network share (see [network-share.md](network-share.md)); you switch it on in Mainframe |
| Mainframe | `/opt/mainframe`, build, `mainframe.service` on port 80, data in `/srv/mainframe` |

Options:

- `--hdd-mount DIR`: mount point of the disk (default `/mnt/hdd`)
- `--with-monitor`: also set up the screen on the server ([server-monitor.md](server-monitor.md)). Off by default, it costs about one CPU core
- `--with-firewall`: turn on `ufw`, only your home network and Tailscale may reach SSH, Mainframe and the share. Ports of Docker apps are not affected by ufw

Not done on purpose: `sudo` without a password. That is your choice to make by hand.

## Update Mainframe

Run the script again. It pulls the newest version (only if you have no own changes in
`/opt/mainframe`), rebuilds and restarts Mainframe.
