import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { DateTime } from 'luxon';

import { createApplication } from '../src/app.js';
import { createEsp32Simulator } from '../scripts/esp32-simulator.js';

function createTempDbPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iot-switch-test-'));
  return { dir, dbPath: path.join(dir, 'test.sqlite') };
}

function cleanupTempDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // Ignore cleanup errors
  }
}

async function loginClient(baseUrl, username, password) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  const rawCookie = res.headers.get('set-cookie');
  assert.ok(rawCookie, 'Expected HTTP-only session cookie');
  const cookieHeader = rawCookie.split(';')[0];
  return {
    cookie: cookieHeader,
    csrfToken: body.data.csrf_token,
    user: body.data.user
  };
}

function connectBrowserWs(wsUrl, cookie, origin) {
  const events = [];
  const waiters = [];

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl, {
      headers: {
        Cookie: cookie,
        Origin: origin
      }
    });

    ws.on('open', () => {
      resolve({
        ws,
        events,
        waitForEvent(type, predicate = () => true, timeoutMs = 4000) {
          const existing = events.find((e) => e.type === type && predicate(e));
          if (existing) {
            return Promise.resolve(existing);
          }
          return new Promise((res, rej) => {
            const timer = setTimeout(() => {
              rej(new Error(`Timed out waiting for WS event "${type}"`));
            }, timeoutMs);
            waiters.push({ type, predicate, resolve: res, timer });
          });
        },
        close() {
          return new Promise((res) => {
            if (ws.readyState === WebSocket.CLOSED) return res();
            ws.once('close', () => res());
            ws.close();
          });
        }
      });
    });

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8'));
      events.push(msg);
      for (let i = waiters.length - 1; i >= 0; i -= 1) {
        const w = waiters[i];
        if (w.type === msg.type && w.predicate(msg)) {
          clearTimeout(w.timer);
          waiters.splice(i, 1);
          w.resolve(msg);
        }
      }
    });

    ws.on('error', reject);
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function startTestApp(dbPath, overrides = {}) {
  const instance = createApplication({
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: 0,
    DATABASE_PATH: dbPath,
    DEVICE_ID: 'ESP32-001',
    DEVICE_TOKEN: 'test-device-secret-token',
    ADMIN_USERNAME: 'admin',
    ADMIN_PASSWORD: 'StrongPassword123!',
    HEARTBEAT_TIMEOUT_MS: 3000,
    COMMAND_TIMEOUT_MS: 600,
    APP_TIMEZONE: 'Asia/Kolkata',
    ...overrides
  });
  const { port } = await instance.start();
  return {
    instance,
    port,
    baseUrl: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/ws`
  };
}

test('Auth, CSRF, RBAC, invalid GPIO pin, and unauthorized WS rejection', async () => {
  const { dir, dbPath } = createTempDbPath();
  const { instance, baseUrl, wsUrl } = await startTestApp(dbPath);
  try {
    // 1. Health endpoint works without auth
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);

    // 2. Unauthenticated hardware control rejected
    const unauthRes = await fetch(`${baseUrl}/api/devices/ESP32-001/switch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: 1 })
    });
    assert.equal(unauthRes.status, 401);

    // 3. Unauthenticated browser WS rejected when Origin header present
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl, { headers: { Origin: baseUrl } });
      ws.on('unexpected-response', (_req, res) => {
        try {
          assert.equal(res.statusCode, 401);
          resolve();
        } catch (err) {
          reject(err);
        }
      });
      ws.on('open', () => reject(new Error('Expected 401 for browser origin without cookie')));
    });

    // 3b. Disallowed cross-origin WS rejected with 403
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl, { headers: { Origin: 'http://evil.example' } });
      ws.on('unexpected-response', (_req, res) => {
        try {
          assert.equal(res.statusCode, 403);
          resolve();
        } catch (err) {
          reject(err);
        }
      });
      ws.on('open', () => reject(new Error('Expected 403 for disallowed origin')));
    });

    // 3c. ESP32 arduinoWebSockets default "Origin: file://" allowed as device connection
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl, { headers: { Origin: 'file://' } });
      ws.on('open', () => {
        ws.send(JSON.stringify({
          type: 'register',
          role: 'device',
          device_id: 'ESP32-001',
          device_name: 'IoT Smart Switch Controller',
          token: 'test-device-secret-token',
          state: 0,
          pin: 21
        }));
      });
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8'));
        if (msg.type === 'registered') {
          try {
            assert.equal(msg.success, true);
            ws.close();
            resolve();
          } catch (err) {
            ws.close();
            reject(err);
          }
        }
      });
      ws.on('unexpected-response', (_req, res) => {
        reject(new Error(`Expected ESP32 Origin: file:// upgrade to succeed, got HTTP ${res.statusCode}`));
      });
      ws.on('error', reject);
    });

    // 4. Login & CSRF enforcement
    const auth = await loginClient(baseUrl, 'admin', 'StrongPassword123!');

    const missingCsrf = await fetch(`${baseUrl}/api/devices/ESP32-001/switch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: auth.cookie },
      body: JSON.stringify({ state: 1 })
    });
    assert.equal(missingCsrf.status, 403);

    // 5. Reject arbitrary GPIO pin (only 21 allowed)
    const badPin = await fetch(`${baseUrl}/api/devices/ESP32-001/switch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: auth.cookie,
        'X-CSRF-Token': auth.csrfToken
      },
      body: JSON.stringify({ state: 1, pin: 13 })
    });
    assert.equal(badPin.status, 400);

    // 6. Settings never leak device token or secrets
    const settingsRes = await fetch(`${baseUrl}/api/settings`, {
      headers: { Cookie: auth.cookie }
    });
    const settingsText = await settingsRes.text();
    assert.equal(settingsRes.status, 200);
    assert.ok(!settingsText.includes('test-device-secret-token'));
  } finally {
    await instance.stop();
    cleanupTempDir(dir);
  }
});

