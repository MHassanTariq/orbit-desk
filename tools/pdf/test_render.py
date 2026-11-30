"""PDF tests. Fake data only. Run: python3 -m unittest discover -s tools/pdf -p 'test_*.py'"""
import copy
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = os.path.dirname(os.path.abspath(__file__))
RENDER = os.path.join(HERE, "render.py")


def run(doc, env=None):
    with tempfile.TemporaryDirectory() as d:
        src, out = os.path.join(d, "in.json"), os.path.join(d, "out.pdf")
        with open(src, "w") as f:
            json.dump(doc, f)
        p = subprocess.run([sys.executable, RENDER, src, out], capture_output=True, text=True, env={**os.environ, **(env or {})})
        return p.returncode, json.loads(p.stdout)


def load(name):
    with open(os.path.join(HERE, "fixtures", name)) as f:
        return json.load(f)


class RenderTest(unittest.TestCase):
    def test_cv(self):
        code, r = run(load("cv.json"))
        self.assertEqual(code, 0, r)
        self.assertEqual(r["check"]["pages"], 1)
        self.assertTrue(r["check"]["text_ok"])
        self.assertEqual([c["fact_ids"] for c in r["claims"]], [["fact-1"], ["fact-2"]])

    def test_letter(self):
        code, r = run(load("letter.json"))
        self.assertEqual(code, 0, r)
        self.assertEqual(r["check"]["pages"], 1)
        self.assertTrue(r["check"]["employer_found"])

    def test_overlong_letter_fails(self):
        doc = load("letter.json")
        doc["paragraphs"] = doc["paragraphs"] * 40
        code, r = run(doc)
        self.assertEqual(code, 2)
        self.assertGreater(r["check"]["pages"], 1)

    def test_overlong_cv_fails(self):
        doc = load("cv.json")
        doc["sections"] = doc["sections"] * 30
        code, r = run(doc)
        self.assertEqual(code, 2)
        self.assertGreater(r["check"]["pages"], 2)

    def test_letter_without_employer_fails(self):
        doc = load("letter.json")
        doc["employer"] = "Otherco"
        code, r = run(doc)
        self.assertEqual(code, 2)
        self.assertFalse(r["check"]["employer_found"])

    def test_missing_font_fails(self):
        code, r = run(load("cv.json"), env={"ORBIT_FONT_DIR": "/nonexistent"})
        self.assertEqual(code, 1)
        self.assertIn("font missing", r["error"])
        self.assertFalse(r["check"]["exists"])

    def test_same_input_same_bytes(self):
        with tempfile.TemporaryDirectory() as d:
            src = os.path.join(d, "in.json")
            with open(src, "w") as f:
                json.dump(load("cv.json"), f)
            outs = []
            for i in range(2):
                out = os.path.join(d, f"{i}.pdf")
                subprocess.run([sys.executable, RENDER, src, out], check=True, capture_output=True)
                outs.append(Path(out).read_bytes())
            self.assertEqual(outs[0], outs[1])

    def test_page_count_matches_server_check(self):
        """agent-api counts /Type /Page objects; make sure our PDFs agree."""
        import re
        with tempfile.TemporaryDirectory() as d:
            doc = load("cv.json")
            doc["sections"] = doc["sections"] * 8
            src, out = os.path.join(d, "in.json"), os.path.join(d, "o.pdf")
            Path(src).write_text(json.dumps(doc))
            p = subprocess.run([sys.executable, RENDER, src, out], capture_output=True, text=True)
            pages = json.loads(p.stdout)["check"]["pages"]
            raw = Path(out).read_bytes().decode("latin1")
            self.assertEqual(len(re.findall(r"/Type\s*/Page(?![s\w])", raw)), pages)


if __name__ == "__main__":
    unittest.main()
