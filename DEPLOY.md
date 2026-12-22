# AutoShutdown 公网部署指南

本指南供协助用户部署的 agent 阅读。交付目标是一个公网 HTTPS 地址，同时供 Windows 正式安装版连接和浏览器打开控制页。下文用 `https://remote.example.com` 举例，实际部署及交付时应替换为用户自己的域名。

## 1. 核对部署条件和交付物

- 确认用户授权的部署平台、域名及 DNS 管理范围。记录公网入口、私有后端网络、证书管理方式、已有站点和数据备份位置。共享网关只增加本域名的站点配置。
- 确认 Windows 正式安装版包含「设置 → 远程控制」。服务端可以影响设备上的电源操作，部署主机应由用户信任和管理。

### 克隆对应版本的 Server 和 Web 子模块

先确定与用户安装版对应的 AutoShutdown 父仓库发布标签或提交。若安装版来自自定义构建，以该构建记录的父仓库提交为准。父仓库锁定的 Server、Web 子模块提交是匹配依据，三个仓库的版本号可能不同。

在独立目录克隆父仓库，将 `<父仓库标签或提交>` 替换成目标安装版对应的引用。`git submodule update --init` 会根据父仓库的 `.gitmodules` 克隆 Server 和 Web，并分别检出父仓库记录的提交。开始准备部署文件前，记下以下命令输出的三个提交。

```sh
git clone --no-checkout https://github.com/merept/AutoShotdown.git autoshutdown-deploy
cd autoshutdown-deploy
git checkout --detach "<父仓库标签或提交>"
git submodule update --init --recursive -- remote-control/server remote-control/web
git rev-parse HEAD
git submodule status -- remote-control/server remote-control/web
```

若版本记录指向尚未发布的用户工作区，使用已授权的该工作区内容和来源记录准备产物。保持现有分支及未提交改动。目标引用暂时无法取得时，应先按安装版发布记录和仓库权限排查，避免擅自用默认分支或最新标签替代。

### 生成部署文件

**服务端 JAR。** 在准备制品的环境使用 Java 21 和 Maven，从上述父仓库根目录执行：

```sh
mvn -f remote-control/server/pom.xml package
```

发布 `remote-control/server/target/remote-server-<服务端版本>.jar`，以该提交的 `pom.xml` 为准。当前项目产物名为 `remote-server-0.1.0-SNAPSHOT.jar`。用 `jar tf` 检查归档内包含 `BOOT-INF/classes/` 和 `BOOT-INF/lib/`，排除未重打包的 `.jar.original`。

**控制网页静态文件。** 使用 Node.js 22.12 或更新的 LTS 版本，按该提交的锁文件安装依赖并生成静态页面：

```sh
npm --prefix remote-control/web ci
npm --prefix remote-control/web run build
```

发布 `remote-control/web/dist/` 的全部内容。确认根目录有 `index.html`，页面引用的 CSS 和 JavaScript 文件齐全。部署平台要求上传归档时，把 `dist/` **目录里的内容**打包，使解压根目录直接包含 `index.html`，并保留资源目录结构。

记录实际使用的 JAR 和网页静态文件。以下部署步骤直接使用从子模块生成的文件。

## 2. 部署服务端

在平台上将服务端 JAR 部署为单实例常驻服务，配置异常退出后自动重启。设备连接、短期 PIN 和 SSE 订阅由该实例维护。Linux 主机可使用 systemd 托管发布 JAR，进程入口为 Java 21 加发布 JAR，使用专用低权限账户。部署平台若已托管进程生命周期，就沿用平台的启动、重启和日志功能。

| 设置 | 填写方式 |
| --- | --- |
| `REMOTE_DATA` | 服务账户可写的持久目录。Linux 可用 `/var/lib/autoshutdown`。部署替换后保留目录中的 `remote.sqlite` |
| `SERVER_ADDRESS` | 后端可供网关访问的私有监听地址，由实际平台决定 |
| `SERVER_PORT` | 网关连接的后端端口，例如 `8080`。通过平台网络或防火墙限制为网关可达 |
| `SERVER_FORWARD_HEADERS_STRATEGY` | 在可信反代后使用 `native`，并让网关转发原请求的 HTTPS 协议 |

启动后确认进程正常、能写入持久目录，并且网关能够向该实例转发请求。服务无法启动时，先查看服务日志和运行账户权限。

## 3. 发布控制网页和公网入口

