/**
 * LIMITE — Varredura diária dos produtos (app.js, const PRODUTOS, links Amazon).
 *
 * Fora do ar em duas varreduras de dias diferentes: o produto sai do app.js e o
 * workflow publica com git push (a Vercel republica sozinha). Bloqueio da loja,
 * erro 5xx ou tempo esgotado nunca removem nada.
 *
 * Teste: DRY_RUN=1 node verificar-produtos.js   (não manda WhatsApp nem remove)
 */
const fs    = require('fs');
const path  = require('path');
const http  = require('http');
const https = require('https');
const { URL } = require('url');

const SITE = process.env.SITE_URL || 'https://limiteoficial.com.br';
const DRY_RUN = process.env.DRY_RUN === '1';

let CONFIG = {};
try { CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8')); } catch {}

// ── WhatsApp (Green API) — destino PRIVADO, nunca grupo ───────────────────────

function enviarWhatsApp(mensagem) {
  // Avisos desligados a pedido da Carla (14/12/2026); a varredura e as remoções continuam.
  if (process.env.SEM_WHATSAPP) { console.log('Aviso no WhatsApp desligado.'); return Promise.resolve(true); }
  const gId   = process.env.GREENAPI_INSTANCE || CONFIG.greenapi?.instance;
  const gTok  = process.env.GREENAPI_TOKEN    || CONFIG.greenapi?.token;
  let gDest = String(process.env.GREENAPI_DESTINO_PRIVADO || CONFIG.greenapi?.destino_privado || '').trim();
  if (gDest && !gDest.includes('@')) gDest = gDest.replace(/\D/g, '') + '@c.us';
  const gHost = (process.env.GREENAPI_URL || CONFIG.greenapi?.apiUrl || 'https://api.green-api.com')
    .replace(/^https?:\/\//, '').replace(/\/$/, '');
  if (!gId || !gTok || !gDest) { console.log('⚠️ Sem credenciais do WhatsApp — nada enviado.'); return Promise.resolve(false); }

  return new Promise((resolve) => {
    const corpo = JSON.stringify({ chatId: gDest, message: mensagem });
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
        resolve(ok);
      });
    });
    req.on('error', e => { console.log('⚠️ Falha no WhatsApp:', e.message); resolve(false); });
    req.write(corpo);
    req.end();
  });
}

function montarMensagem(resultados, indisponiveis, data, retirada) {
  const total  = resultados.length;
  const ativos = resultados.filter(r => r.ok === true).length;
  const fora   = indisponiveis.length;
  const erros  = resultados.filter(r => r.ok === null);

  let msg =
    `🔍 *LIMITE — Varredura diária*\n` +
    `📅 ${data}\n\n` +
    `📦 *Total verificado:* ${total} produtos\n` +
    `✅ *Ativos:* ${ativos} produtos\n` +
    `❌ *Fora do ar:* ${fora} produto(s)`;

  const lista = l => l.slice(0, 50).map((p, i) => `${i + 1}. [${p.store}] ${p.name.slice(0, 70)}`).join('\n') +
    (l.length > 50 ? `\n… e mais ${l.length - 50}` : '');
  const { removidos, ativa, aviso } = retirada;
  const saidos = new Set(removidos.map(p => p.link));
  const restantes = indisponiveis.filter(p => !saidos.has(p.link));

  if (removidos.length) msg += `\n\n🗑️ *REMOVIDOS DO SITE HOJE (${removidos.length}):*\n` + lista(removidos);
  if (aviso) msg += `\n\n🚨 *${aviso}*`;
  if (fora === 0) {
    msg += `\n\n🎉 Tudo certo! Nenhum produto precisa ser removido.`;
  } else if (restantes.length) {
    const titulo = !ativa || aviso ? '⚠️ *REMOVER DO SITE:*' : '⚠️ *Saem amanhã se continuarem fora do ar:*';
    msg += `\n\n${titulo}\n` + lista(restantes);
  }

  if (erros.length) {
    msg += `\n\n⏳ *Não responderam hoje (conferir amanhã):* ${erros.length}\n` +
      erros.slice(0, 15).map(p => `• [${p.store}] ${p.name}`).join('\n') +
      (erros.length > 15 ? `\n…e mais ${erros.length - 15}` : '');
  }
  return msg + `\n\n🌐 ${SITE}`;
}

