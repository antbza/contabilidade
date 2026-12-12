import threading
import unittest
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from unittest import mock
from urllib.error import HTTPError
from urllib.parse import parse_qsl, urlsplit
from urllib.request import urlopen

from contabil_agent import clients, core

NOW = datetime(2026, 12, 8, 14, 0, tzinfo=timezone.utc)
ITEM = {"posted_at": "2026-12-05T00:00:00+00:00", "description": "PIX  RECEBIDO - Loja",
        "amount": "10.00", "direction": "credit", "balance_after": None,
        "document_number": "0000001", "transaction_code": "00101",
        "section": "extratoPorPeriodo"}


class Cloud:
    def __init__(self, request=None):
        self.request, self.beats = request, 0
        self.docs, self.logs, self.fail_on = {}, [], None
        self.saldo, self.balance_writes, self.reads = None, 0, 0
        self.prints, self.queue_calls = {}, 0

    def save_balance(self, *args):
        self.saldo = args
        self.balance_writes += 1

    def get_request(self):
        return dict(self.request) if self.request else None

    def set_request_state(self, estado, mensagem="", quantidade=0):
        self.request.update(estado=estado, mensagem=mensagem, quantidade=quantidade)

    def heartbeat(self):
        self.beats += 1

    def queue_print(self, job_id, title, content):
        self.queue_calls += 1
        if job_id in self.prints:
            return False
        self.prints[job_id] = content
        return True

    def existing_transactions(self, doc_ids):
        self.reads += len(doc_ids)
        return {i for i in doc_ids if i in self.docs}

    def create_transactions(self, documents):
        for doc_id, fields in documents.items():
            if self.fail_on == len(self.docs):
                raise OSError("rede")
            self.docs[doc_id] = fields

    def add_log(self, entry):
        self.logs.append(entry)


class Bank:
    def __init__(self, items):
        self.items, self.calls, self.balance_error = items, [], False

    @contextmanager
    def session(self):
        yield self

    def statement(self, start, end):
        self.calls.append((start, end))
        return self.items

    def balance(self):
        if self.balance_error:
            raise OSError("rede")
        return {"available_balance": "1234.56", "observed_at": "2026-12-08T12:00:00+00:00",
                "freshness": "fresh",
                "components": [{"section": "conta", "label": "+ CTA CORRENTE", "code": "998",
                                "amount": "1234.56"}]}


class UI:
    def __init__(self):
        self.shown = []

    def notify(self, title, body, nonce):
        self.shown.append((body, nonce))


def request(**extra):
    return {"inicio": "2026-12-01", "fim": "2026-12-08", "solicitante": "op@exemplo.test",
            "origem": "manual", "estado": "pendente", "criadoEm": "c1",
            "expiraEm": NOW + timedelta(hours=1), "mensagem": "", "quantidade": 0, **extra}


