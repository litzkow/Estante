/* ================= family library: a private GitHub repository shared by the household =================
   Every book or comic added on one phone is uploaded to the private repo; the other phones download it.
   Only people with the access key (a GitHub token for that one private repo) can see the files. */
const Family = {
  get on() { return !!(S.famRepo && S.famToken); },
  async api(path, opts = {}) {
    const r = await fetch('https://api.github.com' + path, {
      ...opts, headers: { Authorization: 'Bearer ' + S.famToken, Accept: opts.raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
    });
    if (r.status === 401 || r.status === 403) throw new Error(t('famDenied'));
    if (r.status === 404 && !opts.ok404) throw new Error(t('famNotFound'));
    return r;
  },
  repo() { return '/repos/' + S.famRepo.replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/+$/, ''); },
  // ---------- onde ficam os livros: no GitHub (antigo) ou no Google Drive, pela ponte grátis ----------
  // armazem.json na biblioteca diz { "livros": "drive", "ponte": "https://..." }; sem ele, tudo continua no GitHub.
  async armazem() {
    if (this._arm && Date.now() - this._armAt < 600000) return this._arm;
    let a;
    try {
      const r = await this.api(this.repo() + '/contents/armazem.json', { raw: true, ok404: true });
      if (!r.ok && r.status !== 404) throw new Error('armazem ' + r.status);
      const j = r.ok ? await r.json() : null;
      a = j && j.livros === 'drive' && j.ponte ? { drive: true, ponte: String(j.ponte).replace(/\/+$/, '') } : { drive: false };
      setS('famArm', a);
    } catch (e) { if (!S.famArm) throw e; return S.famArm; } // sem internet: vale o último lugar conhecido (nunca "arquivo não encontrado" por engano)
    this._arm = a; this._armAt = Date.now();
    return a;
  },
  async ponte(path, opts = {}) {
    const a = await this.armazem();
    const r = await fetch(a.ponte + path, { ...opts, headers: { Authorization: 'Bearer ' + S.famToken, ...(opts.headers || {}) } });
    if (r.status === 401 || r.status === 403) throw new Error(t('famDenied'));
    if (r.status === 404 && !opts.ok404) throw new Error(t('famNotFound'));
    return r;
  },
  // o arquivo de um livro da biblioteca (do Drive ou do GitHub)
  async raw(f) {
    const a = await this.armazem();
    if (a.drive && /^livros\//.test(f.path)) return this.ponte('/arquivo/' + f.path.split('/').map(encodeURIComponent).join('/'));
    return this.api(this.repo() + '/contents/' + f.path.split('/').map(encodeURIComponent).join('/'), { raw: true });
  },
  async list() {
    const a = await this.armazem();
    if (a.drive) {
      const r = await this.ponte('/lista?pasta=livros', { ok404: true });
      if (!r.ok) return [];
      const j = await r.json(); return Array.isArray(j) ? j.filter(f => f.type === 'file') : [];
    }
    const r = await this.api(this.repo() + '/contents/livros', { ok404: true });
    if (r.status === 404) return [];
    const j = await r.json(); return Array.isArray(j) ? j.filter(f => f.type === 'file') : [];
  },
  // na mudança para o Drive: o que este celular já tinha recebido do GitHub continua contado como recebido (pelo nome)
  // (recebidos.json: a lista de como os livros estavam no GitHub antes da mudança, para um livro apagado da estante não voltar)
  async migrarRecebidos() {
    if (S.famDriveMig) return;
    const got = new Set(S.famGot || []), nomes = new Set(S.famGotN || []);
    const r = await this.api(this.repo() + '/contents/recebidos.json', { raw: true, ok404: true });
    if (!r.ok && r.status !== 404) throw new Error('recebidos ' + r.status);
    for (const f of r.ok ? await r.json() : []) if (got.has(f.sha)) nomes.add(f.name);
    setS('famGotN', [...nomes]); setS('famDriveMig', true);
  },
  safe(name) { return name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.\- ]+/g, '').replace(/\s+/g, ' ').trim() || 'livro'; },
  b64(buf) {
    const u = new Uint8Array(buf); let s = '';
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return btoa(s);
  },
  async upload(blob, name) {
    if (blob.size > 95 * 1024 * 1024) throw new Error(t('famTooBig', { f: name }));
    if ((await this.armazem()).drive) {
      const r = await this.ponte('/arquivo/livros/' + encodeURIComponent(this.safe(name)), { method: 'PUT', body: blob, headers: { 'Content-Type': 'application/octet-stream' } });
      if (!r.ok) throw new Error('upload ' + r.status);
      return;
    }
    const R = this.repo();
    const ref = await (await this.api(R + '/git/ref/heads/main')).json();
    const head = ref.object.sha;
    const cm = await (await this.api(R + '/git/commits/' + head)).json();
    const bl = await (await this.api(R + '/git/blobs', { method: 'POST', body: JSON.stringify({ content: this.b64(await blob.arrayBuffer()), encoding: 'base64' }) })).json();
    const tr = await (await this.api(R + '/git/trees', { method: 'POST', body: JSON.stringify({ base_tree: cm.tree.sha, tree: [{ path: 'livros/' + this.safe(name), mode: '100644', type: 'blob', sha: bl.sha }] }) })).json();
    const nc = await (await this.api(R + '/git/commits', { method: 'POST', body: JSON.stringify({ message: 'Estante: ' + this.safe(name), tree: tr.sha, parents: [head] }) })).json();
    await this.api(R + '/git/refs/heads/main', { method: 'PATCH', body: JSON.stringify({ sha: nc.sha }) });
  },
  // everything on this phone that the family library does not have yet (the free books come from the site)
  async pushAll(onProgress) {
    const remote = new Set((await this.list()).map(f => f.name));
    const books = (await DB.all('books')).filter(b => !(S.starterGot || []).includes(b.fname));
    let n = 0;
    for (const b of books) {
      const nm = this.safe(b.fname || b.title + '.' + b.format);
      if (remote.has(nm)) continue;
      const blob = await DB.get('files', b.id); if (!blob) continue;
      onProgress && onProgress(b.title);
      await this.upload(blob, nm); remote.add(nm); n++;
    }
    return n;
  },
  // the AI voice key shared with the household (voz.json in the private library): put once, works on every family device
  async putJSON(file, obj, msg) {
    const path = this.repo() + '/contents/' + file;
    let sha; try { const r = await this.api(path, { ok404: true }); if (r.ok) sha = (await r.json()).sha; } catch (e) { }
    const content = btoa(unescape(encodeURIComponent(JSON.stringify(obj))));
    await this.api(path, { method: 'PUT', body: JSON.stringify({ message: msg || 'Estante: ' + file, content, sha }) });
  },
  async getJSON(file) { try { const r = await this.api(this.repo() + '/contents/' + file, { raw: true, ok404: true }); return r.ok ? await r.json() : null; } catch (e) { return null; } },
  async shareKey(key) {
    await this.putJSON('voz.json', { gemKey: key, at: Date.now() }, 'Estante: voz de IA da família');
    setS('gemNotify', true); // whoever shares the key is the one who pays: spending alerts come to this device only
    setS('gemSharedKey', key);
  },
  async takeKey() {
    try {
      const r = await this.api(this.repo() + '/contents/voz.json', { raw: true, ok404: true }); if (!r.ok) return;
      const j = await r.json(); if (!j || !j.gemKey) return;
      if (S.gemKey && S.gemKey === j.gemKey && !S.gemKeyFam && S.gemSharedKey !== j.gemKey) { setS('gemSharedKey', j.gemKey); setS('gemNotify', true); }
      if (!S.gemKey || (S.gemKeyFam && S.gemKey !== j.gemKey)) { setS('gemKey', j.gemKey); setS('gemKeyFam', true); if (!S.ttsEngine) setS('ttsEngine', 'gemini'); }
    } catch (e) { console.warn('voz', e); }
  },
  // obras.json in the family library: which files are the same book in two languages, series order, covers, fixed versions
  async catalog() {
    try { const c = await this.api(this.repo() + '/contents/obras.json', { raw: true, ok404: true }); if (!c.ok) return null; const j = await c.json(); return Array.isArray(j) ? j : null; } catch (e) { console.warn('obras', e); return null; }
  },
  incoming: new Set(),
  // one small, quiet line while new things download (no names flashing by)
  progress(k, n) {
    let p = $('#fam-prog');
    if (!n) { if (p) p.classList.remove('on'); return; }
    if (!p) { p = el('div', { id: 'fam-prog' }, el('i'), el('span')); document.body.append(p); }
    p.lastChild.textContent = t('famUpdating', { k, n });
    p.firstChild.style.width = Math.round((k - 1) / n * 100) + '%';
    p.classList.add('on');
  },
  async tag(cat, defer) {
    let ch = false; const covers = new Map();
    for (const b of await DB.all('books')) {
      const x = cat.find(x => this.safe(x.file) === this.safe(b.fname || '')); if (!x) continue;
      let dirty = false;
      if (x.work && (b.work !== x.work || b.lang !== x.lang)) { b.work = x.work; b.lang = x.lang; dirty = true; }
      else if (!x.work && x.lang && b.lang !== x.lang) { b.lang = x.lang; dirty = true; }
      // extra: same universe, outside the numbered series (shown at the bottom of the folder, "Do mesmo universo")
      if (x.series && (b.series !== x.series || b.snum !== x.num || !!b.sextra !== !!x.extra)) { b.series = x.series; b.snum = x.extra ? undefined : x.num; b.sextra = !!x.extra; dirty = true; }
      if (x.extra && (b.xnum || null) !== (x.num || null)) { b.xnum = x.num || null; dirty = true; }
      // ordem: the place of this book in the series' reading order (also for books of the same universe)
      if ((b.rord || null) !== (x.ordem || null)) { b.rord = x.ordem || null; dirty = true; }
      if (x.v && b.fv !== x.v) { b.fv = x.v; dirty = true; }
      if (Array.isArray(x.ins) && JSON.stringify(b.ins || []) !== JSON.stringify(x.ins)) { b.ins = x.ins.slice(); dirty = true; }
      if (x.kind && b.kind !== x.kind) { b.kind = x.kind; b.pos = null; dirty = true; }
      // mangá: lê da direita para a esquerda (só se a pessoa ainda não escolheu a direção desse livro)
      if (x.dir && (!b.prefs || b.prefs.dir === undefined)) { b.prefs = b.prefs || {}; b.prefs.dir = x.dir; dirty = true; }
      if (x.title && b.title !== x.title) { b.title = x.title; dirty = true; }
      if (x.titles && JSON.stringify(b.titles) !== JSON.stringify(x.titles)) { b.titles = x.titles; dirty = true; }
      if (JSON.stringify(b.seriesT || null) !== JSON.stringify(x.seriesT || null)) { b.seriesT = x.seriesT || null; dirty = true; }
      // cover: "capas/x.jpg", or { pt, en } for a cover in each app language
      const cvr = x.cover && (typeof x.cover === 'string' ? { pt: x.cover } : x.cover);
      const cvTag = cvr && (typeof x.cover === 'string' ? x.cover : (cvr.pt || '') + '|' + (cvr.en || '')) + '#' + (x.cv || 1);
      if (cvr && b.cv !== cvTag) {
        try {
          const get = async path => {
            let bl = covers.get(path);
            if (!bl) { const r = await this.api(this.repo() + '/contents/' + path.split('/').map(encodeURIComponent).join('/'), { raw: true, ok404: true }); bl = r.ok ? await r.blob() : null; if (bl) covers.set(path, bl); }
            if (!bl || bl.size < 2000) return null; const buf = await bl.arrayBuffer(); return DB.isImg(buf) ? new Blob([buf], { type: 'image/jpeg' }) : null; // (the picture itself, in memory)
          };
          const main = await get(cvr.pt || cvr.en), en = cvr.en && cvr.pt ? await get(cvr.en) : null;
          if (main) { b.cover = main; b.coverEn = en || null; b.cv = cvTag; dirty = true; }
        } catch (e) { console.warn('capa', e); }
      }
      if (dirty) { await DB.put('books', b.id, b); ch = true; }
    }
    if (ch) { if (defer) this.changed = true; else await Lib.render(); }
  },
  // series.json in the family library: a cover of its own for each series folder, one per app language
  async seriesCovers(defer) {
    try {
      const r = await this.api(this.repo() + '/contents/series.json', { raw: true, ok404: true }); if (!r.ok) return;
      const list = await r.json(); if (!Array.isArray(list)) return;
      let ch = false; const names = [];
      for (const x of list) {
        if (!x.series || !x.cover) continue; names.push(x.series);
        for (const lg of ['pt', 'en']) {
          const path = x.cover[lg]; if (!path) continue;
          const k = 'scov:' + x.series + ':' + lg, tg = path + '#' + (x.v || 1);
          const have = await DB.getPic(k); if (have && have.tag === tg && have.blob) continue;
          const res = await this.api(this.repo() + '/contents/' + path.split('/').map(encodeURIComponent).join('/'), { raw: true, ok404: true }); if (!res.ok) continue;
          const bl = await res.blob(); if (bl.size < 2000) continue;
          await DB.putPic(k, tg, new Blob([bl], { type: 'image/jpeg' })); ch = true;
        }
      }
      const old = (await DB.get('kv', 'scov:list').catch(() => null)) || [];
      if (JSON.stringify(old) !== JSON.stringify(names)) { await DB.put('kv', 'scov:list', names); ch = true; }
      if (ch) { await Lib.loadSeriesCovers(); if (defer) this.changed = true; else await Lib.render(); }
    } catch (e) { console.warn('capas das séries', e); }
  },
  // a comic that got pages put in (issue covers): the new file replaces the old one in place, and everything kept per page
  // (translations already paid, panel order, where the reader stopped) moves along to the page's new number
  async reflow(b, x, remote) {
    const f = remote.find(f => f.name === this.safe(x.file)); if (!f) throw new Error('file not listed');
    // (a comic that is only in the cloud right now is not downloaded: the fixed file comes down when it is opened)
    const here = !!(await DB.get('files', b.id).catch(() => null));
    let blob = null;
    if (here) { const r = await this.raw(f); blob = await r.blob(); if (!blob.size) throw new Error('empty'); }
    const oldIns = (b.ins || []).slice().sort((a, b) => a - b), newIns = x.ins.slice().sort((a, b) => a - b);
    const toOrig = o => oldIns.includes(o) ? -1 : o - oldIns.filter(p => p < o).length;
    const toNew = q => { let n = q; for (const p of newIns) if (p <= n) n++; return n; };
    const map = o => { const q = toOrig(o); return q < 0 ? -1 : toNew(q); };
    const keys = async p => { try { return await DB._do('kv', 'readonly', s => s.getAllKeys(IDBKeyRange.bound(p, p + '\uffff'))); } catch (e) { return []; } };
    for (const p of ['ctr5:', 'ctimg:', 'cpn:']) {
      const pre = p + b.id + ':', moved = [];
      for (const k of await keys(pre)) { const rest = String(k).slice(pre.length).split(':'), i = +rest[0]; moved.push([k, rest, await DB.get('kv', k)]); }
      await DB.delPrefix('kv', pre);
      for (const [, rest, v] of moved) { const n = map(+rest[0]); if (n >= 0 && v != null) await DB.put('kv', pre + [n, ...rest.slice(1)].join(':'), v); }
    }
    for (const p of ['cpg:', 'th:', 'pn:']) await DB.delPrefix('kv', p + b.id + ':');
    if (blob) await DB.put('files', b.id, blob);
    if (b.pos && b.pos.page != null) { const n = map(b.pos.page); if (n >= 0) b.pos.page = n; b.pos.step = 0; }
    b.pages = (b.pages || 0) - oldIns.length + newIns.length; b.ins = newIns; b.fv = x.v;
    await DB.put('books', b.id, b);
  },
  // ---------- the phone keeps only what you are reading; everything stays in the cloud (the family library) ----------
  // A book or comic comes down when you open it. What you have not opened in a while (and is safe in the cloud) leaves the phone
  // on its own (30 days), with its drawn comic pages; its name, cover, place and notes stay (and it stays in "Continuar lendo").
  // Up to about 1.5 GB is kept. Reading a series, the next volume comes down by itself past the middle of this one.
  BUDGET: 1.5e9,
  cloudFile(rec, remote) { const n = this.safe(rec.fname || ''); return (remote || []).find(f => f.name === n) || null; },
  async fetchFile(rec, onPct) {
    const remote = this.remote && Date.now() - this.remoteAt < 600000 ? this.remote : await this.list();
    this.remote = remote; this.remoteAt = Date.now();
    const f = this.cloudFile(rec, remote); if (!f) return null;
    const r = await this.raw(f);
    if (!r.ok) throw new Error('download ' + r.status);
    const total = f.size || +r.headers.get('content-length') || 0;
    let blob;
    if (!onPct) blob = await r.blob(); // (in the background: no progress, and the file never passes through the app's own memory)
    else if (r.body && r.body.getReader && total) {
      const rd = r.body.getReader(), parts = []; let got = 0, shown = -1;
      for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; const p = Math.min(99, Math.floor(got / total * 100)); if (p !== shown) { shown = p; onPct && onPct(p); } }
      blob = new Blob(parts);
    } else blob = await r.blob();
    if (!blob.size) throw new Error('empty');
    return blob;
  },
  // reading a series: past the middle of a volume, the next one comes down quietly, so it opens at once
  async prefetchNext(rec) {
    if (!this.on || !rec || !rec.series || this.prefetching || typeof Lib === 'undefined' || !Lib.readList) return;
    const done = this.pfDone = this.pfDone || new Set(); if (done.has(rec.id)) return; done.add(rec.id);
    let list; try { list = Lib.readList(rec.series).inOrder; } catch (e) { return; }
    const i = list.findIndex(b => b.id === rec.id), nx = i >= 0 ? list[i + 1] : null; if (!nx || !nx.fname) return;
    const fid = nx.fileOf || nx.id;
    if (await DB.get('files', fid).catch(() => null)) return;
    this.prefetching = true;
    try {
      const blob = await this.fetchFile(nx);
      if (blob) { await DB.put('files', fid, blob); const r = await DB.get('books', nx.id); if (r) { r.prefetched = Date.now(); await DB.put('books', r.id, r); } console.log('[estante] próximo volume já no celular:', nx.title); }
    } catch (e) { console.warn('próximo volume', e); done.delete(rec.id); } finally { this.prefetching = false; }
  },
  async trim(remote) {
    if (!remote || !remote.length || !DB.ok || DB.readFail) return;
    const names = new Set(remote.map(f => f.name));
    let keys; try { keys = new Set(await DB._do('files', 'readonly', s => s.getAllKeys())); } catch (e) { return; }
    const all = await DB.all('books'); if (DB.readFail) return;
    const now = Date.now(), day = 864e5;
    const open = new Set([typeof Book !== 'undefined' && Book.rec, typeof Comic !== 'undefined' && Comic.rec, typeof PdfBook !== 'undefined' && PdfBook.rec].filter(Boolean).map(r => r.fileOf || r.id));
    const g = new Map();
    for (const b of all) {
      const fid = b.fileOf || b.id; if (!keys.has(fid)) continue;
      const o = g.get(fid) || { fid, ids: [], size: 0, last: 0, reading: false, cloud: false }; g.set(fid, o);
      o.ids.push(b.id); o.size = Math.max(o.size, b.size || 0);
      o.last = Math.max(o.last, b.opened || 0, now - (b.added || 0) < 14 * day ? b.added : 0, now - (b.prefetched || 0) < 14 * day ? b.prefetched : 0);
      if ((b.pct || 0) > 0 && !b.finished) o.reading = true;
      if (b.fname && names.has(this.safe(b.fname))) o.cloud = true;
    }
    // only what is safe in the cloud may leave; what is open right now always stays
    const list = [...g.values()].filter(o => o.cloud && !open.has(o.fid));
    const score = o => (o.reading ? 1e14 : 0) + o.last;
    list.sort((a, b) => score(b) - score(a));
    let used = 0, freed = 0, n = 0;
    for (const o of list) {
      const keep = o.last && now - o.last < 30 * day && used + o.size <= this.BUDGET;
      if (keep) { used += o.size; continue; }
      try {
        await DB.del('files', o.fid);
        for (const id of o.ids) { await DB.delPrefix('kv', 'cpg:' + id + ':'); await DB.delPrefix('kv', 'th:' + id + ':'); }
        freed += o.size; n++;
      } catch (e) { console.warn('trim', e); }
    }
    if (n) { console.log('[estante] tirei do celular', n, 'arquivos', Math.round(freed / 1e6), 'MB'); if (freed > 2e8) toast(t('famFreed', { n: freed >= 1e9 ? (freed / 1e9).toFixed(1).replace('.', ',') + ' GB' : Math.round(freed / 1e6) + ' MB' }), 4500); }
    return { n, freed };
  },
  // new files from the family library → this phone
  async sync(quiet) {
    if (!this.on || this.syncing) return;
    // the saved shelf could not be read: never download everything again into memory (that is what made the shelf look empty)
    if (!DB.ok || DB.readFail) return;
    this.syncing = true;
    try {
      this._arm = null; // olha de novo onde ficam os livros
      if ((await this.armazem()).drive) await this.migrarRecebidos();
      const remote = await this.list();
      const cat = await this.catalog();
      // a file that was fixed in the family library (v changed): drop the old copy so the new one comes down
      if (cat) for (const x of cat.filter(x => x.v)) {
        const all = await DB.all('books'), b = all.find(b => this.safe(b.fname || '') === this.safe(x.file));
        if (b && b.fv !== x.v && Array.isArray(x.ins) && b.kind === 'comic') { try { await this.reflow(b, x, remote); continue; } catch (e) { console.warn('reflow', e); } }
        if (b && b.fv !== x.v) for (const d of all.filter(d => d.id === b.id || d.fileOf === b.id)) { await DB.del('books', d.id); await DB.del('files', d.id); await DB.delPrefix('kv', 'pn:' + d.id + ':'); }
      }
      // removed from the family library (remove: true): take it off this phone too and never bring it back
      const gone = new Set((cat || []).filter(x => x.remove).map(x => this.safe(x.file)));
      if (gone.size) { const all = await DB.all('books'); for (const b of all.filter(b => gone.has(this.safe(b.fname || '')))) for (const d of all.filter(d => d.id === b.id || d.fileOf === b.id)) { await DB.del('books', d.id); await DB.del('files', d.id); await DB.delPrefix('kv', 'pn:' + d.id + ':'); } }
      const have = new Set((await DB.all('books')).map(b => this.safe(b.fname || '')));
      if (DB.readFail) return;
      const got = new Set(S.famGot || []), gotN = new Set(S.famGotN || []);
      const todo = remote.filter(f => !have.has(f.name) && !got.has(f.sha) && !gotN.has(f.name) && !gone.has(f.name));
      // everything new comes down quietly and stays out of sight; then the shelf changes once, already named and with covers
      for (const f of todo) this.incoming.add(f.name);
      let k = 0;
      try {
        for (const f of todo) {
          this.progress(++k, todo.length);
          const r = await this.raw(f);
          if (!r.ok) throw new Error('download ' + r.status);
          const blob = await r.blob();
          this.importing = true;
          try { await importFiles([new File([blob], f.name)], { quiet: true }); } finally { this.importing = false; }
          got.add(f.sha); setS('famGot', [...got]); gotN.add(f.name); setS('famGotN', [...gotN]);
        }
        if (todo.length || gone.size) await splitCollections(true);
        if (cat) await this.tag(cat, true);
        await this.seriesCovers(true);
      } finally { this.incoming.clear(); this.progress(0, 0); }
      if (todo.length || gone.size || this.changed) { this.changed = false; await Lib.render(); }
      if (todo.length) toast(todo.length === 1 ? t('famNewOne') : t('famNewMany', { n: todo.length }), 3500);
      this.remote = remote; this.remoteAt = Date.now();
      try { await this.trim(remote); } catch (e) { console.warn('trim', e); }
      await this.takeKey();
      GemTTS.report(true); GemTTS.checkFamily();
    } catch (e) { if (!quiet) toast(e.message || String(e)); console.warn('family', e); }
    finally { this.syncing = false; }
  },
  // called after the reader adds files on this phone
  async afterImport(files) {
    if (!this.on || this.importing || S.famAuto === false) return;
    for (const f of files) {
      try { toast(t('famUploading', { f: f.name })); await this.upload(f, f.name); toast(t('famUploaded')); }
      catch (e) { toast(e.message || String(e)); }
    }
  },
  convite() { return location.origin + location.pathname + '#familia=' + btoa(unescape(encodeURIComponent(JSON.stringify({ r: S.famRepo, t: S.famToken })))); },
  // the invite works opened as a link or pasted in the family screen (the home-screen app doesn't share data with Safari)
  async usarConvite(txt) {
    const m = String(txt || '').match(/familia=([A-Za-z0-9+/=_-]+)/); if (!m) return false;
    try {
      const j = JSON.parse(decodeURIComponent(escape(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')))));
      if (!j.r || !j.t) return false;
      setS('famRepo', j.r); setS('famToken', j.t); AudioBook.idx = null;
      const n = (await this.list()).length; toast(t('famOk', { n }), 6000); this.sync(); return true;
    } catch (e) { toast(e.message || String(e), 6000); return false; }
  },
  // ---- guided invite: nothing is unlocked in Safari; only the installed app joins, after she accepts ----
  standalone() { return navigator.standalone === true || !!(window.matchMedia && matchMedia('(display-mode: standalone)').matches); },
  ios() { return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); },
  tela(titulo, corpo, botoes) {
    const card = el('div', { class: 'tw-card in' }, el('div', { class: 'tw-art', html: TOUR_ART.welcome }),
      el('div', { class: 'tw-txt' }, el('h2', { text: titulo }), corpo), el('div', { class: 'tw-btns', style: { flexDirection: 'column', gap: '8px', marginTop: '14px' } }, ...botoes.map(b => { b.style.flex = 'none'; b.style.width = '100%'; b.style.minHeight = '50px'; return b; })));
    const bd = el('div', { class: 'tour' }, card); document.body.append(bd);
    return () => { bd.classList.add('out'); setTimeout(() => bd.remove(), 300); };
  },
  passos(lista) {
    const SHARE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:-3px;margin:0 2px"><path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>';
    return el('ol', { style: { textAlign: 'left', margin: '12px 0 4px', paddingLeft: '22px', lineHeight: 1.55, fontSize: '15px' } },
      ...lista.map(x => el('li', { style: { margin: '6px 0' }, html: esc(t(x)).replace('[c]', SHARE) })));
  },
  async fromLink() {
    if (!/familia=/.test(location.hash)) return;
    const h = location.hash; history.replaceState(null, '', location.pathname + location.search);
    this.pendente = location.origin + location.pathname + '#' + h.slice(h.indexOf('familia='));
    await new Promise(r => setTimeout(r, 900)); // after the splash
    if (this.ios() && !this.standalone()) {
      // Safari: only explains how to install; the invite goes to the clipboard, the books stay locked
      const msg = el('p', { text: t('famInvTx') }), lista = this.passos(['famInvS1', 'famInvS2', 'famInvS3']);
      const btn = el('button', { class: 'btn primary', text: t('famInvGo'), onclick: async () => {
        try { await navigator.clipboard.writeText(this.pendente); } catch (e) { }
        msg.textContent = t('famInvCopied'); btn.textContent = t('famInvOk'); btn.onclick = () => fechar();
      } });
      const fechar = this.tela(t('famInvT'), el('div', {}, msg, lista), [btn]);
    } else {
      // installed app (or a computer/Android browser): asks before joining
      const fechar = this.tela(t('famInvJoinT'), el('p', { text: t('famInvJoinTx') }), [
        el('button', { class: 'btn primary', text: t('famInvEnter'), onclick: async () => { fechar(); await this.usarConvite(this.pendente); Lib.render(); } }),
        el('button', { class: 'btn ghost', text: t('famInvLater'), onclick: () => fechar() })]);
    }
  },
  // installed app, not connected yet: "Got an invite?" (reads the link she copied in Safari)
  async perguntar() {
    if (this.on || this.pendente || !this.standalone() || S.famNoAsk) return false;
    return new Promise(res => {
      const campo = el('input', { class: 'inp', style: { marginTop: '10px', display: 'none' }, placeholder: t('famPastePh') });
      const msg = el('p', { text: t('famInvAppTx') });
      const entrar = async txt => { if (await this.usarConvite(txt)) { fechar(); Lib.render(); res(true); return true; } return false; };
      const fechar = this.tela(t('famInvAppT'), el('div', {}, msg, campo), [
        el('button', { class: 'btn primary', text: t('famInvEnter'), onclick: async () => {
          if (campo.style.display !== 'none' && campo.value) { if (!(await entrar(campo.value))) msg.textContent = t('famBadInvite'); return; }
          let txt = ''; try { txt = await navigator.clipboard.readText(); } catch (e) { }
          if (!(await entrar(txt))) { msg.textContent = t('famInvFail'); campo.style.display = ''; campo.focus(); }
        } }),
        el('button', { class: 'btn ghost', text: t('famInvNo'), onclick: () => { setS('famNoAsk', true); fechar(); res(false); } })]);
    });
  },
  sheet() {
    Sheets.open({
      title: t('famTitle'), body: b => {
        const repo = el('input', { class: 'inp', placeholder: t('famRepoPh'), value: S.famRepo || '' });
        const tok = el('input', { class: 'inp', style: { marginTop: '8px' }, placeholder: t('famTokPh'), value: S.famToken || '', type: 'password' });
        const status = el('p', { class: 'muted', style: { fontSize: '13px', lineHeight: 1.45 } });
        b.append(
          el('p', { style: { lineHeight: 1.5, marginTop: 0 }, text: t('famIntro') }),
          el('ol', { class: 'steps' }, ...[t('famStep1'), t('famStep2'), t('famStep3'), t('famStep4')].map(s => el('li', { text: s }))),
          repo, tok, status,
          el('button', { class: 'btn primary block', text: t('famConnect'), onclick: async () => {
            setS('famRepo', repo.value.trim()); setS('famToken', tok.value.trim()); status.textContent = t('famTesting');
            try { const n = (await this.list()).length; status.textContent = t('famOk', { n }); this.sync(); }
            catch (e) { status.textContent = e.message || String(e); }
          } }),
          el('button', { class: 'btn block', style: { marginTop: '8px' }, text: t('famPushAll'), onclick: async e => {
            const btn = e.currentTarget; btn.disabled = true;
            try { const n = await this.pushAll(name => { btn.textContent = t('famUploading', { f: name }); }); btn.textContent = t('famPushed', { n }); }
            catch (err) { btn.disabled = false; btn.textContent = t('famPushAll'); status.textContent = err.message || String(err); }
          } }),
          this.on && el('button', { class: 'btn block', style: { marginTop: '8px' }, text: t('famInvite'), onclick: async () => {
            const url = this.convite();
            try { if (navigator.share) { await navigator.share({ title: 'Estante', text: t('famInviteMsg'), url }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
            try { await navigator.clipboard.writeText(url); toast(t('famInviteCopied'), 5000); } catch (e) { prompt(t('famInviteCopy'), url); }
          } }),
          this.on && el('p', { class: 'muted', style: { fontSize: '12.5px', lineHeight: 1.45 }, text: t('famInviteNote') }),
          (() => { const inp = el('input', { class: 'inp', style: { marginTop: '14px' }, placeholder: t('famPastePh') });
            return el('div', {}, inp, el('button', { class: 'btn block', style: { marginTop: '8px' }, text: t('famPaste'), onclick: async () => {
              if (await this.usarConvite(inp.value)) { repo.value = S.famRepo; tok.value = S.famToken; status.textContent = t('famLinked'); } else status.textContent = t('famBadInvite');
            } })); })(),
          wToggle(t('famAuto'), t('famAutoSub'), S.famAuto !== false, v => setS('famAuto', v)),
          el('p', { class: 'muted', style: { fontSize: '12.5px', lineHeight: 1.45 }, text: t('famWife') }));
      },
    });
  },
};