// ── HTTP com redirecionamentos ────────────────────────────────────────────────

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'pt-BR,pt;q=0.9',
};

function get(urlStr, redirecoes = 0, limite = 600000) {
  return new Promise((resolve, reject) => {
    if (redirecoes > 8) return reject(new Error('Muitos redirecionamentos'));
    let url;
    try { url = new URL(urlStr); } catch { return reject(new Error('URL inválida')); }
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.get({ host: url.hostname, path: url.pathname + url.search, headers: HEADERS, timeout: 15000 }, res => {
      const { statusCode, headers } = res;
      if ([301, 302, 303, 307, 308].includes(statusCode) && headers.location) {
        res.destroy();
        return resolve(get(new URL(headers.location, urlStr).toString(), redirecoes + 1, limite));
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { if (body.length < limite) body += chunk; });
      res.on('end', () => resolve({ statusCode, finalUrl: urlStr, body }));
      res.on('error', reject);
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
    req.on('error', reject);
  });
}

// ── Produtos: bloco `P=[...]` do site no ar ───────────────────────────────────

const APP = path.join(__dirname, 'app.js');
const BLOCO = /const PRODUTOS\s*=\s*(\[[\s\S]*?\n\]);/;
const lerLista = js => {
  const m = js.match(BLOCO);
  if (!m) throw new Error('Lista PRODUTOS não encontrada no app.js');
  return new Function('return ' + m[1])();
};

async function extrairProdutos() {
  const js = fs.readFileSync(APP, 'utf8');
  const rotulo = { homem: 'Homem', mulher: 'Mulher', tech: 'Tecnologia' };
  const produtos = lerLista(js).map(p => ({ name: p.nome, store: rotulo[p.g] || p.g, link: p.link }));
  // O site no ar ainda mostra algo que já saiu da lista? Então a publicação falhou.
  let alerta = '';
  try {
    const { statusCode, body } = await get(SITE + '/app.js?v=' + Date.now(), 0, 5_000_000);
    if (statusCode !== 200) throw new Error(String(statusCode));
    const aqui = new Set(produtos.map(p => p.link));
    const sobrando = lerLista(body).filter(p => !aqui.has(p.link)).length;
    if (sobrando) alerta = `O site no ar ainda mostra ${sobrando} produto(s) já removido(s): a publicação falhou`;
  } catch { alerta = 'Não consegui conferir o site no ar hoje'; }
  return { produtos, alerta };
}

// ── Retirada automática (regra dos 2 dias) ────────────────────────────────────

const ARQUIVO_PENDENTES = path.join(__dirname, 'varredura-pendentes.json');

function carregarPendentes() {
  try {
    const d = JSON.parse(fs.readFileSync(ARQUIVO_PENDENTES, 'utf8'));
    return Array.isArray(d) ? d : [];
  } catch { return []; }
}

// Tira só a linha de cada produto e confere a contagem antes de aceitar.
// Cada produto é uma linha; tira só as linhas e confere a contagem antes de gravar.
function removerDoApp(links) {
  const js = fs.readFileSync(APP, 'utf8');
  const bloco = js.match(BLOCO)[1];
  const alvos = new Set(links);
  const novo = bloco.split('\n').filter(l => {
    const x = l.match(/"?link"?\s*:\s*"([^"]+)"/);
    return !(x && alvos.has(x[1]));
  }).join('\n').replace(/,(\s*\])$/, '$1');
  const esperado = lerLista(js).filter(p => !alvos.has(p.link)).length;
  if (new Function('return ' + novo)().length !== esperado) throw new Error('contagem de produtos não bate');
  fs.writeFileSync(APP, js.replace(bloco, () => novo), 'utf8');
  // Os destaques do topo (palco.js) repetem alguns links: saem junto.
  const palco = path.join(__dirname, 'palco.js');
  if (fs.existsSync(palco)) {
    const linhas = fs.readFileSync(palco, 'utf8').split('\n');
    fs.writeFileSync(palco, linhas.filter(l => {
      const x = l.match(/link:\s*"([^"]+)"/);
      return !(x && alvos.has(x[1]));
    }).join('\n'), 'utf8');
  }
}