class Cycle(unittest.TestCase):
    def setUp(self):
        self.state, self.ui = {}, UI()
        patcher = mock.patch.object(core, "_auto_sync")
        patcher.start()
        self.addCleanup(patcher.stop)

    def run_cycle(self, cloud, bank, now=NOW):
        core.run_cycle(cloud, bank, self.ui, self.state, now)

    def decide(self, action):
        return core.record_decision(self.state, f"contabil-sync:{action}?c={self.ui.shown[-1][1]}")

    def test_sync_saves_bank_balance_and_survives_its_failure(self):
        for falha in (False, True):
            self.state, self.ui = {}, UI()
            cloud, bank = Cloud(request()), Bank([ITEM])
            bank.balance_error = falha
            self.run_cycle(cloud, bank)
            self.assertIsNone(cloud.saldo)
            self.decide("autorizar")
            self.run_cycle(cloud, bank)
            self.assertEqual(cloud.request["estado"], "concluido")
            self.assertEqual(
                cloud.saldo,
                None if falha else (1234.56, "2026-12-08T12:00:00+00:00", False,
                                    '[["conta", "+ CTA CORRENTE", "1234.56"]]'))

    def test_auto_approves_only_listed_manual_requesters(self):
        auto = frozenset({"op@exemplo.test"})
        for extra, executa in (({}, True), ({"solicitante": "outro@exemplo.test"}, False),
                               ({"origem": "periodica", "solicitante": "rotina"}, False)):
            self.state, self.ui = {}, UI()
            cloud, bank = Cloud(request(**extra)), Bank([ITEM])
            core.run_cycle(cloud, bank, self.ui, self.state, NOW, auto)
            self.assertEqual(cloud.request["estado"], "concluido" if executa else "pendente")
            self.assertEqual(bool(bank.calls), executa)
            self.assertEqual(len(self.ui.shown), 0 if executa else 1)

    def test_never_queries_bank_without_authorization(self):
        cloud, bank = Cloud(request()), Bank([ITEM])
        self.run_cycle(cloud, bank)
        self.run_cycle(cloud, bank, NOW + timedelta(minutes=1))
        self.assertEqual(bank.calls, [])
        self.assertEqual(len(self.ui.shown), 1)
        self.run_cycle(cloud, bank, NOW + timedelta(minutes=31))
        self.assertEqual(len(self.ui.shown), 2)

    def test_authorized_sync_includes_today_and_never_duplicates(self):
        cloud, bank = Cloud(request()), Bank([ITEM, dict(ITEM)])
        self.run_cycle(cloud, bank)
        self.assertTrue(self.decide("autorizar"))
        self.run_cycle(cloud, bank)
        self.assertEqual(bank.calls, [("2026-12-01", "2026-12-08")])
        self.assertEqual(len(cloud.docs), 2)  # duas iguais continuam duas
        self.assertEqual((cloud.request["estado"], cloud.request["quantidade"]), ("concluido", 2))
        cloud.request = request(criadoEm="c2")
        self.run_cycle(cloud, bank)
        self.decide("autorizar")
        self.run_cycle(cloud, bank)
        self.assertEqual((len(cloud.docs), cloud.request["quantidade"]), (2, 0))

    def test_ignores_today_future_and_zero(self):
        items = [{**ITEM, "posted_at": "2026-12-08T00:00:00+00:00"},
                 {**ITEM, "posted_at": "2026-12-20T00:00:00+00:00"},
                 {**ITEM, "amount": "0.00"}]
        self.assertEqual(core.build_transactions(items, "2026-12-01", "2026-12-07", "a", NOW), {})

    def ids(self, *items, legacy=None):
        return list(core.build_transactions(
            list(items), "2026-12-01", "2026-12-07", "a", NOW, legacy))

    def test_id_comes_from_bank_references(self):
        base = self.ids(ITEM)
        self.assertEqual(self.ids({**ITEM, "description": "outro texto"}), base)
        self.assertEqual(self.ids(ITEM, {**ITEM, "section": "extratoUltimosLancamentos"}), base)
        self.assertEqual(len(self.ids(ITEM, {**ITEM, "document_number": "0000002"})), 2)
        self.assertEqual(self.ids({**ITEM, "section": "extratoLancamentosFuturos"}), [])
        with self.assertRaises(ValueError):
            self.ids({**ITEM, "document_number": "", "transaction_code": ""})

    def test_integration_is_confirmed_with_document_and_clean_name(self):
        raw = "PIX ENVIADO - DES: Fulano Exemplo"
        doc_id, doc = next(iter(core.build_transactions(
            [{**ITEM, "description": raw, "direction": "debit"}],
            "2026-12-01", "2026-12-07", "a", NOW).items()))
        self.assertEqual((doc["status"], doc["revisaoPendente"]), ("confirmado", False))
        self.assertEqual(doc["numeroDocumento"], "0000001")
        self.assertEqual((doc["descricao"], doc["descricaoOriginal"]), ("Fulano Exemplo", raw))
        self.assertEqual(doc["formaPagamento"], "pix")
        self.assertEqual(doc["hashUnico"], core.app_hash("2026-12-05", "despesa", "10.00", raw))
        self.assertEqual([doc_id], self.ids({**ITEM, "direction": "debit"}))

    def test_cleans_only_clear_patterns(self):
        for raw in ("PIX RECEBIDO - REM: Fulano", "pix  qr code estatico - des:  Fulano",
                    "TED-TRANSF ELET DISPON REMET.Fulano"):
            self.assertEqual(core.clean_description(raw), "Fulano", raw)
        for raw in ("TARIFA BANCARIA", "PIX ENVIADO - DES: "):
            self.assertEqual(core.clean_description(raw), raw)

    def test_does_not_resend_what_was_stored_with_the_old_id(self):
        legacy = {}
        new_id = self.ids(ITEM, legacy=legacy)[0]
        cloud, bank = Cloud(request()), Bank([ITEM])
        cloud.docs[legacy[new_id]] = {}
        self.run_cycle(cloud, bank)
        self.decide("autorizar")
        self.run_cycle(cloud, bank)
        self.assertEqual((len(cloud.docs), cloud.request["quantidade"]), (1, 0))

    def test_uses_the_real_date_written_in_the_name(self):
        item = {**ITEM, "description": "PIX RECEBIDO - REM: FULANA 05/12",
                "posted_at": "2026-12-07T00:00:00+00:00"}
        (doc_id, doc), = core.build_transactions(
            [item], "2026-12-01", "2026-12-07", "a", NOW).items()
        self.assertEqual((doc["descricao"], doc["data"], doc["dataBanco"]),
                         ("FULANA", "2026-12-05", "2026-12-07"))
        # o identificador continua sobre a data do banco
        self.assertEqual([doc_id], self.ids({**item, "description": "outro"}))
        self.assertEqual(core.split_real_date("X 30/12", "2027-01-02"), ("X", "2026-12-30"))
        self.assertEqual(core.split_real_date("X 31/02", "2026-03-02"), ("X 31/02", "2026-03-02"))
        self.assertEqual(core.split_real_date("PARCELA 01/06", "2026-12-07")[1], "2026-12-07")

    def test_refusal(self):
        cloud, bank = Cloud(request()), Bank([ITEM])
        self.run_cycle(cloud, bank)
        self.decide("recusar")
        self.run_cycle(cloud, bank)
        self.assertEqual((cloud.request["estado"], bank.calls), ("recusado", []))

    def test_forged_or_stale_decision_is_ignored(self):
        cloud, bank = Cloud(request()), Bank([ITEM])
        self.run_cycle(cloud, bank)
        for url in ("contabil-sync:autorizar?c=" + "x" * 32, "contabil-sync:autorizar",
                    "contabil-sync:apagar?c=" + self.ui.shown[0][1]):
            self.assertFalse(core.record_decision(self.state, url))
        self.decide("autorizar")
        cloud.request = request(criadoEm="outro")  # o pedido mudou depois do aviso
        self.run_cycle(cloud, bank)
        self.assertEqual(bank.calls, [])

    def test_expired_request_does_nothing(self):
        cloud, bank = Cloud(request(expiraEm=NOW - timedelta(seconds=1))), Bank([ITEM])
        self.run_cycle(cloud, bank)
        self.assertEqual((self.ui.shown, bank.calls), ([], []))

    def test_failure_midway_marks_error_and_retry_completes(self):
        cloud = Cloud(request())
        bank = Bank([ITEM, {**ITEM, "amount": "20.00"}])
        cloud.fail_on = 1
        self.run_cycle(cloud, bank)
        self.decide("autorizar")
        self.run_cycle(cloud, bank)
        self.assertEqual(cloud.request["estado"], "erro")
        cloud.fail_on, cloud.request = None, request(criadoEm="c2")
        self.run_cycle(cloud, bank)
        self.decide("autorizar")
        self.run_cycle(cloud, bank)
        self.assertEqual(len(cloud.docs), 2)

    def test_long_period_is_fetched_in_windows_without_repeating(self):
        bank = Bank([ITEM])  # o banco devolve o mesmo item em toda consulta
        items = core.fetch_statement(bank, "2026-07-10", "2026-12-07")
        self.assertEqual(len(bank.calls), 5)
        self.assertEqual((bank.calls[0][0], bank.calls[-1][1]), ("2026-07-10", "2026-12-07"))
        self.assertEqual(len(items), 1)


