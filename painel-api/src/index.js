// API do painel Central Mary
// - POST /e                  registra visitas e cliques vindos do site (público)
// - GET  /saude              teste rápido
// - GET  /api/resumo         números do período (pede senha)
// - GET  /api/dados          dados salvos do painel (pede senha)
// - PUT  /api/dados          salva os dados do painel (pede senha)
// - GET  /api/vendas         lista vendas do período (pede senha)
// - POST /api/vendas         importa vendas (lista em JSON) (pede senha)
// - POST /api/shopee/sincronizar  busca vendas na API de afiliados da Shopee (pede senha)
// Senha: segredo PAINEL_SENHA. Shopee: segredos SHOPEE_APP_ID e SHOPEE_SECRET (opcionais).

const FUSO = -3 * 3600; // Brasília, sem horário de verão
const MAX = (s, n) => (s == null ? null : String(s).slice(0, n));

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const origem = req.headers.get("Origin") || "";
    const path = url.pathname.replace(/\/+$/, "") || "/";

    try {
      if (path === "/e") return await registrarEvento(req, env, origem);

      const cors = corsPainel(origem);
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
      if (path === "/saude" || path === "/") return json({ ok: true, servico: "central-mary-api" }, 200, cors);

      if (path.startsWith("/api/")) {
        if (!autorizado(req, env)) return json({ erro: "senha inválida" }, 401, cors);
        if (path === "/api/resumo" && req.method === "GET") return json(await resumo(env, url), 200, cors);
        if (path === "/api/dados" && req.method === "GET") return json(await lerDados(env, url), 200, cors);
        if (path === "/api/dados" && req.method === "PUT") return json(await salvarDados(env, url, req), 200, cors);
        if (path === "/api/vendas" && req.method === "GET") return json(await listarVendas(env, url), 200, cors);
        if (path === "/api/vendas" && req.method === "POST") return json(await importarVendas(env, req), 200, cors);
        if (path === "/api/shopee/sincronizar" && req.method === "POST") {
          const dias = Math.min(Number(url.searchParams.get("dias")) || 30, 90);
          return json(await sincronizarShopee(env, dias), 200, cors);
        }
        return json({ erro: "rota não encontrada" }, 404, cors);
      }
      return json({ erro: "rota não encontrada" }, 404, cors);
    } catch (e) {
      return json({ erro: String(e && e.message || e) }, 500, corsPainel(origem));
    }
  },

  async scheduled(event, env, ctx) {
    if (env.SHOPEE_APP_ID && env.SHOPEE_SECRET) ctx.waitUntil(sincronizarShopee(env, 30));
  },
};

// ---------- utilidades ----------
function json(obj, status = 200, headers = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
  });
}

// O painel pode ser aberto de qualquer lugar (até como arquivo no computador),
// por isso aceita qualquer origem: quem protege os dados é a senha.
function corsPainel(origem) {
  return {
    "Access-Control-Allow-Origin": origem || "*",
    "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function autorizado(req, env) {
  const senha = env.PAINEL_SENHA;
  if (!senha) return false;
  const h = req.headers.get("Authorization") || "";
  const dada = h.startsWith("Bearer ") ? h.slice(7) : "";
  if (dada.length !== senha.length) return false;
  let dif = 0;
  for (let i = 0; i < senha.length; i++) dif |= senha.charCodeAt(i) ^ dada.charCodeAt(i);
  return dif === 0;
}

// período: ?de=AAAA-MM-DD&ate=AAAA-MM-DD (dias no horário de Brasília). Padrão: últimos 30 dias.
function periodo(url) {
  const hoje = new Date(Date.now() + FUSO * 1000).toISOString().slice(0, 10);
  const ate = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get("ate") || "") ? url.searchParams.get("ate") : hoje;
  let de = url.searchParams.get("de");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(de || "")) {
    de = new Date(Date.parse(ate + "T00:00:00Z") - 29 * 864e5).toISOString().slice(0, 10);
  }
  const ini = Date.parse(de + "T00:00:00Z") - FUSO * 1000;
  const fim = Date.parse(ate + "T00:00:00Z") - FUSO * 1000 + 864e5;
  return { de, ate, ini, fim };
}
const DIA_SQL = `date((ts/1000) - 10800, 'unixepoch')`;

