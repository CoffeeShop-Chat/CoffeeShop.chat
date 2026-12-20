"""Run with python3 -I scripts/loadtest/test_analyze.py."""
import csv
import gzip
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class HoldChecks(unittest.TestCase):
    def analyze(self, slow=False, missing=False, errors=False, check=True):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "test.csv.gz"
            with gzip.open(path, "wt") as output:
                writer = csv.writer(output)
                writer.writerow(["timestamp", "metric_name", "metric_value", "name"])
                writer.writerow([0, "vus", 0, ""])
                for start, count in [(30, 500), (80, 1000)]:
                    for i in range(20):
                        t = start + i
                        if not (missing and count == 1000 and i < 2):
                            writer.writerow([t, "vus", count, ""])
                        ms = 1000 if slow and count == 1000 else 30
                        writer.writerow([t, "http_req_duration", ms, "feed"])
                        writer.writerow([t, "http_req_failed", int(errors and i == 0), "feed"])
            cmd = [sys.executable, "-I", str(Path(__file__).with_name("analyze.py")),
                   str(path), "500,1000", "20"]
            if check:
                cmd.append("--check")
            return subprocess.run(cmd, text=True, capture_output=True)

    def test_good_holds(self):
        self.assertEqual(self.analyze().returncode, 0)

    def test_only_last_stage_slow(self):
        result = self.analyze(slow=True)
        self.assertEqual(result.returncode, 1)
        self.assertIn("1000 users: hold HTTP p95", result.stderr)
        self.assertNotIn("500 users:", result.stderr)
        self.assertIn("**all HTTP**", result.stdout)

    def test_missing_virtual_users(self):
        self.assertIn("18/20 seconds", self.analyze(missing=True).stderr)

    def test_failures(self):
        self.assertIn("failures reached 5.00%", self.analyze(errors=True).stderr)

    def test_report_only(self):
        self.assertEqual(self.analyze(slow=True, check=False).returncode, 0)


if __name__ == "__main__":
    unittest.main()
