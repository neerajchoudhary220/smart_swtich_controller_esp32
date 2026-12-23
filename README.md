# IoT Smart Switch Controller

A complete, production-ready IoT Smart Switch Controller built with **Node.js 22+**, **Express.js**, **native WebSockets (`ws`)**, **SQLite (`better-sqlite3`)**, and **Vanilla HTML5 / CSS3 / JavaScript** (no frontend frameworks, no build step).

Runs as a **single Node.js process on a single port**, serving both the responsive web dashboard and the real-time WebSocket endpoint (`/ws`) for the ESP32 microcontroller and authenticated browsers.

---

## Features

- **Exact ESP32 WebSocket Protocol**: `register`, `registered`, `set_state`, `state_changed`, `heartbeat`, `heartbeat_ack`, and `get_state` on `GPIO21` only.
- **Realtime Online/Offline Detection**: Immediate connect/disconnect events, 1-second heartbeat timeout checker (default 15s), stale socket termination, duplicate connection protection, and honest offline LED status.
- **Safe Switch Control**: 5-second command acknowledgement timeout, pending UI state, multi-browser synchronization, and never assumes a command succeeded before ESP32 acknowledgement.
- **Persistent Countdown Timers**: Absolute UTC timestamps in SQLite; survive browser closes, backend restarts, and PM2 restarts. Overdue missed timers fail safely instead of unexpectedly toggling hardware.
- **Daily, Weekday & One-Time Schedules**: Database-backed scheduler in `Asia/Kolkata` (IST) with atomic execution claims and unique execution records (`schedule_executions`) to prevent duplicate firing.
- **Activity Logs**: Searchable, filterable, paginated audit trail (device connect/disconnect, heartbeat timeout, switch ON/OFF, timers, schedules, command failures, auth failures). Heartbeats are never logged.
- **Responsive Light & Dark Dashboard**: Mobile-first design tested from `320px` to `1440px+`, zero horizontal scrolling, touch-friendly controls, local Lucide icons (zero CDN dependency), toast notifications, confirmation modals, and `localStorage` theme persistence.
- **Hardened Security**: HTTP-only session cookies stored hashed in SQLite, bcrypt password hashing, CSRF protection (`X-CSRF-Token`), WebSocket origin & session validation, constant-time device token comparison, bound device identity per socket, rate limiting, Zod validation, Helmet CSP, parameterized SQLite queries, and strict DOM rendering via `textContent`.

---

## Hardware Configuration

| GPIO | Purpose |
|------|---------|
| `GPIO13` | Red LED (Wi-Fi disconnected = solid red; server disconnected = blinking red) |
| `GPIO12` | Green LED (Server connected & `GPIO21 HIGH`) |
| `GPIO14` | Blue LED (Server connected & `GPIO21 LOW`) |
| `GPIO21` | Main switch output (`1` = ON / `HIGH`, `0` = OFF / `LOW`) |

The backend **only controls `GPIO21`** and does not store or manage Wi-Fi passwords.

---

## Project Structure

```text
├── src/
│   ├── app.js                 # Express + WebSocket + service assembly
│   ├── server.js              # Process entrypoint & graceful shutdown
│   ├── config/index.js        # Zod-validated environment configuration
│   ├── controllers/           # REST route handlers
│   ├── services/              # Device, WebSocket, heartbeat, scheduler, auth, activity
│   ├── repositories/          # Parameterized SQLite queries
│   ├── middleware/            # Auth, CSRF, rate limiting, validation, errors
│   ├── validators/            # Zod schemas (REST + WebSocket)
│   ├── routes/                # Express routers
│   ├── database/
│   │   ├── db.js              # WAL mode + automatic migrations
│   │   └── migrations/
│   └── utils/                 # Crypto, errors, logger, response, Luxon time helpers
├── public/                    # Static HTML5, CSS3 & modular Vanilla JS
├── scripts/
│   ├── init-admin.js          # Secure administrator bootstrap CLI
│   └── esp32-simulator.js     # Protocol-exact ESP32 simulator
├── storage/                   # SQLite database directory (gitignored)
├── tests/
│   └── integration.test.js    # Automated Node.js test suite
├── .env.example
├── ecosystem.config.cjs       # PM2 single-instance fork config
└── package.json
```

---

## Local Development Setup

