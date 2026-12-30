# Prototype sensor: BNO08x over Bluetooth LE

Test board for early data collection. **Not the final hardware.**

The board has a BNO08x 9-axis IMU and streams its fused readings over Bluetooth LE.
The scripts here run on a Mac/PC to read that stream.

## Hardware (traced from photos of both sides)

Hand-soldered on a 24 × 18 hole perfboard (marked 22402A-18):

| Part | Role |
|------|------|
| GY-BNO08X breakout (purple) | The motion sensor, wired over I2C. Exact chip (BNO080/085/086) not visible |
| ESP32-C3 SuperMini (black, USB-C) | Microcontroller with Bluetooth LE; runs the firmware and streams the readings |
| Li-ion charger with protection (blue, USB-C) | Charges the battery. Looks like a standard TP4056 board; chip markings not readable |
| JLJLUP LP103665 battery | 3.7 V, 3000 mAh, 11.1 Wh lithium polymer |
| 2-pin screw terminal (green) | Battery connection |
| Slide switch | Connects the battery to everything else |

### Wiring

Hole names use the letters and numbers printed on the board.

| Wire | From | To | Holes |
|------|------|----|-------|
| Red 1 | Battery + (lower screw) | Switch, middle pin | X4 → W18 |
| Red 2 | Switch, side pin | Charger B+ | V18 → T10 |
| Red 3 | Charger OUT+ | ESP32 5V | U10 → N1 |
| Brown 1 | Battery − (upper screw) | Charger B− | X6 → Q10 |
| Brown 2 | Charger OUT− | ESP32 GND | P10 → N2 |
| Brown 3 | Charger OUT− | Sensor GND | P10 → M14 |
| Red 4 | ESP32 3.3V | Sensor VCC | N3 → N14 |
| Blue | Sensor SCL | ESP32 GPIO9 | L14 → H5 |
| Yellow | Sensor SDA | ESP32 GPIO8 | K14 → H4 |

The sensor's other pins (ADO, CS, INT, RST, PS1, PS0) aren't connected.

### Cautions

- **Turn the switch off before plugging USB into the ESP32.** The battery and the 5V pin share one line,
  so USB's 5V may reach the battery without going through the charger.
- The battery only charges, through the blue board's USB-C port, with the switch **on**.
- On the sensor, a leftover piece of wire on the GND joint nearly touches SCL. Trim it.
- Confirm battery polarity before reconnecting it; the photos don't show which lead goes in which screw.

The firmware running on the ESP32 isn't in this repo yet; add it here when available.

## Work on it without the board

| File | What it does |
|------|--------------|
| `simulation/board.html` | Open in any browser, works offline. Both sides of the board; cut wires, change the power, see what breaks. |
| `simulation/wokwi/` | Runs real ESP32 code against a virtual sensor in [Wokwi](https://wokwi.com). No Bluetooth there, so readings are printed. |

To run the Wokwi one: open a [new ESP32-C3 project](https://wokwi.com/projects/new/esp32-c3), use the small arrow
beside the file tabs to upload `bno08x.chip.c`, `bno08x.chip.json` and `libraries.txt`, then paste `sketch.ino` and
`diagram.json` over the existing ones and press play. The sliders for rep speed, range and tilt appear when you click
the sensor while it runs. `sketch.ino` is a stand-in, not the code on the real board.

## Scripts

| File | What it does |
|------|--------------|
| `reader.py` | Teammate's original script. Connects and prints every reading. |
| `record.py` | Same connection; saves readings to a CSV for training data (`ml/data/raw/`). |

## Bluetooth protocol

| | |
|---|---|
| Advertised name | `BNO08X-Tracker` |
| Characteristic (notify) | `beb5483e-36e1-4688-b7f5-ea07361b26a8` |
| Packet | 40 bytes = 10 × little-endian `float32` |

Packet layout, in order:

| # | Field | Meaning |
|---|-------|---------|
| 0–3 | `qi, qj, qk, qr` | Orientation quaternion (i, j, k, real) |
| 4–6 | `ax, ay, az` | Linear acceleration (gravity removed), m/s² |
| 7–9 | `gx, gy, gz` | Gyroscope, rad/s |

The units are the BNO08x defaults; confirm them against the board's firmware when it is added to this folder.

The iOS app's real sensor should use the same name, UUID and packet so it can replace
`MockBarbellSensor` (see `ios/gimli/gimli/Sensor/BarbellSensor.swift`).

## Tested (21 Dec 2026)

Read from a Mac over Bluetooth: connects as `BNO08X-Tracker`, about **156 readings per second**,
quaternion length stays at 1.0 (valid orientation). Moving the board by hand gave linear
acceleration up to about ±4 m/s² and rotation up to about ±2.4 rad/s.

## Run it

```bash
cd firmware/prototype-bno08x
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
```

Watch the live stream:

```bash
python reader.py
```

Record a set for training (writes `ml/data/raw/<timestamp>_<exercise>_<lifter>.csv`):

```bash
python record.py --exercise bench_press --lifter hardik --weight 135 --reps 8
```

Press Ctrl+C to stop recording. Run these from the Mac's **Terminal app**: macOS will ask to allow Bluetooth for Terminal the first time. (They can't use Bluetooth when started by Claude Code's own shell; macOS refuses it there.)
