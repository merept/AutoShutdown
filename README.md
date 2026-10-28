# AutoShutdown

中文 Windows 自动关机工具。使用 Electron、React、TypeScript、Ant Design 和 Tailwind CSS，界面为自定义标题栏及白灰蓝主题。

## 使用

1. 安装 `release/AutoShutdown Setup 0.1.0.exe`，或运行 `release/win-unpacked/AutoShutdown.exe`。
2. 选择倒计时（时、分、秒）或完整日期时间，点击“开始关机任务”。
3. 阅读强制关机提醒，点击“确认并开始”。勾选“不再提示”后会在本机保存，下次不再弹出；底部可恢复提醒。
4. 任务运行时可取消。关闭窗口会进入系统托盘，双击托盘图标恢复；从托盘退出会要求取消任务并退出。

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
