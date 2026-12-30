// Virtual BNO08x motion sensor for Wokwi.
// Speaks enough of the sensor's I2C protocol (SHTP/SH-2) for the Adafruit BNO08x
// library to start it and receive orientation, linear acceleration and gyroscope
// reports. The motion is a made-up barbell rep, set by the sliders on the chip.
#include "wokwi-api.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define ADDRESS 0x4B
#define QUEUE 16
#define MAX_PACKET 128

enum { CH_COMMAND = 0, CH_EXEC = 1, CH_CONTROL = 2, CH_REPORTS = 3 };
// Startup announcement: which channel carries what, and how long each report is.
// Entries are tag, length, value. The driver ignores a sensor that doesn't send this.
static const uint8_t ANNOUNCEMENT[] = {
    0,
    1, 4, 1, 0, 0, 0,  8, 11, 'e', 'x', 'e', 'c', 'u', 't', 'a', 'b', 'l', 'e', 0,
    6, 1, 1,  9, 7, 'd', 'e', 'v', 'i', 'c', 'e', 0,             // channel 1
    1, 4, 2, 0, 0, 0,  8, 10, 's', 'e', 'n', 's', 'o', 'r', 'h', 'u', 'b', 0,
    0x81, 10, 0xF8, 16, 0xFB, 5, 0x02, 10, 0x04, 10, 0x05, 14,   // report lengths
    6, 1, 2,  9, 8, 'c', 'o', 'n', 't', 'r', 'o', 'l', 0,        // channel 2
    6, 1, 3,  9, 12, 'i', 'n', 'p', 'u', 't', 'N', 'o', 'r', 'm', 'a', 'l', 0,  // channel 3
};

enum { GYRO = 0x02, LINEAR_ACCEL = 0x04, ROTATION = 0x05 };

typedef struct { uint8_t data[MAX_PACKET]; uint16_t len; } packet_t;
typedef struct { uint8_t id, seq; uint32_t interval_us; uint64_t due_us; } sensor_t;

typedef struct {
  packet_t queue[QUEUE];
  int head, count;
  uint8_t channel_seq[6];
  // Current I2C transfer
  uint8_t rx[64];
  int rx_len, tx_len;
  bool reading;
  uint8_t header[4];
  int sent;  // cargo bytes of the front packet already delivered
  sensor_t sensors[3];
  uint32_t rep_seconds, range_cm, tilt_deg;
  double phase;
  uint64_t last_us;
} chip_t;

static packet_t *push(chip_t *c, uint8_t channel, const uint8_t *cargo, int n) {
  if (c->count == QUEUE) return NULL;  // like the real part, drop when nobody reads
  packet_t *p = &c->queue[(c->head + c->count++) % QUEUE];
  p->len = n + 4;
  p->data[0] = p->len;
  p->data[1] = 0;
  p->data[2] = channel;
  p->data[3] = c->channel_seq[channel]++;
  memcpy(p->data + 4, cargo, n);
  return p;
}

static void put16(uint8_t *p, double value, int q) {
  int16_t v = (int16_t)lround(value * (1 << q));
  p[0] = v & 0xFF;
  p[1] = (v >> 8) & 0xFF;
}

static void reset(chip_t *c) {
  c->head = c->count = c->sent = 0;
  memset(c->channel_seq, 0, sizeof c->channel_seq);
  for (int i = 0; i < 3; i++) c->sensors[i].interval_us = 0;
  push(c, CH_COMMAND, ANNOUNCEMENT, sizeof ANNOUNCEMENT);
  uint8_t done = 1;
  push(c, CH_EXEC, &done, 1);
}

static void handle_command(chip_t *c) {
  if (c->rx_len < 5) return;
  uint8_t channel = c->rx[2], *m = c->rx + 4;
  if (channel == CH_EXEC && m[0] == 1) {
    printf("BNO08x: reset\n");
    reset(c);
  } else if (channel == CH_COMMAND && m[0] == 0) {  // asked to repeat the announcement
    push(c, CH_COMMAND, ANNOUNCEMENT, sizeof ANNOUNCEMENT);
  } else if (channel == CH_CONTROL && m[0] == 0xF9) {  // product id request
    for (int i = 0; i < 4; i++) {
      uint8_t r[16] = {0xF8, 1, 3, 2};
      push(c, CH_CONTROL, r, sizeof r);
    }
  } else if (channel == CH_CONTROL && m[0] == 0xFD && c->rx_len >= 21) {  // set feature
    uint32_t us = m[5] | m[6] << 8 | m[7] << 16 | (uint32_t)m[8] << 24;
    for (int i = 0; i < 3; i++)
      if (c->sensors[i].id == m[1]) {
        c->sensors[i].interval_us = us;
        c->sensors[i].due_us = 0;
        printf("BNO08x: report 0x%02X every %u us\n", m[1], (unsigned)us);
      }
  }
}

