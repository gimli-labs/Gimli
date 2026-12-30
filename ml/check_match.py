"""Check that the browser's pipeline gives the same answers as features.py.

    python ml/check_match.py
"""
import json
import subprocess
from pathlib import Path

import numpy as np

from features import load, reps_and_features

ML = Path(__file__).resolve().parent
files = sorted((ML / "data" / "simulated").glob("*.csv"))[::7]
out = subprocess.run(["node", ML / "simulator" / "analyze.js", *files], capture_output=True, text=True, check=True).stdout
for file, line in zip(files, out.splitlines(), strict=True):
    reps, x = reps_and_features(load(file))
    js = json.loads(line)
    assert js["reps"] == reps, f"{file.name}: reps differ, {js['reps']} and {reps}"
    assert not reps or np.allclose(js["features"], x, atol=1e-4, rtol=1e-4), f"{file.name}: features differ"
print(f"Browser and Python agree on {len(files)} sets")
