/* ================= local storage (IndexedDB) ================= */
const DB = {
  db: null, ok: false, readFail: false,
  mem: { books: new Map(), files: new Map(), kv: new Map() },
  // iPhone: the link to the saved shelf sometimes takes long to open, or drops after the app sits in the background.
  // So: wait longer, try again, and reconnect on its own instead of falling back to "memory only" (which hid the shelf).
  _open(ms = 20000) {
    return new Promise((res, rej) => {
      let done = false; const fin = (f, v) => { if (!done) { done = true; f(v); } };
      let r; try { r = indexedDB.open('estante', 1); } catch (e) { return rej(e); }
      r.onupgradeneeded = () => {
        const d = r.result;
        for (const s of ['books', 'files', 'kv']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s);
      };
      r.onsuccess = () => {
        const d = r.result;
        if (done) { try { d.close(); } catch (e) { } return; }
        d.onclose = () => { if (this.db === d) this.db = null; };
        d.onversionchange = () => { try { d.close(); } catch (e) { } if (this.db === d) this.db = null; };
        this.db = d; fin(res, d);
      };
      r.onerror = () => fin(rej, r.error || new Error('idb'));
      r.onblocked = () => console.warn('IndexedDB esperando outra aba fechar');
      setTimeout(() => fin(rej, new Error('timeout')), ms);
    });
  },
  async open() {
    if (!window.indexedDB) { console.warn('IndexedDB indisponível'); this.ok = false; return; }
    for (let i = 0; i < 4 && !this.ok; i++) {
      try { await this._open(i < 3 ? 20000 : 30000); this.ok = true; }
      catch (e) { console.warn('IndexedDB, tentativa ' + (i + 1), e); await new Promise(r => setTimeout(r, 600 * (i + 1))); }
    }
    if (this.ok) try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) { }
  },
  _conn() {
    if (this.db) return Promise.resolve(this.db);
    if (!this._re) this._re = this._open().finally(() => { this._re = null; });
    return this._re;
  },
  async _do(store, mode, fn, again = true) {
    // still not answering even after reconnecting: for 30 s reads give up at once (the voice goes to the family library or Google
    // instead of waiting on the phone's storage read after read)
    if (store === 'kv' && mode === 'readonly' && this.deadUntil > Date.now()) throw new Error('armazenamento sem resposta');
    try {
      const db = await this._conn();
      return await new Promise((res, rej) => {
        let out, tx;
        try { tx = db.transaction(store, mode); } catch (e) { return rej(e); }
        const s = tx.objectStore(store), r = fn(s);
        if (r) r.onsuccess = () => { out = r.result; };
        tx.oncomplete = () => res(out); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error || new Error('abort'));
        // iPhone: after a long time in the background the database can stop answering without any error; then the connection
        // is thrown away and opened again instead of waiting forever (that was the "play does nothing")
        // (only for the small saved items, like the voice passages: books and comics can take long to read, and reading them
        // a second time on top of the first made the iPhone run out of memory and close the app)
        if (store === 'kv' && mode === 'readonly') setTimeout(() => { try { tx.abort(); } catch (e) { } rej(new Error('connection: sem resposta')); }, 5000);
      });
    } catch (e) {
      // connection dropped (iPhone after background, "connection lost", "closing"): reopen once and repeat
      const lost = e && (e.name === 'InvalidStateError' || e.name === 'UnknownError' || /clos|lost|connection/i.test(e.message || ''));
      if (again && lost) { if (this.db) { try { this.db.close(); } catch (x) { } } this.db = null; return this._do(store, mode, fn, false); }
      if (!again && /sem resposta/.test(e && e.message || '')) { this.deadUntil = Date.now() + 30000; if (this.db) { try { this.db.close(); } catch (x) { } } this.db = null; if (typeof VLog !== 'undefined') VLog.add('armazenamento do celular sem resposta: pulando por 30 s'); }
      throw e;
    }
  },
  // iPhone bug: a picture read from the database and saved back can turn unreadable.
  // So book covers are kept as plain bytes and turned into a picture again when read.
  // (coverEn: the same book's cover in English, shown when the app is in English)
  // a cover is a real picture (JPEG, PNG, WebP, GIF) or nothing: a broken one is dropped, and the family library brings it back
  isImg(buf) {
    try { const u = new Uint8Array(buf, 0, Math.min(12, buf.byteLength)); if (u.length < 12) return false;
      return (u[0] === 0xFF && u[1] === 0xD8) || (u[0] === 0x89 && u[1] === 0x50) || (u[0] === 0x47 && u[1] === 0x49) || (u[0] === 0x52 && u[1] === 0x49 && u[8] === 0x57 && u[9] === 0x45); } catch (e) { return false; }
  },
  dec(v) {
    if (v) for (const k of ['cover', 'coverEn']) if (v[k] && v[k].__bytes) {
      if (this.isImg(v[k].__bytes)) v[k] = new Blob([v[k].__bytes], { type: v[k].type || 'image/jpeg' });
      else { v[k] = null; if (k === 'cover') v.cv = null; }
    }
    return v;
  },
  async enc(v) {
    if (!v || !(v.cover instanceof Blob || v.coverEn instanceof Blob)) return v;
    const o = Object.assign({}, v);
    for (const k of ['cover', 'coverEn']) if (v[k] instanceof Blob) {
      let bytes = null; try { bytes = await v[k].arrayBuffer(); } catch (e) { }
      o[k] = bytes && bytes.byteLength && this.isImg(bytes) ? { __bytes: bytes, type: v[k].type } : null;
    }
    return o;
  },
  // pictures kept in kv (series covers): plain bytes too, same iPhone reason
  async putPic(key, tag, blob) { let bytes = null; try { bytes = await blob.arrayBuffer(); } catch (e) { } if (bytes && bytes.byteLength) await this.put('kv', key, { tag, __bytes: bytes, type: blob.type || 'image/jpeg' }); },
  async getPic(key) { const v = await this.get('kv', key).catch(() => null); if (!v) return null; return { tag: v.tag, blob: v.__bytes ? new Blob([v.__bytes], { type: v.type || 'image/jpeg' }) : v.blob || null }; },
  async get(store, key) {
    if (this.mem[store].has(key)) return store === 'books' ? this.dec(Object.assign({}, this.mem[store].get(key))) : this.aud(this.mem[store].get(key));
    if (!this.ok) return undefined;
    try { const v = await this._do(store, 'readonly', s => s.get(key)); return store === 'books' ? this.dec(v) : this.aud(v); } catch (e) { return undefined; }
  },
  // narrated audio is kept as plain bytes, like the covers: on the iPhone a stored audio file could come back broken
  // ("not supported") and the passage went silent
  aud(v) { return v && v.__ab ? new Blob([v.__ab], { type: v.type || '' }) : v; },
  async put(store, key, val) {
    if (store === 'kv' && val instanceof Blob && /^au:/.test(String(key))) {
      let bytes = null; try { bytes = await val.arrayBuffer(); } catch (e) { }
      if (!bytes || !bytes.byteLength) return false;
      val = { __ab: bytes, type: val.type || '' };
    }
    if (store === 'books') {
      const raw = val; val = await this.enc(val); if (val === raw && raw) val = Object.assign({}, raw);
      // a saved cover is never lost by a later save: not when the phone could not read it at that moment (an iPhone storage hiccup),
      // and not when the copy being saved is an older one without it (the open book is saved every few seconds while you listen,
      // and that copy was overwriting the cover the family library had just brought back)
      let old;
      for (const k of ['cover', 'coverEn']) if (raw && !(val[k] && val[k].__bytes)) {
        if (old === undefined) { old = null; try { old = this.ok ? await this._do(store, 'readonly', s => s.get(key)) : this.mem[store].get(key); } catch (e) { } }
        if (old && old[k] && old[k].__bytes && this.isImg(old[k].__bytes)) {
          val[k] = old[k];
          try { raw[k] = new Blob([old[k].__bytes], { type: old[k].type || 'image/jpeg' }); } catch (e) { }
          if (k === 'cover' && old.cv) { val.cv = old.cv; raw.cv = old.cv; }
        } else if (raw[k] instanceof Blob) { delete val[k]; if (k === 'cover') val.cv = null; } // (fetched again from the family library)
      }
    }
    if (this.ok) {
      try { await this._do(store, 'readwrite', s => s.put(val, key)); this.mem[store].delete(key); return true; }
      catch (e) { console.warn('put falhou', store, e); }
    }
    this.mem[store].set(key, val); return false;
  },
  async del(store, key) {
    this.mem[store].delete(key);
    if (this.ok) try { await this._do(store, 'readwrite', s => s.delete(key)); } catch (e) { }
  },
  async delPrefix(store, prefix) {
    for (const k of [...this.mem[store].keys()]) if (String(k).startsWith(prefix)) this.mem[store].delete(k);
    if (this.ok) try { await this._do(store, 'readwrite', s => s.delete(IDBKeyRange.bound(prefix, prefix + '￿'))); } catch (e) { }
  },
  async all(store) {
    const m = new Map();
    if (this.ok) try { const vals = await this._do(store, 'readonly', s => s.getAll()); for (const v of vals || []) if (v && v.id) m.set(v.id, v); this.readFail = false; } catch (e) { console.warn('leitura falhou', store, e); this.readFail = true; }
    for (const [k, v] of this.mem[store]) m.set(k, v);
    return store === 'books' ? [...m.values()].map(v => this.dec(Object.assign({}, v))) : [...m.values()];
  },
};