test('Device registration, invalid token rejection, multi-browser sync, and reconnect', async () => {
  const { dir, dbPath } = createTempDbPath();
  const { instance, baseUrl, wsUrl } = await startTestApp(dbPath);
  try {
    const auth = await loginClient(baseUrl, 'admin', 'StrongPassword123!');
    const browser1 = await connectBrowserWs(wsUrl, auth.cookie, baseUrl);
    const browser2 = await connectBrowserWs(wsUrl, auth.cookie, baseUrl);

    const snap1 = await browser1.waitForEvent('device_snapshot');
    assert.equal(snap1.devices[0].online, false);

    // Invalid token must be rejected
    const badSim = createEsp32Simulator({
      url: wsUrl,
      token: 'wrong-token',
      autoHeartbeat: false
    });
    await assert.rejects(() => badSim.connect());

    // Valid device registration
    const sim = createEsp32Simulator({
      url: wsUrl,
      token: 'test-device-secret-token',
      initialState: 0,
      heartbeatIntervalMs: 500
    });
    const regResp = await sim.connect();
    assert.equal(regResp.success, true);

    const on1 = await browser1.waitForEvent('device_online');
    const on2 = await browser2.waitForEvent('device_online');
    assert.equal(on1.device.online, true);
    assert.equal(on2.device.online, true);

    // Heartbeat ack works
    const hbAck = new Promise((resolve) => {
      sim.on('heartbeat_ack', resolve);
    });
    sim.sendHeartbeat();
    await hbAck;

    // Switch ON -> both browsers receive switch_pending and state_changed
    const swOnRes = await fetch(`${baseUrl}/api/devices/ESP32-001/switch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: auth.cookie,
        'X-CSRF-Token': auth.csrfToken
      },
      body: JSON.stringify({ state: 1 })
    });
    assert.equal(swOnRes.status, 200);
    const swOnBody = await swOnRes.json();
    assert.equal(swOnBody.data.state, 1);

    const sc1 = await browser1.waitForEvent('state_changed', (e) => e.state === 1);
    const sc2 = await browser2.waitForEvent('state_changed', (e) => e.state === 1);
    assert.equal(sc1.device.last_confirmed_state, 1);
    assert.equal(sc2.device.rgb_status, 'green');

    // Switch OFF
    const swOffRes = await fetch(`${baseUrl}/api/devices/ESP32-001/switch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: auth.cookie,
        'X-CSRF-Token': auth.csrfToken
      },
      body: JSON.stringify({ state: 0 })
    });
    assert.equal(swOffRes.status, 200);
    await browser1.waitForEvent('state_changed', (e) => e.state === 0);
    await browser2.waitForEvent('state_changed', (e) => e.state === 0);

    // Duplicate device connection: closing old socket must NOT mark new connection offline
    const sim2 = createEsp32Simulator({
      url: wsUrl,
      token: 'test-device-secret-token',
      initialState: 0,
      heartbeatIntervalMs: 500
    });
    await sim2.connect();
    await delay(150);

    assert.equal(instance.services.deviceService.isDeviceOnline('ESP32-001'), true);

    // Verify replaced_previous metadata was recorded on duplicate connection
    const dupLogs = (
      await (
        await fetch(`${baseUrl}/api/activity-logs?event_type=device_connected&limit=5`, {
          headers: { Cookie: auth.cookie }
        })
      ).json()
    ).data;
    assert.ok(dupLogs.some((l) => l.metadata?.replaced_previous === true));

    // Disconnect active socket -> device offline immediately
    sim2.disconnect();
    const off1 = await browser1.waitForEvent('device_offline');
    assert.equal(off1.device.online, false);

    // Reconnect with hardware LOW -> server must NOT auto-restore previous ON state
    const sim3 = createEsp32Simulator({
      url: wsUrl,
      token: 'test-device-secret-token',
      initialState: 0,
      autoHeartbeat: false
    });
    await sim3.connect();
    await delay(150);
    const devState = instance.services.deviceService.getDevice('ESP32-001');
    assert.equal(devState.online, true);
    assert.equal(devState.last_confirmed_state, 0);

    // Verify heartbeats are NOT logged into activity_logs
    const logsRes = await fetch(`${baseUrl}/api/activity-logs?limit=100`, {
      headers: { Cookie: auth.cookie }
    });
    const logsBody = await logsRes.json();
    assert.ok(logsBody.data.every((l) => l.event_type !== 'heartbeat'));
    assert.ok(logsBody.data.some((l) => l.event_type === 'auth_failed'));
    assert.ok(logsBody.data.some((l) => l.event_type === 'switch_on'));

    sim3.disconnect();
    await browser1.close();
    await browser2.close();
  } finally {
    await instance.stop();
    cleanupTempDir(dir);
  }
});

