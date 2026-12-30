"""Train and test the lift classifier.

    python ml/train.py                      # simulated sets
    python ml/train.py ml/data/raw          # real recordings from record.py

Every score is on lifters the model has never seen. Add --save to write the
model the simulator page uses.
"""
import argparse
import json
from collections import defaultdict
from pathlib import Path

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import GroupKFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from features import NAMES, load, reps_and_features

ML = Path(__file__).resolve().parent
SURE = 0.6    # below this the app should ask instead of guessing


def read_folder(folder: Path):
    """One entry per set: lift, lifter, reps really done (if labelled), features per rep found."""
    sets = []
    for file in sorted(folder.glob("*.csv")):
        rec = load(file)
        _, x = reps_and_features(rec)
        done = rec.labels.get("reps")
        sets.append((rec.labels["exercise"], rec.labels["lifter"], int(done) if done else None, x))
    return sets


def new_model():
    return make_pipeline(StandardScaler(), LogisticRegression(max_iter=5000))


def stack(sets):
    return np.vstack([s[3] for s in sets]), np.concatenate([[s[0]] * len(s[3]) for s in sets])


def name_set(model, x) -> tuple[str, float]:
    """Every rep votes. Returns the winning lift and how sure the model is."""
    votes = model.predict_proba(x).mean(axis=0)
    return model.classes_[votes.argmax()], votes.max()


def test(sets, folds=5):
    lifters = np.array([s[1] for s in sets])
    answers = []
    for train, held_out in GroupKFold(min(folds, len(set(lifters)))).split(sets, groups=lifters):
        model = new_model().fit(*stack([sets[i] for i in train]))
        for i in held_out:
            if len(sets[i][3]):
                answers.append((sets[i][0], *name_set(model, sets[i][3])))
            else:
                answers.append((sets[i][0], "no reps found", 0.0))
    return answers


def report(sets, answers):
    right = np.mean([a == b for a, b, _ in answers])
    print(f"\n{len(sets)} sets, {len({s[1] for s in sets})} lifters")
    print(f"Lift named correctly, on lifters it never saw: {right:.0%}")
    sure = [a == b for a, b, p in answers if p >= SURE]
    if sure:
        print(f"When it was sure ({len(sure) / len(answers):.0%} of sets) it was right {np.mean(sure):.0%} of the time")
    mixed = defaultdict(int)
    for truth, guess, _ in answers:
        if truth != guess:
            mixed[truth, guess] += 1
    for (truth, guess), n in sorted(mixed.items(), key=lambda kv: -kv[1]):
        print(f"  {n:3}  {truth} called {guess}")
    counted = [(s[0], len(s[3]) - s[2]) for s in sets if s[2] is not None]
    if counted:
        print(f"Rep count exactly right: {np.mean([d == 0 for _, d in counted]):.0%}"
              f", within one: {np.mean([abs(d) <= 1 for _, d in counted]):.0%}")
        for lift in sorted({c[0] for c in counted}):
            off = [d for name, d in counted if name == lift and d]
            if off:
                print(f"  {lift}: {len(off)} sets off, by {sorted(off)}")


def save(model, right, sets, real):
    scale, fit = model[0], model[-1]
    data = {
        "features": NAMES, "lifts": list(fit.classes_), "mean": scale.mean_.tolist(), "scale": scale.scale_.tolist(),
        "weights": fit.coef_.tolist(), "bias": fit.intercept_.tolist(), "sure": SURE,
        "testedOn": {"sets": len(sets), "lifters": len({s[1] for s in sets}), "right": round(float(right), 3), "real": real},
    }
    out = ML / "simulator" / "model.js"
    out.write_text("// Written by ml/train.py --save\nself.GimliModel = " + json.dumps(data) + ";\n")
    print(f"Saved {out.relative_to(ML.parent)}")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("folder", nargs="?", type=Path, default=ML / "data" / "simulated")
    parser.add_argument("--save", action="store_true", help="update the simulator page's model")
    args = parser.parse_args()
    sets = read_folder(args.folder)
    if len({s[1] for s in sets}) < 2:
        parser.error(f"need recordings from at least two lifters in {args.folder}")
    answers = test(sets)
    report(sets, answers)
    if args.save:
        save(new_model().fit(*stack(sets)), np.mean([a == b for a, b, _ in answers]), sets,
             real=args.folder.resolve() == ML / "data" / "raw")


if __name__ == "__main__":
    main()
