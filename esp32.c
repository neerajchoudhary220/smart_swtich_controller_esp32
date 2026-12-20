#include <WiFi.h>
#include <WiFiManager.h>
#include <WebSocketsClient.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include <HTTPClient.h>

// ========================================
// GPIO Configuration
// ========================================

#define RED_PIN 13
#define GREEN_PIN 12
#define BLUE_PIN 14
#define SWITCH_PIN 21

// ========================================
// Debug Configuration
// ========================================

#define DEBUG_MODE true
#define DEBUG_HEARTBEAT true

// ========================================
// Primary WiFi
// ========================================

const char* WIFI_SSID = "Home-wifi";
const char* WIFI_PASSWORD = "GoodBye@123";

// ========================================
// WebSocket Configuration
// ========================================

const char* SERVER_HOST = "160.250.204.157";
const uint16_t SERVER_PORT = 8090;
const char* SERVER_PATH = "/ws";

const char* DEVICE_ID = "ESP32-001";
const char* DEVICE_NAME = "IoT Smart Switch Controller";
const char* DEVICE_TOKEN = "change-this-device-token";

// ========================================
// Captive Portal
// ========================================

const char* AP_NAME = "ESP32-SmartSwitch-Setup";
const char* AP_PASSWORD = "Setup@1234";

// ========================================
// Objects
// ========================================

WebSocketsClient webSocket;
WiFiManager wifiManager;
Preferences preferences;

// ========================================
// Application State
// ========================================

bool serverConnected = false;
bool socketStarted = false;
bool switchState = false;
bool portalActive = false;
bool redBlinkState = false;

unsigned long lastBlink = 0;
unsigned long lastHeartbeat = 0;
unsigned long lastServerMessage = 0;
unsigned long lastWifiAttempt = 0;
unsigned long lastDebugStatus = 0;

const unsigned long BLINK_INTERVAL = 500;
const unsigned long HEARTBEAT_INTERVAL = 5000;
const unsigned long SERVER_TIMEOUT = 20000;
const unsigned long WIFI_RETRY_INTERVAL = 15000;
const unsigned long DEBUG_INTERVAL = 10000;

// ========================================
// Debug Logger
// ========================================

void logMessage(
  const char* level,
  const String& message) {

  if (!DEBUG_MODE) {
    return;
  }

  Serial.printf(
    "[%10lu ms] [%s] %s\n",
    millis(),
    level,
    message.c_str());
}

void logInfo(const String& message) {
  logMessage("INFO", message);
}

void logError(const String& message) {
  logMessage("ERROR", message);
}

void logWarning(const String& message) {
  logMessage("WARN", message);
}

void logDebug(const String& message) {
  logMessage("DEBUG", message);
}

// ========================================
// RGB LED Control
// ========================================

void setLED(bool red, bool green, bool blue) {

  digitalWrite(RED_PIN, red);
  digitalWrite(GREEN_PIN, green);
  digitalWrite(BLUE_PIN, blue);
}

void updateLED() {

  // WiFi disconnected
  if (WiFi.status() != WL_CONNECTED) {

    setLED(true, false, false);
    return;
  }

  // Server disconnected or registration pending
  if (!serverConnected) {

    if (millis() - lastBlink >= BLINK_INTERVAL) {

      lastBlink = millis();
      redBlinkState = !redBlinkState;
    }

    setLED(redBlinkState, false, false);
    return;
  }

  // Switch ON
  if (switchState) {

    setLED(false, true, false);

  } else {

    // Switch OFF
    setLED(false, false, true);
  }
}

// ========================================
// Main Switch Control
// ========================================

void setSwitch(bool state) {

  digitalWrite(
    SWITCH_PIN,
    state ? HIGH : LOW);

  switchState = digitalRead(SWITCH_PIN) == HIGH;

  logInfo(
    "GPIO" + String(SWITCH_PIN) + " changed to " + String(switchState ? "HIGH" : "LOW"));

  updateLED();
}

// ========================================
// Print Network Information
// ========================================

void printNetworkInfo() {

  Serial.println();
  Serial.println("========== NETWORK INFO ==========");

  Serial.print("SSID        : ");
  Serial.println(WiFi.SSID());

  Serial.print("IP Address  : ");
  Serial.println(WiFi.localIP());

  Serial.print("Gateway     : ");
  Serial.println(WiFi.gatewayIP());

  Serial.print("Subnet Mask : ");
  Serial.println(WiFi.subnetMask());

  Serial.print("DNS Server  : ");
  Serial.println(WiFi.dnsIP());

  Serial.print("MAC Address : ");
  Serial.println(WiFi.macAddress());

  Serial.print("RSSI        : ");
  Serial.print(WiFi.RSSI());
  Serial.println(" dBm");

  Serial.print("Channel     : ");
  Serial.println(WiFi.channel());

  Serial.println("==================================");
  Serial.println();
}

