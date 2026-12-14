# mu300-tunnel

[中文](README.md) | **English**

A reverse SSH tunnel for the **ZTE F50 / MU300**, **U30 Air** and **V50** running
[mu300-linux](https://github.com/dikeckaan/mu300-linux) — packaged as a **mu300-extra** module.

The device is behind carrier NAT on its 5G modem: it has no public address, so nothing can reach it from outside.
`mu300-tunnel` keeps one outbound SSH connection to a server you name, and that server listens on a few loopback
ports for you. Anything on the server's `127.0.0.1:REMOTE_PORT` is carried down the tunnel to a port on the device.

```
  you ──► https://ds.example.com ──► nginx on the server ──► 127.0.0.1:13080
                                                                  │
                                            the device's ssh ─────┘  (the device opened the connection)
                                                                  │
                                                     127.0.0.1:3080 on the device
```

A typical use: run DSH (`dsh web`) or any web UI on the device's `127.0.0.1:3080`, keep the device's sshd on
`127.0.0.1:22`, and reach both from the server — `127.0.0.1:13080` and `127.0.0.1:12222`. The server publishes
them over HTTPS with its own certificate and authentication, so the device never needs a public address, a port
forward or a DDNS name.

## Requirements

* a device with mu300-linux **v2026.10.16 or newer** (the release whose `mu300-extra` installs modules: `requires`),
* an SSH client on the device (`openssh-client` on Ubuntu — the images have it; OpenWrt's dropbear client works too),
* an SSH account on a server you can reach from the device, with a key.

## Install

Download `mu300-linux-tunnel.tar.gz` (and `SHA256SUMS`) from the releases page, copy both to the device, then:

```sh
sudo mu300-extra install tunnel --from ./mu300-linux-tunnel.tar.gz
```

or, from a clone of this repository, build the module and copy the two files over:

```sh
sh tools/make-module.sh dist v0.1.0     # dist/mu300-linux-tunnel.tar.gz + SHA256SUMS
```

`install.sh` does the same and prints the next steps:

```sh
sh install.sh dist/mu300-linux-tunnel.tar.gz
```

The module is an *extra of your own*: it lives in `/mnt/mu300-disk/extra/tunnel`, is shared by every installed
system (Ubuntu and OpenWrt), survives `mu300-update apply`, is never downloaded, and is not listed by
`mu300-extra list` — `mu300-extra status tunnel` shows it.

## Configure

### 1. The key and the line for the server

```sh
sudo mu300-tunnel keygen
```

It creates `/mnt/mu300-disk/extra/tunnel/ssh/id_ed25519` and prints one `authorized_keys` line that already
carries a `permitlisten` for every forward, for example:

```
restrict,port-forwarding,permitlisten="127.0.0.1:13080",permitlisten="127.0.0.1:12222" ssh-ed25519 AAAA... mu300-tunnel@u30air
```

Append it to the server account's `~/.ssh/authorized_keys` (one line). `restrict` + `port-forwarding` +
`permitlisten` mean the key can do nothing but open exactly those loopback ports: no shell, no other port.

### 2. The server and the forwards

```sh
sudo mu300-tunnel set --server 203.0.113.10 --user tunnel \
     --forward 13080:3080 \
     --forward 12222:22
```

`--forward REMOTE:LOCAL` — the server will listen on `127.0.0.1:REMOTE`, the traffic goes to the device's
`127.0.0.1:LOCAL`. Repeat the flag for more forwards. `--port` changes the SSH port (default 22), `--identity`
changes the key path.

### 3. Test, then switch it on

```sh
sudo mu300-tunnel test     # connects, holds 8 s, reports whether authentication and every forward were accepted
sudo mu300-tunnel on       # enable at boot and start now
```

Check from the server:

```sh
curl -sI http://127.0.0.1:13080        # the device's 3080
ssh -p 12222 root@127.0.0.1            # the device's sshd
```

## Commands

| command | what it does |
|---|---|
| `mu300-tunnel` / `mu300-tunnel menu` | the menu on a terminal (mu300-toolkit's look), the status otherwise |
| `mu300-tunnel keygen [--force]` | create the key, print the `authorized_keys` line |
| `mu300-tunnel show` | print the line again (after changing the forwards) |
| `mu300-tunnel set ...` | write the configuration (server, port, user, key, forwards) |
| `mu300-tunnel on` / `off` / `restart` | start at boot and now / stop / restart |
| `mu300-tunnel status` | configuration, service state, the last log lines |
| `mu300-tunnel test` | one real connection, held 8 s |
| `mu300-tunnel logs [N]` | the service's log |
| `mu300-tunnel run` | what the service runs (not for interactive use) |

## The switch, the menu and the service pages

* **The switch.** `mu300-tunnel on` / `off` write `ENABLE=1|0` and `systemctl enable|disable` (or `init.d` on OpenWrt),
  so the state survives a reboot. The menu's items 2 and 3 are the same switch.
* **The menu.** Run `mu300-tunnel` on a terminal and it draws the same kind of screen as `mu300-toolkit` — the same
  colours, title bar, numbered items and "Press Enter" — with the status, the on/off switch, restart, server and
  forwards editing, the key and the line for the server, a connection test and the log.
* **OpenWrt panel.** On OpenWrt the module adds an **SSH tunnel** page under **Services** in LuCI (menu entry,
  view, an rpcd object `mu300tunnel` and its ACL, installed by `hooks/link`): status, the on/off switch, server and
  forwards, test, keygen and the log. Ubuntu has no LuCI, so the page is OpenWrt only.
* **The service pages.** The unit is a normal system service, so it shows up where the system lists them:
  * Ubuntu with the `panel` extra: **Cockpit → Services** (start/stop/restart, enable at boot);
  * OpenWrt: **LuCI → System → Startup**, and `mu300-toolkit`'s **Services** page (it lists `/etc/init.d/mu300-*`,
    and `mu300-tunnel` matches);
  * `mu300-toolkit` on Ubuntu keeps a fixed list of the system's own units, so the tunnel is managed from
    `mu300-tunnel` itself there.

## The server address is yours

Nothing is baked in: `--server` (or the menu's "Server and forwards") is the only place an address comes from, and
the configuration file starts with no server at all. The addresses in this README and in the examples are
documentation ranges (`203.0.113.0/24`), not a real host.

## Several ports

Repeat `--forward REMOTE:LOCAL` for each service; an optional third field names it for the panel and the status
(it is display only): `--forward 13080:3080:dsh --forward 12222:22:sshd`. The server port must be unique, the device
port is the service's own, and `authorized_keys` must permit every server port — `mu300-tunnel show` prints the line
for the current set. nginx can publish them on one site by path or domain, or on one port each.

## Where things live

```
/mnt/mu300-disk/extra/tunnel/
├── bin/mu300-tunnel        the command (linked as /opt/mu300/bin/mu300-tunnel)
├── tunnel.conf             ENABLE, SERVER, SERVER_PORT, USER, IDENTITY, FORWARD lines (600)
├── ssh/id_ed25519          the key (600), ssh/known_hosts the server's host key
├── service/                systemd and procd units
└── hooks/                  link/unlink into each system (run by mu300-extra at install and at boot)
```

`ENABLE=1` in `tunnel.conf` is what makes `hooks/link` enable the unit when a system updates or is installed again.
Editing the file by hand is fine; `mu300-tunnel restart` reads it again.

## Security

* The key is limited on the server side by `restrict,port-forwarding,permitlisten=...`; it cannot open a shell or a
  port you did not name. Keep `/mnt/mu300-disk/extra/tunnel/ssh/id_ed25519` at mode 600 and out of git.
* The forwarded ports are bound to the **server's loopback** (`127.0.0.1`), not to the internet. Publish them with a
  reverse proxy that has its own TLS and authentication — see [docs/SERVER.md](docs/SERVER.md).
* Rotate with `mu300-tunnel keygen --force`, then replace the line in the server's `authorized_keys`.

## Remove

```sh
sudo mu300-extra remove tunnel
```

`hooks/unlink` stops and disables the service and removes the unit and the command link on every system; the
configuration and the key stay in the extra's directory until you delete it.

## Server side

[docs/SERVER.md](docs/SERVER.md) has the manual steps, and `server/install-server.sh` does them:

```sh
sudo sh server/install-server.sh --user mu300-tunnel
# paste the line `mu300-tunnel show` printed on the device
```

It creates the nologin account, installs the `restrict,port-forwarding,permitlisten=...` line, checks that sshd
allows forwarding and that `GatewayPorts` is `no`, and prints the ports the device may now use. TLS and
authentication in front of them are the reverse proxy's job (nginx example in the same page).

## Build and release

```sh
sh tools/make-module.sh dist v0.1.0     # deterministic tarball, SHA256SUMS, VERSIONS
sh tests/test_module.sh                 # archive rules, the command, the hooks — no device needed
```

The release workflow (`.github/workflows/release.yml`) builds the same files on a `v*` tag and attaches them to
the GitHub release. `SOURCE_DATE_EPOCH` pins the archive's timestamps for reproducible bytes.

## License

MIT. The module follows the conventions of
[mu300-linux-vpn](https://github.com/dikeckaan/mu300-linux-vpn) and `mu300-extra`'s own-extras support in
[mu300-linux](https://github.com/dikeckaan/mu300-linux).