function retirar(produtos, indisponiveis) {
  const ativa = process.env.REMOCAO_NUVEM === '1';
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const anteriores = new Map(carregarPendentes().map(p => [p.link, p]));
  const paraRemover = indisponiveis.filter(p => anteriores.get(p.link)?.primeiraVez < hoje);
  let removidos = [];
  let aviso = '';

  const teto = Math.max(15, Math.ceil(produtos.length * 0.1));
  if (ativa && !DRY_RUN && paraRemover.length) {
    if (paraRemover.length > teto) {
      aviso = `${paraRemover.length} produtos de uma vez é fora do normal: não removi nada, conferir`;
    } else {
      try {
        removerDoApp(paraRemover.map(p => p.link));
        removidos = paraRemover;
      } catch (e) {
        aviso = `Não consegui remover do site (${e.message})`;
        console.error('❌ ' + aviso);
      }
    }
  }

  if (!DRY_RUN) {
    const saidos = new Set(removidos.map(p => p.link));
    const pendentes = indisponiveis.filter(p => !saidos.has(p.link))
      .map(p => ({ link: p.link, name: p.name, store: p.store, primeiraVez: anteriores.get(p.link)?.primeiraVez || hoje, motivo: p.motivo }));
    fs.writeFileSync(ARQUIVO_PENDENTES, JSON.stringify(pendentes, null, 2) + '\n', 'utf8');
  }
  return { removidos, ativa, aviso };
}

// ── Disponibilidade ───────────────────────────────────────────────────────────

const SINAIS_INDISPONIVEL = [
  // Mercado Livre
  'anúncio pausado', 'esse anúncio foi removido', 'anúncio não encontrado', 'publicação pausada', 'visita pausada',
  // Amazon
  'atualmente indisponível', 'currently unavailable', 'this item is no longer available',
  'o item não está disponível', 'não está disponível para compra',
  // Shopee
  'this item is unavailable', 'item is sold out', 'o produto não existe',
];
const URLS_INVALIDAS = ['/jm/not-found', '/404', 'not-found'];

function avaliar(produto, { statusCode, finalUrl, body }) {
  if (statusCode === 404) return { ok: false, motivo: 'Página 404 — produto removido' };
  if (statusCode >= 500) return { ok: null, motivo: `Erro do servidor (${statusCode})` };
  if ([401, 403, 408, 429].includes(statusCode)) return { ok: null, motivo: `Loja bloqueou a consulta (${statusCode})` };
  if (statusCode >= 400) return { ok: false, motivo: `Erro HTTP ${statusCode}` };

  const u = finalUrl.toLowerCase();
  // só o caminho da URL, segmento inteiro (IDs de produto como /40434652189 não contam)
  let caminho = '';
  try { caminho = new URL(finalUrl).pathname.toLowerCase().replace(/\/$/, ''); } catch {}
  for (const t of URLS_INVALIDAS) {
    if (caminho === t || caminho.endsWith(t) || caminho.includes(t + '/')) return { ok: false, motivo: 'Redirecionado para página de erro' };
  }

  // Dona Coelha (Lomadee): dado estruturado da própria loja
  if (u.includes('donacoelha.com')) {
    if (!u.includes('/loja/')) return { ok: false, motivo: 'Link não leva mais ao produto' };
    if (/"availability"\s*:\s*"[^"]*OutOfStock/i.test(body)) return { ok: false, motivo: 'Esgotado na Dona Coelha' };
    return { ok: true, motivo: '' };
  }

  if (u.includes('mercadolivre.com') && u.includes('/search?')) return { ok: false, motivo: 'ML redirecionou para busca — produto removido' };

  const texto = body.toLowerCase();
  for (const s of SINAIS_INDISPONIVEL) if (texto.includes(s)) return { ok: false, motivo: `Sinal de indisponibilidade: "${s}"` };
  return { ok: true, motivo: '' };
}

