#!/usr/bin/env python3
"""Per-stage, per-endpoint latency from a k6 CSV run of web-client.js.

Usage: python3 -I scripts/loadtest/analyze.py <run.csv.gz> [stages] [hold_seconds] [--check]
Stages default to 100,500,1000,2000 with 30 s ramps and 120 s holds (the
script's defaults); only the hold windows are counted.
"""
import argparse
import csv
import gzip
import sys
from collections import defaultdict


def pct(values, p):
    if not values:
        return float("nan")
    values = sorted(values)
    k = min(len(values) - 1, int(round(p / 100 * (len(values) - 1))))
    return values[k]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path")
    parser.add_argument("stages", nargs="?", default="100,500,1000,2000")
    parser.add_argument("hold", nargs="?", type=int, default=120)
    parser.add_argument("--check", action="store_true",
                        help="Fail if any hold misses the HTTP goals or lacks the requested virtual users")
    args = parser.parse_args()
    stages = [int(s) for s in args.stages.split(",")]
    hold = args.hold
    if hold <= 0 or min(stages) <= 0 or len(set(stages)) != len(stages):
        parser.error("use a positive hold and distinct positive stage targets")
    windows = []
    t = 0
    for vus in stages:
        windows.append((vus, t + 30, t + 30 + hold))
        t += 30 + hold

    dur = defaultdict(list)       # (vus, name) -> [ms]
    total = defaultdict(int)      # (vus, name) -> requests
    failed = defaultdict(int)     # (vus, name) -> failed requests
    ws_conn = defaultdict(list)   # vus -> [ms]
    start = None
    at_target = defaultdict(set)
    with gzip.open(args.path, "rt") as f:
        for row in csv.DictReader(f):
            ts = int(row["timestamp"])
            if start is None:
                start = ts
            rel = ts - start
            vus = next((v for v, a, b in windows if a <= rel < b), None)
            if vus is None:
                continue
            m = row["metric_name"]
            name = row.get("name") or ""
            if m == "vus" and float(row["metric_value"]) == vus:
                at_target[vus].add(rel)
            elif m == "http_req_duration":
                dur[(vus, name)].append(float(row["metric_value"]))
            elif m == "http_req_failed":
                total[(vus, name)] += 1
                failed[(vus, name)] += float(row["metric_value"]) > 0
            elif m == "ws_connect_ms":
                ws_conn[vus].append(float(row["metric_value"]))

    names = sorted({n for _, n in dur if n})
    print("| users | endpoint | requests | p50 ms | p95 ms | p99 ms | failed |")
    print("|---|---|---|---|---|---|---|")
    issues = []
    for vus in stages:
        all_d = []
        all_t = all_f = 0
        for name in names:
            d = dur.get((vus, name), [])
            all_d += d
            all_t += total.get((vus, name), 0)
            all_f += failed.get((vus, name), 0)
            if not d:
                continue
            tot = total.get((vus, name), 0)
            fr = failed.get((vus, name), 0) / tot * 100 if tot else 0
            print(f"| {vus} | {name} | {tot} | {pct(d,50):.0f} | {pct(d,95):.0f} | {pct(d,99):.0f} | {fr:.1f}% |")
        fr = all_f / all_t * 100 if all_t else 0
        print(f"| {vus} | **all HTTP** | {all_t} | {pct(all_d,50):.0f} | {pct(all_d,95):.0f} | {pct(all_d,99):.0f} | {fr:.1f}% |")
        if args.check:
            # k6 emits one VU sample per second. Allow boundary rounding and
            # minor sampling jitter, but reject missing or truncated holds.
            if len(at_target[vus]) < hold * 0.95:
                issues.append(f"{vus} users: only {len(at_target[vus])}/{hold} seconds sampled at target")
            if not all_t or all_t != len(all_d):
                issues.append(f"{vus} users: missing or incomplete HTTP measurements")
            if pct(all_d, 95) >= 1000:
                issues.append(f"{vus} users: hold HTTP p95 reached {pct(all_d, 95):.1f} ms (limit <1000 ms)")
            if fr >= 1:
                issues.append(f"{vus} users: hold HTTP failures reached {fr:.2f}% (limit <1%)")
        w = ws_conn.get(vus, [])
        if w:
            print(f"| {vus} | ws connect | {len(w)} | {pct(w,50):.0f} | {pct(w,95):.0f} | {pct(w,99):.0f} | |")
    if issues:
        for issue in issues:
            print(issue, file=sys.stderr)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