static void make_reports(void *user) {
  chip_t *c = user;
  uint64_t now = get_sim_nanos() / 1000;
  double rep_s = attr_read_float(c->rep_seconds);
  double range = attr_read_float(c->range_cm) / 100;
  double tilt = attr_read_float(c->tilt_deg) * M_PI / 180;
  double w = rep_s > 0 ? 2 * M_PI / rep_s : 0;
  c->phase = fmod(c->phase + w * (now - c->last_us) / 1e6, 2 * M_PI);
  c->last_us = now;

  // Bar height is -range/2 * (1 - cos(phase)): down, then back up, once per rep.
  double az = -range / 2 * w * w * cos(c->phase);
  double angle = range > 0 ? tilt * sin(c->phase) : tilt;
  double gx = range > 0 ? tilt * w * cos(c->phase) : 0;

  for (int i = 0; i < 3; i++) {
    sensor_t *s = &c->sensors[i];
    if (!s->interval_us || now < s->due_us) continue;
    s->due_us = (s->due_us ? s->due_us : now) + s->interval_us;
    // Timebase (100 us old), then the report. The Adafruit library drops readings with no age.
    uint8_t r[19] = {0xFB, 1, 0, 0, 0, s->id, s->seq++, 3, 0};
    int n = 15;
    if (s->id == ROTATION) {
      put16(r + 9, sin(angle / 2), 14);
      put16(r + 15, cos(angle / 2), 14);
      n = 19;
    } else if (s->id == LINEAR_ACCEL) {
      put16(r + 13, az, 8);
    } else {
      put16(r + 9, gx, 9);
    }
    push(c, CH_REPORTS, r, n);
  }
}

static bool on_connect(void *user, uint32_t address, bool read) {
  chip_t *c = user;
  c->reading = read;
  c->rx_len = c->tx_len = 0;
  if (read) {
    memset(c->header, 0, 4);
    if (c->count) {
      packet_t *p = &c->queue[c->head];
      uint16_t left = p->len - c->sent;
      if (c->sent) left |= 0x8000;  // continuation flag
      memcpy(c->header, p->data, 4);
      c->header[0] = left & 0xFF;
      c->header[1] = left >> 8;
    }
  }
  return true;
}

static uint8_t on_read(void *user) {
  chip_t *c = user;
  int i = c->tx_len++;
  if (i < 4) return c->header[i];
  if (!c->count) return 0;
  packet_t *p = &c->queue[c->head];
  int at = c->sent + i;
  return at < p->len ? p->data[at] : 0;
}

static bool on_write(void *user, uint8_t byte) {
  chip_t *c = user;
  if (c->rx_len < (int)sizeof c->rx) c->rx[c->rx_len++] = byte;
  return true;
}

static void on_disconnect(void *user) {
  chip_t *c = user;
  if (!c->reading) {
    handle_command(c);
  } else if (c->count && c->tx_len > 4) {  // a 4-byte read only peeks at the header
    c->sent += c->tx_len - 4;
    if (c->sent + 4 >= c->queue[c->head].len) {
      c->head = (c->head + 1) % QUEUE;
      c->count--;
      c->sent = 0;
    }
  }
  c->rx_len = c->tx_len = 0;
}

void chip_init(void) {
  chip_t *c = calloc(1, sizeof *c);
  c->sensors[0].id = ROTATION;
  c->sensors[1].id = LINEAR_ACCEL;
  c->sensors[2].id = GYRO;
  c->rep_seconds = attr_init_float("repSeconds", 3);
  c->range_cm = attr_init_float("rangeCm", 50);
  c->tilt_deg = attr_init_float("tiltDeg", 4);
  reset(c);

  const i2c_config_t i2c = {
      .user_data = c,
      .address = ADDRESS,
      .scl = pin_init("SCL", INPUT_PULLUP),
      .sda = pin_init("SDA", INPUT_PULLUP),
      .connect = on_connect,
      .read = on_read,
      .write = on_write,
      .disconnect = on_disconnect,
  };
  i2c_init(&i2c);

  const timer_config_t tick = {.user_data = c, .callback = make_reports};
  timer_start(timer_init(&tick), 1000, true);
}
