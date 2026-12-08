"""DPAPI, notificacao nativa, protocolo dos botoes, servico e instancia unica."""

from __future__ import annotations

import base64
import ctypes
import os
import subprocess
import sys
import winreg
from ctypes import wintypes
from pathlib import Path
from xml.sax.saxutils import escape, quoteattr

APP_ID = "Contabil.Sincronizacao"
PROTOCOL = "contabil-sync"
SERVICE = "IntegracaoBradesco"
_NO_WINDOW = 0x08000000


class _Blob(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("data", ctypes.POINTER(ctypes.c_char))]


def _dpapi(function, data: bytes) -> bytes:
    buffer = ctypes.create_string_buffer(data, len(data))
    source = _Blob(len(data), ctypes.cast(buffer, ctypes.POINTER(ctypes.c_char)))
    result = _Blob()
    # 0x1 = CRYPTPROTECT_UI_FORBIDDEN; escopo do usuario atual.
    if not function(ctypes.byref(source), None, None, None, None, 0x1, ctypes.byref(result)):
        raise ctypes.WinError()
    try:
        return ctypes.string_at(result.data, result.size)
    finally:
        ctypes.windll.kernel32.LocalFree(result.data)


def protect(data: bytes) -> bytes:
    return _dpapi(ctypes.windll.crypt32.CryptProtectData, data)


def unprotect(data: bytes) -> bytes:
    return _dpapi(ctypes.windll.crypt32.CryptUnprotectData, data)


def register(entry_point: Path) -> None:
    """Registra, so para o usuario atual, o nome do aviso e o protocolo dos botoes."""
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER,
                          rf"Software\Classes\AppUserModelId\{APP_ID}") as key:
        winreg.SetValueEx(key, "DisplayName", 0, winreg.REG_SZ, "Contabilidade")
    base = rf"Software\Classes\{PROTOCOL}"
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, base) as key:
        winreg.SetValueEx(key, None, 0, winreg.REG_SZ, "URL:Contabilidade")
        winreg.SetValueEx(key, "URL Protocol", 0, winreg.REG_SZ, "")
    pythonw = Path(sys.executable).with_name("pythonw.exe")
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, base + r"\shell\open\command") as key:
        winreg.SetValueEx(key, None, 0, winreg.REG_SZ,
                          f'"{pythonw}" "{entry_point}" url "%1"')


def toast_xml(title: str, body: str, nonce: str) -> str:
    actions = "".join(
        f"<action content={quoteattr(label)} activationType=\"protocol\" "
        f"arguments={quoteattr(f'{PROTOCOL}:{verb}?c={nonce}')}/>"
        for label, verb in (("Autorizar", "autorizar"), ("Recusar", "recusar"))
    )
    return (
        '<toast scenario="reminder"><visual><binding template="ToastGeneric">'
        f"<text>{escape(title)}</text><text>{escape(body)}</text>"
        f"</binding></visual><actions>{actions}</actions></toast>"
    )


_SCRIPT = r"""
$ErrorActionPreference = 'Stop'
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom, ContentType = WindowsRuntime] | Out-Null
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadLine())))
$toast = New-Object Windows.UI.Notifications.ToastNotification $xml
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('__APP__').Show($toast)
"""


class Toast:
    def notify(self, title: str, body: str, nonce: str) -> None:
        script = _SCRIPT.replace("__APP__", APP_ID)
        powershell = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
        # O XML (com o codigo de uso unico) vai pela entrada padrao, nao pela linha de comando.
        subprocess.run(
            [str(powershell), "-NoProfile", "-NonInteractive", "-EncodedCommand",
             base64.b64encode(script.encode("utf-16-le")).decode()],
            input=base64.b64encode(toast_xml(title, body, nonce).encode()).decode() + "\n",
            text=True, check=True, capture_output=True, timeout=60, creationflags=_NO_WINDOW,
        )


class Service:
    def _sc(self, *args: str) -> str:
        sc = Path(os.environ["SystemRoot"]) / "System32/sc.exe"
        return subprocess.run(
            [str(sc), *args], capture_output=True, text=True, timeout=60,
            creationflags=_NO_WINDOW, check=True,
        ).stdout

    def is_running(self) -> bool:
        # O codigo do estado (4 = RUNNING) nao depende do idioma do Windows.
        return " 4 " in self._sc("query", SERVICE)

    def start(self) -> None:
        self._sc("start", SERVICE)

    def stop(self) -> None:
        self._sc("stop", SERVICE)


def single_instance():
    """Devolve o identificador do mutex, ou None se ja ha uma execucao."""
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    handle = kernel32.CreateMutexW(None, False, "Local\\ContabilSync")
    if ctypes.get_last_error() == 183:  # ERROR_ALREADY_EXISTS
        kernel32.CloseHandle(handle)
        return None
    return handle
