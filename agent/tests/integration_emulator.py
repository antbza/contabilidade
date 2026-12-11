"""Agente real contra o emulador do Firestore, com as regras do repositorio."""

import base64
import json
import os
import time
import unittest
from unittest import mock
from datetime import datetime, timedelta, timezone

from contabil_agent import clients, core

from .test_core import ITEM, UI, Bank

BASE = f"http://{os.environ.get('FIRESTORE_EMULATOR_HOST', '127.0.0.1:8185')}/v1"
PROJECT, DB = "demo-contabil", "(default)"
ROOT = f"projects/{PROJECT}/databases/{DB}/documents/empresa/principal"


def google_token(uid, email):
    def part(data):
        return base64.urlsafe_b64encode(json.dumps(data).encode()).decode().rstrip("=")

    now = int(time.time())
    claims = {"sub": uid, "user_id": uid, "aud": PROJECT, "iat": now, "exp": now + 3600,
              "iss": f"https://securetoken.google.com/{PROJECT}",
              "email": email, "email_verified": True,
              "firebase": {"sign_in_provider": "google.com", "identities": {}}}
    return f"{part({'alg': 'none', 'typ': 'JWT'})}.{part(claims)}."


def seed(path, fields):
    clients.http_json(
        f"{BASE}/projects/{PROJECT}/databases/{DB}/documents:commit",
        body={"writes": [{"update": {"name": f"{ROOT}/{path}", "fields": {
            k: clients.to_value(v) for k, v in fields.items()}}}]},
        headers={"Authorization": "Bearer owner"},
    )


class Emulator(unittest.TestCase):
    def setUp(self):
        # O teste usa a hora real: sem isso, rodar entre 22h e 4h pularia a sincronizacao automatica.
        for name, value in (("PAUSA_INICIO", 24), ("PAUSA_FIM", 0)):
            patcher = mock.patch.object(core, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_request_authorization_and_automatic_resync(self):
        uid = f"agente{int(time.time())}"
        now = datetime.now(timezone.utc)
        email = "admin@exemplo.test"
        seed(f"membros/{email}", {"email": email, "nome": "", "papel": "administrador",
                                 "ativo": True})
        seed("sincronizacao/pedido", {
            "estado": "pendente", "expiraEm": now + timedelta(hours=1), "criadoEm": now,
            "inicio": (now.date() - timedelta(days=7)).isoformat(),
            "fim": now.date().isoformat(), "solicitante": email, "origem": "manual",
            "mensagem": "", "quantidade": 0})
        cloud = clients.Cloud(PROJECT, DB, google_token(uid, email), uid, base_url=BASE)
        day = (now.astimezone().date() - timedelta(days=2)).isoformat()
        item = {**ITEM, "description": "PIX RECEBIDO - REM: Loja Exemplo",
                "posted_at": f"{day}T00:00:00+00:00", "balance_after": "5.00"}
        # mais de um lote, para provar a gravacao em grupo nas regras
        many = [{**item, "amount": f"{n}.00"} for n in range(1, 150)]
        bank, ui, state = Bank([item, dict(item), *many]), UI(), {}

        core.run_cycle(cloud, bank, ui, state, now)
        self.assertTrue(core.record_decision(state, f"contabil-sync:autorizar?c={ui.shown[0][1]}"))
        core.run_cycle(cloud, bank, ui, state, now)
        result = cloud.get_request()
        self.assertEqual((result["estado"], result["quantidade"]), ("concluido", 151))
        ids = list(core.build_transactions(bank.items, day, day, uid, now))
        self.assertEqual(cloud.existing_transactions(ids), set(ids))
        stored = cloud._get(f"transactions/{ids[0]}")
        self.assertEqual((stored["status"], stored["numeroDocumento"]), ("confirmado", "0000001"))
        self.assertEqual(stored["descricao"], "Loja Exemplo")
        # sincronizacao automatica: um lancamento de hoje entra, e as regras aceitam o registro
        today = now.astimezone().date().isoformat()
        bank.items = [{**item, "amount": "999.00", "posted_at": f"{today}T00:00:00+00:00"}]
        core.run_cycle(cloud, bank, ui, state, now)
        new = list(core.build_transactions(bank.items, today, today, uid, now))
        self.assertEqual(cloud.existing_transactions(new), set(new))

    def test_account_that_is_not_a_member_is_denied(self):
        cloud = clients.Cloud(PROJECT, DB, google_token("intruso", "intruso@exemplo.test"), "intruso", base_url=BASE)
        with self.assertRaises(clients.HttpError) as caught:
            cloud.get_request()
        self.assertEqual(caught.exception.status, 403)


if __name__ == "__main__":
    unittest.main()
