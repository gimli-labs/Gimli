// Writes simulated sets as CSV files, in the same format record.py writes real ones.
//   node ml/simulator/generate.js [lifters] [sleeve]
const fs = require("fs");
const path = require("path");
const { LIFTS, HZ, makeLifter, makeSet } = require("./sim.js");

const lifters = Number(process.argv[2] ?? 30);
const mount = process.argv[3] === "sleeve" ? "sleeve" : "shaft";
const folder = path.join(__dirname, "..", "data", mount === "sleeve" ? "simulated-sleeve" : "simulated");
fs.rmSync(folder, { recursive: true, force: true });
fs.mkdirSync(folder, { recursive: true });

let sets = 0;
for (let person = 1; person <= lifters; person++) {
  const lifter = makeLifter(person);
  Object.keys(LIFTS).forEach((lift, i) => {
    const set = makeSet(lift, lifter, person * 100 + i, { mount });
    const name = `sim${String(person).padStart(3, "0")}`;
    const lines = [`# exercise=${lift} lifter=${name} weight= reps=${set.reps} source=simulated`,
      "t,qi,qj,qk,qr,ax,ay,az,gx,gy,gz"];
    set.readings.forEach((row, k) => lines.push((k / HZ).toFixed(4) + "," + Array.from(row, (v) => v.toFixed(5)).join(",")));
    fs.writeFileSync(path.join(folder, `${name}_${lift}.csv`), lines.join("\n") + "\n");
    sets++;
  });
}
console.log(`${sets} sets from ${lifters} simulated lifters in ${path.relative(process.cwd(), folder)}`);
