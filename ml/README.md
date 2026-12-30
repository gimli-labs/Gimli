# ML

Names the lift and counts the reps from the bar sensor's readings.

## See it work

Open `simulator/index.html` in any browser. It works offline. Pick a lift and a simulated lifter does a set while the
page shows what the sensor sends, how reps are counted and which lift the model thinks it is.
"Open a recording" plays back a real CSV from `record.py` the same way.

## Where things stand

Everything so far is simulated. `simulator/sim.js` guesses how each lift moves the bar, so these scores show that the
steps work together. They don't show how well it will do on real lifts.

| On 240 simulated sets, lifters the model never saw | Sensor on the shaft | Sensor on the sleeve |
|---|---|---|
| Lift named correctly | 85% | 70% |
| Rep count exactly right | 91% | 90% |

The rep counter's settings were chosen on half of these same lifters. Known weak spots are slow bench reps, which it can
miss, and picking the bar up before a row, which it can count as a rep. Front squat gets mixed up most often.

## Use real recordings

1. Fix the board to the shaft, just inside the collar, with its X axis (printed on the sensor) along the bar.
   Use the same spot every time.
2. Record each set with `firmware/prototype-bno08x/record.py`. Files land in `data/raw/`.
3. Once there are at least two lifters, and ideally ten:

```bash
python ml/train.py ml/data/raw --save
```

That tests the model on lifters it hasn't seen, then puts the new model in the simulator page.

## Files

| File | What it does |
|------|--------------|
| `features.py` | Reads a recording, finds the reps and describes each one in 14 numbers |
| `train.py` | Trains and tests the model |
| `check_match.py` | Checks that the browser and Python versions agree |
| `simulator/sim.js` | The simulated lifter, bar and sensor |
| `simulator/pipeline.js` | `features.py` for the browser |
| `simulator/generate.js` | Writes simulated sets as CSVs |
| `simulator/analyze.js` | Runs a recording through the browser version, for `check_match.py` |
| `simulator/model.js` | The trained model, written by `train.py --save` |

Recordings and simulated sets stay out of git. To rebuild everything from scratch (needs Node and Python):

```bash
pip install -r ml/requirements.txt
```
```bash
node ml/simulator/generate.js 30 && python ml/train.py --save && python ml/check_match.py
```
