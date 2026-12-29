# KinoVault — Video Streaming Platform

Standalone full-stack React 19 + Vite + Express (`server.ts`) OTT streaming app that stores only metadata and external media links in **MongoDB Atlas** (with local SQLite fallback via `node:sqlite`).

## Features
- **Cinema Dark UI**: Responsive grid layout, Watch page, vertical Shorts feed (`/shorts`), Channels, Models, Categories, and Search.
- **Smart Player**: Supports direct MP4/WebM, adaptive HLS (`.m3u8` via `hls.js`), automatic stream refresh, and relay fallback (`/api/videos/:id/stream`).
- **Video Hover Previews**: Lightweight muted looping MP4 hover/swipe previews with a global single-active-preview coordinator and red bottom progress bar.
- **Monetization Slots**: Configurable Adsterra placements managed from the protected admin panel (`ad_settings`).
- **Protected Admin Panel**: Authenticated CRUD for videos, channels, models, categories, bulk imports, and monetization settings. Route is hidden from public navigation and protected by JWT auth (`ADMIN_AUTH_DISABLED=false`).

## Environment Variables
Copy `.env.example` to `.env` and fill in your values (never commit `.env`):

| Variable | Description |
| --- | --- |
| `VITE_API_BASE_URL` | Backend API origin when frontend is hosted separately (e.g. `https://api.yourdomain.com`). Leave empty for single-server mode. |
| `CORS_ORIGIN` | Comma-separated allowed frontend origins (e.g. `https://your-site.pages.dev,https://*.pages.dev`). Leave empty for single-server mode. |
| `MONGODB_URI` | MongoDB Atlas connection string. |
| `MONGODB_DB_NAME` | Database name (default: `kinovault`). |
| `DATABASE_URL` | Local SQLite fallback path (default: `./data/kinovault.db`). |
| `JWT_SECRET` | Long random secret string for signing admin Bearer tokens. |
| `ADMIN_AUTH_DISABLED` | Keep `false` in production. |

## Local Development
```bash
npm install
npm run dev
```
Runs Express API + Vite frontend on `http://localhost:3000`.

## Production Deployment

### Option A: Single Server (VPS)
```bash
npm install
npm run build
npm start
```
Requires Node.js 22+ (or run `npx tsx server.ts`).

### Option B: Split Deploy (Cloudflare Pages + Node VPS)
- **Frontend (Cloudflare Pages)**:
  - Build command: `npm run build`
  - Output directory: `dist` (includes `public/_redirects` for SPA routing)
  - Env var: `VITE_API_BASE_URL=https://api.yourdomain.com`
- **Backend (VPS / Node host)**:
  - Set `NODE_ENV=production`, `MONGODB_URI`, `MONGODB_DB_NAME`, `JWT_SECRET`, `ADMIN_AUTH_DISABLED=false`, and `CORS_ORIGIN=https://your-site.pages.dev`.
  - Run `npm install && npm run build && npm start` behind HTTPS (Nginx / Caddy / Cloudflare Tunnel).
  - Optional: `npx playwright-core install chromium` if browser-based stream extraction fallback is needed.
