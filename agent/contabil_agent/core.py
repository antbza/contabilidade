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

log = logging.getLogger("contabil_agent")

RENOTIFY = timedelta(minutes=30)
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
        if not start <= day <= end or amount == 0 or section == "extratoLancamentosFuturos":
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
        items.extend(
            item for item in session.statement(low, high)
            if low <= str(item["posted_at"])[:10] <= high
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


def run_cycle(cloud, bank, ui, state: dict, now: datetime,
              auto_approve: frozenset[str] = frozenset()) -> None:
    """Uma verificacao: heartbeat, rotina periodica e, se houver, o pedido.

    `auto_approve` lista e-mails (configurados so neste computador) cujos pedidos manuais rodam
    sem o aviso do Windows. O e-mail do pedido e conferido pelas regras do Firestore: so quem
    esta logado com ele consegue criar um pedido com esse solicitante.
    """
    request = cloud.get_request()
    is_open = bool(
        request and request["estado"] in ("pendente", "executando") and request["expiraEm"] > now
    )
    last = (cloud.get_agent_status() or {}).get("ultimaPeriodica", "")
    schedule = cloud.get_schedule()
    local = now.astimezone()
    today = local.date().isoformat()
    if (
        schedule and schedule.get("ativa") and not is_open
        and local.hour >= schedule["hora"] and last != today
    ):
        yesterday = local.date() - timedelta(days=1)
        start = yesterday - timedelta(days=schedule["dias"] - 1)
        cloud.create_periodic(start.isoformat(), yesterday.isoformat(), now + timedelta(hours=23))
        last = today
        request = cloud.get_request()
        is_open = True
    cloud.heartbeat(last)

    if not is_open or request["estado"] != "pendente":
        state.pop("aviso", None)
        return

    if request.get("origem") == "manual" and str(request["solicitante"]).lower() in auto_approve:
        _execute(cloud, bank, state, request, now)
        return

    key = str(request["criadoEm"])
    notice = state.get("aviso")
    if notice and notice["pedido"] == key:
        if notice.get("decisao") == "recusar":
            _finish(cloud, state, request, "recusado", "Recusado no computador.", 0)
            return
        if notice.get("decisao") == "autorizar":
            _execute(cloud, bank, state, request, now)
            return
        if now - datetime.fromisoformat(notice["em"]) < RENOTIFY:
            return
    nonce = secrets.token_urlsafe(24)
    state["aviso"] = {"pedido": key, "codigo": _sha(nonce), "em": now.isoformat()}
    ui.notify(
        "Sincronizar com o Bradesco?",
        f"Pedido de {request['solicitante']}: {_br(request['inicio'])} a {_br(request['fim'])}",
        nonce,
    )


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
                _update_balance(cloud, session)
            legacy: dict[str, str] = {}
            documents = build_transactions(
                items, request["inicio"], end, cloud_owner(cloud), now, legacy)
            ids = list(documents)
            for first in range(0, len(ids), BATCH):
                chunk = ids[first : first + BATCH]
                existing = cloud.existing_transactions(chunk + [legacy[i] for i in chunk])
                new = {i: documents[i] for i in chunk
                       if i not in existing and legacy[i] not in existing}
                if new:
                    cloud.create_transactions(new)
                    sent += len(new)
    except Exception:
        log.exception("falha na sincronizacao")
        _finish(cloud, state, request, "erro", "Falha ao sincronizar. Veja o log do computador.",
                sent)
        return
    _finish(cloud, state, request, "concluido", "Lancamentos de hoje sao parciais." if end == today else "", sent)


def _update_balance(cloud, session) -> None:
    """Saldo informado pelo banco. Uma falha aqui nao perde os lancamentos."""
    try:
        balance = session.balance()
        lines = [
            [str(c["section"])[:12], str(c["label"])[:60], str(c["amount"])]
            for c in balance.get("components", [])
        ][:30]
        cloud.save_balance(
            float(balance["available_balance"]), str(balance["observed_at"])[:40],
            balance.get("freshness") != "fresh", json.dumps(lines, ensure_ascii=False))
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
