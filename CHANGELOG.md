# Histórico de alterações

Alterações relevantes de cada versão. Formato inspirado em [Keep a Changelog](https://keepachangelog.com/pt-PT/1.1.0/); numeração segundo [SemVer](https://semver.org/lang/pt-PT/).

A aplicação, as regras clínicas (`src/clinicalRules.json`) e os dados de cobertura (`src/geneCoverage.json`) têm **versões independentes**. O rodapé da aplicação mostra a versão da aplicação e a das regras.

---

## [2.0.5] — 2026-11-11

Distribuída com **regras clínicas v1.10.0** e **dados de cobertura v1.0.2** (sem alterações).

### Corrigido
- **Evidência ClinPGx no painel de farmacogenómica.** A "Evidência por gene" devolvia sempre erro 502: a função `api/clinpgx.js` tentava três endereços adivinhados de uma API em beta, nenhum dos quais existia. Passa a usar a API REST documentada do ClinPGx (`https://api.clinpgx.org/v1`, Swagger em <https://api.clinpgx.org/swagger/>): procura o gene pelo símbolo HGNC e conta as anotações de guidelines por fonte (CPIC, DPWG…), as anotações clínicas por nível de evidência (1A–4) e as anotações de rótulos de medicamentos por agência (EMA, FDA…). Por exemplo, DPYD: 10 anotações de guidelines, 83 anotações clínicas e 12 de rótulos. "Abrir origem" continua a abrir a pesquisa do gene no ClinPGx.
- Um gene que o ClinPGx não conhece mostra "Sem entrada ClinPGx encontrada", em vez de erro. Se uma das contagens falhar, as restantes são mostradas e essa fica "indisponível".
- O ClinPGx pede no máximo 2 pedidos por segundo. A função espaça os seus pedidos 500 ms, e as respostas completas ficam em cache na CDN da Vercel durante 24 h. Uma consulta demora em geral 3–5 s, por isso o navegador espera agora até 15 s por ela (antes 8 s) e a função tem `maxDuration` de 15 s.

### Segurança e privacidade
- Ao ClinPGx continua a ser enviado apenas o símbolo do gene. Nas consultas seguintes vai também o identificador do gene, que vem da resposta do próprio ClinPGx. A função recusa, sem contactar o ClinPGx, qualquer valor que não tenha a forma de um símbolo de gene. O navegador continua a comunicar só com `/api/*` (`connect-src 'self'`).

### Testes
- Novo `api/clinpgx.test.js` (22 testes): endpoints documentados, envio apenas do símbolo, espaçamento dos pedidos, respostas completas, parciais e vazias, e falhas a montante (502, 429, 504).

---

## [2.0.4] — 2026-11-11

Distribuída com **regras clínicas v1.10.0** e **dados de cobertura v1.0.2**. Reúne as alterações da 2.0.3 e a regra de meningioma integrada no repositório a 2026-11-05 (PR #3), que ficou de fora da etiqueta v2.0.3.

### Adicionado
- Regra clínica **Meningioma — graduação OMS CNS5 e estratificação de risco** (`snc-meningioma`): recomenda o **painel de ADN alargado (1021 genes)**. Fundamento: o painel de 188 genes não avalia 1p, 14q nem 18q, tem apenas pontos dispersos em 22q e 6q e cobre só o exão 9 de *NF2*, pelo que os meningiomas sequenciados nele ficavam com perfil cromossómico inconclusivo e com recomendação de repetição no 1021. O 1021 cobre TERTp, *CDKN2A/B* (CNV), *NF2* completo, *AKT1*, *SMO*, *TRAF7*, *KLF4* e o perfil de número de cópias genómico.
- A regra é avaliada antes da regra de gliomas, para que "Meningioma do SNC" ou "Tumor cerebral meningioma" não sejam encaminhados para o perfil de glioma.

### Nota sobre versões
- A regra de meningioma entrou no repositório com a indicação "regras v1.9.0, por publicar", e a 2.0.3 foi publicada também com regras v1.9.0, mas sem essa regra. Para que cada número corresponda a um único conteúdo, as regras passam a v1.10.0: as regras da 2.0.3 mais a de meningioma.

---

## [2.0.3] — 2026-11-11

Distribuída com **regras clínicas v1.9.0** e **dados de cobertura v1.0.2**, alinhadas com a revisão de 2026-11-11 do documento institucional de selecção de painéis.

### Regras clínicas (v1.9.0)
- Nova regra **Suspeita de polipose / neoplasias colorretais síncronas — estudo do tumor** (domínio tumores sólidos): recomenda o painel de 1021 genes (APC com CDS completo, incluindo a MCR, e MUTYH). Indica que o resultado tumoral não substitui o teste germinativo em sangue.
- Carcinoma colorretal: nova ressalva sobre a cobertura parcial de APC no 188 (exão 7 e ~6% do exão 16; MCR só parcial, sem o codão 1309) e de SMAD4 (exão 9). Um negativo nestes genes não é informativo.
- Carcinoma da mama: no carcinoma lobular, se o estado de CDH1 for necessário, usar o 1021 (no 188 só o exão 6 está capturado).
- CCR hereditário e polipose (germinativo): se houver tecido tumoral, o estudo somático deve usar o 1021.
- Recomendador: novo contexto **polipose / síncronos**. Sem domínio seleccionado, a polipose e a suspeita de Lynch continuam a levar às regras germinativas.

### Cobertura e catálogo
- Painel de 188 genes: notas de cobertura em APC (exão 16 parcial, codão 1309 não avaliado) e CDH1. Nova limitação que lista os supressores com cobertura parcial: APC, CDH1, NF2, ARID1A, SMARCA4, RNF43, SMAD4, NF1 e PTCH1.
- Painel de 1021 genes: nova indicação para suspeita de polipose / neoplasias colorretais síncronas.

### Segurança e privacidade
- A nota **Acerca e privacidade** e a introdução da consulta de evidência passam a indicar o ClinPGx (painel de farmacogenómica) e o que é enviado a cada base: só o símbolo do gene ao CIViC e ao ClinPGx. A alteração e o tipo tumoral só se destinam ao OncoKB, inactivo sem licença.
- A página deixa de poder ser incorporada noutros sites (`frame-ancestors 'none'`). O ePM mostra o endereço como texto e não o incorpora.

---

## [2.0.2] — 2026-10-16

### Alterado
- Rodapé: a autoria passa a indicar apenas o nome do autor, sem afiliação institucional.

---

## [2.0.1] — 2026-10-16

Distribuída com **regras clínicas v1.8.1** e **dados de cobertura v1.0.1** (sem alterações).

### Segurança e privacidade
- Retirados o logótipo e a sigla institucional do cabeçalho e do título da página, até à autorização formal de utilização da marca.
- Removido o Vercel Web Analytics: a página deixa de enviar pedidos de telemetria e não usa cookies.
- Nova secção **Acerca e privacidade** no rodapé: responsável, finalidade, alojamento, dados tratados e contacto.
- Aviso "não introduzir dados identificativos de doentes" na pesquisa, no recomendador e na consulta de evidência.
- Cabeçalhos de segurança: Content-Security-Policy, X-Content-Type-Options, Referrer-Policy e Permissions-Policy. A incorporação em iframe não é bloqueada, para não interromper a ligação ao ePM.

---

## [2.0.0] — 2026-10-09

Distribuída com **regras clínicas v1.8.1** e **dados de cobertura v1.0.1** (ambos revistos a 2026-09-21).

### Alterações incompatíveis
- O painel hematológico `dna-rna-hemato` foi dividido nos seus dois componentes, que são pedidos e reportados em separado: `dna-hemato` (208 genes — mutações, CNV e fusões por ADN) e `rna-hemato` (94 genes — fusões por RNA). Ligações ou selecções guardadas com o identificador antigo deixam de funcionar.
- Símbolos de genes actualizados para a nomenclatura HGNC actual em todos os painéis (54 renomeações, p. ex. MLL → KMT2A, H3F3A → H3-3A, MRE11A → MRE11, WHSC1 → NSD2). Os nomes antigos continuam pesquisáveis.

### Adicionado
- **Cobertura por gene** no painel de 188 genes: CDS completo, exões dirigidos, só parceiro de fusão, promotor ou não reportado, com regiões e transcrito de referência.
- **ADN ou ADN + RNA** — cada entidade hematológica explica, no recomendador, porque precisa de um ou dos dois componentes.
- Classificação dos painéis por **estratégia analítica** (focado, compreensivo, fusão, hematologia, germinativo, farmacogenómica).
- Selector de domínio no recomendador e aviso clínico permanente no rodapé.
- Novas regras e alinhamento com o documento institucional de selecção de painéis (regras v1.0.0 → v1.8.1): colangiocarcinoma, tumores pediátricos, glândulas salivares, CPNPC em estudo único compreensivo, neoplasias com eosinofilia, Waldenström, histiocitoses e predisposição mieloide hereditária, entre outras.
- Testes automáticos (Vitest): motor de regras, aliases, cobertura, integridade dos painéis e das regras, e endpoints de API.
- *Error boundary* global com diagnóstico copiável.
- Metadados de citação (`CITATION.cff`) e este histórico.

### Alterado
- Painel de 188 genes actualizado com a lista completa do fornecedor e o componente PGx.
- Amostras hematológicas: sangue periférico ou medula óssea em EDTA, conforme a validação do fornecedor; tecido em FFPE requer validação interna.
- Modais extraídos para componentes próprios; licença Apache 2.0.
- A versão mostrada no rodapé passa a ser lida de `package.json`.

### Corrigido
- **CIViC** — consulta reparada após a mudança do schema GraphQL (API v2), com *timeout*.
- **OncoKB** — sem licença institucional, a aplicação explica que o serviço está indisponível em vez de falhar em silêncio.
- **Promotor TERT** — os hotspots C228T e C250T estão cobertos no painel de 188 genes; a ressalva dizia o contrário.
- **Linfomas** — a regra afirmava que o RNA confirmava *double/triple hit*; BCL2 e BCL6 não têm cobertura de fusão e a avaliação exige FISH.
- **Nomenclatura** — MECOM listado como EVI1 no componente de ADN; aliases MRTF invertidos; alias `MAL` que desviava para outro gene.

### Segurança
- Dependências actualizadas: `npm audit` sem vulnerabilidades.

---

## [1.0.0] — 2026-05-20

Primeira versão com motor de regras clínicas: catálogo de painéis, pesquisa multigene com aliases, recomendador por tipo tumoral, contexto e objectivos, comparador de painéis e justificação NGS exportável.

[2.0.5]: https://github.com/rbleite/Genes_panel/compare/v2.0.4...v2.0.5
[2.0.4]: https://github.com/rbleite/Genes_panel/compare/v2.0.3...v2.0.4
[2.0.3]: https://github.com/rbleite/Genes_panel/compare/v2.0.2...v2.0.3
[2.0.2]: https://github.com/rbleite/Genes_panel/compare/v2.0.1...v2.0.2
[2.0.1]: https://github.com/rbleite/Genes_panel/compare/v2.0.0...v2.0.1
[2.0.0]: https://github.com/rbleite/Genes_panel/compare/ddd743f...v2.0.0
[1.0.0]: https://github.com/rbleite/Genes_panel/tree/ddd743f
