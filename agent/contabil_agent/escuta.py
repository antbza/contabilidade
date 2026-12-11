"""Escuta o aviso do TV box. O aviso nao leva dados: so antecipa uma verificacao."""

from __future__ import annotations

import http.server
import logging
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path

log = logging.getLogger("contabil_agent")


class Runner:
    """Junta os avisos: nunca duas execucoes ao mesmo tempo, nem em rajada."""

    def __init__(self, run: Callable[[], None], min_interval: float = 5.0) -> None:
        self._run = run
        self._interval = min_interval
        self._pending = threading.Event()

    def poke(self) -> None:
        self._pending.set()

    def loop_once(self, timeout: float | None = None) -> bool:
        if not self._pending.wait(timeout):
            return False
        # Limpa antes de rodar: aviso que chega durante a execucao gera mais uma.
        self._pending.clear()
        started = time.monotonic()
        try:
            self._run()
        except Exception:
            log.exception("falha ao verificar apos aviso")
        time.sleep(max(0.0, self._interval - (time.monotonic() - started)))
        return True


def make_server(host: str, port: int, allowed: str,
                poke: Callable[[], None]) -> http.server.ThreadingHTTPServer:
    class Handler(http.server.BaseHTTPRequestHandler):
        timeout = 5  # cliente lento nao prende a conexao

        def do_POST(self):  # noqa: N802
            if self.client_address[0] != allowed:
                status = 403
            elif self.path != "/verificar":
                status = 404
            else:
                poke()
                status = 204
            # O corpo nunca e lido.
            self.close_connection = True
            self.send_response(status)
            self.send_header("Content-Length", "0")
            self.end_headers()

        def log_message(self, format, *args):
            pass

    server = http.server.ThreadingHTTPServer((host, port), Handler)
    server.daemon_threads = True
    return server


def _check(entry_point: Path) -> None:
    # Processo separado: o mutex de instancia unica so e solto quando o processo termina.
    subprocess.run([sys.executable, str(entry_point), "verificar", "--esperar"],
                   timeout=600, check=False, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


def serve(config: dict, entry_point: Path) -> None:
    runner = Runner(lambda: _check(entry_point))
    # No logon a rede pode ainda nao ter o endereco: insiste ate conseguir abrir.
    while True:
        try:
            server = make_server(config["host"], int(config["porta"]), config["box"], runner.poke)
            break
        except OSError:
            log.exception("nao foi possivel abrir a escuta; nova tentativa em 30 s")
            time.sleep(30)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    log.info("escutando o aviso em %s:%s", config["host"], config["porta"])
    while True:
        runner.loop_once()
