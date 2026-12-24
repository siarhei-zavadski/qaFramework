"""Reproduce the selector audit with Python 3. No network or third-party packages."""
import itertools
import json
import random
import runpy
import statistics
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SKILL = ROOT / ".agents/skills/optimize-instructions"
SCRIPT = SKILL / "scripts/select.py"
select = runpy.run_path(str(SCRIPT))["select"]


def cli_tests():
    example = (SKILL / "references/budget.md").read_text().split("```json")[1].split("```")[0]
    data = json.loads(example)

    def invoke(payload, code, error="Invalid input"):
        result = subprocess.run([sys.executable, str(SCRIPT)], input=payload,
                                text=True, capture_output=True, check=False)
        assert result.returncode == code, (result.stderr, result.stdout)
        if code == 1:
            assert error in result.stderr and not result.stdout, result.stderr
        else:
            return json.loads(result.stdout)

    out = invoke(example, 0)
    assert out["selected"] == ["core", "short", "names"] and out["cost"] == 96
    assert invoke(json.dumps(dict(data, budget=60)), 0)["selected"] == ["core"]
    assert invoke(json.dumps(dict(data, budget=59)), 2)["shortfall"] == 1
    # Keep duplicate keys in raw JSON, independent of the example's formatting.
    invoke('{"budget":1,"unit":"words","weights":{"basic":1},"blocks":['
           '{"id":"core","cost":1,"covers":["basic"],"required":true,"required":false}]}',
           1, "Invalid input: duplicate JSON key: 'required'")
    invoke('{"budget":0,"budget":1,"unit":"words","weights":{},"blocks":[]}',
           1, "Invalid input: duplicate JSON key: 'budget'")
    invoke(json.dumps(dict(data, budget=True)), 1)
    invoke(json.dumps(dict(data, weights={})), 1)


def rank(data, blocks):
    cases = {k for b in blocks for k in b["covers"]}
    return (sum(data["weights"][k] for k in cases),
            -sum(b["cost"] for b in blocks), -len(blocks))


def oracle(data):
    """Enumerate legal combinations independently, including mandatory blocks."""
    required = [b for b in data["blocks"] if b.get("required")]
    pool = [b for b in data["blocks"] if not b.get("required")]
    remaining = data["budget"] - sum(b["cost"] for b in required)
    if remaining < 0:
        return None
    limit = min(len(pool), remaining // min((b["cost"] for b in pool), default=1))
    candidates = (rank(data, required + list(group)) for n in range(limit + 1)
                  for group in itertools.combinations(pool, n))
    return max(r for r in candidates if -r[1] <= data["budget"])


def check(data, solver):
    out = solver(data)
    blocks = data["blocks"]
    core = [b for b in blocks if b.get("required")]
    base = sum(b["cost"] for b in core)
    if base > data["budget"]:
        assert out["status"] == "infeasible" and out["shortfall"] == base - data["budget"]
        return None
    chosen = [b for b in blocks if b["id"] in out["selected"]]
    result = rank(data, chosen)
    assert all(b in chosen for b in core) and out["cost"] <= data["budget"]
    assert result == (out["weight"], -out["cost"], -len(out["selected"]))
    return result


def make(rng, n, cases, cap, low, high, pin=False):
    weights = {str(i): rng.randint(1, 8) for i in range(cases)}
    blocks = [dict(id=str(i), cost=rng.randint(low, high),
                   covers=rng.sample(list(weights), rng.randint(1, 4)),
                   required=pin and rng.random() < 0.15) for i in range(n)]
    return dict(budget=cap, unit="words", weights=weights, blocks=blocks)


def boundary_tests():
    for items in ([(51, 52), (50, 50), (50, 50)] + [(100, 1)] * 14,
                  [(1, 3)] + [(50, 100)] * 16):
        data = dict(budget=100, unit="words", weights={}, blocks=[])
        for i, (cost, weight) in enumerate(items):
            data["weights"][str(i)] = weight
            data["blocks"].append(dict(id=str(i), cost=cost, covers=[str(i)]))
        assert check(data, select) == oracle(data)
    rng = random.Random(743)
    for _ in range(500):
        data = make(rng, rng.randrange(11), 9, rng.randrange(40), 1, 12, True)
        assert check(data, select) == oracle(data)
    for n in (16, 17, 100):
        data = dict(budget=4, unit="words", weights={str(i): i + 1 for i in range(n)},
                    blocks=[dict(id=str(i), cost=2, covers=[str(i)]) for i in range(n)])
        assert check(data, select) == oracle(data)
        assert select(data)["method"] == "exact"
    # Force the fallback and verify that it can remove a redundant first pick.
    blocks = [dict(id="a", cost=1, covers=["a"]), dict(id="ab", cost=3, covers=["a", "b"]),
              dict(id="c", cost=2, covers=["c"])]
    blocks += [dict(id=str(i), cost=6, covers=[str(i)]) for i in range(82)]
    data = dict(budget=6, unit="words", blocks=blocks,
                weights={k: 1 for b in blocks for k in b["covers"]})
    assert select(data)["method"] == "greedy+singleton"
    assert select(data)["selected"] == ["ab", "c"]


def benchmark(solver):
    rng = random.Random(920)
    for n, cases, cap, low in [(17, 12, 100, 26), (30, 12, 100, 26), (60, 12, 100, 26),
                               (24, 12, 100, 21), (24, 20, 100, 21), (65, 20, 100, 34),
                               (80, 20, 100, 26)]:
        ratios, times = [], []
        hits = ties = 0
        for _ in range(30):
            data = make(rng, n, cases, cap, low, 65)
            optimal = oracle(data)
            method = solver(data)["method"]
            start = time.perf_counter_ns()
            result = check(data, solver)
            times.append((time.perf_counter_ns() - start) / 1e6)
            if method == "exact":
                assert result == optimal, (data, result, optimal)
            ratios.append(result[0] / optimal[0])
            hits += result[0] == optimal[0]
            ties += result == optimal
        print(f"{n:2} blocks {cases:2} cases | weight hits {hits}/30 | full rank {ties}/30 | "
              f"mean {statistics.mean(ratios):.2%} | median {statistics.median(times):.3f} ms")


if __name__ == "__main__":
    if not __debug__:
        sys.exit("Run without -O to enable checks.")
    cli_tests()
    boundary_tests()
    print("CLI, boundary and 500 randomized checks passed.")
    benchmark(select)