/* ================= settings ================= */
const DEFAULTS = {
  lang: 'pt', theme: 'auto', goalMin: 15, toured: false, comfortAuto: true, showGoal: true, showContinue: true, starterGot: [], warm: 0, dim: 0, pause: true, anim: true,
  // comics
  cMode: 'quadros', cDir: 'ltr', cFullFirst: true, cSplit: false, cSpot: true, cBox: 'dim', comicV: 1,
  // books
  bFont: 'literata', bSize: 18, bLh: 1.6, bMargin: 'm', bJustify: false, bIndent: false, bAnim: true, bTurn: 'slide', typoV: 1,
  // translation
  trTo: 'pt',
  // library
  sort: 'recent', filter: 'home', gemDual: true, gemF: 'Sulafat', gemM: 'Charon', gemVoice: 'Charon', gemBudget: 10, gemBook: { 'Off-Campus': 'f' }, sync: true,
  // audiobooks: music only before the narrator starts and after the last sentence of each chapter
  abMusic: true,
  cpm: 1000, updated: 0,
};
const S = Object.assign({}, DEFAULTS);
const saveSettings = debounce(async (fromCloud) => {
  await DB.put('kv', 'settings', Object.assign({}, S));
  if (!fromCloud) Sync.pushPrefs();
}, 400);
function setS(k, v) { S[k] = v; S.updated = Date.now(); saveSettings(); }
async function loadSettings() {
  const v = await DB.get('kv', 'settings');
  if (v) Object.assign(S, v);
  if (v && !v.comicV) { S.cSplit = false; S.cFullFirst = true; S.comicV = 1; }
  if (v && !v.typoV) { S.bSize = 18; S.bJustify = false; S.bLh = 1.6; S.bTurn = S.bAnim === false ? 'none' : 'slide'; S.typoV = 1; }
  if (!v || !v.ptV) { S.lang = 'pt'; S.ptV = 1; } // the household reads in Portuguese: app in Portuguese by default (English stays in Settings)
}

