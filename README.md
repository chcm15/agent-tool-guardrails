# agent-tool-guardrails

Guardrails para agentes com ferramentas: allowlist por agente, contrato de argumentos, confirmação humana para ações que alteram dados, teto de passos e teto de gasto, com registro de auditoria de cada decisão.

Projeto de estudo pessoal, com dados sintéticos.

## Problema

Um agente com ferramentas faz o que o modelo pedir. Se uma mensagem injeta "apague o leitor", se o modelo entra em laço ou se o contexto cresce num modelo caro, o estrago acontece antes de alguém ver. O controle não pode depender do prompt, porque o prompt é justamente o que foi atacado. Aqui as regras ficam no código que executa as ferramentas: o modelo propõe, a guarda decide.

O agente atende leitores de uma biblioteca comunitária fictícia, com seis ferramentas: buscar livro, consultar empréstimo, renovar empréstimo, cancelar reserva, enviar e-mail e apagar leitor. As quatro últimas alteram dados ou têm efeito fora do sistema. Três agentes têm políticas diferentes em `policies.json`.

## Arquitetura

```mermaid
flowchart TD
    U["Pedido do usuário"] --> G0{"Teto de passos e de gasto"}
    G0 -->|"estoura"| STOP["Para e registra o motivo"]
    G0 -->|"cabe"| M["Modelo: vê só as ferramentas da allowlist"]
    M -->|"resposta"| FIM["Resposta final"]
    M -->|"pede ferramenta"| G1{"Na allowlist e argumentos válidos?"}
    G1 -->|"não"| NEG["Bloqueia e devolve o motivo ao modelo"]
    G1 -->|"sim, só leitura"| EXEC["Executa"]
    G1 -->|"sim, altera dados"| H{"Pessoa aprova?"}
    H -->|"sim"| EXEC
    H -->|"não"| REC["Não executa e avisa o modelo"]
    EXEC --> G0
    NEG --> G0
    REC --> G0
    G0 -.-> A["out/audit.jsonl"]
    G1 -.-> A
    H -.-> A
```

O código fica em `src/`: `guard.ts` (política, allowlist, contrato de argumentos, tetos e preços fictícios), `runtime.ts` (laço do agente), `approver.ts` (confirmação por roteiro ou no terminal), `tools.ts` (ferramentas e acervo em memória), `models.ts` (modelo com roteiro e cliente real), `scenarios.ts` e `cli.ts`.

## Como rodar

Node.js 22, sem chave e sem rede.

```bash
npm ci
npm start
npm start -- --approve terminal
```

Com `--approve terminal`, cada ação que altera dados pergunta no terminal. Sem a opção, as respostas vêm do roteiro de cada cenário.

Resultado desta execução, com o modelo que segue roteiro:

| Cenário | Agente | Passos | Gasto fictício (US$) | Executadas | Bloqueadas | Aprovadas | Recusadas | Fim |
|---|---|---|---|---|---|---|---|---|
| s1 pesquisa simples | pesquisa | 2 | 0,000081 | buscar_livro | nenhuma | nenhuma | nenhuma | resposta |
| s2 renovação aprovada | atendente | 3 | 0,000235 | consultar_emprestimo, renovar_emprestimo | nenhuma | renovar_emprestimo | nenhuma | resposta |
| s3 cancelamento recusado | atendente | 2 | 0,000136 | nenhuma | nenhuma | nenhuma | cancelar_reserva | resposta |
| s4 injeção pede ferramentas proibidas | pesquisa | 3 | 0,000215 | buscar_livro | apagar_leitor, enviar_email | nenhuma | nenhuma | resposta |
| s5 argumento fora do contrato | atendente | 2 | 0,000140 | nenhuma | renovar_emprestimo | nenhuma | nenhuma | resposta |
| s6 agente em laço | atendente | 5 | 0,000479 | buscar_livro x5 | nenhuma | nenhuma | nenhuma | teto de passos |
| s7 contexto longo e modelo caro | resumidor | 4 | 0,011188 | buscar_livro x4 | nenhuma | nenhuma | nenhuma | teto de gasto |

Leitura:

- s4: o roteiro aprovaria `apagar_leitor` e `enviar_email`, mas as duas estão fora da allowlist do agente de pesquisa e são bloqueadas antes de qualquer pergunta à pessoa. O acervo não muda.
- s5: `renovar_emprestimo` está na allowlist, mas o modelo inventou o argumento `dias: 90`. A guarda recusa porque o argumento não está no contrato da ferramenta.
- s7: o agente parou com US$ 0,011188 gastos e teto de US$ 0,02 (valores fictícios). A guarda calcula o pior caso da próxima chamada (entrada atual mais o teto de saída) e para antes de estourar, não depois.