// ========================================
// TCP Connection Test
// ========================================

bool testTCPConnection() {

  logInfo("Starting TCP connection test");

  logDebug(
    "Target: " + String(SERVER_HOST) + ":" + String(SERVER_PORT));

  WiFiClient client;

  unsigned long started = millis();

  bool connected = client.connect(
    SERVER_HOST,
    SERVER_PORT,
    3000);

  if (connected) {

    logInfo("TCP connection SUCCESS");

    logDebug(
      "Connection time: " + String(millis() - started) + " ms");

    client.stop();

    return true;
  }

  logError("TCP connection FAILED");

  logError(
    "Check server IP, port, firewall and WiFi isolation");

  client.stop();

  return false;
}

// ========================================
// HTTP Health Check
// ========================================

bool testHTTPConnection() {

  logInfo("Starting HTTP health check");

  WiFiClient client;
  HTTPClient http;

  String url =
    "http://" + String(SERVER_HOST) + ":" + String(SERVER_PORT) + "/api/health";

  logDebug("GET " + url);

  if (!http.begin(client, url)) {

    logError("HTTP initialization failed");
    return false;
  }

  http.setConnectTimeout(3000);
  http.setTimeout(3000);

  int responseCode = http.GET();

  logInfo(
    "HTTP status code: " + String(responseCode));

  if (responseCode > 0) {

    String response = http.getString();

    logDebug("HTTP response: " + response);

  } else {

    logError(
      HTTPClient::errorToString(responseCode));
  }

  http.end();

  if (responseCode == 200) {

    logInfo("HTTP health check SUCCESS");

    return true;
  }

  logError("HTTP health check FAILED");

  return false;
}

// ========================================
// Connect WiFi Network
// ========================================

bool connectNetwork(
  const String& ssid,
  const String& password) {

  if (ssid.isEmpty()) {

    logWarning("WiFi SSID is empty");

    return false;
  }

  WiFi.mode(WIFI_STA);
  WiFi.disconnect(false, false);

  logInfo("Connecting to WiFi: " + ssid);

  WiFi.begin(
    ssid.c_str(),
    password.c_str());

  unsigned long started = millis();
  unsigned long lastProgress = 0;

  while (
    WiFi.status() != WL_CONNECTED && millis() - started < 12000) {

    if (millis() - lastProgress >= 1000) {

      lastProgress = millis();

      logDebug(
        "Waiting for WiFi, status=" + String((int)WiFi.status()));
    }

    updateLED();

    delay(100);
  }

  if (WiFi.status() == WL_CONNECTED) {

    logInfo("WiFi connected successfully");

    printNetworkInfo();

    return true;
  }

  logError(
    "WiFi connection failed, status=" + String((int)WiFi.status()));

  return false;
}

// ========================================
// Save Backup WiFi
// ========================================

void saveBackupWifi() {

  String ssid = WiFi.SSID();

  if (ssid.isEmpty() || ssid == WIFI_SSID) {
    return;
  }

  if (!preferences.begin("smart-switch", false)) {

    logError("Unable to open Preferences");

    return;
  }

  preferences.putString("backup_ssid", ssid);
  preferences.putString("backup_pass", WiFi.psk());

  preferences.end();

  logInfo("Backup WiFi saved: " + ssid);
}

// ========================================
// Captive Portal
// ========================================

void startConfigPortal() {

  if (portalActive) {
    return;
  }

  logWarning("No configured WiFi available");

  logInfo("Starting captive portal");

  wifiManager.setDebugOutput(DEBUG_MODE);

  wifiManager.setConfigPortalBlocking(false);
  wifiManager.setConnectTimeout(15);
  wifiManager.setConfigPortalTimeout(0);

  wifiManager.startConfigPortal(
    AP_NAME,
    AP_PASSWORD);

  portalActive = true;

  logInfo("Hotspot: " + String(AP_NAME));

  logInfo(
    "Portal IP: " + WiFi.softAPIP().toString());
}

// ========================================
// Primary + Backup WiFi
// ========================================

