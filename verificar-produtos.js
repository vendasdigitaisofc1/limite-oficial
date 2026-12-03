/**
 * Limite — Verificador diário de disponibilidade de produtos
 *
 * Uso:  node verificar-produtos.js
 * Cron: GitHub Actions (schedule 10:00 UTC = 07:00 de Brasília; o schedule
 * do GitHub pode atrasar — o workflow também aceita workflow_dispatch)
 *
 * Os produtos ficam em app.js (const PRODUTOS, um por linha, link Amazon).
 * Remoção automática: produto sinalizado indisponível em 2 varreduras seguidas
 * é removido do app.js (uma linha por produto, identificada pelo link).
 * A lista de sinalizados fica em varredura-pendentes.json (commitado no repo,
 * para a varredura do dia seguinte saber quem já foi sinalizado). O workflow
 * publica as mudanças com git push — o Vercel republica o site sozinho.
 * Produtos com erro transitório (ok === null) nunca são removidos.
 * WhatsApp (opcional): com os segredos GREENAPI_* configurados no repo, o
 * relatório vai para o número privado; sem eles, só gera os arquivos locais.
 */

const fs   = require('fs');
const path = require('path');
const http  = require('http');
const https = require('https');
const { URL } = require('url');

// ── Configuração (config.json) ────────────────────────────────────────────────

let CONFIG = {};
try {
  CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
} catch {
  // sem config — WhatsApp desativado
}

// ── Envio de WhatsApp via UltraMsg ────────────────────────────────────────────

function enviarWhatsApp(mensagem) {
  // Green API (grátis) — destino PRIVADO (número pessoal), nunca o grupo
  const gId   = process.env.GREENAPI_INSTANCE || CONFIG.greenapi?.instance;
  const gTok  = process.env.GREENAPI_TOKEN    || CONFIG.greenapi?.token;
  const gDest = process.env.GREENAPI_DESTINO_PRIVADO || CONFIG.greenapi?.destino_privado;
  const gHost = (process.env.GREENAPI_URL || CONFIG.greenapi?.apiUrl || 'https://api.green-api.com').replace(/^https?:\/\//, '').replace(/\/$/, '');
  if (gId && gTok && gDest) {
    return new Promise((resolve) => {
      // A Green API exige o formato número@c.us (ou grupo@g.us / id@lid).
      // Se o segredo tiver só os dígitos, completa aqui.
      const chatId = gDest.includes('@') ? gDest : `${gDest}@c.us`;
      const corpo = JSON.stringify({ chatId, message: mensagem });
      const req = https.request({
        host: gHost,
        path: `/waInstance${gId}/sendMessage/${gTok}`,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(corpo) },
      }, res => {
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => {
          let ok = false;
          try { ok = !!JSON.parse(data).idMessage; } catch {}
          console.log(ok ? '📱 WhatsApp enviado!' : `⚠️ Erro WhatsApp (${res.statusCode}): ${data}`);
          resolve();
        });
      });
      req.on('error', e => { console.log('⚠️ Falha no WhatsApp:', e.message); resolve(); });
      req.write(corpo);
      req.end();
    });
  }
  const instance = process.env.ULTRAMSG_INSTANCE || CONFIG.ultramsg?.instance;
  const token    = process.env.ULTRAMSG_TOKEN    || CONFIG.ultramsg?.token;
  const destino  = process.env.ULTRAMSG_DESTINO  || CONFIG.ultramsg?.destino;
  if (!instance || instance.startsWith('SEU_') || !token || !destino) return Promise.resolve();

  return new Promise((resolve) => {
    const corpo = JSON.stringify({ token, to: destino, body: mensagem });
    const req = https.request({
      host: 'api.ultramsg.com',
      path: `/${instance}/messages/chat`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(corpo) },
    }, res => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        const ok = res.statusCode >= 200 && res.statusCode < 300;
        console.log(ok ? '📱 WhatsApp enviado!' : `⚠️ Erro WhatsApp (${res.statusCode}): ${data}`);
        resolve();
      });
    });
    req.on('error', e => { console.log('⚠️ Falha no WhatsApp:', e.message); resolve(); });
    req.write(corpo);
    req.end();
  });
}