### Prerequisites

- **Node.js 22+** LTS
- npm 10+

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment

```bash
cp .env.example .env
```

Edit `.env` and set strong values for `DEVICE_TOKEN`, `SESSION_SECRET`, and `ADMIN_PASSWORD`. Make sure `DEVICE_TOKEN` and `DEVICE_ID` match your ESP32 firmware.

### 3. Initialize Admin Account

```bash
npm run init-admin
```

To reset an existing admin password:

```bash
node scripts/init-admin.js --username admin --password "YourNewStrongPassword" --update
```

### 4. Start the Server

Development (auto-restart on file changes):

```bash
npm run dev
```

Production-like start:

```bash
npm start
```

Open:

```text
http://localhost:3000
```

In development, the server binds to `0.0.0.0:3000` so your physical ESP32 can connect using your computer's LAN IP:

```text
ws://<YOUR_LAN_IP>:3000/ws
```

---

## Testing

### Run Automated Integration Tests

```bash
npm test
```

Tests run against isolated temporary SQLite databases and cover:
- Authentication, CSRF enforcement, invalid GPIO pin rejection, and secret redaction
- ESP32 registration & invalid token rejection
- Realtime online/offline broadcasts & heartbeat ack/timeout
- Switch ON/OFF acknowledgement & multi-browser synchronization
- Command timeout safety (retains last confirmed state)
- Duplicate device connection handling
- Reconnection state sync (never auto-restores previous ON state)
- Countdown timer execution & offline daily schedule failure
- Timer persistence across server restarts

### Run the ESP32 Simulator

Start the server in one terminal, then run the simulator in another:

```bash
npm run simulator
```

Optional flags:

```bash
node scripts/esp32-simulator.js \
  --url=ws://127.0.0.1:3000/ws \
  --id=ESP32-001 \
  --token=change-this-device-token \
  --state=0
```

Pass `--no-ack` to test command timeout handling.

---

## WebSocket Events (Browser Dashboard)

The browser connects dynamically to `ws(s)://<window.location.host>/ws` using its HTTP-only session cookie.

Server → Browser events:
- `device_snapshot` — Full live device list & server timestamp on connect/reconnect
- `device_online` — Authenticated ESP32 came online
- `device_offline` — ESP32 disconnected or heartbeat timed out
- `device_updated` — Telemetry updated from heartbeat
- `switch_pending` — Switch command dispatched, awaiting ESP32 ack
- `state_changed` — Confirmed GPIO21 state update
- `command_failed` — Switch command timed out or failed
- `timer_created` / `timer_updated` — Timer lifecycle updates
- `schedule_updated` — Schedule created, edited, toggled, deleted, or executed
- `activity_created` — New activity log entry

Browser → Server events:
- `request_snapshot` — Request a fresh `device_snapshot`
- `ping` — Keepalive ping (`pong` response)

---

