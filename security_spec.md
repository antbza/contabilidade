# Firestore Security Specification — Sistema Inteligente de Gestão Contábil

## 1. Access Model & Data Ownership
- Single-tenant per authenticated Firebase user, strictly isolated under `/users/{userId}/...`.
- Every operation requires an authenticated user with a verified email (`request.auth != null && request.auth.token.email_verified == true`) whose `request.auth.uid == userId`.
- Every document stores `ownerId == request.auth.uid`, immutable after creation.
- Default-deny catch-all at the root blocks all unknown paths and collections.

## 2. Field Invariants & Immutability
- **Transactions** (`/users/{userId}/transactions/{transactionId}`):
  - `ownerId`, `origem` (`manual` | `extrato`), `criadoEm`, and `createdAt` are immutable after creation so manual vs. imported origin can never be forged or overwritten.
  - `valor` must be strictly positive (`> 0 && <= 1000000000`).
  - `data` must match ISO `YYYY-MM-DD`.
  - `tipo` must be `receita` or `despesa`.
  - `formaPagamento` must be in the approved payment method enum.
  - `status` must be `confirmado` or `pendente`.
  - `historicoAlteracoes` is bounded to max 30 entries.
- **Categories** (`/users/{userId}/categories/{categoryId}`):
  - `ownerId`, `criadoEm`, `createdAt` immutable.
  - `tipo` in `['receita', 'despesa']`.
- **Financial Accounts** (`/users/{userId}/accounts/{accountId}`):
  - `ownerId`, `criadoEm`, `createdAt` immutable.
  - `tipoConta` in `['corrente', 'poupanca', 'caixa', 'investimento', 'cartao', 'outros']`.
  - `saldoInicial` bounded within `[-1000000000, 1000000000]`.
- **Imports** (`/users/{userId}/imports/{importId}`):
  - `ownerId`, `enviadoEm`, `createdAt` immutable.
  - `movimentacoesExtraidas` bounded to max 500 items.
- **Team Users** (`/users/{userId}/teamUsers/{memberId}`):
  - `ownerId`, `criadoEm`, `createdAt` immutable.
- **Preferences** (`/users/{userId}/settings/preferences`):
  - Only document ID `'preferences'` is allowed.
  - `ownerId` immutable.

## 3. Adversarial Test Plan ("Dirty Dozen" Payloads)
1. **Cross-user read**: User B attempts `get`/`list` on `/users/userA/transactions`. Expected: DENY (`request.auth.uid != userId`).
2. **Unverified email write**: Authenticated user with `email_verified == false` attempts create on `/users/uid/transactions`. Expected: DENY.
3. **Origin tampering**: User updates a transaction from `origem: 'extrato'` to `origem: 'manual'`. Expected: DENY (`origem` is not in update `affectedKeys()`).
4. **Owner spoofing**: User creates transaction under `/users/userA/transactions` with `ownerId: 'userB'`. Expected: DENY (`ownerId == userId`).
5. **Negative or zero amount**: User submits transaction with `valor: -50` or `valor: 0`. Expected: DENY.
6. **Invalid date string**: User submits `data: '99/99/2026'` or `'invalid'`. Expected: DENY (regex `^[0-9]{4}-[0-9]{2}-[0-9]{2}$`).
7. **Unbounded description / payload bloat**: User submits `descricao` of 5,000 chars or `historicoAlteracoes` with 100 items. Expected: DENY.
8. **Extra undeclared field injection**: User creates transaction with `isAdmin: true` or `extraField: 1`. Expected: DENY (`hasOnly`).
9. **Timestamp spoofing**: User passes client-forged `createdAt` not matching `request.time`. Expected: DENY.
10. **Invalid payment method enum**: User sets `formaPagamento: 'crypto'`. Expected: DENY.
11. **Path traversal / bad document ID**: User creates `/users/uid/transactions/..%2Fevil` or empty/oversized ID. Expected: DENY (`isValidId`).
12. **Arbitrary settings document creation**: User creates `/users/uid/settings/otherDoc`. Expected: DENY (`settingId == 'preferences'`).

## Conciliação, comprovantes e contrapartes

- Vínculo entre manual e bancário só é aceito se os dois lados apontarem um para o outro.
- `comprovantes`: leitura por membros; criação e exclusão por operador/administrador; sem alteração;
  PDF, JPEG, PNG ou WEBP de até 716800 bytes; o app apenas baixa o arquivo, nunca o renderiza.
- `comprovantesPix`: um documento por identificação Pix, impedindo repetição.
- `contrapartes`: leitura por membros; escrita por operador/administrador, com campos limitados.
- O conteúdo do rateio e a assinatura do arquivo são validados no cliente, não nas regras.
