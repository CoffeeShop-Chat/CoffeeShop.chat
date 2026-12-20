"""Read two fixed research releases for scripts/benchmarkModeration.ts.

No downloads, persistent extracted files or third-party Python dependencies.
See docs/06_analytics/04_independent_moderation_review.md for attribution.
"""

import csv
import hashlib
import io
import json
from pathlib import Path
import re
import sys
import unicodedata
from xml.etree import ElementTree
from zipfile import ZipFile

LIMIT = 40
BENGALI = ("8vr3w68c7x-v2.zip", "BanglaCAT_Mendeley 2.zip",
           "6abb1ab2aba091f7078233ea3d5d993b05e359173f80dc619343c8dd9a7132ac")
BANGLISH = ("23dp3t88vk-v1.zip", "Banglish.xlsx",
            "fafc1f1d3dc3f50b01a3004bc68e57ef21c652af8233710eae6245e1fb1da67e")


def verified_file(root, release):
    filename, target, checksum = release
    path = root / filename
    if path.stat().st_size > 10_000_000:
        raise ValueError("Oversized archive")
    with ZipFile(path) as archive:
        item, = [f for f in archive.infolist() if Path(f.filename).name == target]
        if item.file_size > 5_000_000:
            raise ValueError("Oversized file")
        data = archive.read(item)
    if hashlib.sha256(data).hexdigest() != checksum:
        raise ValueError("Wrong release")
    return ZipFile(io.BytesIO(data))


def bengali(root):
    # Only the human-annotated Bengali test split, never training examples.
    labels = {("Non-toxic", "None"): "clear", ("Toxic", "Insult"): "harassment",
              ("Toxic", "Harassment"): "harassment", ("Toxic", "Threat"): "threat"}
    with verified_file(root, BENGALI) as archive:
        path = "BanglaCAT_Mendeley 2/test/bangla_toxicity_test_set_HIERARCHICAL_FINAL.csv"
        with io.TextIOWrapper(archive.open(path), encoding="utf-8-sig", newline="") as stream:
            for row in csv.DictReader(stream):
                label = labels.get((row["level_1_class"], row["toxicity_type"]))
                if label:
                    yield label, row["context"].strip(), row["reply"].strip()


def banglish(root):
    with verified_file(root, BANGLISH) as archive:
        # Read cached values only. This pinned workbook has one shared string
        # and ten binary flags per row. Never execute formulas or follow links.
        strings = ["".join(t.itertext()) for t in ElementTree.fromstring(archive.read("xl/sharedStrings.xml"))]
        sheet = ElementTree.fromstring(archive.read("xl/worksheets/sheet1.xml")).find("{*}sheetData")
        columns = [strings[int(c.findtext("{*}v"))] for c in sheet[0]]
        labels = {"Non-Toxic": "clear", "Insult-based": "harassment", "Threat-based": "threat"}
        for row in sheet[1:]:
            if len(row) != 11 or row[0].get("t") != "s":
                raise ValueError("Unexpected workbook row")
            active = [columns[i] for i, c in enumerate(row[1:], 1) if c.findtext("{*}v") == "1.0"]
            if len(active) == 1 and active[0] in labels:
                yield labels[active[0]], None, strings[int(row[0].findtext("{*}v"))].strip()


def eligible(text):
    # A conservative filter for obvious contact details. It cannot remove
    # every identifier. Raw text remains confined to the local evaluation.
    return (0 < len(text.encode("utf-16-le")) <= 1200 and
            not re.search(r"@|https?://|www\.|(?:\d[\s.-]*){7}", text, re.IGNORECASE))


def sample(rows):
    # Rank before deduplication and selection. No model or rule output enters
    # the ranking. Keep the complete preceding turn for every Bengali reply.
    def rank(row):
        return hashlib.sha256("\0".join(part or "" for part in row).encode()).digest()

    available, selected, seen = {}, [], set()
    for label, context, reply in sorted(rows, key=rank):
        if not eligible(reply) or (context is not None and not eligible(context)):
            continue
        key = " ".join(unicodedata.normalize("NFKC", reply).casefold().split())
        if key in seen:
            continue
        seen.add(key)
        available[label] = available.get(label, 0) + 1
        if available[label] <= LIMIT:
            selected.append([label, context, reply])
    return {"eligible": available, "selected": selected}


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] != "--pipe" or sys.stdout.isatty():
        sys.exit("Use npm run moderation:benchmark with the local archive directory.")
    try:
        directory = Path(sys.argv[2])
        json.dump({"Bengali": sample(bengali(directory)), "Banglish": sample(banglish(directory))},
                  sys.stdout, ensure_ascii=True)
    except Exception:
        sys.exit("Check the two source archive names and versions. No evaluation was run.")
