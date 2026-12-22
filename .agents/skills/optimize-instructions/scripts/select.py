#!/usr/bin/env python3
"""Choose optional instruction blocks under an additive budget. JSON stdin/stdout."""
import json
import sys
from collections import Counter
from math import comb


def require(condition, message):
    if not condition:
        raise ValueError(message)


def label(x):
    return isinstance(x, str) and bool(x.strip())


def small_search(costs, room):
    """Bound feasible subset count by the longest affordable sorted prefix."""
    n = len(costs)
    if n <= 16:
        return True
    if n >= 65536:
        return False
    count = 1  # Empty subset.
    for size, price in enumerate(sorted(costs), 1):
        if price > room:
            break
        room -= price
        count += comb(n, size)
        if count > 65536:
            return False
    return True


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

    # Only cases not already guaranteed by required blocks can add value.
    extra = {i: covers[i] - seen for i in options}
    universe = covered(options) - seen
    independent = sum(map(len, extra.values())) == len(universe)

    if independent and len(set(cost[i] for i in options)) <= 1:
        # All gains are additive and each slot has the same price.
        method = "exact"
        ordered = sorted(options, key=lambda i: -value(extra[i]))
        best = ordered[:room // cost[ordered[0]]] if ordered else []
    elif 12 <= len(options) <= 64 and len(universe) <= 12:
        # Keep the cheapest prefix for each union. All future gains depend
        # only on this union, and cheaper prefixes leave at least as much room.
        method = "exact"
        bits = {k: 1 << idx for idx, k in enumerate(sorted(universe))}
        states = {0: (0, ())}
        for i in options:
            mask = sum(bits[k] for k in extra[i])
            for old, (spent, ids) in list(states.items()):
                merged, total = old | mask, spent + cost[i]
                if old == merged or total > room:
                    continue
                prev = states.get(merged)
                if prev is None or (total, len(ids) + 1) < (prev[0], len(prev[1])):
                    states[merged] = total, ids + (i,)
        best = max((ids for _, ids in states.values()), key=rank)
    elif small_search([cost[i] for i in options], room):
        method = "exact"
        best, best_rank = [], (0, 0, 0)
        minimum = min(cost[i] for i in options)

        def search(start, used, spent, score, chosen):
            nonlocal best, best_rank
            current = score, -spent, -len(chosen)
            if current > best_rank:
                best, best_rank = chosen, current
            if spent + minimum > room:
                return
            for pos in range(start, len(options)):
                i = options[pos]
                if spent + cost[i] > room:
                    continue
                new = extra[i] - used
                if new:  # Zero gain can never recover its positive cost.
                    search(pos + 1, used | new, spent + cost[i],
                           score + value(new), chosen + [i])

        search(0, set(), 0, 0, [])
    else:
        method = "greedy+singleton"

        def greedy():
            remaining = room
            counts = Counter()
            chosen = []
            unused = options
            while True:
                while remaining:
                    pick, top = None, 0
                    available = []
                    for i in unused:
                        if cost[i] > remaining:
                            continue
                        gain = sum(weights[k] for k in extra[i] if not counts[k])
                        if not gain:
                            continue
                        available.append(i)
                        # Compare ratios exactly. Prefer larger gain on ties.
                        if pick is None or (gain * cost[pick], gain) > (top * cost[i], top):
                            pick, top = i, gain
                    if pick is None:
                        break
                    counts.update(extra[pick])
                    chosen.append(pick)
                    remaining -= cost[pick]
                    unused = available

                # Remove expensive redundant blocks first. Each refill adds
                # a new case and cannot erase earlier coverage.
                removed = set()
                for i in sorted(chosen, key=cost.get, reverse=True):
                    if all(counts[k] > 1 for k in extra[i]):
                        counts.subtract(extra[i])
                        remaining += cost[i]
                        removed.add(i)
                if not removed:
                    return chosen
                chosen = [i for i in chosen if i not in removed]
                unused = options

        best = max(greedy(), max(([i] for i in options), key=rank), key=rank)

    keep = pinned.union(best)
    reached = covered(keep)
    return dict(result, status="ok", method=method, selected=[i for i in cost if i in keep],
                omitted=[i for i in cost if i not in keep], cost=expense(keep),
                weight=value(reached), total_weight=value(weights),
                uncovered=[k for k in weights if k not in reached])


def unique_object(pairs):
    result = {}
    for key, item in pairs:
        require(key not in result, f"duplicate JSON key: {key!r}")
        result[key] = item
    return result


if __name__ == "__main__":
    try:
        answer = select(json.load(sys.stdin, object_pairs_hook=unique_object))
        print(json.dumps(answer))
        sys.exit(0 if answer["status"] == "ok" else 2)
    except (ValueError, RecursionError) as exc:
        sys.exit(f"Invalid input: {exc}")
