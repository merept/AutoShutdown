# AutoShutdown

## Tauri 正式版

Tauri 版保留现有 React 界面，使用 Windows WebView2 显示界面。`npm run dev:tauri` 启动开发版，`npm run preview:tauri` 生成可直接运行的 `AutoShutdown-preview.exe`。这两种构建到期时都只模拟关机。

安装 [Rust MSVC 工具链](https://rustup.rs/) 和 [Tauri 所需的 Visual Studio C++ Build Tools](https://v2.tauri.app/start/prerequisites/#microsoft-c-build-tools)，执行 `npm ci` 和 `npm run dist:tauri` 后，`release/tauri/` 下会生成两份 Windows x64 NSIS 安装包。

- `*_online-setup.exe` 检测到 WebView2 缺失时，会联网从微软下载安装。系统已有 WebView2 时可以离线安装。
- `*_offline-setup.exe` 内嵌 WebView2 Evergreen 安装程序，可在缺少运行时的系统上离线安装。

两份安装包都支持仅为当前用户安装和为所有用户安装。以管理员权限运行安装器时，安装向导会显示安装范围选择页。标准用户直接运行时按当前用户安装。安装目录包含 `AutoShutdown.exe`、`uninstall.exe` 和 `resources/frontend/`。安装版会在任务到期时执行真实强制关机。模拟预览版位于 `release/tauri/preview/`，运行时需要保留同目录下的 `resources/`。

生成预览版后可用 `npm run test:tauri` 驱动实际的 WebView2 窗口，验证界面、托盘隐藏、单实例恢复和模拟关机流程。

## Electron 原版

中文 Windows 自动关机工具。使用 Electron、React、TypeScript、Ant Design 和 Tailwind CSS，界面为自定义标题栏及白灰蓝主题。

## 使用

1. 安装 `release/AutoShutdown Setup 1.0.0.exe`，或运行 `release/win-unpacked/AutoShutdown.exe`。
2. 选择倒计时（时、分、秒）或完整日期时间，点击“开始关机任务”。
3. 阅读强制关机提醒，点击“确认并开始”。勾选“不再提示”后会在本机保存，下次不再弹出；可在设置中恢复提醒。
4. 任务运行时可取消。关闭窗口默认每次都询问，可以勾选「不再提示」，记住本次选择，也可以在设置中调整。有任务时，退出“自动关机”需要再次确认。双击托盘图标可恢复窗口。

**正式版本会强制关闭电脑，未保存的内容可能丢失。** 任务进入执行阶段后无法保证取消。

## 开发与构建

建议使用 Node.js 24 LTS 和 npm。依赖版本以 `package-lock.json` 为准。

```powershell
npm ci
npm run dev
npm run typecheck
npm test
npm run build
npm run test:electron
npm run pack:win
npm run dist:win
```

`test:electron` 需要先 build，会打开并自动关闭真实 Electron 开发窗口，截图保存至 `docs/screenshots/`。开发模式（包括 `npm run dev`、直接运行构建后的 main）到点仅显示模拟结果，**不执行系统关机**。安装包和目录版为正式模式，实际执行强制关机。

`npm run test:packaged` 仅检查目录版能否启动、显示并取消提醒弹窗，不创建关机任务。它不是实际关机验收。

偏好保存在 Electron 的用户数据目录，仅包含提醒设置；关机任务只在主进程内存中保存，不上传数据。

## 行为限制

- 软件必须保持运行；崩溃、结束进程、退出或系统重启后任务失效，不自动恢复。
- 不阻止睡眠，不主动唤醒电脑。睡眠期间错过目标时间，恢复后取消任务并提示，不补执行关机。
- 两种模式都使用系统时钟与目标时间比较。调整系统时间会改变剩余时间，向前越过目标时间会触发到期。
- 到点表示提交 Windows 关机请求，最终关机耗时仍受系统策略和关机流程影响。
- 首版仅提供 Windows x64；无自动更新、开机自启、重复任务和远程操作。
- 当前构建未配置代码签名证书，Windows 可能显示发布者未验证提示。

## 文档

- 设计：`docs/superpowers/specs/2026-10-28-auto-shutdown-design.md`
- 实施计划：`docs/superpowers/plans/2026-10-28-auto-shutdown.md`
- 验证记录：`docs/verification.md`
