# mu300-tunnel

**中文** | [English](README.en.md)

## 自动同步入口

设备启动后有一个 `mu300-tunnel-sync` 服务（默认每 300 秒调用一次 `sync`，可在 `tunnel.conf` 用 `AUTOSYNC_SECONDS` 调整，最小 30）。门户改动入口后还会通过控制端点（设备 `127.0.0.1:13401`，HTTP `GET /sync`，经隧道映射到服务器 23401 隐藏入口）立即触发一次同步，所以通常几秒内生效；设备离线时由 5 分钟轮询兜底。控制端点由 `mu300-tunnel-ctl` 服务提供（纯 socket 实现，避开精简 Python 缺少 idna 的问题）。只有服务器/转发列表实际变化时才会重启隧道，未变化时保持原连接。

## 断线自愈与“测试连接”

- `run` 外层现在有一个常驻循环（procd 实例）：ssh 退出后每 5 秒重试，直到服务被停用；服务重启时若旧会话还占着服务器监听端口（`Address already in use`），也能自动重试到成功，而不是停在“已停止”。
- **测试连接** 在隧道已运行时只验证 SSH 认证（不再申请同一组 `-R` 转发），避免与服务本身抢端口；隧道未运行时仍会连同一组转发一起测。
- 已经启用的服务会在开机 / 服务停止后自动恢复；如需彻底停用，请用页面上的开关（ENABLE=0 并停服务）。

## 三端架构（三个仓库的关系）

这套系统由三个仓库组成：

