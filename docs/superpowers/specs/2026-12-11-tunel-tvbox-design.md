# Túnel no TV box: aviso em tempo real e impressão

Data: 2026-12-11. Situação: aprovado e em construção.

## Intenção

Hoje a tarefa `ContabilSync` roda no PC a cada 1 minuto para atender a fila de impressão e os
pedidos de sincronização. O TV box passa a escutar a plataforma o tempo todo, avisar o PC na
hora e imprimir no lugar do PC.

## Objetivos

- Pedido de sincronização começa a ser tratado em poucos segundos.
- Impressão sai em poucos segundos, mesmo com o PC desligado.
- Banco, certificado e credenciais continuam só no PC.

## Fora do escopo

- Mudar `IntegracaoBradesco` ou `FinancasApi` (continuam só em `127.0.0.1`).
- Mudar a autorização no Windows: o que hoje pede **Autorizar** continua pedindo.
- Pix.

## Não pode acontecer

- O box guardar a conta de administrador, chave do banco ou certificado.
- O PC abrir conexão com o box.
- O aviso do box levar dados ou conceder qualquer permissão.
- O mesmo recibo sair duas vezes.

## Equipamentos (2026-12-11)

| Item | Endereço |
|---|---|
| TV box Proeletronic PROSB3000, Android 10, armeabi-v7a, com Google Play Services | 10.0.0.163 |
| PC (Ethernet, rede Privada) | 10.0.0.148 |
| Impressora térmica 80 mm, ESC/POS | 10.0.0.169:9100 |

Os três precisam de IP reservado no roteador.

O firmware do box é fraco: `userdebug`, ADB pela rede na porta 8989 como root e sem autorização,
SELinux permissivo, sem criptografia, correções de 12/2019. O box é tratado como não confiável.

## Caminhos considerados

| Caminho | Troca | Decisão |
|---|---|---|
| A. Box escuta e imprime; avisa o PC por uma requisição | Imprime com o PC desligado; o PC ganha uma porta na rede local | **Escolhido** |
| B. PC escuta em tempo real, sem box | Mais simples e seguro; impressão depende do PC | Recusado |
| C. PC mantém conexão aberta com o box | Sem porta no PC | Recusado: o PC não deve conectar no box |

## Funcionamento

```
Firebase ──tempo real──> TV box ──ESC/POS──> impressora
                            └──POST /verificar──> PC ──> IntegracaoBradesco ──> Bradesco
```

### App no box (Kotlin, nativo)

- Serviço em primeiro plano, inicia com o aparelho e reconecta sozinho.
- Escuta `sincronizacao/pedido`. Pedido novo em `pendente`: envia o aviso ao PC. Falhou o envio:
  tenta de novo com intervalo crescente, até 4 minutos.
- Envia também um aviso a cada minuto: é o que dispara a sincronização automática.
- Sobe junto com o aparelho; sem rede, continua tentando e religa quando ela volta.
- Ao ligar, abre o ISIC Lite (`com.intelbras.isiclite`) em primeiro plano. Exige a permissão de
  sobreposição, concedida por adb, e a proteção de tela desligada.
- Escuta `impressoes` com `estado == pendente`, do mais antigo para o mais novo:
  1. muda para `imprimindo` em uma transação (exige servidor; só um consegue);
  2. converte e envia à impressora, com limite de tempo;
  3. grava `impresso` (apagando `conteudo`) ou `erro` com a mensagem.
- Mantém o comportamento de `agent/contabil_agent/impressora.py`: mesmos bytes ESC/POS, descarte
  de caracteres de controle, limite de 1500 linhas, expiração em 24 h, mesmas mensagens.
- Cache do Firestore em disco desligado; nada de conteúdo de recibo em log; `allowBackup=false`.
- Tela única de estado: conectado, última impressão, último aviso ao PC.

### Escuta no PC

- Novo comando do agente, iniciado no logon do usuário, ouvindo só em `10.0.0.148:9191`.
- Aceita apenas `POST /verificar`. Não lê corpo nem parâmetros. Responde 204 sem conteúdo.
- Ação única: disparar o `verificar` do agente, em **processo separado**
  (o mutex de instância única só é solto quando o processo termina).
