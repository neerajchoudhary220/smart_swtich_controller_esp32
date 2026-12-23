import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";

import { createApplication } from "../src/app.js";
import { createEsp32Simulator } from "../scripts/esp32-simulator.js";

function createTempDbPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "iot-battery-test-"));
  return { dir, dbPath: path.join(dir, "test.sqlite") };
}

function cleanupTempDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // Ignore cleanup errors
  }
}

async function startTestApp(dbPath, overrides = {}) {
  const instance = createApplication({
    NODE_ENV: "test",
    HOST: "127.0.0.1",
    PORT: 0,
    DATABASE_PATH: dbPath,
    DEVICE_ID: "ESP32-001",
    DEVICE_TOKEN: "test-device-secret-token",
    MOBILE_BATTERY_TOKEN: "test-mobile-battery-token",
    BATTERY_STALE_TIMEOUT_MS: 5000,
    ADMIN_USERNAME: "admin",
    ADMIN_PASSWORD: "StrongPassword123!",
    HEARTBEAT_TIMEOUT_MS: 5000,
    COMMAND_TIMEOUT_MS: 1000,
    ...overrides,
  });
  const { port } = await instance.start();
  return {
    instance,
    baseUrl: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/ws`,
  };
}

async function loginClient(baseUrl) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "admin", password: "StrongPassword123!" }),
  });
  const body = await res.json();
  assert.equal(res.status, 200);
  return {
    cookie: res.headers.get("set-cookie").split(";")[0],
    csrfToken: body.data.csrf_token,
  };
}

function connectBrowserWs(wsUrl, cookie, origin) {
  const events = [];
  const waiters = [];

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl, {
      headers: { Cookie: cookie, Origin: origin },
    });
    ws.on("open", () => {
      resolve({
        ws,
        events,
        waitForEvent(type, predicate = () => true, timeoutMs = 4000) {
          const existing = events.find((e) => e.type === type && predicate(e));
          if (existing) return Promise.resolve(existing);
          return new Promise((res, rej) => {
            const timer = setTimeout(
              () => rej(new Error(`Timeout waiting for WS event "${type}"`)),
              timeoutMs,
            );
            waiters.push({ type, predicate, resolve: res, timer });
          });
        },
        close: () =>
          new Promise((res) => {
            if (ws.readyState === WebSocket.CLOSED) return res();
            ws.once("close", () => res());
            ws.close();
          }),
      });
    });
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString("utf8"));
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
    ws.on("error", reject);
  });
}

function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function sendBattery(baseUrl, token, payload) {
  return fetch(`${baseUrl}/api/battery/update`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
}

test("Battery update auth, validation, realtime broadcast, no simulator routes, and zero activity logs", async () => {
  const { dir, dbPath } = createTempDbPath();
  const { instance, baseUrl, wsUrl } = await startTestApp(dbPath);
  try {
    const auth = await loginClient(baseUrl);
    const b1 = await connectBrowserWs(wsUrl, auth.cookie, baseUrl);
    const b2 = await connectBrowserWs(wsUrl, auth.cookie, baseUrl);

    const snap = await b1.waitForEvent("battery_snapshot");
    assert.deepEqual(snap.devices, []);
    assert.equal(snap.simulator, undefined);

    // Simulator endpoint removed
    const simRes = await fetch(`${baseUrl}/api/battery/simulator`, {
      headers: { Cookie: auth.cookie },
    });
    assert.equal(simRes.status, 404);

    // Invalid token rejected
    const badAuth = await sendBattery(baseUrl, "wrong-token", {
      device_id: "mobile-001",
      device_name: "My Android",
      battery_level: 80,
      is_charging: true,
    });
    assert.equal(badAuth.status, 401);

    // Out of range battery level rejected
    const badLevel = await sendBattery(baseUrl, "test-mobile-battery-token", {
      device_id: "mobile-001",
      battery_level: 105,
      is_charging: true,
    });
    assert.equal(badLevel.status, 400);

    // Valid update broadcasts to BOTH dashboards
    const okRes = await sendBattery(baseUrl, "test-mobile-battery-token", {
      device_id: "mobile-001",
      device_name: "My Android Mobile",
      battery_level: 72,
      is_charging: true,
    });
    assert.equal(okRes.status, 200);
    const body = await okRes.json();
    assert.equal(body.data.battery_level, 72);
    assert.equal(body.data.freshness_status, "recent");

    const ev1 = await b1.waitForEvent(
      "battery_updated",
      (e) => e.device.battery_level === 72,
    );
    const ev2 = await b2.waitForEvent(
      "battery_updated",
      (e) => e.device.battery_level === 72,
    );
    assert.equal(ev1.device.device_name, "My Android Mobile");
    assert.equal(ev2.device.is_charging, true);

    // Dashboard endpoints never expose MOBILE_BATTERY_TOKEN
    const settingsRes = await fetch(`${baseUrl}/api/settings`, {
      headers: { Cookie: auth.cookie },
    });
    assert.ok(
      !(await settingsRes.text()).includes("test-mobile-battery-token"),
    );

    // Zero battery activity logs created
    const logs = (
      await (
        await fetch(`${baseUrl}/api/activity-logs`, {
          headers: { Cookie: auth.cookie },
        })
      ).json()
    ).data;
    assert.equal(logs.length, 0);

    await b1.close();
    await b2.close();
  } finally {
    await instance.stop();
    cleanupTempDir(dir);
  }
});

test("Battery rules: >=90 OFF, <=20 ON, custom operators, dedupe, re-arm, conflict rejection, master toggle", async () => {
  const { dir, dbPath } = createTempDbPath();
  const { instance, baseUrl, wsUrl } = await startTestApp(dbPath);
  try {
    const auth = await loginClient(baseUrl);
    const sim = createEsp32Simulator({
      url: wsUrl,
      token: "test-device-secret-token",
      initialState: 1,
      heartbeatIntervalMs: 1000,
    });
    await sim.connect();

    const headers = {
      "Content-Type": "application/json",
      Cookie: auth.cookie,
      "X-CSRF-Token": auth.csrfToken,
    };

    // Create rule: Battery >= 90% -> OFF (without mobile_device_id -> defaults to current mobile '*')
    const rOffRes = await fetch(`${baseUrl}/api/battery/rules`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: "High Battery OFF",
        target_device_id: "ESP32-001",
        comparison_operator: ">=",
        battery_threshold: 90,
        action: 0,
        enabled: true,
      }),
    });
    assert.equal(rOffRes.status, 201);
    const rOff = (await rOffRes.json()).data;
    assert.equal(rOff.mobile_device_id, "*");

    // Create rule: Battery <= 20% -> ON
    const rOnRes = await fetch(`${baseUrl}/api/battery/rules`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: "Low Battery ON",
        target_device_id: "ESP32-001",
        comparison_operator: "<=",
        battery_threshold: 20,
        action: 1,
        enabled: true,
      }),
    });
    assert.equal(rOnRes.status, 201);

    // Conflicting overlapping rule rejected (even with a different mobile_device_id)
    const conflictRes = await fetch(`${baseUrl}/api/battery/rules`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: "Conflict Rule",
        mobile_device_id: "other-phone",
        target_device_id: "ESP32-001",
        comparison_operator: ">",
        battery_threshold: 85,
        action: 1,
        enabled: true,
      }),
    });
    assert.equal(conflictRes.status, 409);

    // Prime with phone-alpha at 50% (neither rule matched)
    await sendBattery(baseUrl, "test-mobile-battery-token", {
      device_id: "phone-alpha",
      battery_level: 50,
      is_charging: true,
    });
    assert.equal(sim.getState(), 1);

    // Transition using a DIFFERENT mobile ID (phone-beta) 50 -> 91 => still triggers OFF!
    await sendBattery(baseUrl, "test-mobile-battery-token", {
      device_id: "phone-beta",
      battery_level: 91,
      is_charging: true,
    });
    await delay(150);
    assert.equal(sim.getState(), 0);

    // Manually turn switch ON while battery remains at 92% (>= 90 still true)
    // Automation must NOT override manual switch while condition stays true
    await fetch(`${baseUrl}/api/devices/ESP32-001/switch`, {
      method: "POST",
      headers,
      body: JSON.stringify({ state: 1 }),
    });
    assert.equal(sim.getState(), 1);
    await sendBattery(baseUrl, "test-mobile-battery-token", {
      device_id: "mobile-001",
      battery_level: 92,
      is_charging: true,
    });
    await delay(150);
    assert.equal(sim.getState(), 1);

    // Drop to 80% (re-arm), then climb to 95% => triggers OFF again
    await sendBattery(baseUrl, "test-mobile-battery-token", {
      device_id: "mobile-001",
      battery_level: 80,
      is_charging: true,
    });
    await sendBattery(baseUrl, "test-mobile-battery-token", {
      device_id: "mobile-001",
      battery_level: 95,
      is_charging: true,
    });
    await delay(150);
    assert.equal(sim.getState(), 0);

    // Drop to 19% => triggers ON
    await sendBattery(baseUrl, "test-mobile-battery-token", {
      device_id: "mobile-001",
      battery_level: 19,
      is_charging: false,
    });
    await delay(150);
    assert.equal(sim.getState(), 1);

    // Disable High Battery rule -> 95% does NOT turn OFF
    await fetch(`${baseUrl}/api/battery/rules/${rOff.id}/toggle`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ enabled: false }),
    });
    await sendBattery(baseUrl, "test-mobile-battery-token", {
      device_id: "mobile-001",
      battery_level: 95,
      is_charging: true,
    });
    await delay(150);
    assert.equal(sim.getState(), 1);

    // Master automation toggle OFF -> even enabled rule does NOT trigger
    await fetch(`${baseUrl}/api/battery/settings`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ enabled: false }),
    });
    await fetch(`${baseUrl}/api/battery/rules/${rOff.id}/toggle`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ enabled: true }),
    });
    await sendBattery(baseUrl, "test-mobile-battery-token", {
      device_id: "mobile-001",
      battery_level: 50,
      is_charging: true,
    });
    await sendBattery(baseUrl, "test-mobile-battery-token", {
      device_id: "mobile-001",
      battery_level: 96,
      is_charging: true,
    });
    await delay(150);
    assert.equal(sim.getState(), 1);

    // Zero battery activity logs
    const logs = (
      await (
        await fetch(`${baseUrl}/api/activity-logs`, {
          headers: { Cookie: auth.cookie },
        })
      ).json()
    ).data;
    assert.ok(
      logs.every((l) => !String(l.source).toLowerCase().includes("battery")),
    );

    sim.disconnect();
  } finally {
    await instance.stop();
    cleanupTempDir(dir);
  }
});

test("Battery rules persist across restart, prime waiting_to_rearm accurately, and do not queue when offline", async () => {
  const { dir, dbPath } = createTempDbPath();
  let app1;
  let app2;
  try {
    app1 = await startTestApp(dbPath);
    const auth = await loginClient(app1.baseUrl);
    const headers = {
      "Content-Type": "application/json",
      Cookie: auth.cookie,
      "X-CSRF-Token": auth.csrfToken,
    };

    // Seed live battery at 92%
    await sendBattery(app1.baseUrl, "test-mobile-battery-token", {
      device_id: "mobile-001",
      device_name: "My Phone",
      battery_level: 92,
      is_charging: true,
    });

    // Create rule >= 90 -> OFF while already at 92%
    const rRes = await fetch(`${app1.baseUrl}/api/battery/rules`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: "Stop at 90",
        mobile_device_id: "mobile-001",
        target_device_id: "ESP32-001",
        comparison_operator: ">=",
        battery_threshold: 90,
        action: 0,
        enabled: true,
      }),
    });
    assert.equal(rRes.status, 201);
    const createdRule = (await rRes.json()).data;
    assert.equal(createdRule.evaluation.matched, true);
    assert.equal(createdRule.evaluation.waiting_to_rearm, true);

    // Restart server: rule persists, primed evaluation stays accurate (matched=true, waiting_to_rearm=true)
    await app1.instance.stop();
    app1 = null;

    app2 = await startTestApp(dbPath);
    const auth2 = await loginClient(app2.baseUrl);
    const rulesAfter = (
      await (
        await fetch(`${app2.baseUrl}/api/battery/rules`, {
          headers: { Cookie: auth2.cookie },
        })
      ).json()
    ).data;
    assert.equal(rulesAfter.length, 1);
    assert.equal(rulesAfter[0].name, "Stop at 90");
    assert.equal(rulesAfter[0].evaluation.matched, true);
    assert.equal(rulesAfter[0].evaluation.waiting_to_rearm, true);

    // Offline ESP32 does not queue commands when battery transitions 85 -> 91
    await sendBattery(app2.baseUrl, "test-mobile-battery-token", {
      device_id: "mobile-001",
      battery_level: 85,
      is_charging: true,
    });
    await sendBattery(app2.baseUrl, "test-mobile-battery-token", {
      device_id: "mobile-001",
      battery_level: 91,
      is_charging: true,
    });
    await delay(150);

    // Connect ESP32 as ON afterwards -> queued command must NOT replay
    const esp = createEsp32Simulator({
      url: app2.wsUrl,
      token: "test-device-secret-token",
      initialState: 1,
      heartbeatIntervalMs: 1000,
    });
    await esp.connect();
    await delay(200);
    assert.equal(esp.getState(), 1);
    esp.disconnect();
  } finally {
    if (app1) await app1.instance.stop();
    if (app2) await app2.instance.stop();
    cleanupTempDir(dir);
  }
});
