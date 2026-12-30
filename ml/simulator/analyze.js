// Runs recordings through the browser's pipeline and prints what it found, for check_match.py.
const fs = require("fs");
const { Tracker } = require("./pipeline.js");
for (const file of process.argv.slice(2)) {
  const reps = [];
  const tracker = new Tracker({ onRep: (rep) => reps.push(rep) });
  for (const line of fs.readFileSync(file, "utf8").trim().split("\n").slice(2)) {
    const [t, ...reading] = line.split(",").map(Number);
    tracker.add(t, reading);
  }
  tracker.finish();
  console.log(JSON.stringify({ reps: reps.map((r) => r.at), features: reps.map((r) => r.features) }));
}