将 `remote-control/web/dist/` 的**内容**放到站点根目录。Linux 上可用 `/var/www/autoshutdown`，检查该目录下直接存在 `index.html`，且网关有读取权限。静态文件和下面的代理路由必须由同一公网域名提供，网页使用同源的 `/api`。

为用户域名配置 DNS 和 TLS。DNS 记录应指向实际公网入口，站点证书需要被 Windows 与用户浏览器信任。按下表配置路由，保留请求路径和浏览器 Cookie。

| 公网入口 | 网关配置 |
| --- | --- |
| `https://remote.example.com/` | 控制网页及其静态资源 |
| `https://remote.example.com/api/*` | 原样转发给远控服务端，保留 HTTPS 转发信息和会话 Cookie |
| `https://remote.example.com/api/events` | 同一服务端的 SSE，保留流式传输 |
| `wss://remote.example.com/device` | 同一服务端的桌面 WebSocket，保留 Upgrade 和原始路径 |

以下为 Caddy 站点配置示例。将 `remote.example.com` 换成用户的域名，将 `autoshutdown-backend:8080` 换成网关实际可访问的内部服务名和端口，并确保它能解析。站点根目录应指向上一步的网页发布目录。

```caddyfile
remote.example.com {
    @backend path /api/* /device
    handle @backend {
        reverse_proxy autoshutdown-backend:8080
    }
    @controlPages path /immediate /countdown /datetime
    rewrite @controlPages /index.html
    handle {
        root * /var/www/autoshutdown
        file_server
    }
}
```

已有 HTTPS 网关时，将对应路由接入现有站点，保留配置备份并在应用前校验。直接访问或刷新 `/immediate`、`/countdown`、`/datetime` 时，应返回网页的 `index.html` 并保留当前 URL。确认 WebSocket 握手能升级，SSE 响应禁用缓冲且能维持长连接。首次访问设备列表时，公网 HTTPS 响应中的 `remote_session` Cookie 应带有 `Secure`、`HttpOnly` 和 `SameSite=Strict`。[Caddy 自动 HTTPS](https://caddyserver.com/docs/automatic-https) · [Caddy 反向代理](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)

## 4. 从公网验证并完成配对

1. 从部署主机之外的网络打开控制网页，确认首页和资源均成功加载，证书受信任。`GET /api/devices` 应返回 HTTP 200 和设备数组，首次访问的空数组属于正常结果。携带同一会话 Cookie 访问 `/api/events`，确认 SSE 收到 `devices` 事件。
2. 验证 `wss://remote.example.com/device` 能接收 `{"type":"probe","version":1}` 并返回 `{"type":"probe.ready","version":1}`。然后在 Windows 正式安装版打开「设置 → 远程控制」，填入实际公网 HTTPS 地址。离开输入框，等待地址验证并显示已保存。
3. 从桌面标题栏打开「远程控制」，开启开关并生成 PIN。用任意可访问该域名的浏览器打开同一个 HTTPS 地址，在网页输入 PIN，再回到桌面确认授权。
4. 确认网页显示设备在线。用同一浏览器重新打开网页，确认授权可恢复。正式版会执行真实电源操作，执行测试任务前先取得设备使用者授权。

## 5. 故障定位、升级和交付

| 现象 | 排查动作 |
| --- | --- |
| 公网首页打不开或证书报错 | 核对域名解析、网关监听和证书链 |
| 首页打开但资源或接口报 404 | 检查 `index.html` 是否放在站点根目录，以及 `/api/*` 是否优先走后端转发 |
| 接口返回 502 或桌面校验超时 | 检查服务进程、网关对私有后端的访问权限，以及 `/device` 的 WebSocket 升级 |
| 网页能配对但在线状态不更新 | 检查 SSE 是否被代理缓冲或被网关提前关闭 |
| 页面重开后授权丢失 | 确认使用同一域名及浏览器配置，检查 Cookie、持久存储挂载和 SQLite 是否更换 |

升级前备份 SQLite、旧 JAR、旧网页静态文件和网关配置。从目标父仓库版本的两个子模块重新生成并替换部署文件后，复查公网首页、地址探测和配对。验收失败时恢复上一套产物与配置。涉及数据库变更时，用经校验的更新前备份恢复相容的数据。

交付实际公网 HTTPS 地址，注明它同时用于桌面设置和浏览器控制页。附上部署版本及制品来源、日志位置、SQLite 数据与备份目录。把已完成的公网验证和仍需用户在 Windows 正式安装版确认的步骤写清楚。
