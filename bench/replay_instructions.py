"""Replay the historical per-file experiment at 28c7b91.

For the current aggregate experiment, run python3 bench/replay_sweep.py.
Replay frozen o200k_base costs and check the selected files. Run from a full clone.

Use python3 bench/replay_instructions.py --inputs to print the exact selector
requests. The fixture records line ranges against a commit, with inclusive ends.
The cost of each alternative includes its trailing newline. The fixed cost sums
untouched spans. The assembled text was also tokenized separately. To check the
counts, install js-tiktoken@1.0.21 outside the repo and pass its directory with
--tokenizer. No package is required for the default replay.
"""
import argparse
import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / ".agents/skills/optimize-instructions/scripts/select.py"
FIXTURE = Path(__file__).with_name("instruction-budgets.json")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def replay(row, base, inputs, counts):
    path = row["path"]
    source = subprocess.check_output(
        ["git", "show", base + ":" + path], cwd=ROOT
    ).decode()
    lines = source.splitlines(keepends=True)
    counts.append((source, row["before"]))
    weights = {}
    blocks = [dict(id="core", cost=row["coreCost"], required=True, covers=[])]
    # One unit of behavior outweighs every possible wording bonus combined.
    scale = 1 + sum(item["weight"] for item in row["options"])
    cursor = 0
    pieces = []
    for option in row["options"]:
        start, end = option["start"] - 1, option["end"]
        require(cursor <= start < end <= len(lines), path)
        gap = "".join(lines[cursor:start])
        source_text = "".join(lines[start:end])
        short = option["compact"].rstrip() + ("\n" if source_text.endswith("\n") else "")
        cursor = end
        case = f"L{start + 1}"
        original, compact = case + "-original", case + "-compact"
        weights[case] = scale * option["weight"]
        weights[original] = option["weight"]
        blocks.append(dict(id=original, cost=option["oldCost"], covers=[case, original]))
        blocks.append(dict(id=compact, cost=option["newCost"], covers=[case]))
        counts.extend([(gap, option["gapCost"]), (source_text, option["oldCost"]),
                       (short, option["newCost"])])
        pieces.append((gap, original, source_text, compact, short))
    tail = "".join(lines[cursor:])
    counts.append((tail, row["coreCost"] - sum(i["gapCost"] for i in row["options"])))
    request = dict(budget=row["budget"], unit="o200k_base tokens", weights=weights, blocks=blocks)
    if inputs:
        print(json.dumps(request))
    answer = json.loads(subprocess.check_output(
        ["python3", str(SCRIPT)], input=json.dumps(request).encode(), cwd=SCRIPT.parents[1]))
    selected = answer["selected"]
    require(selected == row["selected"] and answer["method"] == "exact", path)
    result = []
    for gap, original, text, compact, short in pieces:
        require((original in selected) != (compact in selected), path)
        result.extend((gap, text if original in selected else short))
    assembled = "".join(result) + tail
    historical = subprocess.check_output(
        ["git", "show", "905eb62c1c29c9b23c52ded8abadc8e26505b274:" + path], cwd=ROOT
    ).decode()
    require(assembled == historical, path)
    require(row["after"] <= row["target"] and answer["cost"] <= row["budget"], path)
    counts.append((assembled, row["after"]))
    if not inputs:
        print(path, row["before"], "->", row["after"], "cap", row["target"],
              "score", answer["weight"], "/", answer["total_weight"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inputs", action="store_true")
    parser.add_argument("--tokenizer", type=Path)
    args = parser.parse_args()
    fixture = json.loads(FIXTURE.read_text())
    counts = []
    for row in fixture["files"]:
        replay(row, fixture["baseTree"], args.inputs, counts)
    if args.tokenizer:
        code = """
const enc = require(process.argv[1]).getEncoding("o200k_base");
const pairs = JSON.parse(require("fs").readFileSync(0, "utf8"));
for (const [text, expected] of pairs)
  if (enc.encode(text).length !== expected) throw Error("Token count mismatch");
"""
        subprocess.run(["node", "-e", code, str(args.tokenizer.resolve())],
                       input=json.dumps(counts).encode(), check=True)


if __name__ == "__main__":
    main()
