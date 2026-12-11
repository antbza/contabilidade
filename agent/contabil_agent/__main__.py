"""Linha de comando: configurar | verificar | escutar | url <endereco> | simular <inicio> <fim>."""

from __future__ import annotations

import argparse
import getpass
import json
import logging
import logging.handlers
import os
import sys
import time
import webbrowser
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

from contabil_agent import clients, core, escuta, impressora, windows

HOME = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "ContabilSync"


def _setup_logging() -> None:
    HOME.mkdir(parents=True, exist_ok=True)
    handler = logging.handlers.RotatingFileHandler(
        HOME / "agente.log", maxBytes=1_000_000, backupCount=2, encoding="utf-8"
    )
    logging.basicConfig(level=logging.INFO, handlers=[handler],
                        format="%(asctime)s %(levelname)s %(message)s")


def _read_json(name: str) -> dict:
    try:
        return json.loads((HOME / name).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}


def _write_json(name: str, data: dict) -> None:
    temporary = HOME / (name + ".tmp")
    temporary.write_text(json.dumps(data), encoding="utf-8")
    os.replace(temporary, HOME / name)


def _secrets() -> dict:
    return json.loads(windows.unprotect((HOME / "segredos.bin").read_bytes()))


def configure(firebase_config: Path, oauth_client: Path) -> None:
    HOME.mkdir(parents=True, exist_ok=True)
    source = json.loads(firebase_config.read_text(encoding="utf-8"))
    config = {k: source[k] for k in ("projectId", "firestoreDatabaseId", "apiKey")}
    _write_json("config.json", config)
    bank_key = getpass.getpass("Chave de cliente do servico Bradesco (nao aparece): ").strip()
    if not bank_key.startswith("cli_"):
        raise SystemExit("Esperada uma chave de cliente (cli_...). Nada foi gravado.")
    oauth = json.loads(oauth_client.read_text(encoding="utf-8"))["installed"]
    print("Entre no navegador com a conta de administrador...")
    uid, refresh, email = clients.google_sign_in(
        config["apiKey"], oauth["client_id"], oauth["client_secret"], webbrowser.open
    )
    secrets_blob = json.dumps({"uid": uid, "refresh": refresh, "bank": bank_key}).encode()
    (HOME / "segredos.bin").write_bytes(windows.protect(secrets_blob))
    windows.register(Path(__file__).resolve().parents[1] / "main.py")
    print(f"Configurado. O computador sincroniza como {email}.")


def _cycle() -> None:
    config, secret, state = _read_json("config.json"), _secrets(), _read_json("estado.json")
    token = clients.refresh_id_token(config["apiKey"], secret["refresh"])
    cloud = clients.Cloud(config["projectId"], config["firestoreDatabaseId"], token, secret["uid"])
    bank = clients.Bank(secret["bank"], windows.Service())
    printer = config.get("impressora")
    if printer:
        # A fila de impressao nao depende do banco, e uma falha nela nao barra a sincronizacao.
        try:
            impressora.process_queue(
                cloud, lambda data: impressora.send(printer, data), datetime.now(timezone.utc))
        except Exception:
            logging.getLogger("contabil_agent").exception("falha na fila de impressao")
    try:
        auto = frozenset(str(e).strip().lower() for e in config.get("autoaprovar", []))
        core.run_cycle(cloud, bank, windows.Toast(), state, datetime.now(timezone.utc), auto)
    finally:
        _write_json("estado.json", state)


def check(wait: bool = False) -> None:
    for _ in range(30 if wait else 1):
        handle = windows.single_instance()
        if handle:
            _cycle()
            return
        time.sleep(1)


def clicked(url: str) -> None:
    for _ in range(30):
        if windows.single_instance():
            state = _read_json("estado.json")
            if core.record_decision(state, url):
                _write_json("estado.json", state)
                _cycle()
            else:
                logging.getLogger("contabil_agent").warning("clique ignorado: codigo invalido")
            return
        time.sleep(1)


def simulate(start: str, end: str) -> None:
    """Consulta o banco e mostra o que seria enviado, sem enviar nada."""
    bank = clients.Bank(_secrets()["bank"], windows.Service())
    with bank.session() as session:
        items = core.fetch_statement(session, start, end)
    documents = core.build_transactions(items, start, end, "simulacao", datetime.now(timezone.utc))
    print(f"{len(items)} item(ns) no extrato; {len(documents)} seriam enviados.")
    repeated = Counter(d["hashUnico"].split("-")[0] for d in documents.values())
    for d in sorted(documents.values(), key=lambda d: d["data"]):
        mark = "  <- repetido, confira no banco" if repeated[d["hashUnico"].split("-")[0]] > 1 else ""
        print(f"{d['data']} {d['tipo']:8} {d['valor']:>12.2f} {d['descricao'][:50]}{mark}")


def main() -> None:
    parser = argparse.ArgumentParser(prog="contabil_agent")
    commands = parser.add_subparsers(dest="command", required=True)
    setup = commands.add_parser("configurar")
    setup.add_argument("firebase_config", type=Path)
    setup.add_argument("oauth_client", type=Path)
    commands.add_parser("verificar").add_argument("--esperar", action="store_true")
    commands.add_parser("escutar")
    commands.add_parser("url").add_argument("url")
    sim = commands.add_parser("simular")
    sim.add_argument("inicio")
    sim.add_argument("fim")
    args = parser.parse_args()
    _setup_logging()
    try:
        if args.command == "configurar":
            configure(args.firebase_config, args.oauth_client)
        elif args.command == "verificar":
            check(args.esperar)
        elif args.command == "escutar":
            escuta.serve(_read_json("config.json")["escuta"],
                         Path(__file__).resolve().parents[1] / "main.py")
        elif args.command == "url":
            clicked(args.url)
        else:
            simulate(args.inicio, args.fim)
    except Exception:
        logging.getLogger("contabil_agent").exception("falha em %s", args.command)
        if sys.stderr:
            raise
        sys.exit(1)


if __name__ == "__main__":
    main()
