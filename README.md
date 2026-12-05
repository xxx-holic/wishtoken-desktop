# WishToken Desktop

[English](README.en.md) · [下载客户端](https://github.com/xxx-holic/wishtoken-desktop/releases) · [使用说明](docs/QUICKSTART.md) · [交流群](https://t.me/wishtoken_group)

一个帮你管理和切换 Codex 账号的桌面工具。导入账号、查看剩余额度，选好通道和模型，一键启动 Codex，继续之前的项目和对话。

支持 Windows、macOS 和 Linux，账号保存在本机。

![WishToken Desktop 账号界面](docs/assets/accounts.png)

## 能做什么

- **管理多个账号**：导入账号文件或登录授权，查看额度、添加备注、快速查找。
- **一键切号**：切换 Codex App 账号，保留原有项目和对话；也可以启动独立实例或 CLI。
- **本地 API 服务**：把 BPS 账号加入服务，用本地地址和独立 Key 连接 Codex 或其他客户端。
- **自己选通道和模型**：支持 BPS、原生 Codex，以及焚诀和 Work 预览通道，失败时不会偷偷换通道。
- **BPS 模型与搜索**：支持选择 GPT-6.2 Astra / Sol，使用基础网页搜索和 Codex 本地文件工具。各模型、推理档位的可用范围见 [通道说明](docs/BPS_TRANSPORT.md)。
- **对比回答**：用相同题目比较不同通道的回答，保存和查看测试结果。
- **客户端内更新**：有新版时提醒，点击下载，确认后安装，省去反复找安装包。

焚诀通道需要单独的 [功能授权码](docs/FEATURE_LICENSE.md)；BPS 和原生通道不需要。模型输出由上游决定，测试结果仅供对比。

## 下载与使用

**Preview.11：[Windows 安装包](https://github.com/xxx-holic/wishtoken-desktop/releases/download/v0.9.0-fenjue-preview.11/WishToken-Desktop-0.9.0-fenjue-preview.11-win-x64.exe) · [Windows 便携版](https://github.com/xxx-holic/wishtoken-desktop/releases/download/v0.9.0-fenjue-preview.11/WishToken-Desktop-0.9.0-fenjue-preview.11-win-x64.zip) · [全部平台](https://github.com/xxx-holic/wishtoken-desktop/releases/tag/v0.9.0-fenjue-preview.11)**

1. 安装 WishToken Desktop，并另外安装 Codex App 或 CLI。
2. 导入自己的账号文件，或在“授权登录”中完成登录。
3. 选择账号、通道、模型，点击“切换并启动”。

便携版请先完整解压，再运行 `WishToken Desktop.exe`。macOS 提供 Apple Silicon / Intel 两种包；Linux 提供 AppImage、deb 和 tar.gz。

**从旧版升级**：Preview.8 起可在客户端内检查和下载更新；Preview.7 及更早版本需先手动覆盖安装一次最新版。Windows 支持确认后重启安装；Mac 和非 AppImage 的 Linux 包下载后仍需手动安装。详见 [更新说明](docs/UPDATES.md)。

安装包目前未签名，Mac 也未公证。系统要求、安装步骤和各平台验证范围见 [使用说明](docs/QUICKSTART.md)、[Linux 说明](docs/LINUX.md) 和对应版本的发布说明。

## 常用文档

[本地 API 服务](docs/LOCAL_API.md) · [BPS 通道](docs/BPS_TRANSPORT.md) · [BPS → 原生](docs/BPS_NATIVE_PREVIEW.md) · [焚诀通道](docs/FENJUE_PREVIEW.md) · [Work 预览](docs/WORK_PREVIEW.md) · [更新记录](CHANGELOG.md)

## 开发与贡献

需要 Go 1.25+、Node.js 24 和 npm。克隆仓库后运行：

```sh
go vet ./...
go test ./...
cd desktop
npm ci
npm run backend
npm test
npm start
```

安装包构建、协议登录组件和发布流程见 [贡献指南](CONTRIBUTING.md)。

## 相关入口

[账号商城](https://wishtoken.team/) · [API 中转](https://wishtoapp.com/) · [链动小铺](https://wzyp.cn/shop/6YHGJOPN) · [通知频道](https://t.me/wishtoken_channel) · [联系合作](https://t.me/wishtoken_team)

[MIT 许可证](LICENSE) · [第三方说明](NOTICE.md) · [隐私说明](docs/PRIVACY.md) · [问题与安全反馈](SECURITY.md)
