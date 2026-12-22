#!/usr/bin/env python3
"""Choose optional instruction blocks under an additive budget. JSON stdin/stdout."""
import json
import sys
from fractions import Fraction


def require(condition, message):
    if not condition:
        raise ValueError(message)


def label(x):
    return isinstance(x, str) and bool(x.strip())


def select(data):
    require(isinstance(data, dict) and set(data) == {"budget", "unit", "weights", "blocks"},
            "expected budget, unit, weights, blocks")
    limit, weights, blocks = data["budget"], data["weights"], data["blocks"]
    require(type(limit) is int and limit >= 0 and label(data["unit"]), "invalid budget or unit")
    require(isinstance(weights, dict) and all(label(k) and type(w) is int and w > 0
            for k, w in weights.items()), "use positive integer case weights")
    require(isinstance(blocks, list), "blocks must be an array")
    cost, covers, pinned = {}, {}, set()
    for b in blocks:
        require(isinstance(b, dict) and {"id", "cost", "covers"} <= b.keys()
                <= {"id", "cost", "covers", "required"}, "invalid block fields")
        i, c, cases = b["id"], b["cost"], b["covers"]
        require(label(i) and i not in cost, "missing or duplicate block ID")
        require(type(c) is int and c > 0, f"{i}: cost must be a positive integer")
        require(isinstance(cases, list) and all(label(k) and k in weights for k in cases),
                f"{i}: unknown case or invalid covers")
        require(type(b.get("required", False)) is bool, f"{i}: required must be boolean")
        cost[i], covers[i] = c, set(cases)
        if b.get("required"):
            pinned.add(i)

    def expense(ids):
        return sum(cost[i] for i in ids)

    def covered(ids):
        return set().union(*(covers[i] for i in ids))

    def value(cases):
        return sum(weights[k] for k in cases)

    base, seen = expense(pinned), covered(pinned)
    room = limit - base
    result = dict(unit=data["unit"], budget=limit, required_cost=base)
    if room < 0:
        return dict(result, status="infeasible", shortfall=-room)
    options = [i for i in cost if i not in pinned and cost[i] <= room and covers[i] - seen]

    def rank(ids):
        return value(covered(ids) - seen), -expense(ids), -len(ids)

    if len(options) <= 16:
        method = "exact"
        def feasible(index, remaining, chosen):
            if index == len(options):
                yield chosen
                return
            i = options[index]
            if cost[i] <= remaining:
                yield from feasible(index + 1, remaining - cost[i], chosen + [i])
            yield from feasible(index + 1, remaining, chosen)

        best = max(feasible(0, room, []), key=rank)
    else:
        method = "greedy+singleton"
        chosen, used = [], seen.copy()
        while True:
            def priority(i):
                gain = value(covers[i] - used)
                return Fraction(gain, cost[i]), gain, -cost[i]
            pick = max((i for i in options if cost[i] <= room and covers[i] - used),
                       key=priority, default=None)
            if pick is None:
                break
            chosen.append(pick)
            used.update(covers[pick])
            room -= cost[pick]
        best = max(chosen, max(([i] for i in options), key=rank), key=rank)

    keep = pinned.union(best)
    reached = covered(keep)
    return dict(result, status="ok", method=method, selected=[i for i in cost if i in keep],
                omitted=[i for i in cost if i not in keep], cost=expense(keep),
                weight=value(reached), total_weight=value(weights),
                uncovered=[k for k in weights if k not in reached])


if __name__ == "__main__":
    try:
        answer = select(json.load(sys.stdin))
        print(json.dumps(answer, ensure_ascii=False))
        sys.exit(0 if answer["status"] == "ok" else 2)
    except ValueError as exc:
        sys.exit(f"Invalid input: {exc}")