- Aviso que chega durante uma execução gera mais uma execução ao final; vários viram um só.
  No máximo uma execução disparada por aviso a cada 5 s.
- Tempo limite curto por conexão, para um cliente lento não travar a escuta.
- Firewall do Windows: entrada na porta 9191 só do IP do box, só no perfil Privado. Criar a
  regra exige Administrador uma vez.
- Sem senha no aviso: quem imitar o box só consegue antecipar uma verificação.
- A tarefa de 1 minuto `ContabilSync` fica **desativada** (feito em 2026-12-11, a pedido). O PC
  só consulta a plataforma quando o box avisa.

### Identidade do box

- Usuário próprio no Firebase (e-mail e senha aleatória), com o UID fixado nas regras. O box
  guarda só a sessão. Exige ativar o provedor E-mail/senha no console.
- `isImpressora()` permite somente: ler `sincronizacao/pedido`; listar e ler `impressoes`; fazer
  as mesmas transições de estado que o agente faz hoje. Nada mais.
- As pessoas continuam entrando só com Google; outro usuário de e-mail e senha não acessa nada.
- Revogar: desativar o usuário no console.

### Sincronização automática (pedido de 2026-12-11)

- A cada aviso o PC sincroniza ontem e hoje, **sem pedir Autorizar**. Depois de uma parada,
  retoma do último dia sincronizado (até 31 dias).
- A rotina diária deixa de existir. Pedidos manuais continuam pedindo autorização.
- Para não gastar a cota do Firebase, o agente lembra o que já enviou, o saldo só é gravado
  quando muda (ou a cada 15 min) e a tela recebe apenas os lançamentos novos.

### Recibos automáticos (pedido de 2026-12-11)

- Um recibo por **entrada nova do banco** no dia. Nada de Invest Fácil, nem a rentabilidade.
- O agente cria `impressoes/auto_<lançamento>` uma única vez; o registro na nuvem e o
  `estado.json` impedem repetir depois de reiniciar.
- Impressora sem resposta: o recibo automático continua na fila (até 24 h). Limite conhecido: se
  a impressora aceitar os dados sem papel, o app não tem como saber.
- Impressões manuais feitas pelo site não são descontadas.

### Mudanças na plataforma e no agente

- `firestore.rules`: `isImpressora()`, com testes de que ele não lê nem grava o resto.
- `src/services/impressao.ts`: textos "Sai em até 1 minuto" e "computador dela", e o tempo de
  espera.
- PC: remover `impressora` de `config.json`, para a impressão ficar só no box.

## Entrega

1. App, escuta, regras e testes, sem publicar.
2. Publicar regras e site (com sua confirmação).
3. Instalar o app no box e testar com a impressora.
4. Desligar a impressão no PC.
5. Fechar o ADB pela rede e conferir depois de reiniciar o box. **Se o firmware não permitir,
   parar e decidir com você** antes de deixar em uso.

Voltar atrás: `Enable-ScheduledTask ContabilSync`, restaurar `impressora` no `config.json` e
desativar o usuário do box.

A chave de assinatura do APK fica no PC, fora do repositório.

## Como saber que deu certo

- Impressão e aviso de sincronização em menos de 5 s.
- Lançamento novo do banco aparece na tela em cerca de 1 minuto, sem recarregar.
- Com o PC desligado, a impressão sai.
- Com o box desligado, nada é consultado: pedidos aguardam e a plataforma mostra o computador
  como desligado.
- Reiniciar o box ou derrubar a rede não duplica recibo e a escuta volta sozinha.
- Porta 8989 do box fechada após reiniciar.

## Fica com quem for construir

Estrutura do projeto Android, versão das bibliotecas, forma de provisionar a sessão no box e
como iniciar a escuta no Windows. Validar cedo: Firebase Android SDK com o banco nomeado neste
aparelho, e HTTP sem TLS liberado só para o IP do PC.
