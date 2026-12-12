"""Regras do agente, sem rede nem Windows (testavel)."""

from __future__ import annotations

import hashlib
import json
import logging
import re
import secrets
import unicodedata
from datetime import date, datetime, timedelta
from decimal import Decimal

from contabil_agent import impressora

log = logging.getLogger("contabil_agent")

RENOTIFY = timedelta(minutes=30)
REFRESH = timedelta(minutes=15)
WINDOW_DAYS = 31
BATCH = 100
_URL = re.compile(r"contabil-sync:(autorizar|recusar)\?c=([A-Za-z0-9_-]{32})/?")


def _sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _normalize(text: str) -> str:
    plain = "".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", " ", plain.lower()).strip()


_PREFIXO = re.compile(
    r"^\s*(?:PIX|TRANSF(?:ER[E\u00ca]NCIA)?|TED|DOC)(?![A-Za-z])[^:]*?[\s-]+"
    r"(?:REM|REMET|REMETENTE|DES|DEST|DESTINAT[A\u00c1]RIO)\s*[.:]+\s*",
    re.IGNORECASE,
)


def clean_description(text: str) -> str:
    """Tira "PIX ENVIADO - DES:" e afins. Mesma regra de cleanDescription do app."""
    return _PREFIXO.sub("", text, count=1).strip() or text


def split_real_date(text: str, bank_day: str) -> tuple[str, str]:
    """O banco agrupa o fim de semana no dia util e deixa a data real no fim do nome.

    Devolve (nome sem a data, data real). Mesma regra de splitRealDate do app.
    """
    match = re.search(r"\s+(\d{2})/(\d{2})\s*$", text)
    if not match or not text[: match.start()].strip():
        return text, bank_day
    posted = date.fromisoformat(bank_day)
    for year in (posted.year, posted.year - 1):
        try:
            real = date(year, int(match[2]), int(match[1]))
        except ValueError:
            continue
        if 0 <= (posted - real).days <= 10:
            return text[: match.start()].strip(), real.isoformat()
    return text, bank_day


def in_period(item: dict, start: str, end: str) -> bool:
    """Vale o dia do banco ou, no fim de semana, a data real quando o banco lanca adiante."""
    day = str(item["posted_at"])[:10]
    if start <= day <= end:
        return True
    if day <= end:
        return False
    name = " ".join(str(item["description"]).split())
    return start <= split_real_date(name, day)[1] <= end


def app_hash(day: str, tipo: str, amount: str, description: str) -> str:
    """Mesma formula de buildTransactionHash do app."""
    return _sha(f"{day}|{tipo}|{Decimal(amount):.2f}|{_normalize(description)}")[:24]


def build_transactions(
    items: list[dict], start: str, end: str, owner: str, now: datetime,
    legacy: dict[str, str] | None = None,
) -> dict[str, dict]:
    """Converte o extrato em lancamentos confirmados com identificador deterministico.

    O identificador vem das referencias do banco (data, documento, codigo, tipo e valor), e nao
    da posicao na lista nem do texto. A mesma movimentacao em duas secoes do extrato vira uma
    so; movimentacoes com referencias iguais na mesma secao sao numeradas. Em `legacy` sai o
    identificador antigo de cada uma, para nao repetir o que ja foi enviado.
    """
    result: dict[str, dict] = {}
    seen: dict[str, int] = {}
    references: dict[tuple[str, str], int] = {}
    stamp = now.isoformat()
    for item in items:
        day = str(item["posted_at"])[:10]
        amount = abs(Decimal(str(item["amount"])))
        section = str(item.get("section") or "")
        if not in_period(item, start, end) or amount == 0 or section == "extratoLancamentosFuturos":
            continue
        tipo = "receita" if item["direction"] == "credit" else "despesa"
        description = " ".join(str(item["description"]).split())[:300] or "Lancamento bancario"
        base = app_hash(day, tipo, str(amount), description)
        index = seen.get(base, 0)
        seen[base] = index + 1
        old_id = "brd_" + _sha(f"{base}|{index}")[:32]
        document = str(item.get("document_number") or "")
        code = str(item.get("transaction_code") or "")
        if not document and not code:
            raise ValueError("Extrato sem referencias do banco; atualize o servico Bradesco.")
        reference = f"v2|{day}|{document}|{code}|{tipo}|{amount:.2f}"
        occurrence = references.get((reference, section), 0)
        references[(reference, section)] = occurrence + 1
        doc_id = "brd_" + _sha(f"{reference}|{occurrence}")[:32]
        if doc_id in result:
            continue
        if legacy is not None:
            legacy[doc_id] = old_id
        balance = item.get("balance_after")
        result[doc_id] = {
            "ownerId": owner,
            "data": day,
            "descricao": clean_description(description),
            "valor": float(amount),
            "tipo": tipo,
            "saldo": float(balance) if balance is not None else None,
            "vulgo": "",
            "categoriaId": None,
            "observacao": "Sincronizado do Bradesco.",
            "formaPagamento": "pix" if "pix" in _normalize(description).split() else "outros",
            "contaId": None,
            "status": "confirmado",
            "origem": "extrato",
            "revisaoPendente": False,
            "hashUnico": base if index == 0 else f"{base}-{index}",
            "criadoEm": stamp,
            "atualizadoEm": stamp,
        }
        # Fora do identificador e do hash, que continuam sobre o texto original.
        if document:
            result[doc_id]["numeroDocumento"] = document[:120]
        name, real_day = split_real_date(result[doc_id]["descricao"], day)
        if real_day != day or name != result[doc_id]["descricao"]:
            result[doc_id].update(descricao=name, data=real_day, dataBanco=day)
        if result[doc_id]["descricao"] != description:
            result[doc_id]["descricaoOriginal"] = description
    return result


