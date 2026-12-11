import json
import unittest
from pathlib import Path

from contabil_agent import impressora

CASES = Path(__file__).resolve().parents[2] / "tests/unit/fixtures/recibo.json"


class Receipt(unittest.TestCase):
    def test_same_lines_as_the_app(self):
        for case in json.loads(CASES.read_text(encoding="utf-8")):
            self.assertEqual(impressora.receipt(case["tx"]), case["linhas"])

    def test_automatic_receipt_uses_registration_time_when_bank_has_none(self):
        from datetime import datetime

        tx = {"tipo": "receita", "valor": 10.0, "descricao": "FULANO", "data": "2026-12-11",
              "formaPagamento": "pix"}
        now = datetime(2026, 12, 11, 14, 35).astimezone()
        lines = impressora.receipt(tx, now)
        self.assertEqual(lines[6]["t"], "11/12/2026 \u00e0s 14:35")
        # Horario proprio do lancamento tem prioridade; sem `now`, so a data.
        own = impressora.receipt({**tx, "detalhes": {"horario": "09:05"}}, now)
        self.assertEqual(own[6]["t"], "11/12/2026 \u00e0s 09:05")
        self.assertEqual(impressora.receipt(tx)[6]["t"], "11/12/2026")


if __name__ == "__main__":
    unittest.main()
