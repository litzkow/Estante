/* ================= library ================= */
const Lib = {
  books: [], urls: [], memOnly: false, q: '',
  coverEl(b) {
    if (!b.cover && b.id && (b.format === 'pdf' || (S.starterGot || []).includes(b.fname))) setTimeout(() => this.repairCover(b), 1500);
    const cov = recCover(b);
    if (cov instanceof Blob) {
      const u = URL.createObjectURL(cov); this.urls.push(u);
      // iPhone sometimes loses a saved picture: show a drawn cover and fetch the real one again
      return el('img', { src: u, alt: '', decoding: 'async', onerror: e => { const g = this.coverEl({ title: b.title, author: b.author, kind: b.kind }); e.target.replaceWith(g); if (b.id) this.repairCover(b); } });
    }
    return el('div', { class: 'gen', style: { background: genCoverColor(b.title || '') } }, el('div', { class: 'gt', text: bTitle(b) }), el('div', { class: 'ga', text: b.author || (b.kind === 'comic' ? t('comic') : t('book')) }));
  },
  repaired: new Set(),
  async repairCover(b) {
    if (this.repaired.has(b.id)) return; this.repaired.add(b.id);
    let blob = null;
    try {
      let cat = null; try { cat = await (await fetch(Starter.base + 'catalogo.json', { cache: 'no-cache' })).json(); } catch (e) { } const x = cat && cat.find(x => x.file === b.fname);
      if (x && x.cover) { const r = await fetch(Starter.base + x.cover, { cache: 'reload' }); if (r.ok && (r.headers.get('content-type') || '').startsWith('image')) blob = new Blob([await r.arrayBuffer()], { type: 'image/jpeg' }); }
      if (!blob && b.format === 'pdf') { const f = await DB.get('files', b.fileOf || b.id); if (f) { const pdf = await openPdf(f); try { const c = await bestCover(pdf, (b.range && b.range.from) || 1, b.range && b.range.to); if (c) blob = new Blob([await c.arrayBuffer()], { type: 'image/jpeg' }); } finally { closePdf(pdf); } } }
    } catch (e) { }
    const rec = await DB.get('books', b.id);
    if (rec) { rec.cover = blob || null; await DB.put('books', rec.id, rec); await this.render(); }
  },
  pctLabel(b) {
    if (b.finished) return t('finished');
    if (!b.pct) return b.opened ? t('started') : t('notStarted');
    return Math.round(b.pct * 100) + '%';
  },
  kindLabel(b) { return b.kind === 'comic' ? t('comic') : t('book'); },
  // the same book in the other language: tagged as one work, or the same volume of the same series
  sibling(rec) {
    if (rec.work) { const w = this.books.find(b => b.id !== rec.id && b.work === rec.work); if (w) return w; }
    if (rec.series && rec.snum) { const k = seriesKey(rec.series); return this.books.find(b => b.id !== rec.id && b.snum === rec.snum && b.series && seriesKey(b.series) === k && b.lang && rec.lang && b.lang !== rec.lang) || null; }
    return null;
  },
  // new = arrived in the last week and never opened or set aside (like the NEW tag in Apple Books)
  // o Thiago não quer a parte "Chegaram agora" nem a etiqueta NOVO (27/11/2026)
  isNew(b) { return false; },
  // back to the shelf as never opened: out of "Reading now" and "Continue reading" (translations already paid stay saved)
  async unstart(b) {
    b.pct = 0; b.pos = null; b.opened = 0; b.prevOpened = 0; b.seen = true; b.finished = false;
    await saveRec(b); this.render(); toast(t('unstartDone'));
  },
  // one tidy-up on Thiago's phone (27/11/2026): everything opened only to test goes back to unread, only Harry Potter
  // keeps its place; and what is already on the shelf stops showing as new
  async tidyOnce() {
    if (S.tidy1 || S.devId !== 'd7w6plvn') return;
    for (const b of await DB.all('books')) {
      let ch = false;
      if (!b.seen) { b.seen = true; ch = true; }
      if (b.series !== 'Harry Potter' && !b.finished && (b.pct || b.opened || b.pos)) { b.pct = 0; b.pos = null; b.opened = 0; b.prevOpened = 0; ch = true; }
      if (ch) await DB.put('books', b.id, b);
    }
    setS('tidy1', true);
  },
  unique() {
    const list = this.books.slice(), pick = new Map();
    for (const b of list) if (b.work) { const o = pick.get(b.work); const score = x => ((x.lang || '').startsWith(S.lang === 'en' ? 'en' : 'pt') ? 1e14 : 0) + (x.opened || 0); if (!o || score(b) > score(o)) pick.set(b.work, b); }
    return list.filter(b => !b.work || pick.get(b.work) === b);
  },
  filtered() {
    let list = this.unique();
    const f = S.filter === 'home' ? 'all' : S.filter;
    if (f === 'new') list = list.filter(b => this.isNew(b));
    if (f === 'comic' || f === 'book') list = list.filter(b => b.kind === f);
    else if (f === 'reading') list = list.filter(b => b.pct > 0 && !b.finished);
    else if (f === 'done') list = list.filter(b => b.finished);
    else if (f.startsWith('c:')) list = list.filter(b => (b.collections || []).includes(f.slice(2)));
    if (this.q) { const q = fold(this.q); list = list.filter(b => fold((b.title || '') + ' ' + bTitle(b) + ' ' + (b.author || '') + ' ' + (b.collections || []).join(' ')).includes(q)); }
    const by = {
      recent: (a, b) => (b.opened || b.added) - (a.opened || a.added),
      added: (a, b) => b.added - a.added,
      title: (a, b) => natCmp(bTitle(a), bTitle(b)),
      author: (a, b) => natCmp(a.author || '~', b.author || '~') || natCmp(a.title, b.title),
      progress: (a, b) => (b.finished ? 1 : b.pct || 0) - (a.finished ? 1 : a.pct || 0),
    }[S.sort] || ((a, b) => 0);
    // a series opened as a folder: its volumes in order
    if (this.series) return list.filter(b => b.series === this.series).sort((a, b) => sOrd(a) - sOrd(b) || natCmp(bTitle(a), bTitle(b)));
    list.sort(by);
    if (this.q) return list;
    // same universe → one folder on the shelf
    const out = [], seen = new Map();
    for (const b of list) {
      if (!b.series) { out.push(b); continue; }
      let f = seen.get(b.series);
      if (!f) { f = { folder: true, series: b.series, books: [] }; seen.set(b.series, f); out.push(f); }
      f.books.push(b);
    }
    for (const f of seen.values()) f.books.sort((a, b) => sOrd(a) - sOrd(b));
    return out.map(x => x.folder && x.books.length === 1 && x.books[0].kind !== 'comic' ? x.books[0] : x);
  },
  collections() { const s = new Set(); for (const b of this.books) for (const c of b.collections || []) s.add(c); return [...s].sort(natCmp); },
  async render() {
    for (const u of this.urls) URL.revokeObjectURL(u); this.urls = [];
    this.books = (await DB.all('books')).filter(b => !b.hidden && !(Family.incoming.size && (Family.incoming.has(Family.safe(b.fname || '')) || (b.fileOf && Family.incoming.has(Family.safe(b.fname || ''))))));
    // banner
    const ban = $('#l-banner'); ban.replaceChildren();
    if (!DB.ok || DB.readFail) ban.append(el('div', { class: 'banner' }, icon('info'), el('div', { text: t('dbLost') }), el('button', { class: 'btn', text: t('dbRetry'), onclick: () => location.reload() })));
    else if (this.memOnly) ban.append(el('div', { class: 'banner' }, icon('info'), el('div', { text: t('memOnly') })));
    // greeting + daily goal
    $('#l-greet').textContent = greeting() + (this.books.length ? ' · ' + t('nItems').replace('{n}', this.books.length) : '');
    $('#l-today').replaceChildren(this.books.length && S.showGoal ? Goal.widget() : '');
    // hero
    const hero = $('#l-hero'); hero.replaceChildren();
    const cont = this.books.filter(b => b.opened && !b.finished).sort((a, b) => b.opened - a.opened)[0];
    if (cont && !this.q && S.showContinue) {
      const pc = Math.round((cont.pct || 0) * 100);
      hero.append(el('div', { class: 'hero', role: 'button', onclick: e => this.open(cont.id, e.currentTarget.querySelector('.hcover')) },
        closeX(() => { setS('showContinue', false); this.render(); toast(t('hideGoalToast')); }),
        el('div', { class: 'hbg' }, this.coverEl(cont)),
        el('div', { class: 'hcover' }, this.coverEl(cont)),
        el('div', { class: 'hinfo' },
          el('div', { class: 'hlabel', text: t('continue') }),
          el('div', { class: 'htitle', text: bTitle(cont) }),
          el('div', { class: 'hsub', text: [cont.author, this.kindLabel(cont)].filter(Boolean).join(' · ') }),
          el('div', { class: 'hbar' }, el('i', { style: { width: pc + '%' } })), el('div', { class: 'hpct', text: pc + '%' })),
        el('div', { class: 'hgo' }, icon('play'))));
    }
    // chips (or the header of an open folder)
    const chips = $('#l-chips'); chips.replaceChildren();
    if (this.series) {
      const inF = this.unique().filter(b => b.series === this.series);
      if (!inF.length) this.series = null;
      else {
        chips.append(el('button', { class: 'chip on', onclick: () => this.closeFolder() }, icon('back'), t('shelfBack')),
          el('div', { class: 'fhead' }, el('b', { text: serName(this.series) }), el('span', { text: volCount(inF) })),
          inF.length > 1 ? el('button', { class: 'chip rord-chip', onclick: () => this.readOrder(this.series) }, icon('list'), t('readOrder')) : null);
        hero.replaceChildren();
      }
    }
    if (!this.series) {
    const nNew = this.unique().filter(b => this.isNew(b)).length;
    const cdefs = [['home', t('home'), 'shelf'], ...(nNew ? [['new', t('newPl') + ' · ' + nNew]] : []), ['all', t('all')], ['book', t('books'), 'book'], ['comic', t('comics'), 'comic'], ['reading', t('reading')], ['done', t('finishedPl')]];
    for (const c of this.collections()) cdefs.push(['c:' + c, c, 'folder']);
    if (!S.homeV) { setS('homeV', 1); if (S.filter === 'all') setS('filter', 'home'); }
    if (!cdefs.some(c => c[0] === S.filter)) S.filter = 'home';
    for (const [v, label, ic] of cdefs) chips.append(el('button', { class: 'chip' + (S.filter === v ? ' on' : ''), onclick: () => { setS('filter', v); this.animNext = true; this.render(); } }, ic ? icon(ic) : null, label));
    }
    // grid
    const grid = $('#l-grid'); grid.replaceChildren();
    const home = $('#l-home'); home.replaceChildren();
    const isHome = S.filter === 'home' && !this.q && !this.series && this.books.length;
    grid.classList.toggle('hide', !!isHome);
    const list = isHome ? [1] : this.filtered();
    const anim = !!this.animNext && !reduceMotion(); this.animNext = false;
    grid.classList.toggle('anim', anim); home.classList.toggle('anim', anim);
    if (isHome) this.renderHome(home, cont);
    else list.forEach((b, i) => {
      // inside a series folder: the books of the same universe come after a small heading
      if (this.series && b.sextra && !(i && list[i - 1].sextra)) grid.append(el('div', { class: 'gsec' }, el('h3', { text: t('sameUniverse') })));
      const c = b.folder ? this.folderCard(b) : this.card(b); c.style.setProperty('--i', Math.min(i, 18)); grid.append(c);
    });
    // empty
    const em = $('#l-empty');
    if (!this.books.length) {
      em.classList.remove('hide'); chips.classList.add('hide');
      em.replaceChildren(
        el('div', { class: 'art' }, icon('shelf')),
        el('h3', { text: t('emptyTitle') }),
        el('p', { text: t('emptyText') }),
        el('button', { class: 'btn primary', onclick: () => $('#l-file').click() }, icon('plus'), t('addFirst')),
        el('div', { class: 'fmts', text: t('formats') }));
      $('#l-add').classList.add('hide');
    } else {
      chips.classList.remove('hide'); $('#l-add').classList.remove('hide');
      if (!list.length) { em.classList.remove('hide'); em.replaceChildren(el('p', { text: this.q ? t('noResults') : t('nothingHere') })); }
      else em.classList.add('hide');
    }
    this.renderGhosts();
  },
  // the home screen: horizontal shelves, like Apple Books / Kindle (just added, reading, each series, books, comics, finished)
  renderHome(box, cont) {
    const all = this.unique();
    const shelf = (title, items, opts = {}) => {
      if (!items.length) return;
      const row = el('div', { class: 'shelf-row' });
      items.forEach((b, i) => { const c = b.folder ? this.folderCard(b) : this.card(b); c.style.setProperty('--i', Math.min(i, 10)); row.append(c); });
      box.append(el('section', { class: 'shelf' + (opts.cls ? ' ' + opts.cls : '') },
        el('div', { class: 'shelf-h' },
          el('div', { class: 'shelf-t' }, el('h2', { text: title }), opts.sub ? el('div', { class: 'shelf-sub', text: opts.sub }) : null),
          opts.more ? el('button', { class: 'shelf-more', onclick: opts.more }, t('seeAll'), icon('chevR')) : null),
        row));
    };
    const go = f => () => { setS('filter', f); this.animNext = true; this.render(); $('#v-lib').scrollTo({ top: 0, behavior: 'smooth' }); };
    const byRecent = (a, b) => (b.opened || b.added || 0) - (a.opened || a.added || 0);
    // a series is always one folder (like Kindle's "group series"), never spread volume by volume
    const series = new Map();
    for (const b of all) if (b.series) { if (!series.has(b.series)) series.set(b.series, []); series.get(b.series).push(b); }
    for (const bs of series.values()) bs.sort((a, b) => sOrd(a) - sOrd(b) || natCmp(bTitle(a), bTitle(b)));
    const last = bs => Math.max(...bs.map(x => x.opened || x.added || 0));
    // vira pasta quando tem mais de um livro; quadrinho de série vira pasta mesmo com um volume só (a série ainda vai crescer)
    const isFolder = bs => bs.length > 1 || bs.every(b => b.kind === 'comic');
    const group = list => { const out = [], seen = new Set(); for (const b of list) { if (!b.series) { out.push(b); continue; } if (seen.has(b.series)) continue; seen.add(b.series); const bs = series.get(b.series); out.push(isFolder(bs) ? { folder: true, series: b.series, books: bs } : b); } return out; };
    const fresh = all.filter(b => this.isNew(b)).sort((a, b) => (b.added || 0) - (a.added || 0));
    shelf(t('shNew'), group(fresh), { cls: 'fresh', sub: t('nNew', { n: fresh.length }), more: fresh.length > 3 ? go('new') : null });
    shelf(t('shReading'), all.filter(b => (b.pct > 0 || (cont && b.id === cont.id)) && !b.finished).sort(byRecent)); // o livro aberto por último também (era só no cartão de cima)
    const folders = [...series.entries()].filter(([, bs]) => isFolder(bs)).sort((a, b) => serName(a[0]).localeCompare(serName(b[0]), S.lang === 'en' ? 'en' : 'pt', { sensitivity: 'base', numeric: true })).map(([name, bs]) => ({ folder: true, series: name, books: bs }));  // séries sempre em ordem alfabética (pelo nome na língua do app)
    // vale o que são os volumes numerados (The Walking Dead é quadrinho mesmo tendo romances em "Do mesmo universo")
    const isComic = f => { const main = f.books.filter(b => !b.sextra); return (main.length ? main : f.books).every(b => b.kind === 'comic'); };
    shelf(t('shSeriesBooks'), folders.filter(f => !isComic(f)), { cls: 'series' });
    shelf(t('shSeriesComics'), folders.filter(isComic), { cls: 'series' });
    const loose = all.filter(b => (!b.series || !isFolder(series.get(b.series))) && !b.finished);
    // books that only exist in the other language go to their own shelf, so the app reads all in Portuguese
    const other = b => b.kind !== 'comic' && b.lang && !b.lang.startsWith(S.lang === 'en' ? 'en' : 'pt') && !this.sibling(b);
    shelf(t('books'), loose.filter(b => b.kind !== 'comic' && !other(b)).sort(byRecent), { more: go('book') });
    shelf(t('comics'), loose.filter(b => b.kind === 'comic').sort(byRecent), { more: go('comic') });
    shelf(S.lang === 'en' ? t('shOtherPt') : t('shOtherEn'), loose.filter(other).sort(byRecent));
    shelf(t('finishedPl'), all.filter(b => b.finished).sort(byRecent), { more: go('done') });
  },
  async renderGhosts() {
    const box = $('#l-ghosts'); box.replaceChildren();
    if (!Sync.on || this.q) return;
    const cloud = await Sync.list();
    const have = new Set(this.books.map(b => b.fp));
    const missing = cloud.filter(c => !have.has(c.fp) && c.title);
    if (!missing.length) return;
    box.append(el('div', { class: 'sec-h', style: { marginTop: '28px' } }, el('h2', { text: t('otherDevices') })));
    const g = el('div', { class: 'grid' });
    for (const c of missing.slice(0, 40)) {
      g.append(el('div', { class: 'card ghost' },
        el('button', { class: 'cover', onclick: () => this.ghostInfo(c) }, this.coverEl({ title: c.title, author: c.author, kind: c.kind }),
          el('div', { class: 'cbar' }, el('i', { style: { width: Math.round((c.pct || 0) * 100) + '%' } }))),
        el('div', { class: 'crow' }, el('div', { class: 'ctext' }, el('div', { class: 'ctitle', text: c.title }), el('div', { class: 'cmeta', text: this.pctLabel(c) })))));
    }
    box.append(g);
  },
  ghostInfo(c) {
    const s = Sheets.open({
      title: c.title, center: true, body: b => {
        b.append(el('p', { style: { lineHeight: 1.55, margin: '0 0 8px' }, text: t('ghostText', { f: c.fname || c.title }) }),
          el('p', { class: 'muted', style: { fontSize: '13px', margin: '0 0 18px' }, text: t('progressLbl') + ': ' + this.pctLabel(c) }),
          el('div', { style: { display: 'flex', gap: '10px' } },
            el('button', { class: 'btn', style: { flex: 1 }, text: t('forget'), onclick: async () => { Sync.remove(c.fp); Sheets.close(s); await sleep(300); this.renderGhosts(); } }),
            el('button', { class: 'btn primary', style: { flex: 1 }, text: t('addFile'), onclick: () => { Sheets.close(s); $('#l-file').click(); } })));
      }
    });
  },
  openFolder(s) { this.series = s; this.animNext = true; this.render(); $('#v-lib').scrollTo({ top: 0, behavior: 'smooth' }); },
  closeFolder() { this.series = null; this.animNext = true; this.render(); },
  scov: {},
  async loadSeriesCovers() {
    for (const u of Object.values(this.scov)) for (const x of Object.values(u)) URL.revokeObjectURL(x);
    this.scov = {};
    const names = (await DB.get('kv', 'scov:list').catch(() => null)) || [];
    for (const n of names) for (const lg of ['pt', 'en']) {
      const v = await DB.getPic('scov:' + n + ':' + lg);
      if (v && v.blob) (this.scov[n] = this.scov[n] || {})[lg] = URL.createObjectURL(v.blob);
    }
  },
  seriesCover(s) { const c = this.scov[s]; return c && (c[S.lang === 'en' ? 'en' : 'pt'] || c.pt || c.en); },
  folderCard(f) {
    const bs = f.books, top = bs.slice(0, 3).reverse();
    const read = bs.filter(b => b.finished).length, started = bs.some(b => b.pct > 0);
    const sc = this.seriesCover(f.series);
    const stack = el('button', { class: 'cover fstack' + (sc ? ' scover' : ''), 'aria-label': serName(f.series), onclick: () => this.openFolder(f.series) },
      ...(sc ? [el('img', { src: sc, alt: '', decoding: 'async' })] : top.map((b, i) => el('div', { class: 'fs', style: { '--k': top.length - 1 - i } }, this.coverEl(b)))),
      el('span', { class: 'fcount' }, icon('folder'), String(bs.length)),
      bs.some(b => this.isNew(b)) ? el('span', { class: 'newtag', text: t('nNew', { n: bs.filter(b => this.isNew(b)).length }) }) : null);
    return el('div', { class: 'card folder' }, stack,
      el('div', { class: 'crow' }, el('div', { class: 'ctext' }, el('div', { class: 'ctitle', text: serName(f.series) }),
        el('div', { class: 'cmeta', text: volCount(bs) + (read ? ' · ' + t('nRead', { n: read }) : started ? ' · ' + t('reading').toLowerCase() : '') }))));
  },
  card(b) {
    const cover = el('button', { class: 'cover', 'aria-label': bTitle(b), onclick: e => this.open(b.id, e.currentTarget) }, this.coverEl(b),
      this.isNew(b) ? el('span', { class: 'newtag', text: t('newTag') }) : null,
      b.finished ? el('span', { class: 'done' }, icon('check')) : null,
      (b.pct > 0 && !b.finished) ? el('div', { class: 'cbar' }, el('i', { style: { width: Math.round(b.pct * 100) + '%' } })) : null);
    return el('div', { class: 'card' }, cover,
      el('div', { class: 'crow' },
        el('div', { class: 'ctext' }, el('div', { class: 'ctitle', text: this.series && b.series && b.snum ? volTitle(b) : bTitle(b) }),
          el('div', { class: 'cmeta', text: this.series && b.series && b.snum ? [t('volumeN', { n: b.snum }), this.pctLabel(b)].filter(Boolean).join(' · ') : this.series && b.sextra && b.rord ? [t('readOrderN', { n: this.readRank(b) }), this.pctLabel(b)].filter(Boolean).join(' · ') : [b.author, this.pctLabel(b)].filter(Boolean).join(' · ') })),
        el('button', { class: 'icon more', 'aria-label': t('options'), onclick: () => this.menu(b) }, icon('more'))));
  },
  // the right order to read a series: numbered volumes and books of the same universe together, from obras.json "ordem"
  // every series has one: the numbered volumes in their order, books of the same universe where the library puts them
  readList(series) {
    const bs = this.unique().filter(b => b.series === series);
    const pos = b => b.rord || (!b.sextra && b.snum) || 0;
    const inOrder = bs.filter(pos).sort((a, b) => pos(a) - pos(b) || (a.sextra ? 1 : 0) - (b.sextra ? 1 : 0) || natCmp(bTitle(a), bTitle(b)));
    const rest = bs.filter(b => !pos(b)).sort((a, b) => sOrd(a) - sOrd(b) || natCmp(bTitle(a), bTitle(b)));
    return { inOrder, rest };
  },
  readRank(b) { if (!b || !b.series) return 0; const k = this.readList(b.series).inOrder.indexOf(b); return k + 1; },
  readOrder(series) {
    const { inOrder, rest } = this.readList(series);
    const next = inOrder.find(b => !b.finished);
    const s = Sheets.open({
      title: t('readOrder'), body: body => {
        body.append(el('p', { class: 'muted ro-sub', text: t([...inOrder, ...rest].some(b => b.sextra) ? 'readOrderSub' : 'readOrderSub2', { s: serName(series) }) }));
        const L = el('div', { class: 'list ro-list' });
        const row = (b, n) => {
          const th = recCover(b) instanceof Blob ? el('img', { src: URL.createObjectURL(recCover(b)), alt: '' }) : el('span', { text: (bTitle(b) || '?').slice(0, 1) });
          const sub = [b.sextra ? t('sameUniverse') : (b.snum ? t('volumeN', { n: b.snum }) : ''), b.finished ? t('finished') : this.pctLabel(b)].filter(Boolean).join(' · ');
          L.append(el('button', { class: 'li ro-li' + (b === next ? ' cur' : '') + (b.finished ? ' read' : ''), onclick: () => { Sheets.close(s); this.open(b.id); } },
            el('span', { class: 'ro-n', text: n ? String(n) : '·' }), el('span', { class: 'ro-th' }, th),
            el('div', { class: 'lt' }, bTitle(b), el('small', { text: sub })),
            b.finished ? icon('check') : (b === next ? el('span', { class: 'ro-next', text: t('readNext') }) : null)));
        };
        inOrder.forEach((b, i) => row(b, i + 1));
        if (rest.length) { L.append(el('div', { class: 'ro-h', text: t('readOrderAny') })); rest.forEach(b => row(b, 0)); }
        body.append(L);
      }
    });
  },
  menu(b) {
    const s = Sheets.open({
      title: b.title, body: body => {
        const L = el('div', { class: 'list' });
        const item = (ic, label, fn, cls, sub) => L.append(el('button', { class: 'li ' + (cls || ''), onclick: () => { Sheets.close(s); fn(); } }, icon(ic), el('div', { class: 'lt' }, label, sub ? el('small', { text: sub }) : null)));
        item('play', b.pct ? t('continueReading') : t('startReading'), () => this.open(b.id));
        item('info', t('details'), () => this.info(b));
        item('edit', t('editDetails'), () => this.edit(b));
        item('folder', t('collections'), () => this.collectionsFor(b), '', (b.collections || []).join(', ') || null);
        if (b.format === 'pdf' && b.kind !== 'comic') item('book', b.pdfView === 'page' ? t('pdfAsBook') : t('pdfAsPages'), async () => { b.pdfView = b.pdfView === 'page' ? 'book' : 'page'; b.pos = null; await saveRec(b); this.render(); });
        if (b.format === 'pdf') item('flip', b.kind === 'comic' ? t('openAsBook') : t('openAsComic'), async () => { b.kind = b.kind === 'comic' ? 'book' : 'comic'; b.pos = null; await saveRec(b); this.render(); toast(b.kind === 'comic' ? t('nowComic') : t('nowBook')); });
        if ((b.pct > 0 || b.opened) && !b.finished) item('x', t('unstart'), () => this.unstart(b), '', t('unstartSub'));
        item('check', b.finished ? t('markUnread') : t('markRead'), async () => { b.finished = !b.finished; if (b.finished) b.pct = 1; else if (b.pct >= 1) b.pct = 0.99; await saveRec(b); this.render(); });
        item('trash', t('remove'), async () => {
          if (await Sheets.confirm(t('removeQ'), t('removeText', { t: b.title }), t('remove'), true)) {
            await DB.del('books', b.id); await DB.del('files', b.id); await DB.delPrefix('kv', 'pn:' + b.id + ':');
            this.render(); toast(t('removed'));
          }
        }, 'danger');
        body.append(L);
      }
    });
  },
  info(b) {
    Sheets.open({
      title: t('details'), body: body => {
        const dl = el('dl', { class: 'kv' });
        const row = (k, v) => { if (v != null && v !== '') dl.append(el('dt', { text: k }), el('dd', { text: String(v) })); };
        row(t('title'), b.title); row(t('author'), b.author); row(t('type'), this.kindLabel(b)); row(t('format'), b.format === 'cbz' ? 'CBZ (ZIP)' : b.format.toUpperCase());
        row(t('pagesLbl'), b.pages); row(t('chaptersLbl'), b.chapters); row(t('size'), fmtSize(b.size)); row(t('file'), b.fname);
        row(t('progressLbl'), this.pctLabel(b)); row(t('bookmarks'), (b.bookmarks || []).length || null); row(t('highlights'), (b.highlights || []).length || null);
        row(t('addedOn'), new Date(b.added).toLocaleDateString(S.lang === 'en' ? 'en-US' : 'pt-BR'));
        if (b.opened) row(t('lastRead'), new Date(b.opened).toLocaleString(S.lang === 'en' ? 'en-US' : 'pt-BR', { dateStyle: 'medium', timeStyle: 'short' }));
        body.append(dl);
      }
    });
  },
  edit(b) {
    const s = Sheets.open({
      title: t('editDetails'), center: true, body: body => {
        const ti = el('input', { class: 'field', value: b.title || '' }); const au = el('input', { class: 'field', value: b.author || '', placeholder: t('author') });
        body.append(el('div', { class: 'gl', style: { fontSize: '12px', color: 'var(--muted)', margin: '0 0 6px' }, text: t('title') }), ti,
          el('div', { class: 'gl', style: { fontSize: '12px', color: 'var(--muted)', margin: '14px 0 6px' }, text: t('author') }), au,
          el('button', { class: 'btn primary block', style: { marginTop: '18px' }, text: t('save'), onclick: async () => { b.title = ti.value.trim() || b.title; b.author = au.value.trim(); await saveRec(b); Sheets.close(s); this.render(); } }));
      }
    });
  },
  collectionsFor(b) {
    const s = Sheets.open({
      title: t('collections'), body: body => {
        const draw = () => {
          body.replaceChildren();
          const all = [...new Set(this.collections().concat(b.collections || []))].sort(natCmp);
          const L = el('div', { class: 'list' });
          if (!all.length) L.append(el('div', { class: 'empty-l', text: t('noCollections') }));
          for (const c of all) {
            const on = (b.collections || []).includes(c);
            L.append(el('button', { class: 'li' + (on ? ' cur' : ''), onclick: async () => { b.collections = on ? b.collections.filter(x => x !== c) : (b.collections || []).concat(c); await saveRec(b, { sync: false }); draw(); this.render(); } }, icon(on ? 'check' : 'folder'), el('div', { class: 'lt', text: c })));
          }
          body.append(L, el('button', { class: 'btn block', style: { marginTop: '12px' }, onclick: async () => { const n = await Sheets.prompt(t('newCollection'), '', { placeholder: t('collectionPh'), ok: t('create') }); if (n) { b.collections = [...new Set((b.collections || []).concat(n))]; await saveRec(b, { sync: false }); draw(); this.render(); } } }, icon('plus'), t('newCollection')));
        };
        draw();
      }
    });
  },
  sortSheet() {
    const s = Sheets.open({
      title: t('sortBy'), body: body => {
        const L = el('div', { class: 'list' });
        for (const [v, label] of [['recent', t('sRecent')], ['added', t('sAdded')], ['title', t('sTitle')], ['author', t('sAuthor')], ['progress', t('sProgress')]])
          L.append(el('button', { class: 'li' + (S.sort === v ? ' cur' : ''), onclick: () => { setS('sort', v); Sheets.close(s); this.render(); } }, icon(S.sort === v ? 'check' : 'sort'), el('div', { class: 'lt', text: label })));
        body.append(L);
      }
    });
  },
  async open(id, from) {
    const rec = await DB.get('books', id);
    if (!rec) return;
    const fx = OpenFx.start(from, rec.kind === 'comic' ? '#000' : getComputedStyle(document.body).getPropertyValue('--paper'));
    try { await this.open2(rec, id); } finally { OpenFx.end(fx); }
  },
  async open2(rec, id) {
    let blob = await DB.get('files', rec.fileOf || id);
    // kept in the cloud (the family library): it comes down now, with the progress on screen, and stays while you read it
    if (!blob && typeof Family !== 'undefined' && Family.on && rec.fname) {
      let inCloud = false;
      try {
        busy(t('famDl', { p: 0 }));
        blob = await Family.fetchFile(rec, p => busy(t('famDl', { p })));
        inCloud = !!blob || !!Family.cloudFile(rec, Family.remote);
      } catch (e) { console.warn('download', e); inCloud = true; } finally { busy(null); }
      if (blob) await DB.put('files', rec.fileOf || id, blob);
      else if (inCloud) { Sheets.open({ title: t('famNeedNet'), center: true, body: b => b.append(el('p', { style: { lineHeight: 1.5 }, text: t('famNeedNetText') }), el('button', { class: 'btn primary block', text: 'OK', onclick: () => Sheets.close() })) }); return; }
    }
    if (!blob) { Sheets.confirm(t('fileMissing'), t('fileMissingText'), t('addFile')).then(ok => ok && $('#l-file').click()); return; }
    // resume from another device?
    const cloud = await Sync.pull(rec.fp);
    if (mergeCloud(rec, cloud)) toast(t('syncedPos'));
    rec.prevOpened = rec.opened; rec.opened = Date.now();
    await DB.put('books', rec.id, rec);
    Pause.start();
    try {
      if (rec.kind === 'comic') await Comic.open(rec, blob);
      else if (rec.format === 'pdf' && rec.pdfView !== 'page') await Book.open(rec, blob);
      else if (rec.format === 'pdf') await PdfBook.open(rec, blob);
      else await Book.open(rec, blob);
    } catch (e) {
      console.error(e); busy(null); Pause.stop(); App.show('v-lib');
      Sheets.open({ title: t('openFail'), center: true, body: b => b.append(el('p', { style: { lineHeight: 1.5 }, text: (e && e.message) || String(e) }), el('button', { class: 'btn primary block', text: 'OK', onclick: () => Sheets.close() })) });
    }
  },
};