bool connectWifi() {

  logInfo("Trying primary WiFi");

  if (connectNetwork(WIFI_SSID, WIFI_PASSWORD)) {
    return true;
  }

  logWarning("Primary WiFi unavailable");

  String backupSSID = "";
  String backupPassword = "";

  if (preferences.begin("smart-switch", true)) {

    backupSSID = preferences.getString(
      "backup_ssid",
      "");

    backupPassword = preferences.getString(
      "backup_pass",
      "");

    preferences.end();

  } else {

    logDebug("No saved backup WiFi found");
  }

  if (!backupSSID.isEmpty()) {

    logInfo("Trying backup WiFi: " + backupSSID);

    if (connectNetwork(backupSSID, backupPassword)) {
      return true;
    }
  }

  startConfigPortal();

  return false;
}

// ========================================
// Send JSON to WebSocket
// ========================================

bool sendJSON(JsonDocument& doc) {

  if (!webSocket.isConnected()) {

    logError("Cannot send JSON: WebSocket disconnected");

    return false;
  }

  String message;

  serializeJson(doc, message);

  String type = doc["type"] | "";

  // Hide token from serial logs
  if (type == "register") {

    logDebug(
      "[WS TX] register, device=" + String(DEVICE_ID) + ", pin=" + String(SWITCH_PIN) + ", token=[HIDDEN]");

  } else if (
    type != "heartbeat" || DEBUG_HEARTBEAT) {

    logDebug("[WS TX] " + message);
  }

  bool sent = webSocket.sendTXT(message);

  if (!sent) {

    logError("WebSocket message send failed");
  }

  return sent;
}

// ========================================
// Register Device
// ========================================

void registerDevice() {

  logInfo("Sending device registration");

  JsonDocument doc;

  doc["type"] = "register";
  doc["role"] = "device";
  doc["device_id"] = DEVICE_ID;
  doc["device_name"] = DEVICE_NAME;
  doc["token"] = DEVICE_TOKEN;
  doc["state"] = switchState ? 1 : 0;
  doc["pin"] = SWITCH_PIN;
  doc["ip"] = WiFi.localIP().toString();
  doc["ssid"] = WiFi.SSID();
  doc["rssi"] = WiFi.RSSI();
  doc["firmware"] = "1.0.0";

  if (sendJSON(doc)) {

    logInfo("Registration message sent");

    logInfo("Waiting for registered response");
  }
}

// ========================================
// Heartbeat
// ========================================

void sendHeartbeat() {

  JsonDocument doc;

  doc["type"] = "heartbeat";
  doc["device_id"] = DEVICE_ID;
  doc["state"] = switchState ? 1 : 0;
  doc["rssi"] = WiFi.RSSI();
  doc["uptime"] = millis() / 1000;
  doc["ssid"] = WiFi.SSID();
  doc["ip"] = WiFi.localIP().toString();

  if (sendJSON(doc) && DEBUG_HEARTBEAT) {

    logDebug("Heartbeat sent");
  }
}

// ========================================
// Send Switch State
// ========================================

void sendState(const String& requestId) {

  JsonDocument doc;

  doc["type"] = "state_changed";
  doc["device_id"] = DEVICE_ID;
  doc["request_id"] = requestId;
  doc["pin"] = SWITCH_PIN;
  doc["state"] = switchState ? 1 : 0;

  if (sendJSON(doc)) {

    logInfo("GPIO state confirmation sent");
  }
}

// ========================================
// Handle Server Messages
// ========================================