function montarMensagemWhatsApp(resultados, indisponiveis, data, removidos = []) {
  const total      = resultados.length;
  const ativos     = resultados.filter(r => r.ok === true).length;
  const fora       = indisponiveis.length;

  const cabecalho =
    `🔍 *LIMITE*\n` +
    `Varredura diária — 📅 ${data}\n\n` +
    `📦 *Total verificado:* ${total} produtos\n` +
    `✅ *Ativos:* ${ativos} produtos\n` +
    `❌ *Fora do ar:* ${fora} produto(s)`;

  // Green API aceita no máximo 20000 caracteres por mensagem
  const LIMITE = 50;
  const linhas = (lista) => lista.slice(0, LIMITE).map((p, i) =>
    `${i + 1}. [${p.storeLabel}] ${p.name.slice(0, 70)}`
  ).join('\n') + (lista.length > LIMITE ? `\n… e mais ${lista.length - LIMITE} (veja o relatório completo)` : '');

  let msg = cabecalho;

  if (removidos.length > 0) {
    msg += `\n\n🗑️ *REMOVIDOS DO SITE HOJE (${removidos.length}):*\n` + linhas(removidos);
  }

  if (fora === 0) {
    return msg + `\n\n🎉 Tudo certo! Nenhum produto precisa ser removido.`;
  }

  return msg +
    `\n\n⚠️ *FORA DO AR — SAEM AMANHÃ SE CONTINUAREM INDISPONÍVEIS:*\n` +
    linhas(indisponiveis) +
    `\n\n📄 Relatório completo salvo em:\nrelatorio-varredura.html`;
}

// ── Extrair produtos do app.js ───────────────────────────────────────────────

function extrairProdutos() {
  const js = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  const match = js.match(/const PRODUTOS\s*=\s*(\[[\s\S]*?\]);/);
  if (!match) throw new Error('Bloco PRODUTOS não encontrado no app.js');

  // eslint-disable-next-line no-new-func
  const PRODUTOS = new Function('return ' + match[1])();

  // Normaliza para o formato usado pelo resto do script (name/link/store)
  return PRODUTOS.map(p => ({
    name: p.nome,
    link: p.link,
    image: p.img,
    store: 'amazon',
    storeLabel: 'Amazon',
    categoria: `${p.g} · ${p.c}`,
    genero: p.g,
    categoriaSite: p.c,
  }));
}

// ── Remoção automática (regra dos 2 dias) ─────────────────────────────────────

// varredura-pendentes.json guarda os produtos sinalizados indisponíveis e a
// data da primeira sinalização. Só sai do site quem for sinalizado de novo na
// varredura seguinte — um erro isolado (bloqueio, CAPTCHA, instabilidade da
// loja) nunca remove um produto sozinho. O arquivo é commitado no repo para
// a varredura do dia seguinte saber quem já foi sinalizado.
const ARQUIVO_PENDENTES = path.join(__dirname, 'varredura-pendentes.json');

