# Sincronização com o Bradesco e gestão de usuários — desenho

Estado: **aguardando aprovação**.

## Intenção

A empresa quer ver no sistema contábil o extrato real do Bradesco, pedido por um botão ou por
rotina periódica, sem abrir nenhuma porta no computador que tem acesso ao banco, com login
Google e administração de usuários.

## Objetivos

- Login Google; só entra quem um administrador cadastrou.
- Dois administradores iniciais, que gerenciam os demais usuários.
- Pedido de sincronização por botão ou periódico, que fica pendente até ser atendido.
- Autorização por notificação nativa do Windows antes de qualquer consulta ao banco.
- Agente local leve, que só faz conexões de saída.
- Entrega por pull request, depois de testada.

## Fora do escopo

Pix ou qualquer operação que movimente dinheiro; Tailscale; migrar a hospedagem do app.

## Não pode acontecer

- Porta de entrada aberta no computador.
- Segredo, chave, e-mail pessoal, CNPJ ou dado bancário no repositório (ele é público).
- Transação duplicada, ou transação legítima descartada em silêncio.
- Consulta ao banco sem autorização.

## Abordagens consideradas

| Abordagem | Troca | Decisão |
|---|---|---|
| Agente local que consulta o Firestore | Sem porta aberta; há um atraso até o aviso | **Escolhida** |
| App chamando o computador pelo Tailscale | Imediato, mas deixa uma porta escutando | Descartada |
| App rodando no próprio computador | Menos peças, mas fica fora do ar com o PC desligado | Descartada |

## Fluxo

1. O app grava um pedido `pendente` (período, autor, validade).
2. O agente é executado pelo Agendador de Tarefas (no logon e a cada 1 minuto), consulta os
   pedidos e termina. Não há processo residente.
3. Havendo pedido, mostra a notificação com **Autorizar** e **Recusar** e espera.
4. Autorizado: se o serviço `IntegracaoBradesco` estiver parado, o agente o inicia e espera
   ficar pronto; consulta o extrato; envia; e **só para o serviço se foi o agente que iniciou**.
5. O pedido termina como `concluido`, `recusado`, `expirado` ou `erro`, visível no app.

Só uma execução do agente por vez.

## Usuários e dados

- Os dados passam de `users/{uid}/…` para um espaço único da empresa, `empresa/principal/…`.
  Os dados existentes são copiados por um script de migração, com simulação antes e sem apagar
  a origem.
- `membros`: papel `administrador`, `operador`, `leitor` ou `agente`, e ativo ou não.
  Administrador gerencia membros; operador lança, importa e pede sincronização; leitor só lê.
- Os dois primeiros administradores são cadastrados por um script de uso único, que recebe os
  e-mails como argumento.
- O último administrador ativo não pode ser removido nem rebaixado.
- **Sem senha própria:** o login é só Google, então não há troca de senha no primeiro acesso.
  Recomenda-se verificação em duas etapas nas contas.
- As regras do Firestore são a barreira real; a tela apenas as reflete.

## Identidade e poder do agente

- Entra com identidade própria (login anônimo do Firebase), que não tem acesso a nada até um
  administrador aprová-la como `agente`.
- Como `agente`: lê pedidos e agenda, muda o estado do pedido, cria o pedido periódico e cria
  transações `pendente`. Não altera nem apaga transações e não lê as demais coleções.
- Credencial guardada com DPAPI.
- No banco usa uma chave de cliente própria do serviço local, somente leitura.

## Pedido

- Campos fixos; qualquer outro é recusado pelas regras.
- Período de no máximo 31 dias, nunca no futuro; expira em 24 horas.
- No máximo um pedido em aberto por vez.
- A notificação mostra quem pediu e o período. Os botões levam um código de uso único gerado
  pelo agente, para que nenhuma página ou programa forje a autorização por um endereço conhecido.
- A rotina periódica é configurada no app (desligada ou diária). Como o app não tem
  agendador próprio, o agente cria o pedido quando vencer. Ele também pede autorização.

## Transações

- Entram como `pendente`, com `origem: extrato` e revisão pendente.
- Identificador determinístico: data, sentido, valor, descrição e a ordem entre iguais do
  mesmo dia. Sincronizar de novo não duplica, e duas iguais continuam sendo duas.
- O período é sempre consultado em dias inteiros.
- Coincidência com lançamento manual ou de arquivo é sinalizada para revisão, não descartada.

## Segurança do app existente

- Rotas `/api` passam a exigir token de login válido de um membro ativo, com limite de
  requisições.
- Erros deixam de registrar e-mail e identificador no console.
- Listagem de transações paginada, sem corte silencioso.
- A detecção de duplicidade da importação por arquivo deixa de descartar itens iguais.

## Testes

- Regras do Firestore no emulador, incluindo as tentativas negadas de cada papel.
- Agente com serviço Bradesco e Firestore simulados: autorizar, recusar, expirar, repetir,
  falha no meio, serviço já ligado.
- Rotas do app sem login, com não membro e com membro desativado.
- Nenhum teste automatizado contra o banco em produção.

## Depende de quem administra o Firebase

Ativar o login anônimo, publicar as regras, rodar a migração e o cadastro inicial e publicar
o app. O pull request traz o passo a passo; nada disso é feito por ele sozinho.

## Fica a cargo de quem constrói

Linguagem e empacotamento do agente (preferência: o menor consumo), telas de usuários e de
sincronização, e como emitir a chave de cliente para o agente (pode exigir ajuste no projeto
do serviço Bradesco).

## Alterações posteriores à aprovação (pedidas pelo dono)

- Fork próprio no GitHub em vez de pull request para o repositório original.
- Hospedagem própria, sem custo: o app roda no computador; Firebase no plano gratuito, em
  projeto próprio. Sem Cloud Run. Não há migração dos dados do projeto antigo.
- Os administradores iniciais são criados pelo console do Firebase (sem script nem chave).
- Só dias encerrados (até ontem) são sincronizados.
- Sem login anônimo: o agente entra com a conta Google de um administrador (substitui a
  seção "Identidade e poder do agente"; ele deixa de ter identidade de poder reduzido).
- Acesso apenas para duas pessoas.
