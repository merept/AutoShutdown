# AutoShutdown

适用于 Windows x64 的自动关机工具。

## 安装与使用

选择一种安装包，运行后按向导完成安装。

[![Setup x64](https://img.shields.io/badge/Setup-x64-2d7d9a.svg)](https://github.com/merept/AutoShutdown/releases/download/v2.2.1/AutoShutdown_2.2.1_x64_setup.exe)
[![WebView2 x64](https://img.shields.io/badge/WebView2-x64-67b7d1.svg)](https://github.com/merept/AutoShutdown/releases/download/v2.2.1/AutoShutdown_2.2.1_x64_WebView2_setup.exe)
[![Gitee x64](https://img.shields.io/badge/Gitee-x64-C71D23.svg)](https://gitee.com/merept/AutoShutdown/releases/download/v2.2.1/AutoShutdown_2.2.1_x64_setup.exe)

- **普通安装包** `*_setup.exe`。系统缺少 Microsoft Edge WebView2 时，安装程序会联网下载并安装它。
- **内置 WebView2 的安装包** `*_WebView2_setup.exe`。内置 WebView2 安装程序，适合无法联网的电脑。

### 安排任务

- **倒计时关机**按设定的时长执行任务。
- **定时关机**在指定的日期和时间执行任务。

在开始按钮旁的更多选项中，可选择关机、重启、睡眠或休眠，也可为本次任务启用「全屏时跳过」。设置好时间后，点击主按钮开始任务。普通关机和重启可能被尚未保存的应用阻止。选择强制关机或强制重启时，请先保存工作。

可以从「预设」快速填入时间。「最近使用」还能回填任务动作、强制选项和全屏跳过设置，悬停可查看详情。旧版历史仍可回填时间。

最小化到托盘后，任务继续运行。执行前可从提醒或托盘取消、延后任务。在设置中可选择睡眠期间错过任务后，是取消、恢复后立即执行，还是恢复后延迟执行。

应用会记住主窗口的大小和位置。原显示器不可用时，窗口会在主屏居中。要查看当前版本的更新日志，打开「设置 → 关于 → 查看更新日志」。

## CLI

安装程序会将 `autoshutdown-cli` 加入 PATH。安装后新开一个 PowerShell 窗口，即可运行 CLI。下面的远控命令以当前源码为准，可先用 `--version` 和 `--help` 确认本机安装的版本及其支持的命令。

```powershell
autoshutdown-cli --help
autoshutdown-cli --version
autoshutdown-cli schedule --help
autoshutdown-cli remote --help
autoshutdown-cli remote server set --help
autoshutdown-cli remote controllers rename --help
```

各级子命令都支持 `-h` 和 `--help`，包括 `remote pair approve` 等多级命令。查看帮助或版本无需启动桌面后台。

| 命令 | 用途 |
| --- | --- |
| `schedule` | 创建本机电源任务。 |
| `status` | 查询本机电源任务。 |
| `cancel` | 取消本机电源任务。 |
| `remote` | 管理本机远控设置、浏览器配对和授权。 |

### 创建任务

```text
autoshutdown-cli schedule <shutdown|restart|sleep|hibernate> (--in <时长> | --at <日期时间或当天时间>)
    [--force --yes] [--skip-when-fullscreen] [--notify] [--json]
```

| 动作 | 说明 |
| --- | --- |
| `shutdown` | 关机 |
| `restart` | 重启 |
| `sleep` | 睡眠 |
| `hibernate` | 休眠 |

| 参数 | 说明 |
| --- | --- |
| `--in <时长>` | 指定倒计时时长，支持小时 `h`、分钟 `m`、秒 `s`，例如 `1h30m` 或 `45s`。组合时按小时、分钟、秒的顺序书写。 |
| `--at <日期时间或当天时间>` | 支持当天的本地时间 `HH:mm[:ss]`、完整本地时间 `YYYY-MM-DD HH:mm[:ss]` 和带时区偏移的 ISO 8601 时间。含空格的参数需要加引号。当天时间已过时命令会报错。 |
| `--force --yes` | 强制关机或重启，两个参数必须一起使用。未保存的内容可能丢失。 |
| `--skip-when-fullscreen` | 到点遇到全屏应用或演示状态时跳过本次任务。 |
| `--notify` | 创建成功后发送 Windows 通知。 |
| `--json` | 以 JSON 输出命令结果。 |

`--in` 和 `--at` 二选一。应用未运行时，`schedule` 会静默启动应用并驻留托盘。已有待执行任务时，需要先取消它才能创建新任务。

```powershell
# 30 分钟后关机
autoshutdown-cli schedule shutdown --in 30m

# 今天 23:30 关机
autoshutdown-cli schedule shutdown --at 23:30

# 在指定的本地时间重启，全屏时跳过
autoshutdown-cli schedule restart --at "2027-01-15 23:30" --skip-when-fullscreen

# 1 小时 30 分钟后进入睡眠
autoshutdown-cli schedule sleep --in 1h30m
```

### 查询与取消任务

```text
autoshutdown-cli status [--json]
autoshutdown-cli cancel [--id <任务ID>] [--notify] [--json]
```

- `status` 查询应用和当前任务的状态。有任务时会返回计划执行时间和任务 ID。
- `cancel` 取消当前任务。指定 `--id` 时，仅取消 ID 匹配的任务。可加 `--notify` 在取消成功后发送通知。
- 应用未运行时，查询和取消均保持应用关闭。

```powershell
autoshutdown-cli status
autoshutdown-cli cancel

# 先查询任务 ID，再取消该任务
$status = autoshutdown-cli status --json | ConvertFrom-Json
if ($status.ok -and $status.data.status -eq 'running') {
    autoshutdown-cli cancel --id $status.data.task.id --json
}
```

### 管理本机远控

`remote` 管理当前这台电脑的远控配置。配对后的浏览器可通过控制网页向这台电脑下发任务。CLI 和桌面设置使用同一份配置。执行 `remote` 下的操作时，桌面后台若未运行，会静默启动并驻留系统托盘。启用远控后，后台需要继续运行才能接收指令。

| 命令 | 行为 |
| --- | --- |
| `remote status` | 分行显示本机远控开关、连接状态和服务端地址。 |
| `remote enable` | 启用本机远控并尝试连接已配置的服务端。 |
| `remote disable` | 关闭远控并断开连接，保留服务端地址和已有配对授权。 |
| `remote server` | 显示已保存的服务端地址。 |
| `remote server set <地址>` | 验证并保存服务端地址。地址发生变化时关闭远控，需要再次执行 `remote enable`。 |
| `remote server clear` | 清除本机保存的地址并关闭远控。服务端上的配对授权仍保留。 |

可填写裸域名、域名加端口，或完整的 HTTPS / WSS 地址，路径可以是服务根地址或 `/device`。省略协议时默认使用 WSS，例如 `remote.example.com:8443` 会转换为 `wss://remote.example.com:8443/device`。地址中不能带账号、查询参数或片段。CLI 会在连接验证通过后保存新地址，验证失败时保留之前的设置。正式安装版使用加密连接，本机开发预览可显式使用 `http://127.0.0.1:<端口>`。

```powershell
# 换成你自己的远控服务端域名
autoshutdown-cli remote server set remote.example.com
autoshutdown-cli remote server
autoshutdown-cli remote enable
autoshutdown-cli remote status
```

`remote enable` 返回成功表示开关已启用。连接可能仍在建立，用 `remote status` 确认显示 `连接：已连接` 后再开始配对。脚本可读取 `remote status --json` 的 `data.configured`、`data.enabled`、`data.connected` 和 `data.address`。

### 配对浏览器

配对前先确认本机远控已启用、连接已建立，并使用支持 CLI 配对的服务端版本。可按[自部署远程控制](#自部署远程控制)中的版本对应关系更新服务端。

在终端运行交互式配对命令，可以在同一次运行中生成 PIN、等待请求并确认授权。

```powershell
autoshutdown-cli remote pair interactive
```

1. 在要授权的浏览器中打开 CLI 给出的配对链接，或在远控网页输入 PIN。终端会显示 PIN 的实时剩余有效期。
2. 浏览器提交 PIN 后，终端会显示本次会话的浏览器标识和请求倒计时。核对后输入 `y` 批准、`n` 拒绝，或直接回车退出。也可以按 Ctrl+C 退出。
3. 批准成功后，浏览器的设备列表会出现这台电脑。

交互式配对需要支持配对会话的服务端。旧服务端会返回 `REMOTE_PAIRING_UNSUPPORTED` 并提示更新。新版服务端生成新 PIN 时也会作废本机上一轮尚未确认的请求。

需要脚本调用或分步操作时，可以使用以下命令。

| 命令 | 行为 |
| --- | --- |
| `remote pair open` | 生成新的 8 位 PIN 和配对链接。PIN 有效期为 120 秒，生成新 PIN 会使旧 PIN 失效。 |
| `remote pair pending` | 查询待确认请求，显示请求 ID、浏览器标识和剩余时间。 |
| `remote pair approve <请求ID>` | 批准指定请求，授权对应浏览器控制本机。 |
| `remote pair reject <请求ID>` | 拒绝指定请求。 |

1. 运行 `autoshutdown-cli remote pair open`。在要授权的浏览器中打开返回的链接，或在远控网页手动输入 PIN。PIN 成功提交后即被使用。
2. 运行 `autoshutdown-cli remote pair pending`，核对浏览器标识并复制对应的请求 ID。请求有效期为 60 秒。
3. 运行 `autoshutdown-cli remote pair approve <请求ID>`，将占位符替换为实际 ID。需要拒绝时使用 `reject`。批准成功后，浏览器的设备列表会出现这台电脑。

请求已过期或已处理时，CLI 会返回 `PAIR_REQUEST_NOT_FOUND`。需要重新配对时生成新 PIN。PIN 和配对链接可用于发起请求，请只分享给要授权的人。

```powershell
autoshutdown-cli remote pair open
autoshutdown-cli remote pair pending --json
$requestId = Read-Host '输入已核对的请求 ID'
autoshutdown-cli remote pair approve $requestId
```

### 管理已授权浏览器

| 命令 | 行为 |
| --- | --- |
| `remote controllers list` | 列出已授权的浏览器，包括浏览器 ID、标识和别名。 |
| `remote controllers rename <浏览器ID> <别名>` | 修改指定浏览器的别名。别名最长 40 个字符，含空格时加引号，传入空字符串可清除别名。 |
| `remote controllers revoke <浏览器ID>` | 撤销指定浏览器的控制权限。已经下发到本机的电源任务仍会继续执行。 |

请从 `controllers list` 复制浏览器 ID。配对请求 ID 用于批准或拒绝，授权后的浏览器 ID 用于改名或撤销。

```powershell
autoshutdown-cli remote controllers list --json
$browserId = Read-Host '输入已核对的浏览器 ID'
autoshutdown-cli remote controllers rename $browserId '我的浏览器'
# 确认需要撤销该浏览器的控制权限时再执行
autoshutdown-cli remote controllers revoke $browserId
```

### 输出、退出码与脚本调用

默认输出可读的文本，失败消息写入标准错误。`remote pair interactive` 需要终端输入，不支持 `--json`。其他执行命令可在末尾添加 `--json`，将结果以 JSON 写入标准输出。结果包含 `ok`、`code`、`message`，成功时还包含 `data`。例如应用未运行时执行顶层 `status --json` 会返回 `APP_STOPPED`，退出码为 `0`。

| 远控命令 | `data` 字段 |
| --- | --- |
| `remote status`、`enable`、`disable`、`server`、`server set`、`server clear` | `configured`、`enabled`、`connected`、`address`。 |
| `remote pair open` | `pin`、`link`、`expiresInSeconds`。PIN 是字符串，可保留开头的 `0`。 |
| `remote pair pending` | `requests` 数组，每项包含 `id`、`browser`、`remainingSeconds`。 |
| `remote pair approve`、`remote pair reject` | `id`、`approved`。 |
| `remote controllers list` | `controllers` 数组，每项包含 `id`、`label`、`alias`。 |
| `remote controllers rename` | `id`、`alias`。 |
| `remote controllers revoke` | `id`。 |

| 退出码 | 含义 |
| --- | --- |
| `0` | 操作成功。 |
| `1` | 操作失败，例如设备不支持所选动作、服务端连接验证失败，或配对请求已过期。 |
| `2` | 命令或参数无效。 |
| `3` | 已有任务、找不到匹配的任务，或任务正在执行而无法取消。 |
| `4` | 无法连接应用，或尚未收到结果确认。收到 `RESULT_UNKNOWN` 时，先用对应的查询命令核对状态，再决定是否重试。 |

PowerShell 中可通过 `$LASTEXITCODE` 读取退出码。脚本可根据 `ok` 和 `code` 处理结果。常见的远控错误有 `REMOTE_PROBE_FAILED`（地址验证失败）、`REMOTE_DISABLED`（本机远控未启用）、`REMOTE_OFFLINE`（本机未连接服务端）、`REMOTE_PAIRING_UNSUPPORTED`（服务端版本不支持 CLI 配对）和 `CONTROLLER_NOT_FOUND`（指定浏览器已不存在）。

```powershell
$remote = autoshutdown-cli remote status --json | ConvertFrom-Json
$exitCode = $LASTEXITCODE
if ($exitCode -ne 0 -or -not $remote.ok) {
    throw $remote.message
}
if ($remote.data.connected) {
    autoshutdown-cli remote controllers list --json
}
```

## 自部署远程控制

部署时选择与正式安装版对应的 AutoShutdown 父仓库版本，按它锁定的提交克隆 Server 和 Web 子模块，再生成部署文件。无需查找发布包。

将 [服务端](https://github.com/merept/AutoShotdownRemoteServer) 和 [网页端](https://github.com/merept/AutoShotdownRemoteWeb) 部署到公网，并为它们配置同一个 HTTPS 域名，例如 `https://remote.example.com`。用你自己的域名替换示例。这个地址既填在桌面设置中，也是在手机或其他电脑上打开控制网页的网址。

1. 按 [DEPLOY.md](DEPLOY.md) 的命令部署服务端和控制网页。也可把指南交给 agent，提供部署主机和公网域名，由它协助配置。
2. 在正式安装版中打开「设置 → 远程控制」，填入部署的公网 HTTPS 地址。离开输入框时会校验并保存。清空地址会关闭远控。
3. 从桌面标题栏打开「远程控制」，开启「本机远控」并生成 PIN。用浏览器打开同一个 HTTPS 地址，输入 PIN，再在桌面确认该浏览器的控制授权。
4. 同一浏览器保留站点 Cookie 时，重开控制页可直接恢复授权。可在桌面撤销浏览器授权。

正式安装版接收远程电源命令后会执行真实操作，请只配置你信任的服务端。

## 如何构建

在 Windows x64 上准备 Node.js 24 LTS、npm、Rust 的 `x86_64-pc-windows-msvc` 工具链、Visual Studio C++ Build Tools 和 WebView2。环境配置见 [Tauri 官方文档](https://v2.tauri.app/start/prerequisites/#windows)。

在仓库根目录执行：

```powershell
npm ci
npm run dev:tauri
```

开发模式使用模拟关机。构建正式安装包：

```powershell
npm run dist:tauri
```

正式包启用真实关机，输出在线安装包 `AutoShutdown_<版本>_x64_setup.exe` 和内置 WebView2 的离线安装包 `AutoShutdown_<版本>_x64_WebView2_setup.exe` 到 `release/tauri/`。如需验证桌面流程，先运行 `npm run preview:tauri` 生成模拟关机预览版，再运行 `npm run test:tauri` 与 `npm run test:cli`。

签名的发布包使用 `build.cmd`，需要在 `%USERPROFILE%\.tauri\` 放置 `autoshutdown.key` 与 `autoshutdown.key.pub`。产物输出到 `release/tauri/signed/<版本>/`，并生成 GitHub 与 Gitee 的 `latest.json` 更新清单。密钥不随代码提交。
