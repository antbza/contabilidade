import json
import unittest
from pathlib import Path

from contabil_agent import impressora

CASES = Path(__file__).resolve().parents[2] / "tests/unit/fixtures/recibo.json"


class Receipt(unittest.TestCase):
    def test_same_lines_as_the_app(self):
        for case in json.loads(CASES.read_text(encoding="utf-8")):
            self.assertEqual(impressora.receipt(case["tx"]), case["linhas"])


if __name__ == "__main__":
    unittest.main()
