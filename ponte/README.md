# Ponte da Estante

Worker grátis do Cloudflare (`estante-ponte.litzkowthiago.workers.dev`) que guarda e entrega os livros da biblioteca da família no Google Drive do Thiago (pasta `04 · Apps/Estante`), no lugar do repositório `estante-privado`, que estava ficando grande demais.

- Só abre para quem tem a chave da biblioteca da família (o mesmo token do GitHub que o app já usa).
- O Drive é ligado uma vez em `/auth/start`, só com a conta litzkowthiago@gmail.com.
- Custo: US$ 0 (Workers e KV no plano grátis; o Drive já é pago pelo Google One).

Publicada pelo Cloudflare Workers Builds (pasta `ponte/` deste repositório).