def fetch_statement(session, start: str, end: str) -> list[dict]:
    """Consulta o periodo em blocos, aproveitando de cada um so os dias do proprio bloco."""
    items: list[dict] = []
    first, last = date.fromisoformat(start), date.fromisoformat(end)
    while first <= last:
        until = min(first + timedelta(days=WINDOW_DAYS - 1), last)
        low, high = first.isoformat(), until.isoformat()
        # No ultimo bloco entra tambem o que o banco datou adiante (fim de semana e feriado).
        items.extend(
            item for item in session.statement(low, high)
            if low <= str(item["posted_at"])[:10] <= high
            or (until == last and str(item["posted_at"])[:10] > high and in_period(item, low, high))
        )
        first = until + timedelta(days=1)
    return items


def record_decision(state: dict, url: str) -> bool:
    """Aceita o clique somente com o codigo de uso unico do aviso em aberto."""
    match = _URL.fullmatch(url)
    notice = state.get("aviso")
    if not match or not notice or notice.get("decisao"):
        return False
    if not secrets.compare_digest(_sha(match[2]), notice["codigo"]):
        return False
    notice["decisao"] = match[1]
    return True


# Pausa noturna: sem verificacao periodica entre 22h e 4h (horario local). Pedidos feitos
# na plataforma continuam sendo atendidos na hora.
PAUSA_INICIO, PAUSA_FIM = 22, 4


def em_pausa(now: datetime) -> bool:
    hora = now.astimezone().hour
    return hora >= PAUSA_INICIO or hora < PAUSA_FIM


def run_cycle(cloud, bank, ui, state: dict, now: datetime,
              auto_approve: frozenset[str] = frozenset()) -> None:
    """Uma verificacao: heartbeat, o pedido manual (se houver) e a sincronizacao automatica.

    `auto_approve` lista e-mails (configurados so neste computador) cujos pedidos manuais rodam
    sem o aviso do Windows. O e-mail do pedido e conferido pelas regras do Firestore: so quem
    esta logado com ele consegue criar um pedido com esse solicitante.
    """
    if em_pausa(now):
        # So o que a plataforma pediu; nada de sinal de vida nem sincronizacao automatica.
        if _handle_request(cloud, bank, ui, state, now, auto_approve):
            cloud.heartbeat()
        return
    cloud.heartbeat()
    if not _handle_request(cloud, bank, ui, state, now, auto_approve):
        _auto_sync(cloud, bank, state, now)


