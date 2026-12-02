# StreamTry Studio — Tauri workspace

This is the new desktop UI workspace. It is intentionally isolated from the existing Electron application and Node streaming backend while the migration is in progress.

## Stack

- Tauri 2 desktop shell
- React 19 + TypeScript
- Vite 6
- Tailwind CSS 4
- Lucide icons
- Framer Motion

## Development

Install a current Node.js LTS release and Rust (stable), plus the platform prerequisites listed in the Tauri v2 documentation.

```powershell
cd desktop
npm install
npm run tauri dev
```

Build the frontend:

```powershell
npm run build
```

## Migration boundary

The current StreamTry Node/Express API, FFmpeg relay, OAuth providers, Twitch bot, and OBS WebSocket work remain in the existing application. This workspace is the new UI and native-shell foundation only; it does not yet start or replace those services. Integration is being migrated in separate, testable steps so the existing Electron app remains available until parity is verified.
