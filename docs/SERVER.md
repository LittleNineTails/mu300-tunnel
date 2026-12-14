# 服务端

设备对服务器的全部要求只有一件事：一个接受它密钥、并允许它打开转发里那几个 `127.0.0.1` 端口的 SSH 账号。
隧道本身不需要在服务器上安装任何东西。

在本仓库里，最快的方式是：

```sh
sudo sh server/install-server.sh --user mu300-tunnel     # 然后把 `mu300-tunnel show` 打印的那行粘进去
```

它会建账号、写入 `restrict,port-forwarding,permitlisten=...` 那行、检查 sshd 并打印端口。它手工做的步骤就是下面这些。

## 1. 专用账号

```sh
sudo useradd -r -m -d /var/lib/mu300-tunnel -s /usr/sbin/nologin -c 'mu300-tunnel' mu300-tunnel
sudo install -d -m 700 -o mu300-tunnel -g mu300-tunnel /var/lib/mu300-tunnel/.ssh
```

`nologin` + `restrict` 表示这个账号永远执行不了命令：它存在的意义只是承载端口转发。

## 2. `authorized_keys` 那一行

用设备上 `mu300-tunnel keygen` 打印出来的那行，例如 `--forward 13080:3080 --forward 12222:22` 时是：

```
restrict,port-forwarding,permitlisten="127.0.0.1:13080",permitlisten="127.0.0.1:12222" ssh-ed25519 AAAA... mu300-tunnel@u30air
```

```sh
sudo install -m 600 -o mu300-tunnel -g mu300-tunnel /dev/null /var/lib/mu300-tunnel/.ssh/authorized_keys
echo 'restrict,port-forwarding,permitlisten="127.0.0.1:13080",permitlisten="127.0.0.1:12222" ssh-ed25519 AAAA...' \
  | sudo tee -a /var/lib/mu300-tunnel/.ssh/authorized_keys
```

各个选项的作用：

| 选项 | 作用 |
|---|---|
| `restrict` | 不给 shell、pty、agent/X11 转发，也不读 `~/.ssh/rc` |
| `port-forwarding` | 在 `restrict` 之后重新允许端口转发 |
| `permitlisten="127.0.0.1:PORT"` | 这把密钥唯一允许请求的 `-R`；每条转发加一个 |

sshd 的默认值就够了（`AllowTcpForwarding yes`、`GatewayPorts no`），所以 `-R` 只会绑到 `127.0.0.1`。
**不要**设 `GatewayPorts yes`：那样转发会落到公网网卡上。

## 3. 对外发布（可选）

转发只在服务器的回环上。要用 HTTPS、证书和密码对外，就在前面放一层反向代理——nginx、Caddy、Traefik，
服务器上已经在用的那个就行。下面是把设备的 DSH 发布到 `https://u30.example.com/` 的 nginx 例子，
带基础认证和 WebSocket/SSE 透传：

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
        proxy_buffering off;          # DSH 是流式输出
        proxy_read_timeout 3600s;
    }
}
```

```sh
printf 'u30:%s\n' "$(openssl passwd -apr1 'change-me')" | sudo tee /etc/nginx/u30.htpasswd
```

如果 `http {}` 块里还没有，补上 `map $http_upgrade $connection_upgrade { default upgrade; '' close; }`。

## 4. 验证

在服务器上：

```sh
ss -tlnp | grep -E '13080|12222'      # 由 sshd 绑定，只在 127.0.0.1
curl -sI http://127.0.0.1:13080       # 设备上的服务
ssh -p 12222 root@127.0.0.1           # 设备的 sshd
```

`ss` 里什么都没有，说明设备没连上：在设备上看 `mu300-tunnel status`（或状态页里的 `logs`），
通常是那行密钥没加对，或者端口已经被服务器上另一条隧道占了。
