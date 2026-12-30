"""Turn a recording into reps, and each rep into numbers a classifier can use.

Works on any CSV written by firmware/prototype-bno08x/record.py or by
ml/simulator/generate.js. simulator/pipeline.js is the same code for the browser,
and check_match.py proves the two agree. Change both together.

The board's X axis must run along the bar.
"""
from dataclasses import dataclass
from pathlib import Path

import numpy as np

RATE = 50              # readings are averaged down to this many a second
WINDOW = 5 * RATE      # each rep is judged on the last 5 seconds
MIN_TRAVEL = 0.14      # metres; smaller movements aren't reps

NAMES = [
    "travel", "speed_up", "speed_down", "time_at_top", "time_at_bottom", "drift", "turn",
    "turn_follows_height", "drift_follows_height", "turn_follows_drift", "shock", "effort", "tilt", "turn_speed",
]


@dataclass
class Recording:
    labels: dict
    t: np.ndarray
    readings: np.ndarray   # one row per reading: quaternion, acceleration, turn rate


def load(path: Path) -> Recording:
    with open(path) as f:
        labels = dict(item.split("=", 1) for item in f.readline().lstrip("# ").split())
    data = np.loadtxt(path, delimiter=",", skiprows=2)
    return Recording(labels, data[:, 0], data[:, 1:])


def simplify(rec: Recording) -> dict[str, np.ndarray]:
    """Average to 50 a second and describe motion relative to the bar and the floor."""
    qi, qj, qk, qr, ax, ay, az, gx, _, _ = rec.readings.T
    # Rows of the rotation from the board to the room.
    r00, r01, r02 = 1 - 2 * (qj**2 + qk**2), 2 * (qi * qj - qk * qr), 2 * (qi * qk + qj * qr)
    r10, r11, r12 = 2 * (qi * qj + qk * qr), 1 - 2 * (qi**2 + qk**2), 2 * (qj * qk - qi * qr)
    r20, r21, r22 = 2 * (qi * qk - qj * qr), 2 * (qj * qk + qi * qr), 1 - 2 * (qi**2 + qj**2)
    wx, wy = r00 * ax + r01 * ay + r02 * az, r10 * ax + r11 * ay + r12 * az
    flat = np.maximum(np.hypot(r00, r10), 1e-6)
    channels = {
        "up": r20 * ax + r21 * ay + r22 * az,
        "across": (-r10 * wx + r00 * wy) / flat,          # level, at right angles to the bar
        "turn": np.unwrap(np.arctan2(r21, r22)),
        "tilt": np.arcsin(np.clip(r20, -1, 1)),
        "turn_speed": gx,
    }
    slot = np.floor((rec.t - rec.t[0]) * RATE + 1e-6).astype(int)
    count = np.bincount(slot)
    filled = np.flatnonzero(count)
    every = np.arange(len(count))
    out = {k: np.interp(every, filled, np.bincount(slot, v)[filled] / count[filled]) for k, v in channels.items()}
    peak = np.zeros(len(count))
    np.maximum.at(peak, slot, np.sqrt(ax**2 + ay**2 + az**2))
    out["shock"] = peak
    return out


def find_reps(up: np.ndarray) -> list[int]:
    """Where each rep finishes going up. Uses only past readings, so it can run live."""
    reps, speed, height, bias, low, high, going_up = [], 0.0, 0.0, 0.0, 0.0, 0.0, True
    quiet = 0
    for i, a in enumerate(up):
        quiet = quiet + 1 if abs(a - bias) < 0.35 else 0
        if (quiet > 0.3 * RATE and abs(speed) < 0.25) or quiet > 0.8 * RATE:
            bias = min(0.05, max(-0.05, bias + 0.05 * (a - bias)))   # bar is still: cancel built-up error
            speed *= 0.7
        speed = 0.995 * speed + (a - bias) / RATE
        height += speed / RATE
        if going_up:
            low = min(low, height)
            if height - low >= MIN_TRAVEL and speed < 0.05:
                reps.append(i)
                going_up, high = False, height
        else:
            high = max(high, height)
            if high - height >= MIN_TRAVEL:
                going_up, low = True, height
    return reps


def path(accel: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Speed and position over a window, with the slow drift removed."""
    def level(x):
        k = np.arange(len(x)) - (len(x) - 1) / 2
        return x - x.mean() - k * (k @ x) / (k @ k)
    speed = level(np.cumsum(accel - accel.mean()) / RATE)
    return speed, level(np.cumsum(speed) / RATE)


def spread(x: np.ndarray) -> float:
    return np.percentile(x, 95) - np.percentile(x, 5)


def together(x: np.ndarray, y: np.ndarray) -> float:
    x, y = x - x.mean(), y - y.mean()
    return float(x @ y / (np.sqrt((x @ x) * (y @ y)) + 1e-9))


def describe(ch: dict[str, np.ndarray], end: int) -> np.ndarray:
    """The numbers for the rep that finished at `end`, in the order of NAMES.

    The lifter may face either way, so left/right signs never matter on their own.
    """
    w = {k: v[max(0, end + 1 - WINDOW):end + 1] for k, v in ch.items()}
    speed, height = path(w["up"])
    _, drift = path(w["across"])
    turn = w["turn"]
    low, high = np.percentile(height, [5, 95])
    share = (height - low) / max(high - low, 1e-6)
    return np.array([
        high - low, np.percentile(speed, 98), -np.percentile(speed, 2),
        np.mean(share > 0.85), np.mean(share < 0.15),
        spread(drift), np.degrees(spread(turn)),
        abs(together(turn, height)), abs(together(drift, height)), together(turn, drift),
        np.log1p(np.percentile(w["shock"], 99)), w["up"].std(),
        np.degrees(spread(w["tilt"])), np.sqrt(np.mean(w["turn_speed"]**2)),
    ])


def reps_and_features(rec: Recording) -> tuple[list[int], np.ndarray]:
    ch = simplify(rec)
    reps = find_reps(ch["up"])
    return reps, np.array([describe(ch, i) for i in reps]).reshape(-1, len(NAMES))
