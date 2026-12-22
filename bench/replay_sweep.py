"""Replay the three aggregate budgets using frozen measurements and review labels.

Run python3 bench/replay_sweep.py [--tokenizer /path/to/js-tiktoken].
Use --inputs to emit JSONL for select.py. The optional tokenizer remeasures
the installed files. Scores use recorded assessments, not live model calls.
The earlier per-file experiment remains at commit 28c7b91.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / ".agents/skills/optimize-instructions/scripts/select.py"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def select(request):
    result = subprocess.run(
        [sys.executable, str(SCRIPT)], input=json.dumps(request),
        text=True, capture_output=True, check=True
    )
    return json.loads(result.stdout)


def verify_files(files, tokenizer, probes):
    texts = []
    for path, row in files.items():
        text = (ROOT / path).read_text(encoding="utf-8")
        digest = hashlib.sha256(text.encode()).hexdigest()
        require(digest == row["sha256"], f"Changed instructions in {path}")
        texts.append([path, text, row["tokens"]])
    for probe, (path, *terms) in probes.items():
        content = (ROOT / path).read_text(encoding="utf-8")
        require(all(term in content for term in terms), probe)
    if tokenizer:
        code = """
const enc = require(process.argv[1]).getEncoding("o200k_base");
for (const [path, text, expected] of JSON.parse(require("fs").readFileSync(0, "utf8"))) {
  if (enc.encode(text).length !== expected) throw Error(path);
}
"""
        subprocess.run(["node", "-e", code, str(tokenizer.resolve())],
                       input=json.dumps(texts), text=True, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inputs", action="store_true")
    parser.add_argument("--tokenizer", type=Path)
    args = parser.parse_args()
    data = json.loads(Path(__file__).with_name("budget-sweep.json").read_text())
    weights = data["weights"]
    candidates = data["candidates"]
    require(set(candidates) == {"70", "80", "90"}, "Expected three budgets")
    blocks = []
    for label, row in candidates.items():
        cost = sum(row["tokens"])
        require(len(row["tokens"]) == len(data["files"]), label)
        require(cost <= data["baseline"] * int(label) // 100, label)
        require(set(row["lost"]) <= weights.keys(), label)
        blocks.append(dict(id=label, cost=cost,
                           covers=[key for key in weights if key not in row["lost"]]))

    # Complete drafts are incompatible. No budget can fit two.
    require(2 * min(b["cost"] for b in blocks) > data["baseline"] * 90 // 100,
            "Budgets allow mixing drafts")
    winners = []
    for label in sorted(candidates):
        limit = data["baseline"] * int(label) // 100
        request = dict(budget=limit, unit="o200k_base tokens", weights=weights, blocks=blocks)
        result = select(request)
        require(result["method"] == "exact" and len(result["selected"]) == 1, label)
        chosen = result["selected"][0]
        row = candidates[chosen]
        baseline = data["baselineMetrics"]
        if (not result["uncovered"] and row["quality"] >= baseline["quality"]
                and row["decisions"] >= baseline["decisions"]):
            winners.append(chosen)
        if args.inputs:
            print(json.dumps(request))
        else:
            print(f"{label}% cap {limit}, selected {chosen}, cost {result['cost']}, "
                  f"weight {result['weight']}/{result['total_weight']}, "
                  f"missing {result['uncovered']}")
    require(winners and winners[0] == data["applied"], "No matching winner")
    installed = list(data["files"].values())
    require([row["tokens"] for row in installed] == candidates[winners[0]]["tokens"],
            "Installed counts differ")
    verify_files(data["files"], args.tokenizer, data["probes"])


if __name__ == "__main__":
    main()
