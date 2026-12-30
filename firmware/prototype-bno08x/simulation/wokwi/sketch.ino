// Gimli prototype board: stand-in firmware.
// This is NOT the code on the real board (we don't have that yet). It follows the same
// wiring and builds the same 40-byte packet that reader.py and the iPhone app expect.
// Wokwi can't simulate Bluetooth, so it prints the readings instead of sending them.
#include <Adafruit_BNO08x.h>
#include <Wire.h>

const int SDA_PIN = 8;  // yellow wire
const int SCL_PIN = 9;  // blue wire
const uint32_t REPORT_US = 6400;  // about 156 a second, the rate measured on the real board

Adafruit_BNO08x bno;
sh2_SensorValue_t event;

struct {
  float qi, qj, qk, qr, ax, ay, az, gx, gy, gz;
} packet = {};
static_assert(sizeof(packet) == 40, "reader.py expects 40 bytes");

uint32_t packets = 0;

void startReports() {
  bno.enableReport(SH2_LINEAR_ACCELERATION, REPORT_US);
  bno.enableReport(SH2_GYROSCOPE_CALIBRATED, REPORT_US);
  bno.enableReport(SH2_ROTATION_VECTOR, REPORT_US);
}

void setup() {
  Serial.begin(115200);
  Wire.begin(SDA_PIN, SCL_PIN);
  Wire.setClock(400000);

  // The address depends on the breakout, so try both.
  while (!bno.begin_I2C(0x4B) && !bno.begin_I2C(0x4A)) {
    Serial.println("Sensor not found. Check VCC, GND, SDA (GPIO8) and SCL (GPIO9).");
    delay(1000);
  }
  startReports();
  Serial.println("Sensor ready");
}

void printPacket() {
  packets++;
  static uint32_t lastPrint = 0, lastCount = 0;
  if (millis() - lastPrint < 250) return;
  float rate = (packets - lastCount) * 1000.0 / (millis() - lastPrint);
  Serial.printf("Quat: (%+.2f, %+.2f, %+.2f, %+.2f) | LinAcc: (%+.2f, %+.2f, %+.2f) | "
                "Gyro: (%+.2f, %+.2f, %+.2f) | %.0f/s\n",
                packet.qi, packet.qj, packet.qk, packet.qr, packet.ax, packet.ay, packet.az,
                packet.gx, packet.gy, packet.gz, rate);
  lastPrint = millis();
  lastCount = packets;
}

void loop() {
  if (bno.wasReset()) startReports();
  if (!bno.getSensorEvent(&event)) return;

  switch (event.sensorId) {
    case SH2_LINEAR_ACCELERATION:
      packet.ax = event.un.linearAcceleration.x;
      packet.ay = event.un.linearAcceleration.y;
      packet.az = event.un.linearAcceleration.z;
      break;
    case SH2_GYROSCOPE_CALIBRATED:
      packet.gx = event.un.gyroscope.x;
      packet.gy = event.un.gyroscope.y;
      packet.gz = event.un.gyroscope.z;
      break;
    case SH2_ROTATION_VECTOR:
      packet.qi = event.un.rotationVector.i;
      packet.qj = event.un.rotationVector.j;
      packet.qk = event.un.rotationVector.k;
      packet.qr = event.un.rotationVector.real;
      printPacket();
      break;
  }
}
