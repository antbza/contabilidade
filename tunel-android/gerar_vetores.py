"""Gera os bytes de referencia a partir do render do agente. Rode da raiz do repositorio."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "agent"))
from contabil_agent import impressora  # noqa: E402

DESTINO = ROOT / "tunel-android/app/src/test/resources/vetores.json"
CASOS = [
    [{"t": "RECIBO"}],
    [{"t": "Ação, coração e pão: R$ 1.234,56", "s": "a", "c": True}],
    [{"t": "tarja", "i": True}, {"t": "ímpar", "i": True, "s": "x"}, {"t": "direita", "d": True}],
    [{"t": "com\x1bcontrole\x00 e\ttab nbsp​zero"}, {"t": "fora: € → 😀 ç"}],
    [{"t": "x" * 40, "s": "x"}, {"t": "", "s": "desconhecido"}, {"t": "a" * 23 + "😀bc"}],
]


def vetores():
    saida = []
    for caso in CASOS:
        conteudo = json.dumps(caso, ensure_ascii=False)
        saida.append({"conteudo": conteudo, "hex": impressora.render(conteudo).hex()})
    return saida


if __name__ == "__main__":
    DESTINO.write_text(json.dumps(vetores(), ensure_ascii=True, indent=1), encoding="utf-8")
    print("alta:", bytes(range(128, 256)).decode("cp850").encode("unicode_escape").decode())