test('Command timeout keeps last confirmed state and emits command_failed', async () => {
  const { dir, dbPath } = createTempDbPath();
  const { instance, baseUrl, wsUrl } = await startTestApp(dbPath, { COMMAND_TIMEOUT_MS: 500 });
  try {
    const auth = await loginClient(baseUrl, 'admin', 'StrongPassword123!');
    const browser = await connectBrowserWs(wsUrl, auth.cookie, baseUrl);
    await browser.waitForEvent('device_snapshot');

    const sim = createEsp32Simulator({
      url: wsUrl,
      token: 'test-device-secret-token',
      initialState: 0,
      autoAckState: false,
      autoHeartbeat: false
    });
    await sim.connect();
    await browser.waitForEvent('device_online');

    const res = await fetch(`${baseUrl}/api/devices/ESP32-001/switch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: auth.cookie,
        'X-CSRF-Token': auth.csrfToken
      },
      body: JSON.stringify({ state: 1 })
    });
    assert.equal(res.status, 504);

    const failedEvt = await browser.waitForEvent('command_failed');
    assert.equal(failedEvt.desired_state, 1);

    const dev = instance.services.deviceService.getDevice('ESP32-001');
    assert.equal(dev.last_confirmed_state, 0);

    sim.disconnect();
    await browser.close();
  } finally {
    await instance.stop();
    cleanupTempDir(dir);
  }
});

test('Heartbeat timeout marks stale ESP32 connection offline', async () => {
  const { dir, dbPath } = createTempDbPath();
  const { instance, baseUrl, wsUrl } = await startTestApp(dbPath, {
    HEARTBEAT_TIMEOUT_MS: 3000
  });
  try {
    const auth = await loginClient(baseUrl, 'admin', 'StrongPassword123!');
    const browser = await connectBrowserWs(wsUrl, auth.cookie, baseUrl);
    await browser.waitForEvent('device_snapshot');

    const sim = createEsp32Simulator({
      url: wsUrl,
      token: 'test-device-secret-token',
      autoHeartbeat: false
    });
    await sim.connect();
    await browser.waitForEvent('device_online');

    // Wait past 3s timeout + 1s checker tick
    const offlineEvt = await browser.waitForEvent('device_offline', () => true, 6000);
    assert.equal(offlineEvt.device.online, false);

    sim.terminate();
    await browser.close();
  } finally {
    await instance.stop();
    cleanupTempDir(dir);
  }
});

test('Countdown timer executes when online and daily schedule fails when offline', async () => {
  const { dir, dbPath } = createTempDbPath();
  const { instance, baseUrl, wsUrl } = await startTestApp(dbPath);
  try {
    const auth = await loginClient(baseUrl, 'admin', 'StrongPassword123!');
    const sim = createEsp32Simulator({
      url: wsUrl,
      token: 'test-device-secret-token',
      initialState: 0,
      heartbeatIntervalMs: 1000
    });
    await sim.connect();

    // Create 1-second timer to turn ON
    const timerRes = await fetch(`${baseUrl}/api/timers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: auth.cookie,
        'X-CSRF-Token': auth.csrfToken
      },
      body: JSON.stringify({
        name: 'Quick ON',
        hours: 0,
        minutes: 0,
        seconds: 1,
        action: 1
      })
    });
    assert.equal(timerRes.status, 201);
    const createdTimer = (await timerRes.json()).data;

    await delay(2300);

    const timersAfter = await (
      await fetch(`${baseUrl}/api/timers`, { headers: { Cookie: auth.cookie } })
    ).json();
    const matched = timersAfter.data.find((t) => t.id === createdTimer.id);
    assert.equal(matched.status, 'executed');
    assert.equal(sim.getState(), 1);

    // Disconnect device & test daily schedule failure
    sim.disconnect();
    await delay(200);

    const soonIst = DateTime.now().setZone('Asia/Kolkata').plus({ seconds: 1 });
    const schedRes = await fetch(`${baseUrl}/api/schedules`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: auth.cookie,
        'X-CSRF-Token': auth.csrfToken
      },
      body: JSON.stringify({
        name: 'Offline Test Schedule',
        type: 'daily',
        action: 0,
        timezone: 'Asia/Kolkata',
        scheduled_time: soonIst.toFormat('HH:mm:ss'),
        enabled: true
      })
    });
    assert.equal(schedRes.status, 201);
    const createdSched = (await schedRes.json()).data;

    await delay(2500);

    const schedsAfter = await (
      await fetch(`${baseUrl}/api/schedules`, { headers: { Cookie: auth.cookie } })
    ).json();
    const matchedSched = schedsAfter.data.find((s) => s.id === createdSched.id);
    assert.equal(matchedSched.last_execution_status, 'failed');
  } finally {
    await instance.stop();
    cleanupTempDir(dir);
  }
});

