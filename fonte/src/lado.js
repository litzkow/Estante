/* lado.js - o menu na coluna do relógio do iPhone Duo (pedido do Thiago, 24/dez/2026).
   Fechado, e aberto deitado, o Duo guarda uma coluna de 84 px na lateral para o relógio. Os apps da Apple põem o menu ali.
   Num app da tela de início o iOS faz uma destas duas coisas:
     a) entrega a tela toda e avisa a coluna em safe-area-inset-right (ou -left): é só usar;
     b) entrega a tela SEM a coluna e não avisa nada (é o que o aparelho do Thiago faz: 382x678 de 466x678, 867x669 de 951x669).
        Pedindo a largura em número no viewport, a página passa a ocupar a coluna também. O toque ali não chega ao botão
        sozinho: "toque na coluna", mais abaixo, entrega.
   Se nada disso valer (iPhone comum, Android, computador, Safari, Duo aberto em pé), este arquivo não muda nada.
   Resultado, no <html>: data-lado="dir" ou "esq", --col (largura da coluna), --col-x (onde ela começa) e --tela (altura).
   Quem é o menu: os elementos com data-lado-menu. O que fica por cima dele: data-lado-tampa, ou o que o <script> disser
   em data-tampas="..." (um seletor). */
(function (w, d) {
  "use strict";
  var root = d.documentElement, meta = d.querySelector('meta[name="viewport"]');
  if (!meta || !w.matchMedia) return;
  var me = d.currentScript, COVER = "[data-lado-tampa]" + (me && me.getAttribute("data-tampas") ? "," + me.getAttribute("data-tampas") : "");
  var MIN = 60, MAX = 110, RAIL = 76;
  var base = meta.getAttribute("content"), wide = false, colX = 0, turn = 0, refused = {};
  var app = function () { return w.navigator.standalone === true; };
  var lying = function () { return w.matchMedia("(orientation: landscape)").matches; };
  var screenW = function () { var a = w.screen.width, b = w.screen.height; return lying() ? Math.max(a, b) : Math.min(a, b); };
  var pose = function () { return Math.min(w.screen.width, w.screen.height) + "x" + Math.max(w.screen.width, w.screen.height) + (lying() ? "d" + (w.orientation || 0) : "p"); };

  var probe = d.createElement("div");
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText = "position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;padding-left:env(safe-area-inset-left,0px);padding-right:env(safe-area-inset-right,0px)";
  function insets() {
    if (!probe.parentNode) root.appendChild(probe);
    var s = w.getComputedStyle(probe);
    return { l: parseFloat(s.paddingLeft) || 0, r: parseFloat(s.paddingRight) || 0 };
  }
  function show(side, width, tall) {
    if (!side) { root.removeAttribute("data-lado"); root.style.removeProperty("--col"); root.style.removeProperty("--col-x"); root.style.removeProperty("--tela"); return; }
    colX = side === "esq" ? 0 : root.clientWidth - width;
    root.style.setProperty("--col", width + "px");
    root.style.setProperty("--col-x", colX + "px");
    root.style.setProperty("--tela", (tall || root.clientHeight) + "px");
    root.setAttribute("data-lado", side);
  }
  function setMeta(content) { if (meta.getAttribute("content") !== content) meta.setAttribute("content", content); }
  function narrow() { if (wide) { wide = false; setMeta(base); } }
  function frames(n, fn) { if (n <= 0) fn(); else w.requestAnimationFrame(function () { frames(n - 1, fn); }); }

  // deitado e largo, sem poder usar a coluna: o menu fica do lado assim mesmo, encostado nela
  function inside() { if (lying() && root.clientWidth >= 800) show("dir", RAIL); else show(null); }

  function decide(my) {
    if (my !== turn) return;
    var i = insets();
    if (i.r >= MIN && i.l <= 40) return show("dir", i.r);
    if (i.l >= MIN && i.r <= 40) return show("esq", i.l);
    var total = screenW(), gap = total - root.clientWidth;
    if (!app() || gap < MIN || gap > MAX || i.l || i.r) return show(null);
    var p = pose();
    if (refused[p]) return inside();
    var tall = root.clientHeight;
    wide = true;
    setMeta(base.replace(/width=device-width/, "width=" + total + ", height=" + tall));
    var check = function (left) {
      if (my !== turn) return;
      if (root.clientWidth >= total - 1) return show("dir", gap, tall);
      if (left > 0) return frames(1, function () { check(left - 1); });
      refused[p] = true; narrow(); frames(2, function () { if (my === turn) inside(); });
    };
    check(12);
  }
  var last = "";
  function sync(force) {
    var p = pose() + (wide ? "" : "/" + root.clientWidth + "x" + root.clientHeight);
    if (!force && p === last) return;
    var my = ++turn, was = wide;
    narrow();
    frames(was ? 2 : 0, function () { decide(my); last = pose() + (wide ? "" : "/" + root.clientWidth + "x" + root.clientHeight); });
  }

  // ---- toque na coluna: o iOS não entrega o toque ao botão, então achamos o botão pela posição ----
  var held = null;
  function live(el) { var s = w.getComputedStyle(el); return s.visibility !== "hidden" && s.pointerEvents !== "none"; }
  function buttonAt(x, y) {
    var covers = d.querySelectorAll(COVER);
    for (var c = 0; c < covers.length; c++) if (covers[c].getClientRects().length && live(covers[c])) return null;
    var all = d.querySelectorAll("[data-lado-menu] button, [data-lado-menu] a, button[data-lado-menu], a[data-lado-menu]");
    for (var i = 0; i < all.length; i++) {
      var r = all[i].getBoundingClientRect();
      if (r.width && live(all[i]) && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return all[i];
    }
    return null;
  }
  function own(e, b) { return e.target && e.target.nodeType === 1 && b.contains(e.target); }
  d.addEventListener("touchstart", function (e) {
    held = null;
    var t = e.touches[0];
    // coluna do outro lado (aparelho virado): a página larga sairia da tela, então ela volta ao normal
    if (wide && t && t.clientX < 0) { refused[pose()] = true; sync(true); return; }
    if (!wide || e.touches.length !== 1 || t.clientX < colX) return;
    var b = buttonAt(t.clientX, t.clientY);
    if (b && !own(e, b)) { held = { b: b, x: t.clientX, y: t.clientY }; b.setAttribute("data-lado-toque", ""); }
  }, { capture: true, passive: true });
  function drop() { if (held) held.b.removeAttribute("data-lado-toque"); held = null; }
  d.addEventListener("touchmove", function (e) {
    var t = e.touches[0];
    if (held && (e.touches.length !== 1 || Math.abs(t.clientX - held.x) > 14 || Math.abs(t.clientY - held.y) > 14)) drop();
    if (held && e.cancelable) e.preventDefault();
  }, { capture: true, passive: false });
  d.addEventListener("touchcancel", drop, true);
  d.addEventListener("touchend", function (e) {
    if (!held) return;
    var b = held.b; drop();
    if (e.cancelable) e.preventDefault(); // sem isto o iOS poderia mandar um segundo toque
    b.click();
  }, { capture: true, passive: false });
  // a página mais larga que a área do iOS não pode escorregar para o lado
  w.addEventListener("scroll", function () { if (wide && w.scrollX && !(w.visualViewport && w.visualViewport.scale > 1.01)) w.scrollTo(0, w.scrollY); }, { passive: true });

  var later = function () { sync(); };
  w.addEventListener("resize", later);
  w.addEventListener("orientationchange", function () { w.setTimeout(function () { sync(true); }, 250); });
  if (w.visualViewport) w.visualViewport.addEventListener("resize", later);
  w.addEventListener("pageshow", later);
  // as margens do iOS às vezes chegam depois da página
  if (w.ResizeObserver) new w.ResizeObserver(function () { var i = insets(), k = i.l + "," + i.r; if (k !== seen) { seen = k; sync(true); } }).observe(probe, { box: "border-box" });
  d.addEventListener("DOMContentLoaded", later);
  var seen = (function () { var i = insets(); return i.l + "," + i.r; })();
  sync(true);
})(window, document);
