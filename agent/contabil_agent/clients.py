"""Acesso ao Firestore (REST) e ao servico Bradesco local, so com a biblioteca padrao."""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone

TIMEOUT = 30
BANK_URL = "http://127.0.0.1:9090"
FIRESTORE_URL = "https://firestore.googleapis.com/v1"


class HttpError(RuntimeError):
    def __init__(self, status: int, url: str) -> None:
        # Sem corpo nem query string: nada de token, chave ou dado bancario no log.
        super().__init__(f"HTTP {status} em {url.split('?')[0]}")
        self.status = status


def http_json(url, *, body=None, headers=None, form=False):
    data = None
    headers = dict(headers or {})
    if body is not None:
        data = (urllib.parse.urlencode(body) if form else json.dumps(body)).encode()
        headers["Content-Type"] = (
            "application/x-www-form-urlencoded" if form else "application/json"
        )
    request = urllib.request.Request(url, data=data, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT) as response:  # noqa: S310
            return json.load(response)
    except urllib.error.HTTPError as exc:
        raise HttpError(exc.code, url) from None


def sign_up_anonymous(api_key: str) -> tuple[str, str]:
    """Cria a identidade do computador. Devolve (uid, refresh_token)."""
    result = http_json(
        f"https://identitytoolkit.googleapis.com/v1/accounts:signUp?key={api_key}",
        body={"returnSecureToken": True},
    )
    return result["localId"], result["refreshToken"]


def refresh_id_token(api_key: str, refresh_token: str) -> str:
    return http_json(
        f"https://securetoken.googleapis.com/v1/token?key={api_key}",
        body={"grant_type": "refresh_token", "refresh_token": refresh_token},
        form=True,
    )["id_token"]


def to_value(value):
    if value is None:
        return {"nullValue": None}
    if isinstance(value, bool):
        return {"booleanValue": value}
    if isinstance(value, int):
        return {"integerValue": str(value)}
    if isinstance(value, float):
        return {"doubleValue": value}
    if isinstance(value, datetime):
        return {"timestampValue": value.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")}
    return {"stringValue": str(value)}


def from_value(value: dict):
    kind, raw = next(iter(value.items()))
    if kind == "integerValue":
        return int(raw)
    if kind == "timestampValue":
        return datetime.fromisoformat(raw.replace("Z", "+00:00"))
    if kind == "nullValue":
        return None
    return raw


class Cloud:
    def __init__(self, project: str, database: str, token: str, uid: str,
                 base_url: str = FIRESTORE_URL) -> None:
        self.uid = uid
        self._headers = {"Authorization": f"Bearer {token}"}
        self._db = f"projects/{project}/databases/{database}"
        self._root = f"{self._db}/documents/empresa/principal"
        self._base = base_url

    def _get(self, path: str):
        try:
            document = http_json(f"{self._base}/{self._root}/{path}", headers=self._headers)
        except HttpError as exc:
            if exc.status == 404:
                return None
            raise
        return {k: from_value(v) for k, v in document.get("fields", {}).items()}

    def _write(self, path, fields, *, server_times=(), exists=None, partial=False):
        write = {
            "update": {
                "name": f"{self._root}/{path}",
                "fields": {k: to_value(v) for k, v in fields.items()},
            }
        }
        if partial:
            write["updateMask"] = {"fieldPaths": list(fields)}
        if server_times:
            write["updateTransforms"] = [
                {"fieldPath": name, "setToServerValue": "REQUEST_TIME"} for name in server_times
            ]
        if exists is not None:
            write["currentDocument"] = {"exists": exists}
        http_json(f"{self._base}/{self._db}/documents:commit",
                  body={"writes": [write]}, headers=self._headers)

    def get_request(self):
        return self._get("sincronizacao/pedido")

    def get_schedule(self):
        return self._get("sincronizacao/agenda")

    def get_agent_status(self):
        return self._get("sincronizacao/agente")

    def heartbeat(self, last_periodic: str) -> None:
        self._write("sincronizacao/agente", {"ultimaPeriodica": last_periodic},
                    server_times=["vistoEm"])

    def set_request_state(self, estado: str, mensagem: str = "", quantidade: int = 0) -> None:
        self._write("sincronizacao/pedido",
                    {"estado": estado, "mensagem": mensagem[:300], "quantidade": quantidade},
                    partial=True, exists=True)

    def create_periodic(self, inicio: str, fim: str, expira: datetime) -> None:
        self._write("sincronizacao/pedido", {
            "inicio": inicio, "fim": fim, "solicitante": "rotina", "origem": "periodica",
            "estado": "pendente", "expiraEm": expira, "mensagem": "", "quantidade": 0,
        }, server_times=["criadoEm"])

    def transaction_exists(self, doc_id: str) -> bool:
        try:
            return self._get(f"transactions/{doc_id}") is not None
        except HttpError as exc:
            # As regras so negam a leitura quando o documento existe e e de outro autor.
            if exc.status == 403:
                return True
            raise

    def create_transaction(self, doc_id: str, fields: dict) -> None:
        self._write(f"transactions/{doc_id}", fields,
                    server_times=["createdAt", "updatedAt"], exists=False)

    def add_log(self, entry: dict) -> None:
        self._write(f"registros/{uuid.uuid4().hex}", entry, server_times=["em"], exists=False)


class Bank:
    """Liga o servico Bradesco so se estiver parado, e desliga so o que ligou."""

    def __init__(self, api_key: str, service, base_url: str = BANK_URL) -> None:
        self._key = api_key
        self._service = service
        self._base = base_url

    @contextmanager
    def session(self):
        started = not self._service.is_running()
        if started:
            self._service.start()
        try:
            self._wait_ready()
            yield self
        finally:
            if started:
                self._service.stop()

    def _wait_ready(self, attempts: int = 90) -> None:
        for attempt in range(attempts):
            try:
                http_json(f"{self._base}/health/ready")
                return
            except (OSError, HttpError):
                if attempt == attempts - 1:
                    raise
                time.sleep(1)

    def statement(self, start: str, end: str) -> list[dict]:
        items: list[dict] = []
        cursor = None
        for _ in range(100):
            query = {"start_date": start, "end_date": end, "page_size": 100}
            if cursor:
                query["cursor"] = cursor
            page = http_json(
                f"{self._base}/api/v1/statements?{urllib.parse.urlencode(query)}",
                headers={"Authorization": f"ApiKey {self._key}"},
            )
            items.extend(page["items"])
            cursor = page.get("next_cursor")
            if not cursor:
                return items
        # Nunca devolver um extrato cortado em silencio.
        raise RuntimeError("Extrato com paginas demais")