## REST API Overview

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/health` | Public health check |
| `POST` | `/api/auth/login` | Sign in (sets HTTP-only cookie + returns CSRF token) |
| `POST` | `/api/auth/logout` | Sign out & destroy session |
| `GET` | `/api/auth/me` | Current user & CSRF token |
| `GET` | `/api/devices` | List devices with live online state |
| `GET` | `/api/devices/:deviceId` | Get device details |
| `POST` | `/api/devices/:deviceId/switch` | Set GPIO21 (`state: 0 \| 1`) |
| `GET` | `/api/timers` | List countdown timers |
| `POST` | `/api/timers` | Create countdown timer |
| `DELETE` | `/api/timers/:id` | Cancel pending timer |
| `GET` | `/api/schedules` | List schedules |
| `POST` | `/api/schedules` | Create schedule |
| `PUT` | `/api/schedules/:id` | Update schedule |
| `PATCH` | `/api/schedules/:id/toggle` | Enable/disable schedule |
| `DELETE` | `/api/schedules/:id` | Delete schedule |
| `GET` | `/api/activity-logs` | Filtered & paginated activity logs |
| `DELETE` | `/api/activity-logs/:id` | Delete a single activity log entry |
| `DELETE` | `/api/activity-logs` | Bulk delete (`all=true`, `older_than_days`, `event_type`, `source`, or `device_id`) |
| `GET` | `/api/settings` | Non-sensitive runtime settings |
| `POST` | `/api/battery/update` | MacroDroid mobile battery update (`Authorization: Bearer <MOBILE_BATTERY_TOKEN>`) |
| `GET` | `/api/battery/devices` | List latest mobile battery states (no history) |
| `GET/POST/PUT/DELETE` | `/api/battery/rules` | Manage battery automation rules (`PATCH /api/battery/rules/:id/toggle` to toggle) |
| `GET/PATCH` | `/api/battery/settings` | Master automation toggle & stale timeout |
| `GET/PATCH` | `/api/battery/simulator` | Backend simulator status & live controls (`start`, `pause`, `stop`, `reset` via `POST`) |

All state-changing dashboard endpoints (except `/api/auth/login` and `/api/battery/update`) require the `X-CSRF-Token` header.

---

## MacroDroid Mobile Battery Configuration

1. Set a strong secret in `.env` and restart the server:

   ```env
   MOBILE_BATTERY_TOKEN=<strong-random-token>
   BATTERY_STALE_TIMEOUT_MS=300000
   BATTERY_SIMULATOR_INTERVAL_MS=1000
   ```

2. Create a Macro in **MacroDroid** on Android:
   - **Triggers:**
     - *Battery Level* → Any change
     - *Regular Interval* → Every 1 minute
     - *Power Connected / Disconnected*
   - **Action → HTTP Request:**
     - **Method:** `POST`
     - **URL:** `https://<your-domain-or-ip>/api/battery/update`
     - **Headers:**
       - `Content-Type: application/json`
       - `Authorization: Bearer <your-MOBILE_BATTERY_TOKEN>`
     - **Body (JSON)** using MacroDroid Magic Text:

       ```json
       {
         "device_id": "mobile-001",
         "device_name": "My Android Mobile",
         "battery_level": {battery},
         "is_charging": {power_connected}
       }
       ```

3. **Android Background Permissions:**
   - Set **Battery Usage** for MacroDroid to **Unrestricted** (disable Battery Optimization).
   - Enable **Background Data / Unrestricted Data Usage** for MacroDroid.
   - Allow MacroDroid auto-start in device settings (MIUI/ColorOS/OneUI if applicable).
   - *Note:* Android **Doze mode** may delay background HTTP requests when the screen is off for extended periods. The dashboard marks data as **Recent** or **Stale** based strictly on the last received server timestamp (never assuming the phone is offline).

---

## Ubuntu VPS Production Deployment

> **Important:** Run PM2 with **1 instance in `fork` mode** (never `cluster` mode) because the active WebSocket device registry lives in process memory.

### 1. Install Dependencies & Configure `.env`

```bash
npm ci --omit=dev
cp .env.example .env
# Edit .env:
#   NODE_ENV=production
#   HOST=127.0.0.1
#   PORT=3000
#   DEVICE_TOKEN=<strong-random-token-matching-esp32>
#   SESSION_SECRET=<64-hex-random-secret>
#   ADMIN_PASSWORD=<strong-password>
#   ALLOWED_ORIGINS=https://iot.example.com
npm run init-admin
```

Generate strong secrets with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 2. Start with PM2

```bash
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup
```

### 3. Nginx Reverse Proxy + WebSocket Support

Create `/etc/nginx/sites-available/iot-smart-switch`:

```nginx
server {
    listen 80;
    server_name iot.example.com;

    location /ws {
        proxy_pass http://127.0.0.1:3000/ws;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 65s;
        proxy_send_timeout 65s;
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Enable the site and install SSL with Let's Encrypt:

```bash
sudo ln -s /etc/nginx/sites-available/iot-smart-switch /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d iot.example.com
```

Production ESP32 firmware should connect to `wss://iot.example.com/ws` with **TLS certificate validation enabled**.

### 4. SQLite Database Backups

Use SQLite's safe online backup command via cron:

```bash
sqlite3 /var/www/iot-smart-switch/storage/iot.sqlite ".backup '/var/backups/iot-$(date +%F).sqlite'"
```

Example daily cron job at 03:00 AM (`crontab -e`):

```cron
0 3 * * * sqlite3 /var/www/iot-smart-switch/storage/iot.sqlite ".backup '/var/backups/iot-$(date +\%F).sqlite'" && find /var/backups -name 'iot-*.sqlite' -mtime +14 -delete
```