/* ================= cloud sync (Claude db) ================= */
const Sync = {
  db: null, uid: null, ready: false, chain: Promise.resolve(), cloudBooks: [],
  async init() {
    try {
      if (!window.claude || !claude.use) return;
      const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
      if (!db || !user) return;
      const id = await user.id();
      if (!id) return;
      this.db = db; this.uid = id; this.ready = true;
    } catch (e) { console.warn('sync off', e); }
  },
  get on() { return this.ready && S.sync; },
  col() { return this.db.collection('data/users/' + this.uid); },
  q(fn) { this.chain = this.chain.then(fn).catch(e => console.warn('sync', e)); return this.chain; },
  async timed(p, ms = 6000) { return Promise.race([p, sleep(ms).then(() => { throw new Error('timeout'); })]); },
  async pull(fp) {
    if (!this.on || !fp || fp[0] !== 'b') return null;
    try { const s = await this.timed(this.col().doc(fp).get()); return s.exists ? s.data() : null; } catch (e) { return null; }
  },
  push(rec) {
    if (!this.on || !rec.fp || rec.fp[0] !== 'b') return;
    const body = {
      title: rec.title || '', author: rec.author || '', kind: rec.kind, format: rec.format, fname: rec.fname || '',
      pos: rec.pos || null, pct: rec.pct || 0, finished: !!rec.finished, updated: rec.updated || Date.now(),
      bookmarks: (rec.bookmarks || []).slice(0, 300), highlights: (rec.highlights || []).slice(0, 600),
    };
    // keep under 256 KiB
    let json = JSON.stringify(body);
    while (json.length > 240000 && body.highlights.length) { body.highlights.shift(); json = JSON.stringify(body); }
    this.q(() => this.timed(this.col().doc(rec.fp).set(body), 10000));
  },
  remove(fp) { if (!this.on || !fp || fp[0] !== 'b') return; this.q(() => this.col().doc(fp).delete()); },
  async list() {
    if (!this.on) return [];
    try { const s = await this.timed(this.col().limit(500).get(), 7000); return s.docs.filter(d => d.id[0] === 'b').map(d => Object.assign({ fp: d.id }, d.data())); }
    catch (e) { return []; }
  },
  pushPrefs() {
    if (!this.on) return;
    const p = {}; for (const k of ['lang', 'theme', 'warm', 'dim', 'pause', 'anim', 'cMode', 'cDir', 'cFullFirst', 'cSplit', 'cSpot', 'bFont', 'bSize', 'bLh', 'bMargin', 'bJustify', 'bIndent', 'bAnim', 'trTo', 'cpm', 'updated']) p[k] = S[k];
    this.q(() => this.col().doc('prefs').set(p));
  },
  async pullPrefs() {
    if (!this.on) return false;
    try {
      const s = await this.timed(this.col().doc('prefs').get());
      if (s.exists) { const d = s.data(); if ((d.updated || 0) > (S.updated || 0)) { Object.assign(S, d); saveSettings(true); return true; } }
    } catch (e) { }
    return false;
  },
};