async function verificar(p) {
  try {
    const resp = await get(p.link);
    return { ...p, ...avaliar(p, resp), finalUrl: resp.finalUrl, httpStatus: resp.statusCode };
  } catch (e) {
    // uma segunda tentativa antes de marcar como "não respondeu"
    try {
      const resp = await get(p.link);
      return { ...p, ...avaliar(p, resp), finalUrl: resp.finalUrl, httpStatus: resp.statusCode };
    } catch (e2) {
      return { ...p, ok: null, motivo: e2.message, finalUrl: p.link, httpStatus: 0 };
    }
  }
}

async function verificarTodos(produtos, concorrencia = 6) {
  const out = [];
  for (let i = 0; i < produtos.length; i += concorrencia) {
    out.push(...await Promise.all(produtos.slice(i, i + concorrencia).map(verificar)));
    process.stdout.write(`\r  Verificados: ${Math.min(i + concorrencia, produtos.length)}/${produtos.length}   `);
  }
  console.log();
  return out;
}

// ── Main ──────────────────────────────────────────────────────────────────────

(async () => {
  const agora = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  console.log(`\n🔍 LIMITE — Varredura iniciada em ${agora}${DRY_RUN ? ' (DRY_RUN)' : ''}`);

  let produtos, alerta;
  try {
    ({ produtos, alerta } = await extrairProdutos());
    console.log(`📦 ${produtos.length} produtos lidos do app.js`);
  } catch (e) {
    console.error('❌ Erro ao ler produtos:', e.message);
    if (!DRY_RUN) await enviarWhatsApp(`🔍 *ÍNTIMO — Varredura diária*\n📅 ${agora}\n\n❌ Não consegui ler a lista de produtos do site (${e.message}). Conferir ${SITE}`);
    process.exit(1);
  }

  const resultados = await verificarTodos(produtos);
  const indisponiveis = resultados.filter(r => r.ok === false);
  const erros = resultados.filter(r => r.ok === null);

  const porLoja = {};
  for (const r of resultados) {
    const k = r.store || '?';
    porLoja[k] ??= { ok: 0, fora: 0, erro: 0 };
    porLoja[k][r.ok === true ? 'ok' : r.ok === false ? 'fora' : 'erro']++;
  }
  console.log('\n📊 Por loja:');
  for (const [k, v] of Object.entries(porLoja)) console.log(`  ${k}: ✅ ${v.ok}  ❌ ${v.fora}  ⚠️ ${v.erro}`);
  if (indisponiveis.length) {
    console.log('\n❌ Remover:');
    indisponiveis.forEach(p => console.log(`  • [${p.store}] ${p.name} — ${p.motivo} — ${p.link}`));
  }
  if (erros.length) {
    console.log('\n⚠️ Não verificados:');
    erros.forEach(p => console.log(`  • [${p.store}] ${p.name} — ${p.motivo}`));
  }

  fs.writeFileSync(path.join(__dirname, `historico-${new Date().toISOString().slice(0, 10)}.json`), JSON.stringify({
    data: agora, total: resultados.length, porLoja,
    produtos: resultados.map(({ name, store, link, ok, motivo, httpStatus }) => ({ name, store, link, ok, motivo, httpStatus })),
  }, null, 2));

  const retirada = retirar(produtos, indisponiveis);
  const msg = montarMensagem(resultados, indisponiveis, agora, retirada) + (alerta ? `\n\n🚨 *${alerta}*` : '');
  if (DRY_RUN) {
    console.log('\n──── Mensagem que seria enviada ────\n' + msg);
  } else {
    console.log('\n📱 Enviando WhatsApp...');
    const ok = await enviarWhatsApp(msg);
    if (!ok) process.exitCode = 1;
  }
})();
