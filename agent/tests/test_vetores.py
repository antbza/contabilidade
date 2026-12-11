"""O app do TV box repete o render do agente: se ele mudar, os vetores precisam ser refeitos."""

import json
import runpy
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


class Vectors(unittest.TestCase):
    def test_box_vectors_match_the_agent_render(self):
        gerador = runpy.run_path(str(ROOT / "tunel-android" / "gerar_vetores.py"))
        stored = json.loads(gerador["DESTINO"].read_text(encoding="utf-8"))
        self.assertEqual(stored, gerador["vetores"](),
                         "rode python tunel-android/gerar_vetores.py e os testes do app")


if __name__ == "__main__":
    unittest.main()
