# Ponte da Estante

Worker grátis do Cloudflare (`estante-ponte.litzkowthiago.workers.dev`) que guarda e entrega os livros da biblioteca da família no Google Drive do Thiago (pasta `04 · Apps/Estante`), no lugar do repositório `estante-privado`, que estava ficando grande demais.

- Só abre para quem tem a chave da biblioteca da família (o mesmo token do GitHub que o app já usa).
- O Drive é ligado uma vez em `/auth/start`, só com a conta litzkowthiago@gmail.com.
- Custo: US$ 0 (Workers e KV no plano grátis; o Drive já é pago pelo Google One).

Publicada pelo Cloudflare Workers Builds (pasta `ponte/` deste repositório).

## Outros apps (desde 07/12/2026)
A mesma ponte serve a Tábula. O pedido manda o cabeçalho `X-Repo: litzkow/tabula`; a chave precisa abrir esse
repositório, e a Tábula só enxerga a pasta dela no Drive (04 · Apps › Tábula). A lista de apps fica na variável
`OUTROS` do wrangler.jsonc. Sem o cabeçalho, tudo funciona como antes (Estante).

Listar com subpastas: `GET /lista?pasta=x&tudo=1` devolve arquivos e pastas (type `dir`) de UMA pasta; quem pede desce
nas subpastas (o Worker grátis só pode fazer 50 pedidos ao Google por vez).

Arquivo maior que 90 MB: `POST /envio/<caminho>` com `X-Tamanho: <bytes>` devolve `{url}`; mande os bytes com
`PUT` direto nesse endereço (é do Google, sem passar pelo limite de 100 MB do Worker).