test('Pending timers persist across server restart and execute on schedule', async () => {
  const { dir, dbPath } = createTempDbPath();
  let app1;
  let app2;
  try {
    app1 = await startTestApp(dbPath);
    const auth = await loginClient(app1.baseUrl, 'admin', 'StrongPassword123!');

    const createRes = await fetch(`${app1.baseUrl}/api/timers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: auth.cookie,
        'X-CSRF-Token': auth.csrfToken
      },
      body: JSON.stringify({
        name: 'Survive Restart',
        hours: 0,
        minutes: 5,
        seconds: 0,
        action: 1
      })
    });
    assert.equal(createRes.status, 201);
    const timerId = (await createRes.json()).data.id;

    // Restart server with same SQLite DB
    await app1.instance.stop();
    app1 = null;

    app2 = await startTestApp(dbPath);
    const auth2 = await loginClient(app2.baseUrl, 'admin', 'StrongPassword123!');
    const listRes = await fetch(`${app2.baseUrl}/api/timers`, {
      headers: { Cookie: auth2.cookie }
    });
    const listBody = await listRes.json();
    const persisted = listBody.data.find((t) => t.id === timerId);
    assert.ok(persisted, 'Timer must persist across restart');
    assert.equal(persisted.status, 'pending');

    // All devices must start offline after restart
    const devRes = await fetch(`${app2.baseUrl}/api/devices/ESP32-001`, {
      headers: { Cookie: auth2.cookie }
    });
    const devBody = await devRes.json();
    assert.equal(devBody.data.online, false);
  } finally {
    if (app1) await app1.instance.stop();
    if (app2) await app2.instance.stop();
    cleanupTempDir(dir);
  }
});

test('Activity logs support single delete, older_than_days cleanup, and clear all', async () => {
  const { dir, dbPath } = createTempDbPath();
  const { instance, baseUrl, wsUrl } = await startTestApp(dbPath);
  try {
    const auth = await loginClient(baseUrl, 'admin', 'StrongPassword123!');
    const browser = await connectBrowserWs(wsUrl, auth.cookie, baseUrl);
    await browser.waitForEvent('device_snapshot');

    // Seed 3 logs (1 old: 40 days ago, 2 recent)
    const oldIso = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
    const recentIso = new Date().toISOString();
    instance.db
      .prepare('INSERT INTO activity_logs (device_id, event_type, message, source, created_at) VALUES (?, ?, ?, ?, ?)')
      .run('ESP32-001', 'switch_on', 'Old log entry', 'Manual', oldIso);
    instance.db
      .prepare('INSERT INTO activity_logs (device_id, event_type, message, source, created_at) VALUES (?, ?, ?, ?, ?)')
      .run('ESP32-001', 'switch_off', 'Recent log 1', 'Manual', recentIso);
    instance.db
      .prepare('INSERT INTO activity_logs (device_id, event_type, message, source, created_at) VALUES (?, ?, ?, ?, ?)')
      .run('ESP32-001', 'timer_created', 'Recent log 2', 'Timer', recentIso);

    // 1. Reject bare DELETE without filter/all
    const bareDel = await fetch(`${baseUrl}/api/activity-logs`, {
      method: 'DELETE',
      headers: { Cookie: auth.cookie, 'X-CSRF-Token': auth.csrfToken }
    });
    assert.equal(bareDel.status, 400);

    // 2. Reject DELETE without CSRF token
    const noCsrf = await fetch(`${baseUrl}/api/activity-logs?all=true`, {
      method: 'DELETE',
      headers: { Cookie: auth.cookie }
    });
    assert.equal(noCsrf.status, 403);

    // 3. Delete older than 30 days -> removes only the 40-day-old entry
    const oldDel = await fetch(`${baseUrl}/api/activity-logs?older_than_days=30`, {
      method: 'DELETE',
      headers: { Cookie: auth.cookie, 'X-CSRF-Token': auth.csrfToken }
    });
    assert.equal(oldDel.status, 200);
    assert.equal((await oldDel.json()).data.deleted_count, 1);

    // 4. Single delete by ID + verify 404 on repeat
    const list1 = (await (await fetch(`${baseUrl}/api/activity-logs`, { headers: { Cookie: auth.cookie } })).json()).data;
    assert.equal(list1.length, 2);
    const idToDelete = list1[0].id;

    const singleDel = await fetch(`${baseUrl}/api/activity-logs/${idToDelete}`, {
      method: 'DELETE',
      headers: { Cookie: auth.cookie, 'X-CSRF-Token': auth.csrfToken }
    });
    assert.equal(singleDel.status, 200);
    const deletedEvt = await browser.waitForEvent('activity_deleted', (e) => e.deleted_id === idToDelete);
    assert.equal(deletedEvt.deleted_count, 1);

    const missingDel = await fetch(`${baseUrl}/api/activity-logs/${idToDelete}`, {
      method: 'DELETE',
      headers: { Cookie: auth.cookie, 'X-CSRF-Token': auth.csrfToken }
    });
    assert.equal(missingDel.status, 404);

    // 5. Clear all remaining logs & verify empty
    const clearRes = await fetch(`${baseUrl}/api/activity-logs?all=true`, {
      method: 'DELETE',
      headers: { Cookie: auth.cookie, 'X-CSRF-Token': auth.csrfToken }
    });
    assert.equal(clearRes.status, 200);
    assert.equal((await clearRes.json()).data.deleted_count, 1);
    const clearEvt = await browser.waitForEvent('activity_deleted', (e) => e.cleared_all === true);
    assert.equal(clearEvt.cleared_all, true);

    const listFinal = (await (await fetch(`${baseUrl}/api/activity-logs`, { headers: { Cookie: auth.cookie } })).json()).data;
    assert.equal(listFinal.length, 0);

    await browser.close();
  } finally {
    await instance.stop();
    cleanupTempDir(dir);
  }
});

test('Settings storage stats and safe bulk cleanup preserve active ESP32, pending timers, and session', async () => {
  const { dir, dbPath } = createTempDbPath();
  const { instance, baseUrl } = await startTestApp(dbPath);
  try {
    const auth = await loginClient(baseUrl, 'admin', 'StrongPassword123!');
    const headers = {
      'Content-Type': 'application/json',
      Cookie: auth.cookie,
      'X-CSRF-Token': auth.csrfToken
    };

    const nowIso = new Date().toISOString();
    const pastIso = new Date(Date.now() - 3600 * 1000).toISOString();
    const futureIso = new Date(Date.now() + 3600 * 1000).toISOString();

    // Seed mixed records
    instance.db
      .prepare("INSERT INTO devices (device_id, device_name, last_confirmed_state, created_at, updated_at) VALUES (?, ?, 0, ?, ?)")
      .run('OLD-ESP-999', 'Old Test ESP32', nowIso, nowIso);
    instance.db
      .prepare("INSERT INTO timers (device_id, name, action, execute_at, status, created_at, updated_at) VALUES (?, ?, 0, ?, 'executed', ?, ?)")
      .run('ESP32-001', 'Done Timer', pastIso, nowIso, nowIso);
    instance.db
      .prepare("INSERT INTO timers (device_id, name, action, execute_at, status, created_at, updated_at) VALUES (?, ?, 1, ?, 'pending', ?, ?)")
      .run('ESP32-001', 'Keep Pending', futureIso, nowIso, nowIso);
    instance.db
      .prepare("INSERT INTO mobile_batteries (device_id, device_name, battery_level, is_charging, last_received_at, created_at, updated_at) VALUES (?, ?, 55, 0, ?, ?, ?)")
      .run('old-mobile', 'Old Phone', pastIso, nowIso, nowIso);
    instance.db
      .prepare("INSERT INTO battery_automation_rules (name, mobile_device_id, target_device_id, comparison_operator, battery_threshold, action, enabled, created_at, updated_at) VALUES (?, '*', 'ESP32-001', '>=', 90, 0, 0, ?, ?)")
      .run('Disabled Rule', nowIso, nowIso);
    instance.db
      .prepare("INSERT INTO battery_automation_rules (name, mobile_device_id, target_device_id, comparison_operator, battery_threshold, action, enabled, created_at, updated_at) VALUES (?, '*', 'ESP32-001', '<=', 20, 1, 1, ?, ?)")
      .run('Active Rule', nowIso, nowIso);

    // 1. Check empty payload rejected (400) & missing CSRF rejected (403)
    const emptyRes = await fetch(`${baseUrl}/api/settings/cleanup`, {
      method: 'POST',
      headers,
      body: JSON.stringify({})
    });
    assert.equal(emptyRes.status, 400);

    const noCsrf = await fetch(`${baseUrl}/api/settings/cleanup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: auth.cookie },
      body: JSON.stringify({ finished_timers: true })
    });
    assert.equal(noCsrf.status, 403);

    // 2. Check storage stats counts
    const stats = (await (await fetch(`${baseUrl}/api/settings/storage`, { headers: { Cookie: auth.cookie } })).json()).data;
    assert.ok(stats.database_size_bytes > 0);
    assert.equal(stats.counts.finished_timers, 1);
    assert.equal(stats.counts.all_timers, 2);
    assert.equal(stats.counts.mobile_batteries, 1);
    assert.equal(stats.counts.disabled_battery_rules, 1);
    assert.equal(stats.counts.all_battery_rules, 2);
    assert.equal(stats.counts.old_esp_devices, 1);

    // 3. Run safe old-data cleanup
    const cleanRes = await fetch(`${baseUrl}/api/settings/cleanup`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        finished_timers: true,
        mobile_batteries: true,
        disabled_battery_rules: true,
        old_esp_devices: true,
        activity_logs: true,
        expired_sessions: true
      })
    });
    assert.equal(cleanRes.status, 200);
    const cleanBody = (await cleanRes.json()).data;
    assert.equal(cleanBody.deleted.finished_timers, 1);
    assert.equal(cleanBody.deleted.mobile_batteries, 1);
    assert.equal(cleanBody.deleted.disabled_battery_rules, 1);
    assert.equal(cleanBody.deleted.old_esp_devices, 1);

    // 4. Verify active session, configured ESP32, pending timer, and enabled rule are intact
    const meRes = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: auth.cookie } });
    assert.equal(meRes.status, 200);
    const afterStats = cleanBody.storage.counts;
    assert.equal(afterStats.all_timers, 1);
    assert.equal(afterStats.all_battery_rules, 1);
    assert.equal(afterStats.old_esp_devices, 0);
    assert.equal(afterStats.mobile_batteries, 0);
    assert.equal(afterStats.activity_logs, 0);
  } finally {
    await instance.stop();
    cleanupTempDir(dir);
  }
});

