-- Banco do painel Central Mary (Cloudflare D1)
CREATE TABLE IF NOT EXISTS eventos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,            -- milissegundos (UTC)
  tipo TEXT NOT NULL,             -- 'visita' ou 'clique'
  sessao TEXT,
  pagina TEXT,
  produto TEXT,
  loja TEXT,
  destino TEXT,
  utm_source TEXT, utm_medium TEXT, utm_campaign TEXT, utm_content TEXT, utm_term TEXT,
  origem TEXT,                    -- site de onde a pessoa veio (referrer)
  pais TEXT,
  aparelho TEXT                   -- 'celular' ou 'computador'
);
CREATE INDEX IF NOT EXISTS eventos_ts ON eventos(ts);
CREATE INDEX IF NOT EXISTS eventos_tipo_ts ON eventos(tipo, ts);

CREATE TABLE IF NOT EXISTS vendas (
  loja TEXT NOT NULL,
  pedido TEXT NOT NULL,
  item TEXT NOT NULL DEFAULT '',
  ts INTEGER,                     -- data da compra em milissegundos (UTC)
  produto TEXT,
  qtd INTEGER,
  valor REAL,                     -- valor da compra
  comissao REAL,                  -- comissão estimada ou paga
  status TEXT,
  campanha TEXT,
  fonte TEXT,                     -- 'shopee-api', 'importacao' ou 'manual'
  atualizado INTEGER,
  PRIMARY KEY (loja, pedido, item)
);
CREATE INDEX IF NOT EXISTS vendas_ts ON vendas(ts);

CREATE TABLE IF NOT EXISTS dados (
  chave TEXT PRIMARY KEY,
  valor TEXT,
  atualizado INTEGER
);
