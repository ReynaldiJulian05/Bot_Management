# Deploying TSNChatbot for 24/7 Always-On Hosting

This project compiles both the React frontend (`dist/`) and a standalone production Node.js server (`server.js`) so you can run TSNChatbot 24/7 on any Node.js hosting provider, VPS, Docker host, or Cloud Run.

## Included Production & 24/7 Files

- `server.js` — Production ESM Express server compiled from `server.ts` via `npm run build` (serves `dist/` + all `/api/*` endpoints).
- `package.json` — Standard `npm run build` (`vite build` + `esbuild` -> `server.js`) and `npm start` (`NODE_ENV=production node server.js`) commands.
- `Dockerfile` & `.dockerignore` — Multi-stage Node 22 Alpine container running as non-root `node` user with a built-in `/api/health` check.
- `docker-compose.yml` — One-command 24/7 container stack (`restart: unless-stopped`) with persistent `./data` storage.
- `ecosystem.config.cjs` — PM2 process supervisor config for 24/7 VPS hosting (`node server.js` + crash recovery + 512M memory guard).
- `deploy/tsnchatbot.service` — Native Linux `systemd` daemon unit with `Restart=always` and filesystem hardening.
- `.env.example` — Environment variable template (never commit your real `.env`).

---

## Step 1: Prepare Environment Variables (`.env`)

On your server or hosting dashboard, create `.env` from `.env.example`:

```bash
cp .env.example .env
```

Generate a 64-character hex encryption key for `TOKEN_ENCRYPTION_KEY`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Configure these variables:
- `NODE_ENV=production`
- `PORT=3000` (or leave unset on hosts like Render/Railway/Cloud Run that inject `PORT` automatically)
- `GEMINI_API_KEY` — Gemini API key for store AI chatbots & media verification
- `APP_URL` — Public HTTPS URL of your hosted website (e.g., `https://station.tsnchatbot.com`)
- `TOKEN_ENCRYPTION_KEY` — 64-char hex secret for encrypting Discord bot tokens on the server
- Optional Google Drive Service Account variables (`GOOGLE_SERVICE_ACCOUNT_JSON`, folder IDs)

---

## Option 1: Managed Node.js Website Hosting (Render, Railway, Fly.io, DigitalOcean App Platform, cPanel Node.js)

1. Push this repository to GitHub (make sure `.env` is NOT committed).
2. Create a new **Web Service** linked to your GitHub repo with:
   - **Runtime:** Node.js 22
   - **Build Command:** `npm install && npm run build`
   - **Start Command:** `npm start` (runs `NODE_ENV=production node server.js`)
   - **Health Check Path:** `/api/health`
3. Paste your environment variables (`GEMINI_API_KEY`, `TOKEN_ENCRYPTION_KEY`, `APP_URL`, etc.) into the provider's Secrets/Env Vars panel.
4. Choose an Always-On / Starter plan (avoid free sleep tiers if you need 24/7 uptime) and attach your custom domain (automatic HTTPS SSL included).

---

## Option 2: Docker & Docker Compose (24/7 on Any Server)

Ideal for DigitalOcean Droplets, Hetzner, Vultr, AWS EC2/Lightsail, or a local home server:

```bash
cp .env.example .env
# Edit .env with your real keys, then build & start 24/7:
docker compose up -d --build
```

Check container health and logs:

```bash
docker compose ps
curl http://127.0.0.1:3000/api/health
docker compose logs -f tsnchatbot
```

---

## Option 3: Linux VPS with PM2 + Nginx HTTPS (Ubuntu/Debian)

1. Install Node.js 22 LTS, PM2, and Nginx on your VPS:
   ```bash
   sudo npm install -g pm2
   sudo apt update && sudo apt install -y nginx certbot python3-certbot-nginx
   ```
2. Clone your repo, create `.env`, build `dist/` and `server.js`, and launch 24/7 via PM2:
   ```bash
   npm install
   npm run build
   mkdir -p logs data
   pm2 start ecosystem.config.cjs --env production
   pm2 save
   pm2 startup
   ```
3. Run the command printed by `pm2 startup` so the website auto-starts after VPS reboots.
4. Create an Nginx site config pointing your domain to `http://127.0.0.1:3000` and enable free HTTPS SSL:
   ```bash
   sudo certbot --nginx -d yourdomain.com
   ```
   *(Prefer native Linux services over PM2? Copy `deploy/tsnchatbot.service` to `/etc/systemd/system/` and run `sudo systemctl enable --now tsnchatbot`.)*

---

## Option 4: Google Cloud Run (Managed 24/7 Container)

```bash
gcloud run deploy tsnchatbot \
  --source . \
  --region asia-southeast2 \
  --allow-unauthenticated \
  --min-instances 1 \
  --set-env-vars "NODE_ENV=production,APP_URL=https://your-cloud-run-url" \
  --set-secrets "GEMINI_API_KEY=GEMINI_API_KEY:latest,TOKEN_ENCRYPTION_KEY=TOKEN_ENCRYPTION_KEY:latest"
```

Setting `--min-instances 1` keeps at least one instance warm 24/7 with zero cold-start delay.

---

## 24/7 Uptime Monitoring

Point UptimeRobot, Better Stack, or Google Cloud Monitoring to:

```text
GET https://your-domain.com/api/health
```

The endpoint responds with HTTP `200 OK`, current `uptimeSeconds`, and `status: "ok"`.

---

## Connecting Your Custom Domain (DNS + HTTPS SSL)

1. **Buy or manage a domain** (Cloudflare Registrar, Namecheap, Niagahoster, Rumahweb, GoDaddy, etc.).
2. **Add DNS records** in your domain registrar or Cloudflare DNS dashboard:
   - **For a VPS (Static IP):**
     - `A` record: Host `@` -> Value `<YOUR_VPS_IP>`
     - `A` record: Host `www` (or `station`) -> Value `<YOUR_VPS_IP>`
   - **For Managed Hosts (Render / Railway / Cloud Run):**
     - Add your domain inside the provider's **Custom Domains** screen and create the `CNAME` record it provides (e.g., `station` -> `your-app.onrender.com`).
3. **Enable HTTPS SSL**:
   - On Render / Railway / Cloud Run / Cloudflare Proxy: SSL certificates are provisioned automatically.
   - On a Linux VPS: Copy `deploy/nginx.conf` to `/etc/nginx/sites-available/tsnchatbot`, replace `yourdomain.com`, reload Nginx, and run:
     ```bash
     sudo certbot --nginx -d yourdomain.com -d www.yourdomain.com
     ```
4. **Update `APP_URL` and Google Sign-In Authorized Domains**:
   - Set `APP_URL=https://yourdomain.com` in your `.env` (or host env vars) and restart `server.js`.
   - If you use Google Drive Sign-In, add `yourdomain.com` under **Firebase Console -> Authentication -> Settings -> Authorized domains** and in your **Google Cloud OAuth Client -> Authorized JavaScript origins**.

---

## Opening & Installing in Your Browser (Desktop & Mobile)

Once your domain is live over `https://yourdomain.com`:

1. **Google Chrome / Microsoft Edge (Desktop)**:
   - Visit `https://yourdomain.com`.
   - Open the browser menu (`⋮` or `⋯`) -> **Save and share / Apps -> Create shortcut / Install page as app** -> check **Open as window** to launch TSNChatbot Main Station like a standalone desktop control app.
2. **Safari (iPhone / iPad)**:
   - Open `https://yourdomain.com` in Safari -> tap **Share** -> **Add to Home Screen**.
3. **Chrome (Android)**:
   - Open `https://yourdomain.com` -> tap `⋮` -> **Add to Home screen**.