TODAY = {**ITEM, "posted_at": "2026-12-08T00:00:00+00:00"}


class Automatic(unittest.TestCase):
    def setUp(self):
        self.state, self.ui = {}, UI()

    def run_cycle(self, cloud, bank, minutes=0):
        core.run_cycle(cloud, bank, self.ui, self.state, NOW + timedelta(minutes=minutes))

    def test_syncs_yesterday_and_today_without_asking(self):
        cloud, bank = Cloud(), Bank([TODAY])
        self.run_cycle(cloud, bank)
        self.assertEqual(bank.calls, [("2026-12-07", "2026-12-08")])
        self.assertEqual((len(cloud.docs), self.ui.shown, cloud.beats), (1, [], 1))
        self.assertEqual((cloud.logs[0]["solicitante"], cloud.logs[0]["quantidade"]),
                         ("automatica", 1))

    def test_unchanged_minute_costs_no_reads_or_writes(self):
        cloud, bank = Cloud(), Bank([TODAY])
        self.run_cycle(cloud, bank)
        reads = cloud.reads
        self.run_cycle(cloud, bank, minutes=1)
        self.assertEqual((cloud.reads, cloud.balance_writes, len(cloud.logs)), (reads, 1, 1))
        self.run_cycle(cloud, bank, minutes=16)
        self.assertEqual(cloud.balance_writes, 2)

    def test_resumes_from_last_success_after_a_stop(self):
        cloud, bank = Cloud(), Bank([])
        self.state["ate"] = "2026-12-02"
        self.run_cycle(cloud, bank)
        self.assertEqual(bank.calls, [("2026-12-02", "2026-12-08")])
        self.assertEqual(self.state["ate"], "2026-12-08")

    def test_failure_keeps_the_start_and_retries(self):
        cloud, bank = Cloud(), Bank([TODAY])
        cloud.fail_on = 0
        with self.assertLogs("contabil_agent", "ERROR"):
            self.run_cycle(cloud, bank)
        self.assertNotIn("ate", self.state)
        cloud.fail_on = None
        self.run_cycle(cloud, bank, minutes=1)
        self.assertEqual(len(cloud.docs), 1)

    def test_pending_request_still_waits_for_authorization(self):
        cloud, bank = Cloud(request()), Bank([TODAY])
        self.run_cycle(cloud, bank)
        self.assertEqual((cloud.request["estado"], len(self.ui.shown)), ("pendente", 1))
        self.assertEqual(bank.calls, [("2026-12-07", "2026-12-08")])

    def test_night_pause_skips_heartbeat_and_auto_sync_but_serves_requests(self):
        night = datetime(2026, 12, 8, 23, 30).astimezone()
        cloud, bank = Cloud(), Bank([TODAY])
        core.run_cycle(cloud, bank, self.ui, self.state, night)
        self.assertEqual((cloud.beats, bank.calls, len(cloud.docs)), (0, [], 0))
        cloud, bank = Cloud(request(expiraEm=night + timedelta(hours=1))), Bank([TODAY])
        core.run_cycle(cloud, bank, self.ui, self.state, night,
                       auto_approve=frozenset({request()["solicitante"].lower()}))
        self.assertEqual(cloud.request["estado"], "concluido")
        self.assertEqual(cloud.beats, 1)

    def test_pause_window_is_22h_to_4h(self):
        def at(hour):
            return core.em_pausa(datetime(2026, 12, 8, hour, 0).astimezone())
        self.assertEqual([at(h) for h in (21, 22, 3, 4)], [False, True, True, False])


