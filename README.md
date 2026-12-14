# AutoShutdown

适用于 Windows x64 的自动关机工具。

## 安装与使用

选择一种安装包，运行后按向导完成安装。

[![Setup x64](https://img.shields.io/badge/Setup-x64-2d7d9a.svg)](https://github.com/merept/AutoShutdown/releases/download/v1.2.2/AutoShutdown_1.2.2_x64_setup.exe)
[![WebView2 x64](https://img.shields.io/badge/WebView2-x64-67b7d1.svg)](https://github.com/merept/AutoShutdown/releases/download/v1.2.2/AutoShutdown_1.2.2_x64_WebView2_setup.exe)
[![Gitee x64](https://img.shields.io/badge/Gitee-x64-C71D23.svg)](https://gitee.com/merept/AutoShutdown/releases/download/v1.2.2/AutoShutdown_1.2.2_x64_setup.exe)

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

安装程序会将 `autoshutdown-cli` 加入 PATH。安装后新开一个 PowerShell 窗口，可用以下命令查看用法和版本。

```powershell
autoshutdown-cli --help
autoshutdown-cli --version
```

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

### 输出与退出码

默认输出可读的文本。`--json` 将结果写入标准输出，包含 `ok`、`code`、`message`，成功时还包含 `data`。例如应用未运行时查询状态，会返回 `code: "APP_STOPPED"`，退出码为 `0`。

| 退出码 | 含义 |
| --- | --- |
| `0` | 操作成功。 |
| `1` | 操作失败，例如设备不支持所选动作。 |
| `2` | 命令或参数无效。 |
| `3` | 已有任务、找不到匹配的任务，或任务正在执行而无法取消。 |
| `4` | 无法连接应用，或尚未收到任务结果的确认。收到 `RESULT_UNKNOWN` 时，先用 `status` 核对任务状态。 |

PowerShell 中可通过 `$LASTEXITCODE` 读取退出码。

## 开发与构建

在 Windows x64 上准备 Node.js 24 LTS、npm、Rust 的 `x86_64-pc-windows-msvc` 工具链、Visual Studio C++ Build Tools 和 WebView2。环境配置见 [Tauri 官方文档](https://v2.tauri.app/start/prerequisites/#windows)。

在仓库根目录执行：

```powershell
npm ci
npm run dev:tauri
```

开发模式模拟关机。在另一个终端中运行以下命令可构建正式安装包：

```powershell
npm run dist:tauri
```

在线和离线安装包均输出到 `release/tauri/`。如需验证桌面流程，可先运行 `npm run preview:tauri` 生成模拟关机预览版，再运行 `npm run test:tauri`。
