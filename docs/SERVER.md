# The server side

The device only needs one thing from the server: an SSH account that accepts its key and lets it open the
`127.0.0.1` ports named in the forwards. Nothing has to be installed on the server.

The quick way, from this repository:

```sh
sudo sh server/install-server.sh --user mu300-tunnel     # then paste the line from `mu300-tunnel show`
```

It creates the account, adds the `restrict,port-forwarding,permitlisten=...` line, checks sshd and prints the ports.
The steps it does by hand are below.

## 1. A dedicated account

```sh
sudo useradd -r -m -d /var/lib/mu300-tunnel -s /usr/sbin/nologin -c 'mu300-tunnel' mu300-tunnel
sudo install -d -m 700 -o mu300-tunnel -g mu300-tunnel /var/lib/mu300-tunnel/.ssh
```

`nologin` + `restrict` means the account can never run a command: it exists only to hold the port forwards.

## 2. The `authorized_keys` line

Use the line `mu300-tunnel keygen` printed on the device, e.g. for `--forward 13080:3080 --forward 12222:22`:

```
restrict,port-forwarding,permitlisten="127.0.0.1:13080",permitlisten="127.0.0.1:12222" ssh-ed25519 AAAA... mu300-tunnel@u30air
```

```sh
sudo install -m 600 -o mu300-tunnel -g mu300-tunnel /dev/null /var/lib/mu300-tunnel/.ssh/authorized_keys
echo 'restrict,port-forwarding,permitlisten="127.0.0.1:13080",permitlisten="127.0.0.1:12222" ssh-ed25519 AAAA...' \
  | sudo tee -a /var/lib/mu300-tunnel/.ssh/authorized_keys
```

What the options do:

| option | effect |
|---|---|
| `restrict` | no shell, no pty, no agent/X11 forwarding, no `~/.ssh/rc` |
| `port-forwarding` | re-enable forwarding after `restrict` |
| `permitlisten="127.0.0.1:PORT"` | the only `-R` this key may request; add one per forward |

`sshd`'s defaults are enough (`AllowTcpForwarding yes`, `GatewayPorts no`), so `-R` binds to `127.0.0.1` only.
Do **not** set `GatewayPorts yes`: the forwards would land on the public interface.

## 3. Publish the ports (optional)

The forwards are on the server's loopback. To get HTTPS with a certificate and a password, put a reverse proxy in
front — nginx, Caddy, Traefik, whatever the server already runs. An nginx example that publishes the device's DSH
on `https://u30.example.com/`, with basic auth and WebSocket/SSE pass-through:

```nginx
server {
    listen 443 ssl;
    http2 on;
    server_name u30.example.com;

    auth_basic "U30 Air";
    auth_basic_user_file /etc/nginx/u30.htpasswd;

    ssl_certificate     /etc/letsencrypt/live/u30.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/u30.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:13080;
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade           $http_upgrade;
        proxy_set_header Connection        $connection_upgrade;
        proxy_buffering off;          # DSH streams
        proxy_read_timeout 3600s;
    }
}
```

```sh
printf 'u30:%s\n' "$(openssl passwd -apr1 'change-me')" | sudo tee /etc/nginx/u30.htpasswd
```

Add `map $http_upgrade $connection_upgrade { default upgrade; '' close; }` in the `http {}` block if it is not
there already.

## 4. Verify

On the server:

```sh
ss -tlnp | grep -E '13080|12222'      # bound by sshd, on 127.0.0.1
curl -sI http://127.0.0.1:13080       # the device's service
ssh -p 12222 root@127.0.0.1           # the device's sshd
```

If `ss` shows nothing, the device is not connected: `mu300-tunnel status` on the device (or `status` → `logs`)
says why — usually the key line, or a port already taken on the server by another tunnel.