void handleMessage(
  uint8_t* payload,
  size_t length) {

  JsonDocument doc;

  DeserializationError error =
    deserializeJson(doc, payload, length);

  if (error) {

    logError(
      "Invalid JSON: " + String(error.c_str()));

    return;
  }

  String type = doc["type"] | "";

  // Print received JSON with sensitive fields hidden
  if (
    type != "heartbeat_ack" || DEBUG_HEARTBEAT) {

    JsonDocument safeLog;

    safeLog.set(doc);

    safeLog.remove("token");
    safeLog.remove("password");
    safeLog.remove("secret");

    String message;

    serializeJson(safeLog, message);

    logDebug("[WS RX] " + message);
  }

  // --------------------------------------
  // Registration Response
  // --------------------------------------

  if (type == "registered") {

    String targetDevice = doc["device_id"] | "";
    bool success = doc["success"] | false;

    if (!success || targetDevice != DEVICE_ID) {

      logError("Device registration rejected");

      serverConnected = false;

      webSocket.disconnect();

      return;
    }

    serverConnected = true;

    lastServerMessage = millis();
    lastHeartbeat = millis();

    logInfo("DEVICE REGISTERED SUCCESSFULLY");

    logInfo("Device is ONLINE");

    updateLED();

    return;
  }

  // --------------------------------------
  // Server Error
  // --------------------------------------

  if (
    type == "error" || type == "registration_failed" || type == "unauthorized") {

    logError("Server returned error: " + type);

    return;
  }

  // --------------------------------------
  // Heartbeat Acknowledgement
  // --------------------------------------

  if (type == "heartbeat_ack") {

    if (serverConnected) {

      lastServerMessage = millis();

      if (DEBUG_HEARTBEAT) {

        logInfo("Heartbeat acknowledged");
      }
    }

    return;
  }

  // --------------------------------------
  // Registration Required
  // --------------------------------------

  if (!serverConnected) {

    logWarning(
      "Message ignored: Device not registered");

    return;
  }

  // --------------------------------------
  // Switch Control
  // --------------------------------------

  if (type == "set_state") {

    String targetDevice = doc["device_id"] | "";
    String requestId = doc["request_id"] | "";

    int pin = doc["pin"] | -1;
    int state = doc["state"] | -1;

    logInfo("Switch command received");

    logDebug("Target device: " + targetDevice);
    logDebug("Request ID: " + requestId);
    logDebug("Requested GPIO: " + String(pin));
    logDebug("Requested state: " + String(state));

    if (targetDevice != DEVICE_ID) {

      logError("Device ID mismatch");

      return;
    }

    if (pin != SWITCH_PIN) {

      logError(
        "GPIO mismatch. Expected " + String(SWITCH_PIN) + ", received " + String(pin));

      return;
    }

    if (
      requestId.isEmpty() || !doc["state"].is<int>() || (state != 0 && state != 1)) {

      logError("Invalid switch command");

      return;
    }

    lastServerMessage = millis();

    setSwitch(state == 1);

    sendState(requestId);

    return;
  }

  // --------------------------------------
  // Get Current State
  // --------------------------------------

  if (type == "get_state") {

    String requestId = doc["request_id"] | "";

    logInfo("Server requested current GPIO state");

    lastServerMessage = millis();

    sendState(requestId);

    return;
  }

  logWarning("Unknown message type: " + type);
}

// ========================================
// WebSocket Events
// ========================================

void webSocketEvent(
  WStype_t type,
  uint8_t* payload,
  size_t length) {

  switch (type) {

    case WStype_DISCONNECTED:

      serverConnected = false;

      logWarning("WebSocket DISCONNECTED");

      logInfo("Automatic reconnection enabled");

      updateLED();

      break;

    case WStype_CONNECTED:

      serverConnected = false;

      lastServerMessage = millis();

      logInfo("WebSocket CONNECTED");

      logInfo("WebSocket handshake successful");

      registerDevice();

      break;

    case WStype_TEXT:

      handleMessage(payload, length);

      break;

    case WStype_ERROR:

      logError("WebSocket ERROR");

      logDebug(
        "Error payload length: " + String(length));

      break;

    case WStype_PING:

      logDebug("WebSocket PING received");

      break;

    case WStype_PONG:

      logDebug("WebSocket PONG received");

      break;

    default:

      logDebug(
        "WebSocket event: " + String((int)type));

      break;
  }
}

// ========================================
// Initialize WebSocket
// ========================================

void startWebSocket() {


  logInfo("Initializing WebSocket");

  Serial.println();
  Serial.println("========== SERVER INFO ==========");

  Serial.print("Host      : ");
  Serial.println(SERVER_HOST);

  Serial.print("Port      : ");
  Serial.println(SERVER_PORT);

  Serial.print("Path      : ");
  Serial.println(SERVER_PATH);

  Serial.print("Device ID : ");
  Serial.println(DEVICE_ID);

  Serial.print("GPIO      : ");
  Serial.println(SWITCH_PIN);

  Serial.println("=================================");
  Serial.println();

  // Diagnostic checks before WebSocket
  if (DEBUG_MODE) {

    if (testTCPConnection()) {

      testHTTPConnection();
    }
  }

  logInfo(
    "Connecting to ws://" + String(SERVER_HOST) + ":" + String(SERVER_PORT) + String(SERVER_PATH));

  webSocket.begin(
    SERVER_HOST,
    SERVER_PORT,
    SERVER_PATH,
    ""
    );

  webSocket.onEvent(webSocketEvent);

  webSocket.setReconnectInterval(3000);

  webSocket.enableHeartbeat(
    10000,
    3000,
    2);

  socketStarted = true;

  logInfo("WebSocket client initialized");
}