class Receipts(unittest.TestCase):
    def run_cycle(self, cloud, items, state, minutes=0):
        core.run_cycle(cloud, Bank(items), UI(), state, NOW + timedelta(minutes=minutes))

    def test_prints_only_new_bank_income_of_today_once(self):
        cloud, state = Cloud(), {}
        items = [
            TODAY,
            {**TODAY, "document_number": "2", "direction": "debit"},
            {**TODAY, "document_number": "3", "description": "RESGATE INVEST FACIL"},
            {**TODAY, "document_number": "6", "description": "RENTAB.INVEST FACILCRED"},
            {**ITEM, "document_number": "4", "posted_at": "2026-12-07T00:00:00+00:00"},
        ]
        self.run_cycle(cloud, items, state)
        self.assertEqual(len(cloud.prints), 1)
        self.run_cycle(cloud, items, state, minutes=1)
        self.assertEqual(cloud.queue_calls, 1)  # ja impresso: nem consulta
        self.run_cycle(cloud, [*items, {**TODAY, "document_number": "5"}], state, minutes=2)
        self.assertEqual(len(cloud.prints), 2)

    def test_lost_local_state_does_not_print_again(self):
        cloud = Cloud()
        self.run_cycle(cloud, [TODAY], {})
        first = dict(cloud.prints)
        self.run_cycle(cloud, [TODAY], {}, minutes=1)
        self.assertEqual(cloud.prints, first)

    def test_late_entry_of_yesterday_prints_if_already_running(self):
        late = {**ITEM, "posted_at": "2026-12-07T00:00:00+00:00"}
        cloud = Cloud()
        self.run_cycle(cloud, [late], {"recibos_desde": "2026-12-07"})
        self.assertEqual(len(cloud.prints), 1)

    def printed_time(self, cloud) -> bool:
        return any("\\u00e0s" in text or "às" in text for text in cloud.prints.values())

    def test_time_only_when_communication_was_continuous(self):
        cloud, state = Cloud(), {}
        self.run_cycle(cloud, [], state)  # primeira verificacao: ainda nao ha continuidade
        self.run_cycle(cloud, [TODAY], state, minutes=1)
        self.assertEqual(len(cloud.prints), 1)
        self.assertTrue(self.printed_time(cloud))
        self.assertEqual(state["banco"]["paradas"], [])

    def test_first_ever_check_prints_without_time(self):
        cloud, state = Cloud(), {}
        self.run_cycle(cloud, [TODAY], state)
        self.assertEqual(len(cloud.prints), 1)
        self.assertFalse(self.printed_time(cloud))

    def test_gap_without_checks_prints_without_time_and_is_recorded(self):
        cloud, state = Cloud(), {}
        self.run_cycle(cloud, [], state)
        self.run_cycle(cloud, [TODAY], state, minutes=10)
        self.assertFalse(self.printed_time(cloud))
        (parada,) = state["banco"]["paradas"]
        self.assertEqual(parada["segundos"], 600)

    def test_failure_then_recovery_prints_without_time(self):
        cloud, state = Cloud(), {}
        self.run_cycle(cloud, [], state)
        cloud.fail_on = 0
        with self.assertLogs("contabil_agent", "ERROR"):
            self.run_cycle(cloud, [TODAY], state, minutes=1)
        self.assertIn("offline_desde", state["banco"])
        cloud.fail_on = None
        self.run_cycle(cloud, [TODAY], state, minutes=2)
        self.assertEqual(len(cloud.prints), 1)
        self.assertFalse(self.printed_time(cloud))
        self.assertNotIn("offline_desde", state["banco"])
        self.assertEqual(state["banco"]["paradas"][0]["segundos"], 60)
        # Voltando ao normal, o proximo recibo ja leva a hora.
        self.run_cycle(cloud, [TODAY, {**TODAY, "document_number": "9"}], state, minutes=3)
        self.assertEqual(len(cloud.prints), 2)
        self.assertTrue(self.printed_time(cloud))

    def test_weekend_entry_posted_on_next_business_day_comes_today(self):
        # Sabado 12/12: o banco devolve o lancamento com a data de segunda e "12/12" no nome.
        saturday = datetime(2026, 12, 12, 15, 0, tzinfo=timezone.utc)
        weekend = {**ITEM, "posted_at": "2026-12-14T00:00:00+00:00",
                   "description": "PIX RECEBIDO REM: Loja Exemplo 12/12"}
        scheduled = {**ITEM, "document_number": "8", "posted_at": "2026-12-14T00:00:00+00:00",
                     "description": "TARIFA AGENDADA"}
        cloud, state = Cloud(), {}
        core.run_cycle(cloud, Bank([weekend, scheduled]), UI(), state, saturday)
        (doc,) = cloud.docs.values()
        self.assertEqual((doc["data"], doc["dataBanco"]), ("2026-12-12", "2026-12-14"))
        self.assertEqual(len(cloud.prints), 1)
        # Na segunda o mesmo lancamento volta com o mesmo identificador: nem duplica, nem reimprime.
        core.run_cycle(cloud, Bank([weekend]), UI(), state, saturday + timedelta(days=2))
        self.assertEqual((len(cloud.docs), len(cloud.prints)), (1, 1))


