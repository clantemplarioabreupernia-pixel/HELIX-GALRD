/**
 * HELIX-OS · Puente Físico en Vivo (WebSerial ESP32 + WebSocket PC Daemon Go)
 * Analiza lecturas reales por puerto serie o WebSocket /ws sin fabricar métricas ficticias.
 */

export interface HardwareTelemetryFrame {
  source: 'esp32_webserial' | 'pc_go_daemon' | 'ws_server';
  receivedAtIso: string;
  tempC?: number;
  voltageV?: number;
  accelG?: number;
  heapMiB?: number;
  uptimeSec?: number;
  rawLine: string;
}

export function isWebSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

export function parseHardwareTelemetryLine(
  line: string,
  source: HardwareTelemetryFrame['source'] = 'esp32_webserial',
): HardwareTelemetryFrame | null {
  const clean = line.trim();
  if (!clean) return null;

  const frame: HardwareTelemetryFrame = {
    source,
    receivedAtIso: new Date().toISOString(),
    rawLine: clean.slice(0, 240),
  };

  if (clean.startsWith('{') && clean.endsWith('}')) {
    try {
      const parsed = JSON.parse(clean) as Record<string, unknown>;
      if (typeof parsed.tempC === 'number') frame.tempC = parsed.tempC;
      if (typeof parsed.voltageV === 'number') frame.voltageV = parsed.voltageV;
      if (typeof parsed.accelG === 'number') frame.accelG = parsed.accelG;
      if (typeof parsed.heapMiB === 'number') frame.heapMiB = parsed.heapMiB;
      if (typeof parsed.uptimeSec === 'number') frame.uptimeSec = parsed.uptimeSec;
      return frame;
    } catch {
      // Fallback to KEY=VALUE parser
    }
  }

  const pairs = clean.split(/[\s,;]+/);
  let matched = false;
  for (const token of pairs) {
    const eq = token.indexOf('=');
    if (eq <= 0) continue;
    const key = token.slice(0, eq).toUpperCase();
    const num = Number(token.slice(eq + 1));
    if (!Number.isFinite(num)) continue;
    matched = true;
    if (key === 'TEMP' || key === 'T') frame.tempC = num;
    else if (key === 'VOLT' || key === 'V') frame.voltageV = num;
    else if (key === 'ACC' || key === 'G') frame.accelG = num;
    else if (key === 'HEAP') frame.heapMiB = num;
    else if (key === 'UPTIME') frame.uptimeSec = num;
  }

  return matched || clean.length > 0 ? frame : null;
}

export function generateEsp32ArduinoSketch(): string {
  return `// HELIX Bridge Firmware para ESP32 (USB WebSerial 115200 baud)
// Lee sensor interno Hall/Temperatura o ADC y emite paquetes compatibles con HELIX.
#include <Arduino.h>

void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println("{\\"status\\":\\"HELIX_ESP32_READY\\"}");
}

void loop() {
  float adcVolts = (analogRead(34) / 4095.0f) * 3.3f;
  float chipTempC = temperatureRead();
  Serial.printf("{\\"tempC\\":%.2f,\\"voltageV\\":%.3f,\\"uptimeSec\\":%lu}\\n",
                chipTempC, adcVolts, millis() / 1000UL);

  if (Serial.available()) {
    String cmd = Serial.readStringUntil('\\n');
    cmd.trim();
    if (cmd == "PING") {
      Serial.println("{\\"pong\\":true}");
    }
  }
  delay(500);
}
`;
}

export function generatePcDaemonGoBridge(wsUrl = 'ws://localhost:3000/ws'): string {
  return `// HELIX PC Daemon Bridge (Go 1.22+) -> Conecta métricas locales hacia ${wsUrl}
// Requiere: go get github.com/gorilla/websocket
package main

import (
	"fmt"
	"os"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/gorilla/websocket"
)

func readLinuxTempC() float64 {
	raw, err := os.ReadFile("/sys/class/thermal/thermal_zone0/temp")
	if err != nil {
		return -1
	}
	v, err := strconv.ParseFloat(strings.TrimSpace(string(raw)), 64)
	if err != nil {
		return -1
	}
	return v / 1000.0
}

func main() {
	conn, _, err := websocket.DefaultDialer.Dial("${wsUrl}", nil)
	if err != nil {
		panic(err)
	}
	defer conn.Close()
	fmt.Println("HELIX PC Daemon conectado a ${wsUrl}")

	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()

	for range ticker.C {
		var m runtime.MemStats
		runtime.ReadMemStats(&m)
		packet := map[string]any{
			"type":   "device_frame",
			"source": "pc_go_daemon",
			"payload": map[string]any{
				"tempC":     readLinuxTempC(),
				"heapMiB":   float64(m.Alloc) / (1024.0 * 1024.0),
				"goroutines": runtime.NumGoroutine(),
			},
		}
		if err := conn.WriteJSON(packet); err != nil {
			fmt.Println("Desconectado:", err)
			return
		}
	}
}
`;
}
