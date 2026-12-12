# API do painel Central Mary

Pequeno servidor na Cloudflare (Worker + banco D1 `central-mary-db`) que:

- conta **visitas** do site e **cliques** nos botões de oferta (Shopee, Mercado Livre, SHEIN, TikTok Shop), com a campanha UTM de onde a pessoa veio;
- guarda os **dados do painel** online, para abrir no celular e no computador com os mesmos números;
- recebe **vendas importadas** (planilhas das lojas) e, se a Shopee liberar a Open API, **busca as vendas da Shopee sozinho** duas vezes por dia.

Endereço: `https://api.vempramary.com.br` (também responde em `https://central-mary-api.<sua-conta>.workers.dev`).

## Publicação

Cada alteração nesta pasta enviada para `main` é publicada pelo GitHub Actions (`.github/workflows/publicar-api.yml`).
Segredos do repositório (Settings > Secrets and variables > Actions):

| Segredo | Obrigatório | O que é |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | sim | token da Cloudflare (modelo "Edit Cloudflare Workers" + permissão D1 Edit) |
| `CLOUDFLARE_ACCOUNT_ID` | sim | ID da conta Cloudflare |
| `PAINEL_SENHA` | sim | senha que o painel usa para ler os dados |
| `SHOPEE_APP_ID` / `SHOPEE_SECRET` | não | credenciais da Open API de afiliados da Shopee |

## Rotas

| Rota | Senha | Uso |
|---|---|---|
| `POST /e` | não (só aceita os endereços do site) | visita ou clique |
| `GET /api/resumo?de=AAAA-MM-DD&ate=AAAA-MM-DD` | sim | totais, por dia, loja, produto, campanha, origem e aparelho |
| `GET` / `PUT /api/dados` | sim | dados do painel (`{ dados, base }`; `base` evita apagar mudança feita em outro aparelho) |
| `GET` / `POST /api/vendas` | sim | lista ou importa vendas (`{ vendas: [{ loja, pedido, item, data, produto, qtd, valor, comissao, status, campanha }] }`) |
| `POST /api/shopee/sincronizar?dias=30` | sim | busca vendas na Shopee agora |

Senha no cabeçalho: `Authorization: Bearer <PAINEL_SENHA>`.

Privacidade: não guarda IP, nome nem e-mail. A sessão é um código aleatório que some quando a aba é fechada.