function carregarPendentes() {
  try {
    const data = JSON.parse(fs.readFileSync(ARQUIVO_PENDENTES, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function salvarPendentes(lista) {
  fs.writeFileSync(ARQUIVO_PENDENTES, JSON.stringify(lista, null, 2), 'utf8');
}

// Remove do app.js as linhas dos produtos cujos links estão na lista.
// Cada produto é uma linha no bloco PRODUTOS; a remoção é cirúrgica (só a
// linha do produto) e preserva o resto do arquivo byte a byte. O novo bloco
// é validado ANTES de escrever: tem que continuar legível e a contagem de
// produtos tem que cair exatamente no número de removidos.
function removerDoSite(links) {
  const caminho = path.join(__dirname, 'app.js');
  const js = fs.readFileSync(caminho, 'utf8');
  const match = js.match(/const PRODUTOS\s*=\s*(\[[\s\S]*?\]);/);
  if (!match) throw new Error('Bloco PRODUTOS não encontrado no app.js');

  const prefixo = match[0].slice(0, match[0].indexOf('['));
  const sufixo  = match[0].slice(match[0].lastIndexOf(';'));
  const linhas  = match[1].split('\n');
  const alvos   = new Set(links);
  const restantes = [];
  const removidos = [];
  for (const linha of linhas) {
    const m = linha.match(/"link":\s*"([^"]+)"/);
    if (m && alvos.has(m[1])) { removidos.push(m[1]); continue; }
    restantes.push(linha);
  }
  if (removidos.length === 0) return [];

  const novoBloco = restantes.join('\n');
  const antes = linhas.filter(l => /"link":\s*"[^"]+"/.test(l)).length;
  let depois;
  try {
    // eslint-disable-next-line no-new-func
    const PRODUTOS = new Function('return ' + novoBloco)();
    depois = PRODUTOS.length;
  } catch (e) {
    throw new Error('Novo bloco PRODUTOS inválido: ' + e.message);
  }
  if (depois !== antes - removidos.length) {
    throw new Error(`Validação falhou (antes: ${antes}, depois: ${depois}, removidos: ${removidos.length})`);
  }

  const novoJs = js.slice(0, match.index) + prefixo + novoBloco + sufixo +
    js.slice(match.index + match[0].length);
  fs.writeFileSync(caminho, novoJs, 'utf8');
  return removidos;
}

// ── Seguir redirecionamentos manualmente (sem depender de axios/got) ──────────

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'pt-BR,pt;q=0.9',
};

function get(urlStr, redirecoes = 0) {
  return new Promise((resolve, reject) => {
    if (redirecoes > 8) return reject(new Error('Muitos redirecionamentos'));

    let url;
    try { url = new URL(urlStr); } catch { return reject(new Error('URL inválida')); }

    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.get({ host: url.hostname, path: url.pathname + url.search, headers: HEADERS, timeout: 12000 }, res => {
      const { statusCode, headers } = res;

      if ([301, 302, 303, 307, 308].includes(statusCode) && headers.location) {
        res.destroy();
        const next = new URL(headers.location, urlStr).toString();
        return resolve(get(next, redirecoes + 1).then(r => ({ ...r, firstRedirect: r.firstRedirect || next })));
      }

      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { if (body.length < 60000) body += chunk; });
      res.on('end', () => resolve({ statusCode, finalUrl: urlStr, body, firstRedirect: null }));
      res.on('error', reject);
    });

    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
    req.on('error', reject);
  });
}

// ── Analisar resposta e determinar disponibilidade ────────────────────────────

const SINAIS_INDISPONIVEL = [
  // Mercado Livre (textos exatos das páginas de erro)
  'anúncio pausado',
  'esse anúncio foi removido',
  'anúncio não encontrado',
  'publicação pausada',
  'visita pausada',
  // Amazon
  'atualmente indisponível',
  'currently unavailable',
  'this item is no longer available',
  'o item não está disponível',
  'não está disponível para compra',
  // Shopee
  'this item is unavailable',
  'item is sold out',
  'produto esgotado',
];

const URLS_INVALIDAS = [
  '/jm/not-found', '/home', '/404', 'error', 'not-found',
];

function avaliarDisponibilidade(produto, resp) {
  const { statusCode, finalUrl, body } = resp;

  if (statusCode === 404) return { ok: false, motivo: 'Página 404 — produto removido' };
  if (statusCode >= 500) return { ok: null, motivo: `Erro do servidor (${statusCode})` };
  if (statusCode >= 400) return { ok: false, motivo: `Erro HTTP ${statusCode}` };

  const urlLower = finalUrl.toLowerCase();
  for (const trecho of URLS_INVALIDAS) {
    if (urlLower.includes(trecho)) return { ok: false, motivo: 'Redirecionado para página de erro' };
  }

  // O ML embute um dicionário de traduções em TODA página (inclusive de produto ativo),
  // com "Publicación pausada":[null,"Anúncio pausado"] — isso não é sinal real (falso positivo em 02/12/2026).
  const textoLower = body.toLowerCase()
    .replace(/"publicaci[oó]n pausada":\[null,"an[uú]ncio pausado"\]/g, '');
  for (const sinal of SINAIS_INDISPONIVEL) {
    if (textoLower.includes(sinal)) return { ok: false, motivo: `Sinal de indisponibilidade: "${sinal}"` };
  }

  // Checagem adicional: ML redireciona produtos removidos para busca
  if (finalUrl.includes('mercadolivre.com') && finalUrl.includes('/search?')) {
    return { ok: false, motivo: 'ML redirecionou para busca — produto removido' };
  }

  return { ok: true, motivo: '' };
}

// ── Verificar um produto ──────────────────────────────────────────────────────

async function verificarProduto(produto) {
  try {
    const resp = await get(produto.link);
    const { ok, motivo } = avaliarDisponibilidade(produto, resp);
    return { ...produto, ok, motivo, finalUrl: resp.finalUrl, httpStatus: resp.statusCode };
  } catch (err) {
    return { ...produto, ok: null, motivo: err.message, finalUrl: produto.link, httpStatus: 0 };
  }
}

// ── Verificar todos com concorrência limitada ─────────────────────────────────

async function verificarTodos(produtos, concorrencia = 6) {
  const resultados = [];
  for (let i = 0; i < produtos.length; i += concorrencia) {
    const lote = produtos.slice(i, i + concorrencia);
    const res  = await Promise.all(lote.map(verificarProduto));
    resultados.push(...res);
    process.stdout.write(`\r  Verificados: ${Math.min(i + concorrencia, produtos.length)}/${produtos.length}   `);
  }
  console.log();
  return resultados;
}

// ── Gerar relatório HTML ──────────────────────────────────────────────────────

const STORE_ICON = { mercadolivre: '🛒', amazon: '📦', shopee: '🛍️' };
const CAT_LABEL  = {
  eletronicos:'Eletrônicos', moda:'Moda', casa:'Casa', decoracao:'Decoração',
  informatica:'Informática', beleza:'Beleza', perfumes:'Perfumes', petshop:'Petshop',
  casainteligente:'Casa Inteligente', ferramentas:'Ferramentas', brinquedos:'Brinquedos', natal:'Natal',
};

function gerarRelatorio(resultados, dataHora, removidos = []) {
  const disponiveis   = resultados.filter(r => r.ok === true);
  const indisponiveis = resultados.filter(r => r.ok === false);
  const erros         = resultados.filter(r => r.ok === null);
  const removidosSet  = new Set(removidos.map(r => r.link));
  const pendentes     = indisponiveis.filter(r => !removidosSet.has(r.link));

  const linhas = (lista, classe) => lista.map(r => `
    <tr class="${classe}">
      <td><a href="${r.link}" target="_blank">${r.name}</a></td>
      <td>${CAT_LABEL[r.categoria] || r.categoria}</td>
      <td>${STORE_ICON[r.store] || ''} ${r.storeLabel}</td>
      <td>${r.newPrice ? `R$ ${r.newPrice}` : '—'}</td>
      <td>${r.httpStatus || '—'}</td>
      <td>${r.motivo || '✅ OK'}</td>
    </tr>`).join('');

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<title>Limite — Relatório de Varredura ${dataHora}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Inter, system-ui, sans-serif; background: #f4f6f9; color: #222; }
  header { background: #16a34a; color: #fff; padding: 28px 32px; }
  header h1 { font-size: 1.6rem; margin-bottom: 4px; }
  header p  { opacity: .85; font-size: .9rem; }
  .cards { display: flex; gap: 16px; flex-wrap: wrap; padding: 24px 32px 8px; }
  .card { background: #fff; border-radius: 12px; padding: 20px 24px; min-width: 160px; flex: 1; box-shadow: 0 1px 4px #0001; }
  .card .num { font-size: 2.2rem; font-weight: 800; }
  .card .lbl { font-size: .85rem; color: #666; margin-top: 2px; }
  .card.verde .num  { color: #16a34a; }
  .card.vermelho .num { color: #dc2626; }
  .card.amarelo .num  { color: #d97706; }
  .card.cinza .num    { color: #6b7280; }
  section { padding: 16px 32px 32px; }
  section h2 { font-size: 1.1rem; margin: 20px 0 10px; color: #444; }
  table { width: 100%; border-collapse: collapse; background: #fff; border-radius: 10px; overflow: hidden; box-shadow: 0 1px 4px #0001; }
  th { background: #f8fafc; text-align: left; padding: 10px 14px; font-size: .8rem; color: #888; border-bottom: 1px solid #e5e7eb; }
  td { padding: 10px 14px; font-size: .85rem; border-bottom: 1px solid #f1f1f1; vertical-align: middle; }
  td a { color: #2563eb; text-decoration: none; }
  td a:hover { text-decoration: underline; }
  tr.vermelho td:first-child { border-left: 3px solid #dc2626; }
  tr.amarelo  td:first-child { border-left: 3px solid #d97706; }
  tr.verde    td:first-child { border-left: 3px solid #16a34a; }
  tr:last-child td { border-bottom: none; }
  .tag { display: inline-block; padding: 2px 8px; border-radius: 6px; font-size: .75rem; font-weight: 600; }
  .tag-ok  { background: #dcfce7; color: #15803d; }
  .tag-err { background: #fee2e2; color: #b91c1c; }
  .tag-av  { background: #fef3c7; color: #92400e; }
  footer { text-align: center; padding: 24px; color: #aaa; font-size: .8rem; }
</style>
</head>
<body>
<header>
  <h1>🔍 Limite — Relatório de Varredura</h1>
  <p>Gerado em ${dataHora} · ${resultados.length} produtos verificados</p>
</header>

<div class="cards">
  <div class="card verde">
    <div class="num">${disponiveis.length}</div>
    <div class="lbl">✅ Disponíveis</div>
  </div>
  <div class="card vermelho">
    <div class="num">${indisponiveis.length}</div>
    <div class="lbl">❌ Indisponíveis</div>
  </div>
  <div class="card amarelo">
    <div class="num">${erros.length}</div>
    <div class="lbl">⚠️ Não verificados</div>
  </div>
  <div class="card cinza">
    <div class="num">${resultados.length}</div>
    <div class="lbl">📦 Total</div>
  </div>
</div>

<section>
${removidos.length > 0 ? `
  <h2>🗑️ Removidos do site hoje (${removidos.length})</h2>
  <table>
    <thead><tr><th>Produto</th><th>Categoria</th><th>Loja</th><th>Preço</th><th>HTTP</th><th>Motivo</th></tr></thead>
    <tbody>${linhas(removidos, 'vermelho')}</tbody>
  </table>` : ''}

${pendentes.length > 0 ? `
  <h2>❌ Produtos Indisponíveis (${pendentes.length}) — saem amanhã se continuarem fora do ar</h2>
  <table>
    <thead><tr><th>Produto</th><th>Categoria</th><th>Loja</th><th>Preço</th><th>HTTP</th><th>Motivo</th></tr></thead>
    <tbody>${linhas(pendentes, 'vermelho')}</tbody>
  </table>` : '<p style="padding:8px 0;color:#16a34a;font-weight:600;">✅ Nenhum produto indisponível encontrado.</p>'}

${erros.length > 0 ? `
  <h2>⚠️ Não verificados — checar manualmente (${erros.length})</h2>
  <table>
    <thead><tr><th>Produto</th><th>Categoria</th><th>Loja</th><th>Preço</th><th>HTTP</th><th>Erro</th></tr></thead>
    <tbody>${linhas(erros, 'amarelo')}</tbody>
  </table>` : ''}

  <h2>✅ Disponíveis (${disponiveis.length})</h2>
  <table>
    <thead><tr><th>Produto</th><th>Categoria</th><th>Loja</th><th>Preço</th><th>HTTP</th><th>Status</th></tr></thead>
    <tbody>${linhas(disponiveis, 'verde')}</tbody>
  </table>
</section>

<footer>Limite Verificador · Próxima varredura amanhã às 07:00</footer>
</body>
</html>`;
}

// ── Main ──────────────────────────────────────────────────────────────────────

(async () => {
  const agora = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  console.log(`\n🔍 Limite — Varredura iniciada em ${agora}`);
  console.log('─'.repeat(50));

  let produtos;
  try {
    produtos = extrairProdutos();
    console.log(`📦 ${produtos.length} produtos carregados do app.js`);
  } catch (e) {
    console.error('❌ Erro ao ler produtos:', e.message);
    process.exit(1);
  }

  console.log('🌐 Verificando disponibilidade...');
  const resultados = await verificarTodos(produtos);

  const indisponiveis = resultados.filter(r => r.ok === false);
  const erros         = resultados.filter(r => r.ok === null);
  const hoje = new Date().toISOString().slice(0, 10);

  console.log('\n📊 Resultado:');
  console.log(`  ✅ Disponíveis:     ${resultados.filter(r => r.ok === true).length}`);
  console.log(`  ❌ Indisponíveis:   ${indisponiveis.length}`);
  console.log(`  ⚠️  Não verificados: ${erros.length}`);

  // ── Remoção automática (regra dos 2 dias) ──
  const pendentesAnteriores = carregarPendentes();
  const jaSinalizados = new Map(pendentesAnteriores.map(p => [p.link, p]));
  const paraRemover = indisponiveis.filter(p => jaSinalizados.has(p.link));
  const novosPendentes = indisponiveis
    .filter(p => !jaSinalizados.has(p.link))
    .map(p => ({ link: p.link, name: p.name, storeLabel: p.storeLabel, primeiraVez: hoje, motivo: p.motivo }));

  let removidos = [];
  if (paraRemover.length > 0) {
    console.log(`\n🗑️ Removendo do site (${paraRemover.length} sinalizados ontem e hoje):`);
    paraRemover.forEach(p => console.log(`  • [${p.storeLabel}] ${p.name}`));
    try {
      const linksRemovidos = removerDoSite(paraRemover.map(p => p.link));
      removidos = paraRemover.filter(p => linksRemovidos.includes(p.link));
      const naoEncontrados = paraRemover.filter(p => !linksRemovidos.includes(p.link));
      naoEncontrados.forEach(p => console.log(`  ⚠️ Linha não encontrada no app.js: ${p.name}`));
      console.log(`  ✅ ${removidos.length} removido(s) do app.js`);
    } catch (e) {
      console.error('  ❌ Falha na remoção — nada foi alterado no site:', e.message);
      // Sem remover do site, mantém todos como pendentes para tentar de novo amanhã
      removidos = [];
    }
  }

  // Atualiza a lista de pendentes: quem voltou a ficar disponível sai; quem
  // foi removido sai; quem falhou na remoção continua; novos entram.
  const linksRemovidos = new Set(removidos.map(p => p.link));
  const aindaFora = new Set(indisponiveis.map(p => p.link));
  const pendentesMantidos = pendentesAnteriores.filter(p =>
    aindaFora.has(p.link) && !linksRemovidos.has(p.link));
  salvarPendentes([...pendentesMantidos, ...novosPendentes]);

  if (novosPendentes.length > 0) {
    console.log(`\n⚠️ ${novosPendentes.length} produto(s) sinalizado(s) — saem amanhã se continuarem indisponíveis.`);
  }

  const relatorio = gerarRelatorio(resultados, agora, removidos);
  const arquivoRelatorio = path.join(__dirname, 'relatorio-varredura.html');
  fs.writeFileSync(arquivoRelatorio, relatorio, 'utf8');

  // Salvar também JSON para histórico
  const arquivoJson = path.join(__dirname, `historico-${hoje}.json`);
  fs.writeFileSync(arquivoJson, JSON.stringify({
    data: agora,
    total: resultados.length,
    disponiveis: resultados.filter(r => r.ok === true).length,
    indisponiveis: indisponiveis.length,
    erros: erros.length,
    removidos: removidos.map(({ name, categoria, storeLabel, link, motivo }) =>
      ({ name, categoria, storeLabel, link, motivo })),
    produtos: resultados.map(({ name, categoria, storeLabel, link, ok, motivo }) =>
      ({ name, categoria, storeLabel, link, ok, motivo })),
  }, null, 2), 'utf8');

  console.log(`\n📄 Relatório salvo: ${arquivoRelatorio}`);
  console.log(`💾 Histórico JSON:  ${arquivoJson}`);

  console.log('\n📱 Enviando notificação WhatsApp...');
  const msg = montarMensagemWhatsApp(resultados, indisponiveis, agora, removidos);
  await enviarWhatsApp(msg);

  console.log('─'.repeat(50));
})();
