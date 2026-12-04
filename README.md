# AutoShutdown

适用于 Windows x64 的自动关机工具。

## 安装与使用

选择一种安装包，运行后按向导完成安装。

[![Setup x64](https://img.shields.io/badge/Setup-x64-2d7d9a.svg)](https://github.com/merept/AutoShutdown/releases/download/v1.2.0/AutoShutdown_1.2.0_x64_setup.exe)
[![WebView2 x64](https://img.shields.io/badge/WebView2-x64-67b7d1.svg)](https://github.com/merept/AutoShutdown/releases/download/v1.2.0/AutoShutdown_1.2.0_x64_WebView2_setup.exe)
[![Gitee x64](https://img.shields.io/badge/Gitee-x64-C71D23.svg)](https://gitee.com/merept/AutoShutdown/releases/download/v1.2.0/AutoShutdown_1.2.0_x64_setup.exe)

- **普通安装包** `*_setup.exe`。系统缺少 Microsoft Edge WebView2 时，安装程序会联网下载并安装它。
- **内置 WebView2 的安装包** `*_WebView2_setup.exe`。内置 WebView2 安装程序，适合无法联网的电脑。

打开「自动关机」，选择一种方式，设置时间后点击「开始关机任务」。

- **倒计时关机**：设置小时、分钟和秒，倒计时结束后关机。
- **定时关机**：选择具体日期和时间，到点关机。

正式版到点会强制关机，请提前保存工作。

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
