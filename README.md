# LEVI Command Center

Organize projects, tasks, reminders, browser profiles, AI accounts, prompts and handoffs on Windows. The desktop app works on its own.

**[Download 0.3.2 for Windows x64](https://github.com/Pragadeesh-asp/levi-command-center/releases/download/v0.3.2/LEVI-Command-Center-0.3.2-Windows-x64-Setup.exe)** · [SHA-256 checksums](https://github.com/Pragadeesh-asp/levi-command-center/releases/download/v0.3.2/SHA256SUMS.txt)

The installer runs for your Windows account. It is unsigned and Windows may show an unknown-publisher warning. Verify the checksum and source before opening it. Keep Windows protections enabled. Quit any existing instance from the tray before updating. Closing the window normally leaves reminders active in the tray.

## New in Windows 0.3.2

- **Prompts** shows credit readings separately from estimated chat tokens. Open a provider's credit or usage menu in Browser 0.4.3. A supported visible label reports credits used or remaining, the time observed and the total when available. A missing reading is unknown. The view marks readings older than 15 minutes and excludes them after a day.
- Turn on **Skip empty Spaces for new prompts** to avoid a recently observed zero credit balance on **Any Space** prompts. A named Space stays selected. You always review the prompt and press Send.
- Turn on automatic import in **Settings → LEVI ecosystem** to bring links explicitly sent from Browser into the task backlog. While Command Center is visible, the inbox is checked every 15 seconds and when you return. It ignores duplicate handoffs. Nothing starts a task or opens a link automatically.
- Silver highlights move around visible cards and primary buttons. Reduce motion in Settings or Windows to keep the edges still.

## Use LEVI Browser and Vault

1. Start [LEVI Browser 0.4.3](https://github.com/Pragadeesh-asp/levi-browser/releases/tag/v0.4.3) once. Open **Browser Profiles** in Command Center. LEVI Spaces appear automatically. **Refresh Spaces** updates names and availability. Select a Space for an account. LEVI Browser handles its own lock prompts.
2. Open **Prompts** and choose Claude, ChatGPT, Gemini, Copilot, Perplexity, Grok, DeepSeek or Mistral. Review the prompt before sending. Claude supports filling the composer. Other destinations use the clipboard. Shared prompts are local files.
3. Right-click a page or link in a regular LEVI tab, choose **Send to Command Center**, then use **Settings → LEVI ecosystem → Import browser tasks**. The same inbox item is imported once. Links can contain private query parameters.
4. Open Vault from the apps menu or Settings. Send a link from **Settings → LEVI ecosystem**, then review it in **Vault → Capture → Browser inbox**. Each app can run separately.

## Understanding usage

- **Website estimates** appear automatically in Prompts for regular tabs in LEVI Browser. Select a provider and compare today with the last 30 days. Only counts, provider, local day and Space ID are shared by the counter. Layout changes, interrupted replies, attachments and hidden model context affect accuracy. Disable it or clear a Space in Browser’s **Prompts and limits**.
- **API usage** is recorded from completed AI Command calls when the configured provider supplies usage. See **Settings → LEVI ecosystem → AI usage by provider**. Missing totals remain unknown. Streaming and cached input reporting depend on the provider. No website estimate is added to API usage.
- **Account limits** remain separate. Claude notices and optional manual readings help choose a Space. Estimates do not determine charges or enforce a quota.

## Local access and backups

**Settings → Local profile** enables a desktop sign-in for this Windows user. It does not encrypt the database. Provider keys use Windows Credential Manager. Command Center keeps database backups.

The optional task companion is for loopback and Android emulator testing only. It requires Node 24 and the desktop database. Running `node remote/server.mjs` uses the real local database on this PC. The companion has a separate owner login at `http://127.0.0.1:47836/`. Do not expose the HTTP server to a network. Use `node --test remote/server.test.mjs` to exercise it on temporary data.

## Develop

Requirements: Node.js 24, Rust stable, Microsoft C++ Build Tools with the Windows SDK, and the WebView2 Runtime.

```powershell
npm ci
npm run tauri dev
```

`npm run build`, `npm run lint` and `npm test` check the interface; `cargo test` in `src-tauri` checks the rest. `npx tauri build` makes the installer.

See [architecture](docs/ARCHITECTURE.md), [database](docs/DATABASE.md), [progress](docs/PROGRESS.md) and [known issues](docs/KNOWN_ISSUES.md).
