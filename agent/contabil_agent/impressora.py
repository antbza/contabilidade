"""Fila de impressao: converte as linhas pedidas em ESC/POS e envia para a bobina de 80 mm.

Destino em config.json:
    {"impressora": {"tipo": "usb", "dispositivo": "VID_0483&PID_5743"}}
    {"impressora": {"tipo": "rede", "host": "192.168.0.50", "porta": 9100}}
"""

from __future__ import annotations

import json
import logging
import socket
import threading
from datetime import datetime, timedelta

log = logging.getLogger("contabil_agent")

# GS ! (largura x altura) e colunas que cabem: padrao dupla, "a" mais alta, "x" gigante.
SIZES = {None: (0x11, 24), "a": (0x12, 24), "x": (0x22, 16)}
MAX_LINES = 1500
EXPIRES = timedelta(hours=24)
USB_PRINT_GUID = "{28d78fad-5a12-11d1-ae5b-0000f803a8c2}"
ESC, GS = b"\x1b", b"\x1d"


class PrinterError(Exception):
    """Mensagem que pode ser mostrada para quem pediu a impressao."""


def render(content: str) -> bytes:
    """So o texto vem da nuvem: caracteres de controle sao descartados."""
    try:
        lines = json.loads(content)
        assert isinstance(lines, list) and 0 < len(lines) <= MAX_LINES
        job = bytearray(ESC + b"@" + ESC + b"t\x02")  # inicia, pagina de codigo 850
        job += ESC + b"E\x01"  # tudo em negrito
        for line in lines:
            size, columns = SIZES.get(line.get("s"), SIZES[None])
            text = "".join(c for c in str(line["t"]) if c.isprintable())[:columns]
            inverse = bool(line.get("i"))
            if inverse:  # a tarja vai de ponta a ponta
                text = text.center(columns)
            align = 1 if line.get("c") else 2 if line.get("d") else 0
            job += ESC + b"a" + bytes([align]) + GS + b"!" + bytes([size])
            job += GS + b"B" + bytes([inverse])
            job += text.encode("cp850", "replace") + b"\n" + GS + b"B\x00"
    except (ValueError, KeyError, TypeError, AttributeError, AssertionError) as exc:
        raise PrinterError("Conteúdo de impressão inválido.") from exc
    job += ESC + b"@" + b"\n\n\n\n" + GS + b"VB\x00"  # avanca e corta
    return bytes(job)


def _usb_paths(device: str) -> list[str]:
    import winreg

    base = rf"SYSTEM\CurrentControlSet\Control\DeviceClasses\{USB_PRINT_GUID}"
    paths = []
    with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, base) as key:
        for index in range(winreg.QueryInfoKey(key)[0]):
            name = winreg.EnumKey(key, index)
            if device.upper() in name.upper():
                paths.append("\\\\?\\" + name.removeprefix("##?#"))
    return paths


def _send_usb(device: str, data: bytes) -> None:
    # O registro guarda aparelhos ja desconectados: vale o primeiro que abrir.
    for path in _usb_paths(device):
        try:
            handle = open(path, "wb", buffering=0)  # noqa: SIM115
        except OSError:
            continue
        with handle:
            sent = 0
            while sent < len(data):
                sent += handle.write(data[sent:])
        return
    raise PrinterError("Impressora USB não encontrada. Confira o cabo e se está ligada.")


def _send_network(host: str, port: int, data: bytes) -> None:
    try:
        with socket.create_connection((host, port), timeout=10) as connection:
            connection.sendall(data)
    except OSError as exc:
        raise PrinterError("Impressora da rede não respondeu.") from exc


def send(printer: dict, data: bytes, timeout: float = 30) -> None:
    """Envia com limite de tempo: impressora travada nao pode segurar o agente."""
    failure: list[BaseException] = []

    def work() -> None:
        try:
            if printer.get("tipo") == "rede":
                _send_network(str(printer["host"]), int(printer.get("porta", 9100)), data)
            else:
                _send_usb(str(printer.get("dispositivo", "VID_")), data)
        except BaseException as exc:  # devolvido para a thread principal
            failure.append(exc)

    thread = threading.Thread(target=work, daemon=True)
    thread.start()
    thread.join(timeout)
    if thread.is_alive():
        raise PrinterError("A impressora não aceitou os dados. Confira o papel e a tampa.")
    if failure:
        raise failure[0]


def process_queue(cloud, deliver, now: datetime) -> None:
    """Imprime os pendentes, do mais antigo para o mais novo.

    O trabalho vira "imprimindo" antes do envio: uma queda no meio nunca imprime duas vezes.
    """
    for job_id, job in sorted(cloud.pending_prints(), key=lambda item: item[1]["criadoEm"]):
        if now - job["criadoEm"] > EXPIRES:
            cloud.set_print_state(job_id, "erro", "Pedido expirado. Envie novamente.")
            continue
        cloud.set_print_state(job_id, "imprimindo")
        try:
            deliver(render(job["conteudo"]))
        except PrinterError as exc:
            cloud.set_print_state(job_id, "erro", str(exc))
        except Exception:
            log.exception("falha ao imprimir")
            cloud.set_print_state(job_id, "erro", "Falha ao imprimir. Veja o log do computador.")
        else:
            cloud.set_print_state(job_id, "impresso", clear=True)