/* merge cloud record into local (newest wins) */
function mergeCloud(rec, cloud) {
  if (!cloud) return false;
  if ((cloud.updated || 0) <= (rec.updated || 0)) return false;
  rec.pos = cloud.pos || rec.pos; rec.pct = cloud.pct || 0; rec.finished = !!cloud.finished;
  rec.bookmarks = cloud.bookmarks || []; rec.highlights = cloud.highlights || [];
  rec.updated = cloud.updated;
  return true;
}

/* ================= records ================= */
async function saveRec(rec, { sync = true } = {}) {
  rec.updated = Date.now();
  // the shelf may have updated cover / language / series while this book was open: keep those
  try { const cur = await DB.get('books', rec.id); if (cur) for (const k of ['cover', 'cv', 'work', 'lang', 'series', 'snum']) if (cur[k] !== undefined) rec[k] = cur[k]; } catch (e) { }
  await DB.put('books', rec.id, rec);
  if (sync) Sync.push(rec);
  // past the middle of a volume of a series: the next one starts coming down from the cloud
  if ((rec.pct || 0) >= 0.5 && !rec.finished && rec.series && typeof Family !== 'undefined') Family.prefetchNext(rec).catch(() => { });
}
const saveRecSoon = debounce(rec => saveRec(rec), 1200);
/* reading position: written instantly (synchronously) on every move, so it survives the app being closed
   or killed by the phone; the database copy follows a moment later and syncs to other devices */