// Book and series names follow the app language: obras.json "titles"/"seriesT" ({pt, en}), plus the Harry Potter names
const HP_T = [['Pedra Filosofal', "Sorcerer's Stone"], ['Câmara Secreta', 'Chamber of Secrets'], ['Prisioneiro de Azkaban', 'Prisoner of Azkaban'], ['Cálice de Fogo', 'Goblet of Fire'], ['Ordem da Fênix', 'Order of the Phoenix'], ['Enigma do Príncipe', 'Half-Blood Prince'], ['Relíquias da Morte', 'Deathly Hallows']];
function bTitle(b) {
  if (!b) return '';
  const en = S.lang === 'en', T = b.titles;
  if (T && (en ? T.en : T.pt)) return en ? T.en : T.pt;
  const x = b.title || '';
  if (/harry potter/i.test(x)) for (const [pt, e] of HP_T) {
    const f = s => fold(s).replace(/[^a-z0-9 ]/g, '');
    if (f(x).includes(f(pt)) || f(x).includes(f(e)) || (e === "Sorcerer's Stone" && f(x).includes('philosophers stone'))) return en ? 'Harry Potter and the ' + e : 'Harry Potter e ' + (/^(Pedra|Câmara|Ordem)/.test(pt) ? 'a ' : 'o ') + pt;
  }
  return x;
}
// books of the same universe come after the volumes, in their own reading order when the library gives one
function sOrd(b) { return b.sextra ? 1e6 + (b.xnum || 999) : (b.snum || 0); }
function volCount(bs) { const ex = bs.filter(b => b.sextra).length, n = bs.length - ex; return [n ? t('nVolumes', { n }) : '', ex ? t(ex === 1 ? 'nExtra1' : 'nExtra', { n: ex }) : ''].filter(Boolean).join(' · '); }
function recCover(b) { return (b && S.lang === 'en' && b.coverEn instanceof Blob) ? b.coverEn : b && b.cover; }
function serName(s) {
  if (!s) return '';
  const b = (Lib.books || []).find(x => x.series === s && x.seriesT);
  const T = b && b.seriesT;
  return (T && (S.lang === 'en' ? T.en : T.pt)) || s;
}

// "Harry Potter and the Chamber of Secrets" inside the "Harry Potter" folder → "Chamber of Secrets"
function volTitle(b) {
  let x = bTitle(b).replace(/^.*?—\s*/, '');
  const sn = [serName(b.series), b.series].find(n => n && x.toLowerCase().startsWith(n.toLowerCase()));
  if (sn) x = x.slice(sn.length).replace(/^[\s:,–—-]*(and the|and|e o|e a|e|the|o|a)\s+/i, '').trim();
  x = x.replace(/^[\s:,–—-]+/, '');
  // a book named just like its series (Duna in the Duna folder) keeps its own name
  return x ? x.charAt(0).toUpperCase() + x.slice(1) : (bTitle(b) || t('volumeN', { n: b.snum }));
}

function seriesKey(x) { return (x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }
