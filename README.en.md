# WishToken Desktop

[中文](README.md) · [Downloads](https://github.com/xxx-holic/wishtoken-desktop/releases) · [Setup guide](docs/QUICKSTART.md) · [Community](https://t.me/wishtoken_group)

A desktop tool for managing and switching Codex accounts. Import accounts, check remaining quota, choose a channel and model, then launch Codex with your existing projects and conversations.

Available for Windows, macOS and Linux. Accounts are stored locally.

![WishToken Desktop account view](docs/assets/accounts.png)

## Features

- **Multiple accounts:** import account files or sign in, check quota, add notes and search.
- **Quick switching:** switch the main Codex App account or launch a separate instance or CLI.
- **Local API service:** add BPS accounts and connect Codex or other clients using a local URL and a separate API key.
- **Explicit choices:** choose BPS, native Codex, or the Fenjue and Work preview channels. Failed requests do not silently switch channels.
- **BPS models and search:** select GPT-6.2 Astra / Sol, use basic web search and Codex local file tools. See [channel capabilities](docs/BPS_TRANSPORT.md) for model and reasoning limits.
- **Compare responses:** run the same prompt across channels and save the results.
- **In-app updates:** receive a notification, download the new version and confirm installation.

Fenjue requires a separate [feature code](docs/FEATURE_LICENSE.md). BPS and native Codex do not. Model output depends on the upstream service; comparisons are not quality guarantees.

## Download and start

**Preview.12: [Windows installer](https://github.com/xxx-holic/wishtoken-desktop/releases/download/v0.9.0-fenjue-preview.12/WishToken-Desktop-0.9.0-fenjue-preview.12-win-x64.exe) · [Windows portable ZIP](https://github.com/xxx-holic/wishtoken-desktop/releases/download/v0.9.0-fenjue-preview.12/WishToken-Desktop-0.9.0-fenjue-preview.12-win-x64.zip) · [All platforms](https://github.com/xxx-holic/wishtoken-desktop/releases/tag/v0.9.0-fenjue-preview.12)**

1. Install WishToken Desktop and install Codex App or CLI separately.
2. Import your account file or sign in from the client.
3. Select an account, channel and model, then launch Codex.

Extract the entire portable ZIP before running `WishToken Desktop.exe`. macOS packages support Apple Silicon and Intel; Linux packages include AppImage, deb and tar.gz.

**Upgrading an older client:** Preview.8 and later can check and download updates in the app. Preview.7 and earlier need one manual installation of the latest version first. Windows supports confirmed restart and installation; Mac and non-AppImage Linux downloads require manual installation. See [updates](docs/UPDATES.md).

Packages are currently unsigned, and Mac packages are not notarized. See the [setup guide](docs/QUICKSTART.md), [Linux guide](docs/LINUX.md) and release notes for requirements and validation coverage.

## Documentation

[Local API service](docs/LOCAL_API.md) · [BPS](docs/BPS_TRANSPORT.md) · [BPS to native](docs/BPS_NATIVE_PREVIEW.md) · [Fenjue](docs/FENJUE_PREVIEW.md) · [Work preview](docs/WORK_PREVIEW.md) · [Changelog](CHANGELOG.md)

## Development

Requires Go 1.25+, Node.js 24 and npm. After cloning:

```sh
go vet ./...
go test ./...
cd desktop
npm ci
npm run backend
npm test
npm start
```

See [contributing](CONTRIBUTING.md) for packaging, the protocol login helper and release checks.

## Links

[Account shop](https://wishtoken.team/) · [API relay](https://wishtoapp.com/) · [Announcements](https://t.me/wishtoken_channel) · [Contact](https://t.me/wishtoken_team)

[MIT license](LICENSE) · [Third-party notices](NOTICE.md) · [Privacy](docs/PRIVACY.md) · [Security](SECURITY.md)