const Resume = {
  save(rec) { try { localStorage.setItem('pos:' + rec.id, JSON.stringify({ pos: rec.pos, pct: rec.pct, at: Date.now() })); } catch (e) { } },
  apply(rec) {
    try {
      const j = JSON.parse(localStorage.getItem('pos:' + rec.id) || 'null');
      if (j && j.pos && j.at > (rec.posAt || rec.updated || 0)) { rec.pos = j.pos; rec.pct = j.pct ?? rec.pct; }
    } catch (e) { }
  },
};

/* ================= Claude (sample) ================= */
const AI = {
  fn: null, imgs: false, checked: false,
  async init() {
    document.body.classList.add('no-ai');
    this.fn = null; this.provider = '';
    try {
      if (window.claude && claude.use) {
        const f = await claude.use('sample');
        if (f) { this.fn = f; this.provider = 'claude'; try { const lim = await f.limits(); this.imgs = !!(lim && lim.images); } catch (e) { } }
      }
    } catch (e) { }
    // outside Claude: the reader's own free Google Gemini key
    if (!this.fn && S.gemKey) { this.fn = (p, o) => Gemini.run(p, o); this.provider = 'gemini'; this.imgs = true; }
    this.checked = true;
    document.body.classList.toggle('no-ai', !this.fn);
  },
  // one image + instructions → text (comics, illustrations)
  async vision(blob, prompt, opts = {}) {
    if (this.provider === 'gemini') return Gemini.run(prompt, { ...opts, image: blob });
    if (this.provider === 'claude') { const b64 = await blobB64(blob); return this.fn([{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: blob.type || 'image/jpeg', data: b64 } }, { type: 'text', text: prompt }] }], opts); }
    throw Object.assign(new Error('no ai'), { code: 'no_ai' });
  },
  get on() { return !!this.fn; },
  errText(e) {
    const c = e && e.code;
    if (c === 'not_granted' || c === 'sampling_disabled' || c === 'not_declared') return t('aiDenied');
    if (c === 'rate_limited') return t('aiRate');
    if (c === 'refused') return t('aiRefused');
    if (c === 'image_rejected') return t('aiImgBad');
    if (c === 'images_unavailable') return t('aiNoImg');
    if (c === 'prompt_too_large') return t('aiTooLarge');
    if (c === 'session_expired') return t('aiSession');
    if (c === 'no_ai') return t('aiNeedKey');
    if (c === 'gem_key') return t('gemBadKey');
    if (c === 'gem_quota') return t('gemQuota');
    return t('aiFail');
  },
  langName(code) { return code === 'en' ? 'English' : 'português do Brasil'; },
};

/* AI result sheet: streams text into a sheet */
function aiSheet(title, run, opts = {}) {
  let ctl = new AbortController();
  const s = Sheets.open({
    title, onClose: () => ctl.abort(), body: b => {
      const think = el('div', { class: 'ai-think' }, el('div', { class: 'spin' }), el('span', { text: t('thinking') }));
      const out = el('div', { class: 'ai-out' + (opts.ui ? ' ui' : '') });
      const foot = el('div', { style: { display: 'flex', gap: '10px', marginTop: '18px' } });
      b.append(think, out, foot);
      const stop = el('button', { class: 'btn', style: { flex: 1 }, text: t('stop'), onclick: () => ctl.abort() });
      foot.append(stop);
      (async () => {
        try {
          const res = await run({ signal: ctl.signal, onText: ({ text }) => { think.classList.add('hide'); out.textContent = text; }, out, think });
          think.classList.add('hide');
          if (res && res.render) { out.replaceChildren(); res.render(out); }
          else if (res && res.text != null) out.textContent = res.text;
          foot.replaceChildren(
            el('button', { class: 'btn', style: { flex: 1 }, onclick: async () => { try { await navigator.clipboard.writeText(out.innerText); toast(t('copied')); } catch (e) { toast(t('copyFail')); } } }, icon('copy'), t('copy')),
            el('button', { class: 'btn primary', style: { flex: 1 }, text: t('done'), onclick: () => Sheets.close(s) }));
          if (res && res.truncated) out.append(el('p', { class: 'muted', style: { fontSize: '13px', fontFamily: 'var(--ui)' }, text: t('aiTrunc') }));
        } catch (e) {
          think.classList.add('hide');
          if (e && e.code === 'cancelled') { foot.replaceChildren(el('button', { class: 'btn block', text: t('close'), onclick: () => Sheets.close(s) })); return; }
          if (e && e.text) out.textContent = e.text;
          out.append(el('p', { class: 'muted', style: { fontFamily: 'var(--ui)', fontSize: '14px' }, text: AI.errText(e) }));
          foot.replaceChildren(el('button', { class: 'btn block', text: t('close'), onclick: () => Sheets.close(s) }));
        }
      })();
    }
  });
  return s;
}