def _handle_request(cloud, bank, ui, state: dict, now: datetime,
                    auto_approve: frozenset[str]) -> bool:
    """Trata o pedido em aberto. Devolve True se ele consultou o banco nesta verificacao."""
    request = cloud.get_request()
    if not (request and request["estado"] == "pendente" and request["expiraEm"] > now):
        state.pop("aviso", None)
        return False

    if request.get("origem") == "manual" and str(request["solicitante"]).lower() in auto_approve:
        _execute(cloud, bank, state, request, now)
        return True

    key = str(request["criadoEm"])
    notice = state.get("aviso")
    if notice and notice["pedido"] == key:
        if notice.get("decisao") == "recusar":
            _finish(cloud, state, request, "recusado", "Recusado no computador.", 0)
            return False
        if notice.get("decisao") == "autorizar":
            _execute(cloud, bank, state, request, now)
            return True
        if now - datetime.fromisoformat(notice["em"]) < RENOTIFY:
            return False
    nonce = secrets.token_urlsafe(24)
    state["aviso"] = {"pedido": key, "codigo": _sha(nonce), "em": now.isoformat()}
    ui.notify(
        "Sincronizar com o Bradesco?",
        f"Pedido de {request['solicitante']}: {_br(request['inicio'])} a {_br(request['fim'])}",
        nonce,
    )
    return False


# Sem verificacao bem-sucedida por mais que isso, um lancamento novo pode ter chegado antes.
CONTINUO = timedelta(minutes=3)
MAX_PARADAS = 30


def _comunicacao(state: dict, now: datetime, ok: bool) -> bool:
    """Registra o historico de paradas da comunicacao com o Bradesco.

    Devolve True se esta verificacao deu certo e a anterior tambem, sem parada no meio: so
    nesse caso o lancamento novo chegou agora, e a hora atual serve de horario do recibo.
    `banco` guarda: ultimo_ok, offline_desde (parada em curso) e paradas (as ultimas, com
    inicio, fim e duracao em segundos).
    """
    banco = state.setdefault("banco", {})
    paradas = banco.setdefault("paradas", [])
    if not ok:
        banco.setdefault("offline_desde", now.isoformat())
        return False
    ultimo = banco.get("ultimo_ok")
    inicio = banco.pop("offline_desde", None)
    if not inicio and ultimo and now - datetime.fromisoformat(ultimo) > CONTINUO:
        inicio = ultimo  # o agente ficou desligado ou sem rede
    banco["ultimo_ok"] = now.isoformat()
    if inicio:
        segundos = int((now - datetime.fromisoformat(inicio)).total_seconds())
        parada = {"desde": inicio, "ate": now.isoformat(), "segundos": segundos}
        if em_pausa(datetime.fromisoformat(inicio) + CONTINUO):
            parada["motivo"] = "pausa noturna"
        paradas.append(parada)
        del paradas[:-MAX_PARADAS]
        return False
    return ultimo is not None


def _auto_sync(cloud, bank, state: dict, now: datetime) -> None:
    """Sincroniza ontem e hoje sem pedido; depois de uma parada, retoma de onde ficou.

    `enviados` guarda o que ja esta na nuvem (identificador -> dia do banco), para nao gastar
    leituras do Firestore a cada minuto com o que nao mudou.
    """
    today = now.astimezone().date()
    yesterday = (today - timedelta(days=1)).isoformat()
    oldest = (today - timedelta(days=WINDOW_DAYS - 1)).isoformat()
    start = max(min(state.get("ate", yesterday), yesterday), oldest)
    end = today.isoformat()
    try:
        with bank.session() as session:
            items = fetch_statement(session, start, end)
            _update_balance(cloud, session, state, now)
        legacy: dict[str, str] = {}
        documents = build_transactions(items, start, end, cloud_owner(cloud), now, legacy)
        sent = {i: day for i, day in state.get("enviados", {}).items() if day >= start}
        state["enviados"] = sent
        count = 0
        pending = [i for i in documents if i not in sent]
        for first in range(0, len(pending), BATCH):
            chunk = pending[first : first + BATCH]
            count += _send(cloud, documents, legacy, chunk)
            for i in chunk:
                sent[i] = documents[i].get("dataBanco", documents[i]["data"])
        state["ate"] = end
        _queue_receipts(cloud, documents, state, today,
                        now if _comunicacao(state, now, True) else None)
        if count:
            cloud.add_log({"inicio": start, "fim": end, "solicitante": "automatica",
                           "estado": "concluido", "quantidade": count})
    except Exception:
        _comunicacao(state, now, False)
        log.exception("falha na sincronizacao automatica")


