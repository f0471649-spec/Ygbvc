# KinoVault — Video Streaming Platform

Standalone full-stack React 19 + Vite + Express (`server.ts`) OTT streaming app storing metadata and external media links in **MongoDB Atlas** (with local SQLite fallback via `node:sqlite`).

## Features
- **Cinema Dark UI**: Responsive 2-per-row discovery & suggestion grids, sharp full-bleed thumbnails, Watch page, vertical Shorts feed (`/shorts`), Channels, Models, Categories, and Search.
- **Smart Player**: Supports direct MP4/WebM, adaptive HLS (`.m3u8` via `hls.js`), automatic stream refresh, and relay fallback (`/api/videos/:id/stream`).
- **Video Hover Previews**: Lightweight muted looping MP4 hover/swipe previews with a global single-active-preview coordinator.
- **Monetization Slots**: Configurable Adsterra/VAST placements managed from the protected admin panel (including In-Banner Video, Out-stream Slider, Shorts VAST, Interstitial, In-Page Push, Native, Popunder, Pre-roll, and Banners).
- **Protected Admin Panel**: Authenticated CRUD for videos, channels, models, categories, bulk imports, and monetization settings (JWT `Authorization: Bearer`, `ADMIN_AUTH_DISABLED=false`).

## Local Development
```bash
npm install
npm run dev
```
Runs Express API + Vite frontend on `http://localhost:3000`.

## Production Deployment: Cloudflare Pages (Frontend) + Railway (Backend)

### 1. Deploy Backend on Railway (API-Only)
1. Connect this GitHub repository to a new **Railway** service (`railway.json` is pre-configured).
   - **Builder**: Railpack (`node --check server.ts` — skips frontend `vite build` completely)
   - **Start Command**: `npm run start` (`node server.ts`, requires Node `>=22.18.0`)
   - **Healthcheck Path**: `/api/health`
2. Add these **Railway Environment Variables**:
   | Variable | Value |
   | --- | --- |
   | `NODE_ENV` | `production` |
   | `API_ONLY` | `true` |
   | `MONGODB_URI` | Your MongoDB Atlas connection string |
   | `MONGODB_DB_NAME` | `kinovault` |
   | `JWT_SECRET` | Long random secret string |
   | `ADMIN_AUTH_DISABLED` | `false` |
   | `CORS_ORIGIN` | Your Cloudflare Pages URL(s), e.g. `https://your-site.pages.dev,https://*.pages.dev` |
   | `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Optional (or claim via first-run Setup form) |
3. Copy your deployed Railway HTTPS URL (e.g. `https://kinovault-production.up.railway.app`).
   - Verify `https://<your-railway-url>/api/health` returns `{"status":"ok",...}`.

### 2. Deploy Frontend on Cloudflare Pages
1. Connect the same GitHub repository to **Cloudflare Pages**.
   - **Framework preset**: Vite (or None)
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
   - SPA routing (`public/_redirects`) and cache/security headers (`public/_headers`) are included automatically.
2. Add this **Cloudflare Pages Environment Variable**:
   | Variable | Value |
   | --- | --- |
   | `VITE_API_BASE_URL` | Your Railway backend URL (no trailing slash), e.g. `https://kinovault-production.up.railway.app` |
3. Deploy (and trigger a rebuild if you change `VITE_API_BASE_URL`, since Vite bakes it at build time).
4. If you attach a custom domain to Cloudflare Pages, add it to Railway's `CORS_ORIGIN` (comma-separated) and redeploy/restart Railway.

### Single-Server Option (Optional)
```bash
npm install
npm run build
npm start
```
Requires Node.js `>=22.18.0`.