function blobB64(blob) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); }); }
/* Google Gemini with the reader's own key (free tier in Google AI Studio) */
const Gemini = {
  models() { return [S.gemModel, 'gemini-flash-lite-latest', 'gemini-flash-latest', 'gemini-3.8-flash'].filter(Boolean); },
  async run(p, opts = {}) {
    const key = S.gemKey; if (!key) throw Object.assign(new Error('no key'), { code: 'no_ai' });
    const contents = [];
    if (Array.isArray(p)) for (const m of p) contents.push({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: typeof m.content === 'string' ? m.content : (m.content || []).map(c => c.text || '').join('\n') }] });
    else contents.push({ role: 'user', parts: [{ text: p }] });
    if (opts.image) contents[contents.length - 1].parts.unshift({ inline_data: { mime_type: opts.image.type || 'image/jpeg', data: await blobB64(opts.image) } });
    const body = { contents, generationConfig: { temperature: opts.temperature ?? 0.4, maxOutputTokens: opts.maxTokens || 8192 } };
    if (opts.system) body.systemInstruction = { parts: [{ text: opts.system }] };
    if (opts.json) body.generationConfig.responseMimeType = 'application/json';
    const think = m => (opts.noThink && !/lite/.test(m)) ? { thinkingBudget: 0 } : undefined;
    let last, busy = null;
    // a model that is busy (too many requests, overloaded) hands over to the next one; when all are busy, wait and try again
    const list = opts.models || this.models();
    for (let round = 0; round < 3; round++) {
      if (round) await new Promise(r => setTimeout(r, round * 2500));
      busy = null;
      for (const m of list) {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${encodeURIComponent(key)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(think(m) ? { ...body, generationConfig: { ...body.generationConfig, thinkingConfig: think(m) } } : body), signal: opts.signal }).catch(e => { if (e.name === 'AbortError') throw Object.assign(e, { code: 'cancelled' }); return null; });
        if (!r) { busy = busy || new Error('Gemini offline'); continue; }
        if (r.status === 404) { last = r; continue; }
        if (r.status === 400 || r.status === 401 || r.status === 403) { const j = await r.json().catch(() => ({})); throw Object.assign(new Error((j.error && j.error.message) || 'key'), { code: /key/i.test(JSON.stringify(j)) ? 'gem_key' : 'refused' }); }
        if (r.status === 429) { busy = Object.assign(new Error('quota'), { code: 'gem_quota' }); continue; }
        if (!r.ok) { busy = busy || new Error('Gemini ' + r.status); continue; }
        const j = await r.json(); if (!opts.models) S.gemModel = m;
        try { if (typeof GemTTS !== 'undefined') GemTTS.addText(j.usageMetadata); } catch (e) { }
        const text = ((j.candidates || [])[0]?.content?.parts || []).map(x => x.text || '').join('');
        if (opts.onText) opts.onText({ text });
        return { text, truncated: (j.candidates || [])[0]?.finishReason === 'MAX_TOKENS' };
      }
      if (!busy) break;
    }
    if (busy) throw busy;
    throw new Error('Gemini ' + (last ? last.status : '?'));
  },
};