class Login(unittest.TestCase):
    def test_google_sign_in_rejects_wrong_state(self):
        calls, answers = [], []

        def browser(url):
            query = dict(parse_qsl(urlsplit(url).query))

            def visit():
                for state in ("forjado", query["state"]):
                    try:
                        with urlopen(f"{query['redirect_uri']}/?code=c1&state={state}") as r:
                            answers.append(r.status)
                    except HTTPError as exc:
                        answers.append(exc.code)

            threading.Thread(target=visit).start()

        def fake(url, **kwargs):
            calls.append(kwargs["body"])
            return {"id_token": "t", "localId": "u", "refreshToken": "r", "email": "a@x.test"}

        with mock.patch.object(clients, "http_json", fake):
            result = clients.google_sign_in("k", "id", "segredo", browser, timeout=10)
        self.assertEqual(result, ("u", "r", "a@x.test"))
        self.assertEqual(answers[0], 400)
        self.assertIn("code_verifier", calls[0])


class Hash(unittest.TestCase):
    def test_matches_the_app_formula(self):
        # mesmo valor verificado em tests/unit/hash.test.ts
        self.assertEqual(core.app_hash("2026-12-05", "receita", "10.00", "PIX  RECEBIDO - Loja"),
                         "e9a758bf83742c1fc002f842")


if __name__ == "__main__":
    unittest.main()