| 端 | 仓库 | 负责 |
|---|---|---|
| 设备隧道 | [mu300-tunnel](https://github.com/LittleNineTails/mu300-tunnel) | 设备主动建立 SSH 反向隧道；从门户拉取端口列表并保持隧道运行 |
| 设备 DSH 集成 | [u30air-dsh-luci](https://github.com/LittleNineTails/u30air-dsh-luci) | 在设备上代理 DSH（登录、Host/Origin 校验、前缀、回环端口）；提供 LuCI 设置页 |
| 服务器门户 | [edge-panel](https://github.com/LittleNineTails/edge-panel) | 唯一的公网入口（9443）：门户登录、入口管理、nginx 反向代理、设备同步接口 |

```
浏览器 ──► https://<服务器>:9443/            edge-panel（门户登录）
                │
                ├─ /3443/  ── 登录校验 ──► 127.0.0.1:13443 ──隧道──► 设备 127.0.0.1:3443（u30air-dsh-luci）
                │                                                        │
                │                                                        └─► DSH 127.0.0.1:3080（chroot 内）
                │
                └─ /80/    ── 登录校验 ──► 127.0.0.1:10080 ──隧道──► 设备 127.0.0.1:80（LuCI）
```

要点：

- **9443 是唯一的公网端口**；设备侧端口都只监听设备回环/局域网，由隧道映射到服务器 `127.0.0.1`。
- 设备端口列表由**门户**维护：设备 `mu300-tunnel sync` 用同步密钥（Bearer）向门户拉取，隧道按列表 `-R` 转发；改端口在门户里改。
- **DSH 的“门户直连”端口**固定为设备 `127.0.0.1:3443`（u30air-dsh-luci 的 `tunnelPort`，可在其设置页开关/改），它与 LuCI 里改的公开端口解耦；门户永远连这个回环端口。
- **DSH 挂在 `/3443/` 前缀**下：u30air-dsh-luci 用 `basePath/publicUrl/trustedHost` 适配，门户用 `X-Forwarded-Prefix` 和 Location 前缀改写配合。
- **三道校验**：门户登录（人，edge-panel）；DSH 自己的密码（u30air-dsh-luci）；设备 SSH 密钥（隧道，`restrict`+`permitlisten`）。
- 凭据只有三种：门户登录密码、同步密钥（设备↔门户）、DSH 密码。

部署顺序：设备装 `mu300-tunnel` 并同步 → 门户里加 `3443`/`80` 入口 → 设备 `u30air-dsh-luci` 配 `basePath` 等 → 浏览器访问。

用的反向 SSH 隧道，打包成一个 **mu300-extra 模块**（和 `vpn` 模块同样的机制）。

设备用 5G 流量卡上网，出口在运营商 CGNAT 后面：没有公网地址，外面连不进来。`mu300-tunnel` 让设备主动连一台
你指定的服务器，服务器在这条连接上开几个**只监听 127.0.0.1** 的端口；访问服务器 `127.0.0.1:远端端口` 的流量，
会顺着隧道回到设备上的 `127.0.0.1:本地端口`。

```
  你 ──► https://ds.example.com ──► 服务器 nginx ──► 127.0.0.1:13080
                                                        │
                                  设备的 ssh 连出去 ─────┘（连接由设备主动建立）
                                                        │
                                            设备上的 127.0.0.1:3080
```

典型用法：设备上跑 DSH（`dsh web`，监听 `127.0.0.1:3080`）和 sshd（`127.0.0.1:22`），服务器上就能通过
`127.0.0.1:13080` 和 `127.0.0.1:12222` 访问它们，再用服务器自己的证书和认证对外提供 HTTPS。设备不需要公网 IP、
不需要端口映射、不需要 DDNS。

## 前提

* 设备的 mu300-linux 是 **v2026.10.16 或更新**（这个版本的 `mu300-extra` 才安装模块；模块里的 `requires` 就是它），
* 设备上有 ssh 客户端（Ubuntu 镜像自带 `openssh-client`；OpenWrt 的 dropbear 客户端也可以用），
* 服务器上一个 SSH 账号，用密钥登录。

## 安装

从 Releases 下载 `mu300-linux-tunnel.tar.gz` 和 `SHA256SUMS`，拷到设备上，然后：

```sh
sudo mu300-extra install tunnel --from ./mu300-linux-tunnel.tar.gz
```

或者在本仓库里构建再拷过去：

```sh
sh tools/make-module.sh dist v0.1.0     # 生成 dist/mu300-linux-tunnel.tar.gz 和 SHA256SUMS
sh install.sh dist/mu300-linux-tunnel.tar.gz
```

这个模块属于 mu300-extra 的 “自己的模块”（own extra）：装在 `/mnt/mu300-disk/extra/tunnel`，Ubuntu 和 OpenWrt
两个系统共用，`mu300-update apply` 之后仍然在，不会被自动下载，也不会出现在 `mu300-extra list` 里
（用 `mu300-extra status tunnel` 查看）。

## 配置

### 1. 生成密钥，拿到要粘到服务器的那一行

```sh
sudo mu300-tunnel keygen
```

会生成 `/mnt/mu300-disk/extra/tunnel/ssh/id_ed25519`，并打印一行 `authorized_keys`，里面已经按当前的转发写好
`permitlisten`，例如：

```
restrict,port-forwarding,permitlisten="127.0.0.1:13080",permitlisten="127.0.0.1:12222" ssh-ed25519 AAAA... mu300-tunnel@u30air
```

把这行追加到服务器账号的 `~/.ssh/authorized_keys`。`restrict` + `port-forwarding` + `permitlisten` 表示这把
密钥只能开这几个回环端口：拿不到 shell，也开不了别的端口。

### 2. 指定服务器和端口

```sh
sudo mu300-tunnel set --server 203.0.113.10 --user tunnel \
     --forward 13080:3080 \
     --forward 12222:22
```

`--forward 远端:本地`：服务器监听 `127.0.0.1:远端`，转发到设备的 `127.0.0.1:本地`。可以写多条。
`--port` 改 SSH 端口（默认 22），`--identity` 改密钥路径。

### 3. 测试并打开

```sh
sudo mu300-tunnel test     # 真正连一次，保持 8 秒，报告认证和每条转发是否被接受
sudo mu300-tunnel on       # 开机自启并立即启动
```

在服务器上验证：

```sh
curl -sI http://127.0.0.1:13080        # 设备的 3080
ssh -p 12222 root@127.0.0.1            # 设备的 sshd
```

## 命令

| 命令 | 作用 |
|---|---|
| `mu300-tunnel` / `mu300-tunnel menu` | 有终端时打开菜单（mu300-toolkit 风格），否则显示状态 |
| `mu300-tunnel keygen [--force]` | 生成密钥，打印 `authorized_keys` 行 |
| `mu300-tunnel show` | 再打印一次那行（改过转发之后用） |
| `mu300-tunnel set ...` | 写配置（服务器、端口、用户、密钥、转发） |
| `mu300-tunnel on` / `off` / `restart` | 开机自启并启动 / 停止 / 重启 |
| `mu300-tunnel status` | 配置、服务状态、最近日志 |
| `mu300-tunnel test` | 实连一次，保持 8 秒 |
| `mu300-tunnel logs [N]` | 服务日志 |
| `mu300-tunnel run` | 服务实际执行的命令（不要手动用） |

## 开关、菜单和服务页

* **开关**：`mu300-tunnel on` / `off` 会写 `ENABLE=1|0` 并 `systemctl enable|disable`（OpenWrt 上是 `init.d`），
  重启后状态保持。菜单里的第 2、3 项就是这个开关。
* **菜单**：在终端里直接运行 `mu300-tunnel`，界面照 `mu300-toolkit` 的样子画——同样的配色、标题栏、数字选项、
  “Press Enter” 暂停——包含状态、开关、重启、服务器与转发编辑、密钥与服务器行、连接测试、日志。
* **服务页**：单元是普通的系统服务，所以会出现在系统列服务的地方：
  * Ubuntu 装了 `panel` 模块：**Cockpit → Services** 里可以启动/停止/重启、设置开机自启；
  * OpenWrt：**LuCI → System → Startup**，以及 `mu300-toolkit` 的 **Services** 页（它列 `/etc/init.d/mu300-*`，
    `mu300-tunnel` 正好匹配）；
  * Ubuntu 上的 `mu300-toolkit` 用的是固定的服务名单，隧道不在其中，用 `mu300-tunnel` 自己的菜单管理。

## 多个端口：区分与自定义

一条 `--forward 服务器端口:设备端口` 就是一条独立的转发，可以写很多条；端口自己定，第三个字段是可选的名字，
只用来在面板/状态里区分，不参与转发：

```sh
sudo mu300-tunnel set --server 203.0.113.10 --user tunnel \
     --forward 13080:3080:dsh \
     --forward 12222:22:sshd \
     --forward 18000:8000:files
```

```
  forwards     (server 127.0.0.1:REMOTE -> device 127.0.0.1:LOCAL)
               13080 -> 3080  [dsh]
               12222 -> 22    [sshd]
               18000 -> 8000  [files]
```

规则：

- **服务器端口**（第一个数字）不能重复，它就是服务器 `127.0.0.1` 上的那个端口；
- **设备端口**（第二个数字）是设备上服务实际监听的端口，不同服务各不相同；
- **名字**（第三个字段，可省）只能是字母、数字、`.`、`_`、`-`，最长 24 个字符；
- 服务器上的 `authorized_keys` 必须用 `permitlisten` 放行**每一个**服务器端口——`mu300-tunnel show`
  会按当前配置重新打印整行，改完转发就重新取一次；
- 想换端口就重新 `set`（或面板里改），然后 `mu300-tunnel show` 更新服务器那一行，再 `restart`；
- 服务器侧要对外，可以给每个端口各配一个 nginx 站点，或者在一个站点里按路径/域名分流到不同的
  `127.0.0.1:端口`。

LuCI 页面里转发就是一个输入框，空格分隔：`13080:3080:dsh 12222:22:sshd 18000:8000:files`；
页面顶部会按“服务器端口 → 设备端口（名字）”列出来。

## 同步到服务器门户

服务器上跑 edge-panel 时，设备可以把转发列表同步过去，门户按“设备端口”生成 `/3443/` 这样的入口，不用在服务器上
再手工建端口：

```sh
sudo mu300-tunnel set --sync-url https://<服务器地址>:9443 --sync-token <门户里的同步密钥>
sudo mu300-tunnel sync
```

LuCI 页面里对应「服务器与密钥 → 同步地址 / 同步密钥 → 保存并同步到服务器」。同步是设备→服务器单向的：
设备上删掉一条转发，服务器门户里对应的入口也会消失。

## OpenWrt 面板里的管理页（LuCI）

模块在 OpenWrt 上会在 LuCI 的**服务**组里加一个「SSH 隧道」页面（就是 `192.168.78.1` 那个面板），
和「DeepSeek Harness」「MU300 蓝牙」并列：

- 状态：开关、服务是否运行、密钥是否生成、公钥（含 `permitlisten` 的整行，直接复制去服务器）
- 设置：服务器、SSH 端口、账号、转发（`服务器端口:设备端口`，空格分隔）
- 按钮：保存、启用、停用、重启、测试连接、生成密钥、刷新日志

实现是 LuCI 的标准三件套：`luci/menu.json`（菜单项）、`luci/view.js`（页面）、`luci/rpcd`（rpcd 对象
`mu300tunnel`，只调用 `/opt/mu300/bin/mu300-tunnel`），再加一个 ACL 文件。`hooks/link` 在 OpenWrt 上把它们
装进系统、清掉 LuCI 的 `/tmp/luci-*` 缓存并 `reload` rpcd；`hooks/unlink` 再删掉。
Ubuntu 没有 LuCI，这一页只在 OpenWrt 上出现。

装完看不到这一页时：

```sh
sudo mu300-extra link          # 重新链接（会重装 LuCI 文件和缓存）
# 或者直接重启设备；浏览器再强制刷新一次
```

## 服务器地址由你填

模块里没有任何预置地址：唯一的来源是 `--server`（或菜单里的“Server and forwards”），配置文件初始为空。
README 和示例里的地址都是文档保留网段（`203.0.113.0/24`），不是真实主机。

## 服务端部署

[docs/SERVER.md](docs/SERVER.md) 是手工步骤，`server/install-server.sh` 把它们做成一条命令：

```sh
sudo sh server/install-server.sh --user mu300-tunnel
# 把设备上 `mu300-tunnel show` 打印的那行粘进去
```

它会建 nologin 账号、写入 `restrict,port-forwarding,permitlisten=...` 那行、检查 sshd 是否允许转发、
`GatewayPorts` 是否为 `no`，并打印设备现在可用的端口。对外的 TLS 和认证交给反向代理（同一页有 nginx 示例）。

## 文件位置

```
/mnt/mu300-disk/extra/tunnel/
├── bin/mu300-tunnel        命令（链接为 /opt/mu300/bin/mu300-tunnel）
├── tunnel.conf             ENABLE、SERVER、SERVER_PORT、USER、IDENTITY、FORWARD（600）
├── ssh/id_ed25519          私钥（600），ssh/known_hosts 是服务器主机密钥
├── service/                systemd 和 procd 单元
└── hooks/                  安装时和每次开机往各系统里链接（link/unlink）
```

`tunnel.conf` 里的 `ENABLE=1` 是 `hooks/link` 在系统更新/重装后仍然启用服务的依据。手工改文件也可以，
改完 `mu300-tunnel restart` 重新读取。

## 安全

* 服务器侧密钥被 `restrict,port-forwarding,permitlisten=...` 限死：不能开 shell，也不能开你没写进去的端口。
  设备上的 `/mnt/mu300-disk/extra/tunnel/ssh/id_ed25519` 保持 600，别提交进 git。
* 转发端口只绑在**服务器回环** `127.0.0.1`，不暴露公网。要对外访问就套一层带证书和认证的反向代理，
  见 [docs/SERVER.md](docs/SERVER.md)。
* 换密钥：`mu300-tunnel keygen --force`，然后替换服务器 `authorized_keys` 里那一行。

## 卸载

```sh
sudo mu300-extra remove tunnel
```

`hooks/unlink` 会在每个系统里停服务、取消自启、删掉单元和命令链接；配置和密钥留在 extra 目录里，
需要的话自己删。

## 构建与发布

```sh
sh tools/make-module.sh dist v0.1.0     # 确定性 tarball、SHA256SUMS、VERSIONS
sh tests/test_module.sh                 # 校验打包规则、命令、hooks（不需要设备）
```

`.github/workflows/release.yml` 在打 `v*` tag 时构建同样的文件并挂到 GitHub Release 上。
`SOURCE_DATE_EPOCH` 可以固定时间戳，得到可复现的字节。

## 许可

MIT。模块的约定照着 [mu300-linux-vpn](https://github.com/dikeckaan/mu300-linux-vpn) 和
[mu300-linux](https://github.com/dikeckaan/mu300-linux) 里 `mu300-extra` 的 own-extra 机制实现。

给 **ZTE F50 / MU300**、**U30 Air**、**V50** 上运行的 [mu300-linux](https://github.com/dikeckaan/mu300-linux)

