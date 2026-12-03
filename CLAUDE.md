# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## O que é

Limite Oficial (limiteoficial.com.br): site estático de seleção de produtos com compra na Amazon (link de afiliado). Sem framework, sem build, sem `package.json` (só Node puro, sem dependências, para a varredura).

## Arquitetura

- **`index.html` + `style.css` + `app.js` é tudo do site**. O catálogo fica em `app.js`, no bloco `const PRODUTOS = [ {g, c, nome, link, img} ]` — um produto por linha. `g` = homem/mulher/tech, `c` = categoria. Produto novo = uma linha no array; para tirar um produto, apague a linha dele. Não renomeie nem reformate o bloco PRODUTOS, senão `verificar-produtos.js` quebra.
- **`verificar-produtos.js`**: varredura diária que confere se cada link da Amazon ainda está no ar. Produto sinalizado indisponível em 2 varreduras seguidas é removido do `app.js` (a lista de sinalizados fica em `varredura-pendentes.json`, commitado). Gera `relatorio-varredura.html` e `historico-*.json` (gitignorados). Erro transitório (timeout, 5xx, CAPTCHA) nunca remove um produto.
- **WhatsApp (opcional)**: com os segredos `GREENAPI_INSTANCE`, `GREENAPI_TOKEN` e `GREENAPI_DESTINO_PRIVADO` configurados no repo, o relatório vai para o número privado. Sem eles, a varredura só gera os arquivos locais.

## Deploy e agendamento

- `git push origin main` publica sozinho (Vercel ligado ao repo `vendasdigitaisofc1/limite-oficial`). O e-mail do autor do commit tem que ser exatamente `vendasdigitais.ofc01@gmail.com` ou o Vercel pode ignorar o deploy.
- A varredura roda em GitHub Actions (`.github/workflows/verificar-produtos.yml`), por `schedule` (07:00 de Brasília; o schedule do GitHub pode atrasar horas) e `workflow_dispatch` (manual, na aba Actions).
