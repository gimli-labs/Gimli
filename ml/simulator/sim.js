// A simulated lifter, bar and sensor. Used by the page (index.html) and by generate.js.
//
// It works out where the bar really is, then what a board clamped to it would report,
// in the prototype's exact format (see firmware/prototype-bno08x/README.md).
//
// The numbers in LIFTS are reasonable guesses, not measurements. Replace them as
// real recordings come in.
(function (root) {
  "use strict";

  const HZ = 156;               // what the prototype board measured over Bluetooth
  const DEG = Math.PI / 180;

  // Ranges are [low, high]; every lifter and set lands somewhere inside them.
  //   travel  how far the bar moves, as a share of the lifter's height
  //   down/up seconds to lower and to raise the bar
  //   top/bottom  seconds held at each end
  //   turn    degrees the bar turns about its own length between top and bottom
  //   sweep   metres the bar drifts forward by the bottom of the rep
  //   bow     metres it curves out in the middle of the rep
  //   thud    how hard the plates land, m/s2 (0 = they never touch the floor)
  //   setup   metres walked back from the rack before the first rep
  //   pickup  metres the bar is lifted before the first rep
  const LIFTS = {
    bench_press:       { name: "Bench press",       startsAt: "top",    travel: [.15, .24], down: [1.0, 2.0], up: [.7, 1.4],  top: [.3, 1.0], bottom: [.05, .6], turn: [0, 8],   sweep: [.04, .14],  bow: [-.02, .02], thud: [0, 0],   setup: [.05, .15], pickup: [.02, .06] },
    back_squat:        { name: "Back squat",        startsAt: "top",    travel: [.28, .42], down: [1.1, 2.2], up: [.8, 1.7],  top: [.4, 1.4], bottom: [0, .3],   turn: [20, 45], sweep: [-.03, .05], bow: [-.03, .03], thud: [0, 0],   setup: [.3, .8],   pickup: [.03, .08] },
    deadlift:          { name: "Deadlift",          startsAt: "bottom", travel: [.26, .36], down: [.6, 1.6],  up: [.8, 1.8],  top: [.2, .8],  bottom: [.2, 1.5], turn: [0, 8],   sweep: [0, .05],    bow: [-.02, .03], thud: [8, 45],  setup: [0, 0],     pickup: [0, 0] },
    overhead_press:    { name: "Overhead press",    startsAt: "bottom", travel: [.26, .36], down: [.8, 1.6],  up: [.8, 1.6],  top: [.2, .9],  bottom: [.2, 1.0], turn: [0, 15],  sweep: [-.04, .04], bow: [.02, .08],  thud: [0, 0],   setup: [.3, .8],   pickup: [.03, .08] },
    barbell_row:       { name: "Barbell row",       startsAt: "bottom", travel: [.17, .28], down: [.5, 1.2],  up: [.4, .9],   top: [0, .4],   bottom: [.1, .7],  turn: [0, 18],  sweep: [.03, .14],  bow: [-.02, .03], thud: [0, 12],  setup: [0, .2],    pickup: [.15, .35] },
    romanian_deadlift: { name: "Romanian deadlift", startsAt: "top",    travel: [.22, .34], down: [1.2, 2.6], up: [.8, 1.6],  top: [.2, 1.0], bottom: [0, .3],   turn: [0, 8],   sweep: [0, .06],    bow: [-.02, .03], thud: [0, 0],   setup: [.2, .6],   pickup: [.03, .08] },
    hip_thrust:        { name: "Hip thrust",        startsAt: "bottom", travel: [.13, .24], down: [.6, 1.4],  up: [.5, 1.1],  top: [.3, 1.4], bottom: [.1, .6],  turn: [8, 40],  sweep: [-.08, .02], bow: [0, .04],    thud: [0, 8],   setup: [0, 0],     pickup: [0, .04] },
    front_squat:       { name: "Front squat",       startsAt: "top",    travel: [.28, .42], down: [1.1, 2.2], up: [.8, 1.7],  top: [.4, 1.4], bottom: [0, .3],   turn: [5, 25],  sweep: [-.03, .05], bow: [-.03, .03], thud: [0, 0],   setup: [.3, .8],   pickup: [.03, .08] },
  };

  // Repeatable random numbers: the same seed always gives the same lifter and set.
  function random(seed) {
    let a = seed >>> 0;
    const next = () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    next.between = (lo, hi) => lo + (hi - lo) * next();
    next.normal = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
    return next;
  }

  // A person: the same habits across every set they do.
  function makeLifter(seed) {
    const r = random(seed * 7919 + 1);
    const habits = {};
    for (const lift in LIFTS) {
      habits[lift] = {};
      for (const key in LIFTS[lift]) {
        if (Array.isArray(LIFTS[lift][key])) habits[lift][key] = r();
      }
    }
    return { seed, height: r.between(1.52, 1.95), pace: r.between(.8, 1.3), shake: r.between(.4, 1.6), habits };
  }

  const ease = (u) => u * u * u * (10 - 15 * u + 6 * u * u);   // smooth start and stop

  function makeSet(liftId, lifter, seed, options = {}) {
    const lift = LIFTS[liftId];
    const r = random(seed * 104729 + 17);
    const reps = options.reps ?? Math.round(r.between(5, 10));
    // Mostly the lifter's habit, with some change from set to set.
    const pick = (key) => {
      const [lo, hi] = lift[key];
      const u = Math.min(1, Math.max(0, lifter.habits[liftId][key] + .1 * r.normal()));
      return lo + (hi - lo) * u;
    };
    const set = {};
    for (const key in lifter.habits[liftId]) set[key] = pick(key);
    const travel = set.travel * lifter.height;

    // The set as a list of moves. h is the share of the way up (0 bottom, 1 top),
    // walk is the distance from the rack, lift is the height gained by unracking.
    const moves = [], thuds = [], repEnds = [];
    let clock = 0, now = { h: lift.startsAt === "top" ? 1 : 0, walk: 0, lift: 0 };
    const move = (seconds, to = {}, extra = {}) => {
      const next = { ...now, ...to };
      moves.push({ from: clock, seconds, a: now, b: next, skew: 1, steps: 0, ...extra });
      clock += seconds;
      now = next;
    };
    const wobble = (x) => x * lifter.pace * (1 + .08 * r.normal());

    move(r.between(1.5, 2.5));
    if (set.pickup > .01) move(.8 + set.pickup * 2, { lift: set.pickup });
    if (set.setup > .1) move(1.2 + set.setup * 1.5, { walk: set.setup }, { steps: 3 });
    move(r.between(.8, 1.6));
    const workStart = clock;
    for (let i = 0; i < reps; i++) {
      const tired = 1 + .5 * Math.pow(i / Math.max(reps - 1, 1), 2);      // last reps grind
      const raise = () => move(wobble(set.up) * tired, { h: 1 }, { skew: r.between(.85, 1.2) });
      const lower = () => {
        move(wobble(set.down), { h: 0 }, { skew: r.between(.9, 1.15) });
        if (set.thud > 1) thuds.push({ t: clock - .05, size: set.thud * r.between(.6, 1.3), hz: r.between(22, 45) });
      };
      if (lift.startsAt === "top") {
        lower(); move(wobble(set.bottom)); raise(); repEnds.push(clock); move(wobble(set.top));
      } else {
        raise(); repEnds.push(clock); move(wobble(set.top)); lower(); move(wobble(set.bottom));
      }
    }
    const workEnd = clock;
    move(r.between(.4, 1));
    if (set.setup > .1) move(1 + set.setup * 1.5, { walk: 0 }, { steps: 3 });
    if (set.pickup > .01) {
      move(.7 + set.pickup, { lift: 0 });
      thuds.push({ t: clock - .03, size: r.between(5, 25), hz: r.between(25, 45) });
    }
    move(1.5);

    // Slow sway and faster tremble, both smooth.
    const hum = (size, lo, hi) => {
      const parts = [0, 1, 2].map(() => [r.between(lo, hi) * 2 * Math.PI, r.between(0, 6.28), size * r.between(.3, 1)]);
      return (t) => parts.reduce((sum, [w, p, s]) => sum + s * Math.sin(w * t + p), 0);
    };
    const s = lifter.shake;
    const sway = { x: hum(.003 * s, .3, 1.2), y: hum(.003 * s, .3, 1.2), z: hum(.0015 * s, .3, 1.2) };
    const tremble = { x: hum(.00008 * s, 5, 9), z: hum(.00008 * s, 5, 9) };
    const turnSway = hum(.6 * DEG * s, .3, 1.5), tiltSway = hum(.35 * DEG * s, .3, 1.5);
    const unevenPush = r.normal() * 1.2 * DEG;                            // one arm lags mid-rep
    const loaded = (t) => ease(Math.min(1, Math.max(0, (t - moves[0].seconds) / .6)))
                        * ease(Math.min(1, Math.max(0, (clock - 1.5 - t) / .6)));

    let cursor = 0;
    function bar(t) {
      while (cursor < moves.length - 1 && t >= moves[cursor].from + moves[cursor].seconds) cursor++;
      while (cursor > 0 && t < moves[cursor].from) cursor--;
      const m = moves[cursor];
      const u = Math.min(1, Math.max(0, (t - m.from) / Math.max(m.seconds, 1e-6)));
      const e = ease(Math.pow(u, m.skew)), mix = (k) => m.a[k] + (m.b[k] - m.a[k]) * e;
      const h = mix("h"), L = loaded(t), middle = 4 * h * (1 - h);
      const bob = m.steps ? .012 * Math.pow(Math.sin(Math.PI * m.steps * u), 2) * ease(Math.min(1, 6 * u)) * ease(Math.min(1, 6 * (1 - u))) : 0;
      return {
        h, walk: mix("walk"),
        forward: set.sweep * (1 - h) + set.bow * middle - mix("walk") + L * (sway.x(t) + tremble.x(t)),
        up: travel * h + mix("lift") + bob + L * (sway.z(t) + tremble.z(t)),
        along: L * sway.y(t),
        turn: set.turn * DEG * (1 - h) + L * turnSway(t),
        tilt: unevenPush * middle + L * tiltSway(t),
      };
    }

    // How the board happens to sit. The lifter can face either way, so "forward"
    // may be plus or minus for the sensor, and the bar can be rolled to any angle.
    const facing = r() < .5 ? 1 : -1;
    const heading = r.between(-Math.PI, Math.PI), rolled = r.between(-Math.PI, Math.PI);
    const sleeve = options.mount === "sleeve";                            // spins free of the shaft
    const spin = hum(12 * DEG, .03, .25);
    const attitude = (b, t) => ({
      roll: rolled + facing * (sleeve ? spin(t) + .1 * b.turn : b.turn), pitch: b.tilt, yaw: heading,
    });

    const n = Math.floor(clock * HZ), dt = 1 / HZ, e = 1e-3;
    const readings = new Array(n), truth = new Array(n);
    const offset = [.03 * r.normal(), .03 * r.normal(), .03 * r.normal()];
    for (let i = 0; i < n; i++) {
      const t = i * dt;
      const before = bar(Math.max(0, t - e)), at = bar(t), after = bar(t + e);
      const accel = (k) => (after[k] - 2 * at[k] + before[k]) / (e * e);
      let up = accel("up"), forward = accel("forward");
      for (const hit of thuds) {
        const age = t - hit.t;
        if (age > 0 && age < .4) {
          // Shakes the bar but leaves it where it was: speed starts and ends at zero.
          const w = 2 * Math.PI * hit.hz;
          const ring = hit.size * Math.exp(-age / .05) * (Math.cos(w * age) - Math.sin(w * age) / (w * .05));
          up += ring; forward += .3 * ring;
        }
      }
      const q = quaternion(attitude(at, t));
      const f = facing * forward, a = accel("along");
      const world = [a * Math.cos(heading) - f * Math.sin(heading), a * Math.sin(heading) + f * Math.cos(heading), up];
      const acc = rotate(conjugate(q), world);
      // Turn rate from the change in attitude over a tiny step.
      const d = multiply(conjugate(quaternion(attitude(before, t - e))), quaternion(attitude(after, t + e)));
      const sign = d[3] < 0 ? -1 : 1;
      const row = new Float32Array(10);
      row.set(q, 0);
      for (let k = 0; k < 3; k++) {
        row[4 + k] = acc[k] + offset[k] + .12 * r.normal();
        row[7 + k] = sign * d[k] / e + .01 * r.normal();
      }
      readings[i] = row;
      truth[i] = at;
    }
    return { liftId, lifter, reps, readings, truth, repEnds, workStart, workEnd, hz: HZ, travel, seconds: clock };
  }

  // Quaternions are [i, j, k, real], the order the board sends.
  function multiply(a, b) {
    return [
      a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
      a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
      a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
      a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ];
  }
  const conjugate = (q) => [-q[0], -q[1], -q[2], q[3]];
  function rotate(q, v) {
    const r = multiply(multiply(q, [v[0], v[1], v[2], 0]), conjugate(q));
    return [r[0], r[1], r[2]];
  }
  // The board's X axis runs along the bar: roll is the bar turning, pitch is one end higher.
  function quaternion({ roll, pitch, yaw }) {
    const x = [Math.sin(roll / 2), 0, 0, Math.cos(roll / 2)];
    const y = [0, Math.sin(pitch / 2), 0, Math.cos(pitch / 2)];
    const z = [0, 0, Math.sin(yaw / 2), Math.cos(yaw / 2)];
    return multiply(z, multiply(y, x));
  }

  // The 40 bytes the board sends over Bluetooth: ten little-endian float32.
  function toPacket(reading) {
    const view = new DataView(new ArrayBuffer(40));
    for (let i = 0; i < 10; i++) view.setFloat32(i * 4, reading[i], true);
    return view.buffer;
  }

  root.GimliSim = { LIFTS, HZ, makeLifter, makeSet, toPacket };
  if (typeof module !== "undefined") module.exports = root.GimliSim;
})(typeof self !== "undefined" ? self : globalThis);