def _queue_receipts(cloud, documents: dict[str, dict], state: dict, today: date,
                    now: datetime | None) -> None:
    """Um recibo para cada entrada nova do banco.

    O que ja saiu fica em `recibos` (no disco) e no proprio pedido na nuvem, de identificador
    fixo: reiniciar, ou ate perder o estado local, nao imprime de novo. Vale o dia de hoje; o de
    ontem so se a rotina ja estava ligada ontem, para nao perder o que o banco lancou tarde.
    """
    yesterday = (today - timedelta(days=1)).isoformat()
    since = state.setdefault("recibos_desde", today.isoformat())
    days = {today.isoformat()} | ({yesterday} if since <= yesterday else set())
    printed = {i: day for i, day in state.get("recibos", {}).items() if day >= yesterday}
    state["recibos"] = printed
    for doc_id, tx in documents.items():
        day = tx.get("dataBanco", tx["data"])
        if (doc_id in printed or days.isdisjoint((day, tx["data"])) or tx["tipo"] != "receita"
                or impressora.is_invest_facil(tx)):
            continue
        cloud.queue_print(f"auto_{doc_id}", f"Recibo de {tx['descricao']}"[:120],
                          json.dumps(impressora.receipt(tx, now), ensure_ascii=False))
        printed[doc_id] = day


def _send(cloud, documents: dict[str, dict], legacy: dict[str, str], chunk: list[str]) -> int:
    existing = cloud.existing_transactions(chunk + [legacy[i] for i in chunk])
    new = {i: documents[i] for i in chunk if i not in existing and legacy[i] not in existing}
    if new:
        cloud.create_transactions(new)
    return len(new)


def _br(day: str) -> str:
    return date.fromisoformat(day).strftime("%d/%m/%Y")


def _execute(cloud, bank, state: dict, request: dict, now: datetime) -> None:
    cloud.set_request_state("executando")
    state.pop("aviso", None)
    sent = 0
    try:
        # Inclui hoje (parcial). Nunca alem: o extrato traz agendamentos futuros.
        today = now.astimezone().date().isoformat()
        end = min(request["fim"], today)
        if request["inicio"] <= end:
            with bank.session() as session:
                items = fetch_statement(session, request["inicio"], end)
                _update_balance(cloud, session, state, now)
            legacy: dict[str, str] = {}
            documents = build_transactions(
                items, request["inicio"], end, cloud_owner(cloud), now, legacy)
            ids = list(documents)
            for first in range(0, len(ids), BATCH):
                sent += _send(cloud, documents, legacy, ids[first : first + BATCH])
    except Exception:
        log.exception("falha na sincronizacao")
        _finish(cloud, state, request, "erro", "Falha ao sincronizar. Veja o log do computador.",
                sent)
        return
    _finish(cloud, state, request, "concluido", "Lancamentos de hoje sao parciais." if end == today else "", sent)


def _update_balance(cloud, session, state: dict, now: datetime) -> None:
    """Saldo informado pelo banco. Uma falha aqui nao perde os lancamentos.

    So grava quando muda, ou a cada 15 minutos para a tela mostrar que a consulta continua.
    """
    try:
        balance = session.balance()
        lines = [
            [str(c["section"])[:12], str(c["label"])[:60], str(c["amount"])]
            for c in balance.get("components", [])
        ][:30]
        stale = balance.get("freshness") != "fresh"
        text = json.dumps(lines, ensure_ascii=False)
        mark = _sha(f"{balance['available_balance']}|{stale}|{text}")
        last = state.get("saldo")
        if last and last["marca"] == mark and now - datetime.fromisoformat(last["em"]) < REFRESH:
            return
        cloud.save_balance(
            float(balance["available_balance"]), str(balance["observed_at"])[:40], stale, text)
        state["saldo"] = {"marca": mark, "em": now.isoformat()}
    except Exception:
        log.exception("falha ao atualizar o saldo")


def cloud_owner(cloud) -> str:
    return getattr(cloud, "uid", "agente")


def _finish(cloud, state, request, estado: str, message: str, count: int) -> None:
    cloud.set_request_state(estado, message, count)
    state.pop("aviso", None)
    cloud.add_log({
        "inicio": request["inicio"], "fim": request["fim"],
        "solicitante": request["solicitante"], "estado": estado, "quantidade": count,
    })