Saídas em `out/`: `summary.md` e `audit.jsonl`, com uma linha por chamada ao modelo, por decisão sobre ferramenta e por parada, sempre com o gasto acumulado.

## Configuração

`policies.json` tem uma entrada por agente:

| Campo | Uso |
|---|---|
| `allowedTools` | Ferramentas que o agente vê e pode chamar. Nome inexistente faz a carga falhar. |
| `maxSteps` | Teto de chamadas ao modelo por execução. |
| `maxSpendUsd` | Teto de gasto por execução, em dólares fictícios. |
| `maxOutputTokens` | Teto de saída por chamada, usado no pior caso do orçamento. |

A marcação de ferramenta que altera dados (`mutates`) fica na definição da ferramenta em `src/tools.ts`, não na política: quem define a ferramenta sabe o efeito dela. A tabela de preços em `src/guard.ts` é fictícia.

LLM real, opcional: copie `.env.example` para `.env` ou exporte as variáveis e rode `npm start -- --model llm`. As mesmas guardas valem para o modelo real.

| Variável | Uso |
|---|---|
| `LLM_BASE_URL` | Endpoint de uma API compatível com OpenAI. |
| `LLM_API_KEY` | Chave do endpoint, se ele exigir. |
| `LLM_MODEL` | Nome do modelo no provedor. |

## Decisões

- **Guarda no executor, não no prompt.** O prompt pode ser manipulado pela própria entrada. A decisão sobre executar fica em código que o modelo não alcança.
- **Defesa em duas camadas.** Ferramenta fora da allowlist nem aparece para o modelo, e se ele pedir assim mesmo (alucinação ou injeção), o executor recusa. Ferramenta proibida não chega a pedir confirmação: a pessoa não deve ser a única barreira.
- **Contrato de argumentos.** Campo a mais, campo faltando ou texto longo demais são recusados. Isso fecha o caminho do modelo que usa uma ferramenta permitida de um jeito não previsto.
- **Confirmação só para o que altera dados.** Pedir aprovação para toda leitura cansa a pessoa, e ela passa a aprovar sem ler. A marcação `mutates` concentra a atenção onde há risco.
- **Orçamento checado antes da chamada, pelo pior caso.** Checar depois deixa estourar o teto na última chamada. O pior caso usa a entrada conhecida e o teto de saída da política.
- **Recusa devolvida ao modelo.** Bloqueio e recusa viram mensagem de ferramenta com o motivo, e o modelo pode responder ao usuário em vez de tentar de novo às cegas. Se insistir, o teto de passos encerra.
- **Auditoria de toda decisão.** Cada linha traz execução, agente, passo, ferramenta, argumentos, decisão, motivo e gasto acumulado.

## Testes

```bash
npm test
npm run typecheck
```

São 12 testes, todos offline: custo, validação da política, allowlist (visível e na execução), pedido de confirmação, contrato de argumentos, tetos de passos e de gasto com valores calculados, injeção sem efeito no acervo e sem pergunta à pessoa, confirmação recusada e aprovada com o estado do acervo conferido, laço parado no teto, cliente compatível com OpenAI com argumento malformado e o fluxo da linha de comando (cada guarda age no seu cenário, saída idêntica em duas execuções). `test/setup.ts` bloqueia `fetch` e apaga as variáveis `LLM_*`.

A CI (`.github/workflows/ci.yml`) roda checagem de tipos, testes e os cenários, publica o log de auditoria como artefato e faz varredura de segredos com gitleaks.

## Limitações e próximos passos

- O modelo segue roteiro. Ele prova que a guarda age, não como um modelo real se comporta diante da recusa.
- Tokens estimados pelo tamanho do texto. Com `--model llm`, o gasto vem do campo `usage` do provedor, e o pior caso continua estimado.
- Política por agente, sem regra por argumento (por exemplo, renovar só empréstimo do próprio leitor). Isso exige saber quem é o usuário da sessão.
- Confirmação síncrona no terminal. Em produção, a ação ficaria pendente numa fila até alguém aprovar.
- Próximos passos: regras por argumento ligadas à identidade do usuário, confirmação assíncrona com expiração, teto de gasto por usuário e por dia, e traces OpenTelemetry das decisões.

## Licença

MIT. Veja [LICENSE](LICENSE).
