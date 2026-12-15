# LEVI Command Center

A Windows desktop app that keeps your AI work in one place: projects, tasks, reminders, Claude accounts and browser profiles, handoffs between accounts, and prompts that wait for their turn. Everything is saved on your own computer.

## Install

Download `LEVI-Command-Center-0.3.0-Windows-x64-Setup.exe` from the [latest release](https://github.com/Pragadeesh-asp/levi-command-center/releases/latest) and run it. It installs for your Windows account only. The installer is not code-signed, so Windows SmartScreen may warn: choose "More info", then "Run anyway". A newer installer updates the app and keeps your data.

Closing the window keeps LEVI in the tray, so reminders still arrive. Use Quit in the tray menu to stop it.

## On its own or with LEVI Browser

Command Center needs no other app. Prompts are copied and Claude opens in your default browser.

With [LEVI Browser](https://github.com/Pragadeesh-asp/levi-browser) on the same computer, it can also fill in a prompt on claude.ai in the Space you choose, and show when a Claude limit is reached and when it ends. You always press Send yourself. The two apps share small files in `%LOCALAPPDATA%\LEVI\ecosystem`; nothing goes over the network.

## Your data

Projects, tasks, accounts and prompts stay on this computer. LEVI makes a copy of its database every day. AI features need a provider that you connect yourself; its key is kept in Windows Credential Manager.

## Develop

Requirements: Node.js 24, Rust stable, Microsoft C++ Build Tools with the Windows SDK, and the WebView2 Runtime.

```powershell
npm ci
npm run tauri dev
```

`npm run build`, `npm run lint` and `npm test` check the interface; `cargo test` in `src-tauri` checks the rest. `npx tauri build` makes the installer.

See [architecture](docs/ARCHITECTURE.md), [database](docs/DATABASE.md), [progress](docs/PROGRESS.md) and [known issues](docs/KNOWN_ISSUES.md).