// ---------- rastreamento do site ----------
async function registrarEvento(req, env, origem) {
  const permitidos = (env.SITES_PERMITIDOS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const ok = permitidos.includes(origem);
  const cors = ok ? { "Access-Control-Allow-Origin": origem, Vary: "Origin" } : {};
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: { ...cors, "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type" } });
  }
  if (req.method !== "POST") return new Response("", { status: 405 });
  if (!ok) return new Response("", { status: 403 });

  const texto = await req.text();
  if (texto.length > 4000) return new Response("", { status: 413, headers: cors });
  let d;
  try { d = JSON.parse(texto); } catch { return new Response("", { status: 400, headers: cors }); }

  const tipo = d.t === "clique" ? "clique" : d.t === "visita" ? "visita" : null;
  if (!tipo) return new Response("", { status: 400, headers: cors });

  const ua = req.headers.get("User-Agent") || "";
  if (/bot|crawl|spider|slurp|preview|headless|lighthouse/i.test(ua)) return new Response(null, { status: 204, headers: cors });
  const aparelho = /Mobi|Android|iPhone|iPad/i.test(ua) ? "celular" : "computador";
  const u = d.utm || {};

  await env.DB.prepare(
    `INSERT INTO eventos (ts,tipo,sessao,pagina,produto,loja,destino,utm_source,utm_medium,utm_campaign,utm_content,utm_term,origem,pais,aparelho)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).bind(
    Date.now(), tipo, MAX(d.s, 40), MAX(d.p, 200), MAX(d.nome, 160), MAX(d.loja, 40), MAX(d.url, 400),
    MAX(u.source, 80), MAX(u.medium, 80), MAX(u.campaign, 120), MAX(u.content, 120), MAX(u.term, 120),
    MAX(d.ref, 200), MAX(req.cf && req.cf.country, 4), aparelho
  ).run();

  return new Response(null, { status: 204, headers: cors });
}

// ---------- resumo para o painel ----------
async function resumo(env, url) {
  const { de, ate, ini, fim } = periodo(url);
  const q = (sql, ...b) => env.DB.prepare(sql).bind(ini, fim, ...b).all().then((r) => r.results);
  const W = `ts >= ? AND ts < ?`;

  const [totais, porDia, porLoja, porProduto, porCampanha, porOrigem, porAparelho, vendasTot, vendasLoja, vendasDia] = await Promise.all([
    q(`SELECT
         SUM(tipo='visita') AS visitas,
         COUNT(DISTINCT CASE WHEN tipo='visita' THEN sessao END) AS visitantes,
         SUM(tipo='clique') AS cliques
       FROM eventos WHERE ${W}`),
    q(`SELECT ${DIA_SQL} AS dia, SUM(tipo='visita') AS visitas, SUM(tipo='clique') AS cliques
       FROM eventos WHERE ${W} GROUP BY dia ORDER BY dia`),
    q(`SELECT COALESCE(loja,'?') AS loja, COUNT(*) AS cliques FROM eventos WHERE ${W} AND tipo='clique' GROUP BY loja ORDER BY cliques DESC`),
    q(`SELECT produto, loja, COUNT(*) AS cliques FROM eventos WHERE ${W} AND tipo='clique' GROUP BY produto, loja ORDER BY cliques DESC LIMIT 20`),
    q(`SELECT COALESCE(utm_source,'(direto)') AS source, COALESCE(utm_medium,'') AS medium, COALESCE(utm_campaign,'') AS campaign,
         SUM(tipo='visita') AS visitas, SUM(tipo='clique') AS cliques
       FROM eventos WHERE ${W} GROUP BY source, medium, campaign ORDER BY visitas DESC LIMIT 50`),
    q(`SELECT COALESCE(NULLIF(origem,''),'(direto)') AS origem, COUNT(*) AS visitas FROM eventos WHERE ${W} AND tipo='visita' GROUP BY origem ORDER BY visitas DESC LIMIT 15`),
    q(`SELECT aparelho, SUM(tipo='visita') AS visitas, SUM(tipo='clique') AS cliques FROM eventos WHERE ${W} GROUP BY aparelho`),
    q(`SELECT COUNT(DISTINCT loja||'|'||pedido) AS pedidos, ROUND(SUM(valor),2) AS faturamento, ROUND(SUM(comissao),2) AS comissao
       FROM vendas WHERE ${W} AND COALESCE(status,'') NOT IN ('cancelado','CANCELLED','Cancelado','INVALID')`),
    q(`SELECT loja, COUNT(DISTINCT pedido) AS pedidos, ROUND(SUM(valor),2) AS faturamento, ROUND(SUM(comissao),2) AS comissao
       FROM vendas WHERE ${W} AND COALESCE(status,'') NOT IN ('cancelado','CANCELLED','Cancelado','INVALID') GROUP BY loja`),
    q(`SELECT ${DIA_SQL} AS dia, COUNT(DISTINCT loja||'|'||pedido) AS pedidos, ROUND(SUM(comissao),2) AS comissao
       FROM vendas WHERE ${W} AND COALESCE(status,'') NOT IN ('cancelado','CANCELLED','Cancelado','INVALID') GROUP BY dia ORDER BY dia`),
  ]);

  const t = totais[0] || {};
  const v = vendasTot[0] || {};
  const visitas = t.visitas || 0, cliques = t.cliques || 0, pedidos = v.pedidos || 0;
  const ultimaShopee = await env.DB.prepare(`SELECT valor, atualizado FROM dados WHERE chave='shopee:ultima'`).first();

  return {
    periodo: { de, ate },
    totais: {
      visitas, visitantes: t.visitantes || 0, cliques,
      taxa_clique: visitas ? +(cliques / visitas * 100).toFixed(1) : 0,
      pedidos, faturamento: v.faturamento || 0, comissao: v.comissao || 0,
      conversao: cliques ? +(pedidos / cliques * 100).toFixed(2) : 0,
    },
    por_dia: porDia, por_loja: porLoja, por_produto: porProduto, por_campanha: porCampanha,
    por_origem: porOrigem, por_aparelho: porAparelho,
    vendas_por_loja: vendasLoja, vendas_por_dia: vendasDia,
    shopee: ultimaShopee ? JSON.parse(ultimaShopee.valor) : null,
    gerado_em: new Date().toISOString(),
  };
}

// ---------- dados do painel (sincronização entre aparelhos) ----------
function chaveDados(url) {
  const c = url.searchParams.get("chave") || "painel";
  if (!/^[a-z0-9_-]{1,40}$/i.test(c)) throw new Error("chave inválida");
  return "painel:" + c;
}
async function lerDados(env, url) {
  const r = await env.DB.prepare(`SELECT valor, atualizado FROM dados WHERE chave=?`).bind(chaveDados(url)).first();
  return r ? { dados: JSON.parse(r.valor), atualizado: r.atualizado } : { dados: null, atualizado: 0 };
}
async function salvarDados(env, url, req) {
  const corpo = await req.text();
  if (corpo.length > 900000) throw new Error("dados grandes demais");
  const { dados, base } = JSON.parse(corpo);
  const chave = chaveDados(url);
  // Evita apagar alterações feitas em outro aparelho: só grava se 'base' for a versão atual.
  const atual = await env.DB.prepare(`SELECT atualizado FROM dados WHERE chave=?`).bind(chave).first();
  if (atual && base != null && Number(base) !== atual.atualizado) {
    return { conflito: true, atualizado: atual.atualizado };
  }
  const agora = Date.now();
  await env.DB.prepare(`INSERT INTO dados (chave, valor, atualizado) VALUES (?,?,?)
    ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado=excluded.atualizado`)
    .bind(chave, JSON.stringify(dados), agora).run();
  return { ok: true, atualizado: agora };
}

// ---------- vendas ----------
async function listarVendas(env, url) {
  const { de, ate, ini, fim } = periodo(url);
  const r = await env.DB.prepare(`SELECT * FROM vendas WHERE ts >= ? AND ts < ? ORDER BY ts DESC LIMIT 2000`).bind(ini, fim).all();
  return { periodo: { de, ate }, vendas: r.results };
}

function upsertVenda(env, v, fonte) {
  return env.DB.prepare(`INSERT INTO vendas (loja,pedido,item,ts,produto,qtd,valor,comissao,status,campanha,fonte,atualizado)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(loja,pedido,item) DO UPDATE SET ts=excluded.ts, produto=excluded.produto, qtd=excluded.qtd, valor=excluded.valor,
      comissao=excluded.comissao, status=excluded.status, campanha=excluded.campanha, fonte=excluded.fonte, atualizado=excluded.atualizado`)
    .bind(MAX(v.loja, 40), MAX(v.pedido, 80), MAX(v.item ?? "", 80), Number(v.ts) || null, MAX(v.produto, 200),
      Number(v.qtd) || 1, Number(v.valor) || 0, Number(v.comissao) || 0, MAX(v.status, 40), MAX(v.campanha, 120),
      fonte, Date.now());
}

// Corpo: { vendas: [{ loja, pedido, item?, data (AAAA-MM-DD ou ISO) ou ts, produto, qtd, valor, comissao, status, campanha }] }
async function importarVendas(env, req) {
  const { vendas } = await req.json();
  if (!Array.isArray(vendas)) throw new Error("envie { vendas: [...] }");
  if (vendas.length > 5000) throw new Error("no máximo 5000 linhas por vez");
  const stmts = [];
  for (const v of vendas) {
    if (!v || !v.loja || !v.pedido) continue;
    if (!v.ts && v.data) {
      const s = String(v.data);
      v.ts = /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(s + "T12:00:00-03:00") : Date.parse(s);
    }
    stmts.push(upsertVenda(env, v, v.fonte === "manual" ? "manual" : "importacao"));
  }
  for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));
  return { ok: true, gravadas: stmts.length, ignoradas: vendas.length - stmts.length };
}

// ---------- Shopee: API de afiliados (Open API) ----------
// Pedir acesso no Portal de Afiliados da Shopee (menu Open API). Assinatura:
// Authorization: SHA256 Credential={AppId}, Timestamp={ts}, Signature=sha256(AppId+ts+corpo+Secret)
async function sha256hex(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

async function shopeeGraphQL(env, query, variables) {
  const corpo = JSON.stringify(variables ? { query, variables } : { query });
  const ts = Math.floor(Date.now() / 1000);
  const assinatura = await sha256hex(env.SHOPEE_APP_ID + ts + corpo + env.SHOPEE_SECRET);
  const r = await fetch(env.SHOPEE_API_URL || "https://open-api.affiliate.shopee.com.br/graphql", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `SHA256 Credential=${env.SHOPEE_APP_ID}, Timestamp=${ts}, Signature=${assinatura}`,
    },
    body: corpo,
  });
  const j = await r.json();
  if (j.errors && j.errors.length) throw new Error("Shopee: " + j.errors.map((e) => e.message).join("; "));
  return j.data;
}

// Valores vão direto no texto da consulta para não depender do tipo exato (Int/Int64) do esquema.
const Q_CONVERSOES = (ini, fim, scroll) => `{
  conversionReport(purchaseTimeStart:${ini}, purchaseTimeEnd:${fim}, limit:500${scroll ? `, scrollId:${JSON.stringify(scroll)}` : ""}){
    nodes{ purchaseTime conversionId utmContent
      orders{ orderId orderStatus
        items{ itemId itemName qty actualAmount itemTotalCommission displayItemStatus } } }
    pageInfo{ hasNextPage scrollId }
  }
}`;

async function sincronizarShopee(env, dias) {
  if (!env.SHOPEE_APP_ID || !env.SHOPEE_SECRET) {
    return { ok: false, erro: "Faltam SHOPEE_APP_ID e SHOPEE_SECRET. Veja o passo a passo." };
  }
  const fim = Math.floor(Date.now() / 1000);
  const ini = fim - dias * 86400;
  let scroll = null, paginas = 0, gravadas = 0;
  const resultado = { ok: true };
  try {
    do {
      const d = await shopeeGraphQL(env, Q_CONVERSOES(ini, fim, scroll));
      const rep = d.conversionReport;
      const stmts = [];
      for (const n of rep.nodes || []) {
        for (const o of n.orders || []) {
          for (const it of o.items || []) {
            stmts.push(upsertVenda(env, {
              loja: "Shopee", pedido: String(o.orderId), item: String(it.itemId),
              ts: Number(n.purchaseTime) * 1000, produto: it.itemName, qtd: it.qty,
              valor: Number(it.actualAmount) || 0, comissao: Number(it.itemTotalCommission) || 0,
              status: it.displayItemStatus || o.orderStatus, campanha: n.utmContent || null,
            }, "shopee-api"));
          }
        }
      }
      for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));
      gravadas += stmts.length;
      scroll = rep.pageInfo && rep.pageInfo.hasNextPage ? rep.pageInfo.scrollId : null;
      paginas++;
    } while (scroll && paginas < 40);
    Object.assign(resultado, { itens: gravadas, paginas });
  } catch (e) {
    Object.assign(resultado, { ok: false, erro: String(e.message || e), itens: gravadas });
  }
  resultado.quando = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO dados (chave, valor, atualizado) VALUES ('shopee:ultima', ?, ?)
    ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado=excluded.atualizado`)
    .bind(JSON.stringify(resultado), Date.now()).run();
  return resultado;
}
