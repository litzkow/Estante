# Regras deste projeto

Sempre em português do Brasil com o Thiago (respostas, commits, descrições de comandos).

## Toda mudança vale para TODAS as telas (regra permanente do Thiago, 17/dez/2026)
Ele não precisa pedir: qualquer tela nova, botão novo ou mudança tem que ser conferida e ajustada, antes de publicar, em:
- **iPhone normal** (em pé 390×844; como app na tela de início, com a barra do relógio em cima);
- **iPhone Duo** (o celular dobrável que o Thiago usa). O Safari entrega à página, em px (tabela da Apple, webkit.org, Safari 27.1):
  fechado em pé **382×580** · fechado deitado **594×368** · aberto em pé **669×867** · aberto deitado **951×585** · meia tela (dois apps lado a lado) **385×571**.
  Como app na tela de início, o Duo fechado tem 466×678 com uma **coluna à direita para a câmera e o relógio**: ela chega em `env(safe-area-inset-right)`. Nada clicável pode ficar embaixo dela.
  **Menu na coluna do relógio (regra do Thiago, 24/dez/2026):** quando existe essa coluna (Duo fechado, e aberto deitado), o menu e os botões fixos ficam NELA, embaixo do relógio, nunca numa barra embaixo. Aberto em pé e nos outros celulares, o menu continua embaixo.
  Medido no aparelho dele: no app instalado o iOS entrega a tela SEM a coluna e com `safe-area-inset-right` = 0 (fechado 382×678 de 466×678; aberto deitado 867×669 de 951×669; o relógio vai até y=153 fechado e y=100 aberto). O `lado.js` pede a tela inteira, marca `<html data-lado="dir|esq">` com `--col`, `--col-x` e `--tela`, e entrega o toque aos botões com `data-lado-menu`.
  Abrir e fechar o aparelho no meio do uso só muda o tamanho da tela (evento resize): nada pode quebrar nem recarregar.
- **outros celulares e tablets** (Android 360×640 e 412×915, dobráveis da Samsung 344×882 e 768×884, iPad 820×1180);
- **computador** (1440×900 e 1920×1080), usando a largura toda.

Como conferir: fotografar a tela em cada tamanho (Playwright; para a coluna da câmera, CDP `Emulation.setSafeAreaInsetsOverride` com right: 84) e olhar as fotos. Nada pode rolar para o lado, sair da caixa, ficar cortado ou embaixo da câmera. Deitado e baixo (altura ≤ 480), o conteúdo principal vai para um lado e os botões para o outro, sem precisar rolar. Os ajustes seguem o tamanho da tela, nunca o modelo do aparelho.
Ao contar ao Thiago o que foi feito, dizer em uma linha que foi conferido também no Duo.

## O index.html é montado a partir de fonte/src (nunca mexer só no index.html)
Todo conserto entra em `fonte/src/` e o `index.html` é montado de novo com `fonte/build.sh`. Em 07/12/2026 a busca dos livros no Google Drive foi posta só no `index.html`, e a atualização seguinte a apagou: os livros davam "Arquivo não encontrado".
Antes de publicar, conferir que `grep -c armazem index.html` não dá 0 (os livros ficam no Drive, pela `ponte/`; a pasta `livros/` do estante-privado está vazia).
