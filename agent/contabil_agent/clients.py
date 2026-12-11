"""Acesso ao Firestore (REST) e ao servico Bradesco local, so com a biblioteca padrao."""

from __future__ import annotations

import base64
import hashlib
import http.server
import json
import secrets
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


def google_sign_in(api_key: str, client_id: str, client_secret: str, open_browser,
                   timeout: int = 300) -> tuple[str, str, str]:
    """Login Google no navegador (PKCE). Devolve (uid, refresh_token, email).

    Abre uma porta so em 127.0.0.1 e somente enquanto espera o retorno do login.
    """
    verifier = secrets.token_urlsafe(64)
    state = secrets.token_urlsafe(24)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest())
    received: dict[str, str] = {}

    class Callback(http.server.BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            query = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(self.path).query))
            ok = secrets.compare_digest(query.get("state", ""), state) and "code" in query
            if ok:
                received["code"] = query["code"]
            self.send_response(200 if ok else 400)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.end_headers()
            self.wfile.write(b"Pronto, pode fechar." if ok else b"Pedido recusado.")

        def log_message(self, *args):  # o endereco contem o codigo de login
            pass

    with http.server.HTTPServer(("127.0.0.1", 0), Callback) as server:
        redirect = f"http://127.0.0.1:{server.server_port}"
        server.timeout = 1
        open_browser("https://accounts.google.com/o/oauth2/v2/auth?" + urllib.parse.urlencode({
            "client_id": client_id, "redirect_uri": redirect, "response_type": "code",
            "scope": "openid email", "state": state, "code_challenge_method": "S256",
            "code_challenge": challenge.decode().rstrip("="), "prompt": "select_account",
        }))
        deadline = time.monotonic() + timeout
        while "code" not in received and time.monotonic() < deadline:
            server.handle_request()
    if "code" not in received:
        raise RuntimeError("Login Google nao concluido")
    google = http_json("https://oauth2.googleapis.com/token", form=True, body={
        "client_id": client_id, "client_secret": client_secret, "code": received["code"],
        "code_verifier": verifier, "grant_type": "authorization_code", "redirect_uri": redirect,
    })
    result = http_json(
        f"https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key={api_key}",
        body={
            "postBody": urllib.parse.urlencode(
                {"id_token": google["id_token"], "providerId": "google.com"}),
            "requestUri": "http://localhost",
            "returnSecureToken": True,
        },
    )
    return result["localId"], result["refreshToken"], result["email"]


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


def _email(token: str) -> str:
    """E-mail dentro do proprio token; quem confere a assinatura e o Firestore."""
    try:
        part = token.split(".")[1]
        return str(json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))["email"]).lower()
    except (IndexError, KeyError, ValueError):
        return ""


class Cloud:
    def __init__(self, project: str, database: str, token: str, uid: str,
                 base_url: str = FIRESTORE_URL) -> None:
        self.uid = uid
        self.email = _email(token)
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

    def _write(self, path, fields, **options):
        self._commit([self._operation(path, fields, **options)])

    def _commit(self, writes):
        http_json(f"{self._base}/{self._db}/documents:commit",
                  body={"writes": writes}, headers=self._headers)

    def _operation(self, path, fields, *, server_times=(), exists=None, partial=False):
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
        return write

    def get_request(self):
        return self._get("sincronizacao/pedido")

    def heartbeat(self) -> None:
        # "ultimaPeriodica" continua porque as regras exigem o campo.
        self._write("sincronizacao/agente", {"ultimaPeriodica": ""}, server_times=["vistoEm"])

    def set_request_state(self, estado: str, mensagem: str = "", quantidade: int = 0) -> None:
        self._write("sincronizacao/pedido",
                    {"estado": estado, "mensagem": mensagem[:300], "quantidade": quantidade},
                    partial=True, exists=True)

    def save_balance(self, valor: float, observado_em: str, desatualizado: bool,
                     linhas: str = "[]") -> None:
        self._write("sincronizacao/saldo", {
            "valor": valor, "observadoEm": observado_em, "desatualizado": desatualizado,
            "linhas": linhas,
        }, server_times=["atualizadoEm"])

    def queue_print(self, job_id: str, title: str, content: str) -> bool:
        """Cria o pedido de impressao uma unica vez. Devolve False se ele ja existia."""
        path = f"impressoes/{job_id}"
        if self._get(path) is not None:
            return False
        self._write(path, {
            "tipo": "recibo", "titulo": title, "conteudo": content, "solicitante": self.email,
            "estado": "pendente", "mensagem": "",
        }, server_times=["criadoEm"], exists=False)
        return True

    def pending_prints(self) -> list[tuple[str, dict]]:
        rows = http_json(
            f"{self._base}/{self._root}:runQuery",
            body={"structuredQuery": {
                "from": [{"collectionId": "impressoes"}],
                "where": {"fieldFilter": {"field": {"fieldPath": "estado"}, "op": "EQUAL",
                                          "value": {"stringValue": "pendente"}}},
                "limit": 10,
            }},
            headers=self._headers,
        )
        return [
            (r["document"]["name"].rsplit("/", 1)[1],
             {k: from_value(v) for k, v in r["document"]["fields"].items()})
            for r in rows if "document" in r
        ]

    def set_print_state(self, job_id: str, estado: str, mensagem: str = "",
                        clear: bool = False) -> None:
        fields = {"estado": estado, "mensagem": mensagem[:300]}
        if clear:
            fields["conteudo"] = ""  # nao guarda dado financeiro depois de impresso
        self._write(f"impressoes/{job_id}", fields, partial=True, exists=True,
                    server_times=["atualizadoEm"])

    def existing_transactions(self, doc_ids: list[str]) -> set[str]:
        prefix = f"{self._root}/transactions/"
        result = http_json(
            f"{self._base}/{self._db}/documents:batchGet",
            body={"documents": [prefix + i for i in doc_ids], "mask": {"fieldPaths": ["origem"]}},
            headers=self._headers,
        )
        return {r["found"]["name"].rsplit("/", 1)[1] for r in result if "found" in r}

    def create_transactions(self, documents: dict[str, dict]) -> None:
        """Grava o lote inteiro ou nada."""
        self._commit([
            self._operation(f"transactions/{doc_id}", fields,
                            server_times=["createdAt", "updatedAt"], exists=False)
            for doc_id, fields in documents.items()
        ])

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

    def balance(self) -> dict:
        return http_json(f"{self._base}/api/v1/balance",
                         headers={"Authorization": f"ApiKey {self._key}"})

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