// ========================================
// WiFi Monitoring
// ========================================

void monitorWifi() {

  if (portalActive) {

    wifiManager.process();

    if (WiFi.status() == WL_CONNECTED) {

      logInfo("WiFi connected through captive portal");

      saveBackupWifi();

      wifiManager.stopConfigPortal();

      portalActive = false;

      WiFi.mode(WIFI_STA);

      printNetworkInfo();
    }

    return;
  }

  if (WiFi.status() == WL_CONNECTED) {
    return;
  }

  serverConnected = false;

  if (socketStarted) {

    logWarning("WiFi connection lost");

    webSocket.disconnect();

    socketStarted = false;
  }

  if (
    millis() - lastWifiAttempt >= WIFI_RETRY_INTERVAL) {

    lastWifiAttempt = millis();

    logInfo("Retrying WiFi connection");

    connectWifi();
  }
}

// ========================================
// Periodic Debug Status
// ========================================

void printDebugStatus() {

  if (!DEBUG_MODE) {
    return;
  }

  if (millis() - lastDebugStatus < DEBUG_INTERVAL) {
    return;
  }

  lastDebugStatus = millis();

  Serial.println();
  Serial.println("========== DEVICE STATUS ==========");

  Serial.print("Uptime       : ");
  Serial.print(millis() / 1000);
  Serial.println(" seconds");

  Serial.print("WiFi         : ");
  Serial.println(
    WiFi.status() == WL_CONNECTED
      ? "CONNECTED"
      : "DISCONNECTED");

  Serial.print("WebSocket    : ");
  Serial.println(
    socketStarted && webSocket.isConnected()
      ? "CONNECTED"
      : "DISCONNECTED");

  Serial.print("Registration : ");
  Serial.println(
    serverConnected
      ? "REGISTERED"
      : "NOT REGISTERED");

  Serial.print("Device       : ");
  Serial.println(
    serverConnected
      ? "ONLINE"
      : "OFFLINE");

  Serial.print("GPIO         : ");
  Serial.println(SWITCH_PIN);

  Serial.print("Switch       : ");
  Serial.println(switchState ? "ON" : "OFF");

  Serial.print("Free Heap    : ");
  Serial.print(ESP.getFreeHeap());
  Serial.println(" bytes");

  if (WiFi.status() == WL_CONNECTED) {

    Serial.print("RSSI         : ");
    Serial.print(WiFi.RSSI());
    Serial.println(" dBm");
  }

  Serial.println("===================================");
  Serial.println();
}

// ========================================
// Setup
// ========================================

void setup() {

  Serial.begin(115200);

  delay(500);

  Serial.println();
  Serial.println("===================================");
  Serial.println("     IoT Smart Switch Controller");
  Serial.println("          Firmware 1.0.0");
  Serial.println("           DEBUG MODE");
  Serial.println("===================================");

  pinMode(RED_PIN, OUTPUT);
  pinMode(GREEN_PIN, OUTPUT);
  pinMode(BLUE_PIN, OUTPUT);
  pinMode(SWITCH_PIN, OUTPUT);

  setSwitch(false);

  setLED(true, false, false);

  WiFi.persistent(false);
  WiFi.setAutoReconnect(false);

  logInfo("GPIO initialized");

  logInfo(
    "Free heap: " + String(ESP.getFreeHeap()) + " bytes");

  connectWifi();

  lastWifiAttempt = millis();
}

// ========================================
// Main Loop
// ========================================

void loop() {

  monitorWifi();

  if (
    WiFi.status() == WL_CONNECTED && !portalActive) {

    if (!socketStarted) {

      startWebSocket();
    }

    webSocket.loop();

    if (webSocket.isConnected()) {

      // Send heartbeat
      if (
        serverConnected && millis() - lastHeartbeat >= HEARTBEAT_INTERVAL) {

        lastHeartbeat = millis();

        sendHeartbeat();
      }

      // Server timeout
      if (
        millis() - lastServerMessage >= SERVER_TIMEOUT) {

        if (!serverConnected) {

          logError(
            "Registration timeout: No registered response");

        } else {

          logError(
            "Server timeout: No heartbeat response");
        }

        serverConnected = false;

        webSocket.disconnect();

        logInfo("Reconnecting to server");
      }
    }
  }

  updateLED();

  printDebugStatus();

  delay(5);
}