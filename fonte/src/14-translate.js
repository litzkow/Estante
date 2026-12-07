/* ================= translation: original / translated / bilingual, English ↔ Portuguese =================
   Each chapter is translated once (in passages, keeping paragraph structure), cached on the device,
   with a per-book glossary so names and recurring expressions stay the same across the book.
   A paragraph that could not be translated keeps the original and is marked, never dropped. */
function detectLang(text) {
  const s = ' ' + (text || '').slice(0, 6000).toLowerCase().replace(/[^a-zà-ÿ\s]/g, ' ') + ' ';
  const count = ws => ws.reduce((a, w) => a + (s.split(' ' + w + ' ').length - 1), 0);
  const en = count(['the', 'and', 'of', 'to', 'was', 'he', 'it', 'that', 'his', 'with', 'you', 'had', 'her']);
  const pt = count(['de', 'que', 'não', 'uma', 'os', 'para', 'com', 'ele', 'ela', 'mas', 'se', 'como', 'era', 'você']);
  return en > pt * 1.2 ? 'en' : pt > en * 1.2 ? 'pt' : '';
}
// terms fixed per series, as in the published Brazilian edition (the AI translating chapter by chapter must not vary them)
const SEED_GLOSS = {
  'duna|pt': {
    // names stay as in the book (the AI had started writing "Paulo")
    'Paul': 'Paul', 'Paul Atreides': 'Paul Atreides', 'Jessica': 'Jessica', 'Leto': 'Leto', 'Duke Leto': 'Duque Leto', 'Thufir Hawat': 'Thufir Hawat', 'Gurney Halleck': 'Gurney Halleck',
    'Duncan Idaho': 'Duncan Idaho', 'Wellington Yueh': 'Wellington Yueh', 'Yueh': 'Yueh', 'Piter de Vries': 'Piter de Vries', 'Baron Vladimir Harkonnen': 'Barão Vladimir Harkonnen',
    'Feyd-Rautha': 'Feyd-Rautha', 'Rabban': 'Rabban', 'Stilgar': 'Stilgar', 'Chani': 'Chani', 'Liet-Kynes': 'Liet-Kynes', 'Shaddam': 'Shaddam', 'Irulan': 'Irulan', 'Alia': 'Alia',
    'Reverend Mother': 'Reverenda Madre', 'Reverend Mothers': 'Reverendas Madres', 'Reverend Mother Gaius Helen Mohiam': 'Reverenda Madre Gaius Helen Mohiam',
    'Padishah Emperor': 'Imperador Padixá', 'Truthsayer': 'Proclamadora da Verdade', 'Spacing Guild': 'Guilda Espacial', 'the Guild': 'a Guilda',
    'stillsuit': 'trajestilador', 'stillsuits': 'trajestiladores', 'crysknife': 'dagacris', 'crysknives': 'dagacrises', 'thumper': 'martelador', 'thumpers': 'marteladores',
    'sandworm': 'verme da areia', 'sandworms': 'vermes da areia', 'Water of Life': 'Água da Vida', 'Litany Against Fear': 'Litania contra o Medo',
    'Great Houses': 'Grandes Casas', 'Duke Leto': 'Duque Leto', 'the Duke': 'o Duque', 'Baron Harkonnen': 'Barão Harkonnen', 'the Baron': 'o Barão',
    'Lady Jessica': 'Lady Jessica', 'Imperium': 'Império', 'ornithopter': 'ornitóptero', 'ornithopters': 'ornitópteros', 'spice': 'especiaria',
    'Sietch': 'Sietch', 'Bene Gesserit': 'Bene Gesserit', 'Kwisatz Haderach': 'Kwisatz Haderach', 'Mentat': 'Mentat', 'Fremen': 'Fremen', 'Sardaukar': 'Sardaukar',
  },
};
// names the translation sometimes turns into Portuguese, put back as in the book (also fixes chapters already translated)
const SEED_BACK = { 'duna|pt': { 'Paulo': 'Paul', 'Jéssica': 'Jessica', 'Duncano': 'Duncan', 'Pedro de Vries': 'Piter de Vries' } };
const Trans = {
  BLOCK: 'p,h1,h2,h3,h4,h5,h6,li,figcaption,blockquote,dt,dd,td,th',
  mode(rec) { return (rec && rec.trMode) || 'orig'; },
  src(rec) { return (rec.lang || '').slice(0, 2) || rec.srcLang || 'en'; },
  target(rec) { return rec.trTo || (this.src(rec) === 'en' ? 'pt' : 'en'); },
  // every source language by its own name (a Spanish book was being sent as "from Portuguese")
  name(l) { return ({ en: 'English', pt: 'Brazilian Portuguese (português do Brasil)', es: 'Spanish', fr: 'French', it: 'Italian', de: 'German', ja: 'Japanese', ko: 'Korean', zh: 'Chinese', ru: 'Russian', nl: 'Dutch', pl: 'Polish' })[l] || l || 'English'; },
  blocks(wrap) { return [...wrap.querySelectorAll(this.BLOCK)].filter(e => !e.querySelector(this.BLOCK) && e.textContent.trim().length > 0); },
  key(rec, ch) { return 'tr:' + rec.id + ':' + this.target(rec) + ':' + ch; },
  seed(rec) { const k = String(rec.series || '').toLowerCase() + '|' + this.target(rec); return SEED_GLOSS[k] || {}; },
  async glossary(rec) { return Object.assign({}, (await DB.get('kv', 'gl:' + rec.id + ':' + this.target(rec)).catch(() => null)) || {}, this.seed(rec)); },
  // a term the AI left in the source language (Reverend Mother) is swapped for the decided translation.
  // Only the fixed terms and the AI's multi-word terms: a single common word could be a real word in the translation.
  fixTerms(x, gl, rec) {
    if (!x || !gl) return x;
    const seed = this.seed(rec), es = Object.entries(gl).filter(([a, b]) => a && b && a !== b && /[A-Za-z]/.test(a) && (seed[a] || /\s/.test(a.trim())) && a.length >= 4)
      .sort((p, q) => q[0].length - p[0].length);
    for (const [a, b] of es) {
      const re = new RegExp('(^|[^A-Za-zÀ-ÿ])' + a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-zÀ-ÿ])', a[0] === a[0].toLowerCase() ? 'gi' : 'g');
      x = x.replace(re, (m, pre) => pre + b);
    }
    // (last, so nothing turns them back)
    const back = SEED_BACK[String(rec && rec.series || '').toLowerCase() + '|' + (rec ? this.target(rec) : '')];
    if (back) for (const [a, b] of Object.entries(back)) x = x.replace(new RegExp('(^|[^A-Za-zÀ-ÿ])' + a + '(?![A-Za-zÀ-ÿ])', 'g'), (m, pre) => pre + b);
    return x;
  },
  async translateTexts(rec, texts, onProgress, signal) {
    const out = new Array(texts.length).fill(null);
    let gl = await this.glossary(rec);
    // passages of ~4500 characters, never splitting a paragraph
    const batches = []; let cur = [], len = 0;
    texts.forEach((tx, i) => { if (cur.length && len + tx.length > 4500) { batches.push(cur); cur = []; len = 0; } cur.push(i); len += tx.length; });
    if (cur.length) batches.push(cur);
    let done = 0;
    for (const b of batches) {
      const items = b.map(i => texts[i]);
      const sys = `You are an award-winning literary translator. Translate from ${this.name(this.src(rec))} to ${this.name(this.target(rec))}.
Rules: keep the meaning, tone, humour, rhythm and style of the original; translate idioms by meaning, never word for word; keep dialogue punctuation natural for the target language (Brazilian Portuguese uses em-dash dialogue when the source does); keep character and place names consistent with the glossary; keep every item as its own item (same count, same order); do not add notes, do not summarise, do not skip anything.
Book: "${rec.title}"${rec.author ? ' by ' + rec.author : ''}.
Never leave words in the source language: titles, ranks and descriptive names (like "Reverend Mother") are translated; only personal and invented names stay.
Glossary already decided (source → target), follow it exactly: ${JSON.stringify(Object.fromEntries(Object.entries(gl).filter(([a]) => items.some(x => x.toLowerCase().includes(String(a).toLowerCase()))))).slice(0, 4000)}
Return JSON: {"t": [translated strings, one per input item], "g": {new important names or recurring terms you decided: source → target}}`;
      let tries = 0;
      while (tries < 2) {
        tries++;
        try {
          const { text } = await AI.fn(JSON.stringify(items), { system: sys, json: true, temperature: 0.3, signal, cache: false });
          const j = JSON.parse(String(text).replace(/^```(json)?|```$/g, '').trim());
          const arr = Array.isArray(j) ? j : j.t;
          if (Array.isArray(arr) && arr.length === items.length) {
            if (j.g && typeof j.g === 'object') { gl = Object.assign({}, gl, j.g, this.seed(rec)); DB.put('kv', 'gl:' + rec.id + ':' + this.target(rec), gl).catch(() => { }); }
            b.forEach((i, k) => { out[i] = typeof arr[k] === 'string' && arr[k].trim() ? this.fixTerms(arr[k], gl, rec) : null; });
            break;
          }
        } catch (e) { if (e.code === 'cancelled' || e.code === 'gem_quota' || e.code === 'gem_key' || e.code === 'no_ai') throw e; }
      }
      done += b.length; onProgress && onProgress(Math.round(done / texts.length * 100));
    }
    return out;
  },
  // the next chapter is translated quietly while you read this one, so turning the page never waits
  pending: new Map(),
  ahead(rec, ch) {
    if (!rec || this.mode(rec) === 'orig' || !AI.fn || !Book.data || ch < 0 || ch >= Book.data.count || GemTTS.over()) return;
    const key = this.key(rec, ch); if (this.pending.has(key)) return;
    // (a placeholder until the chapter is read, so it is not started twice)
    const boot = (async () => {
      const node = await Book.data.chapter(ch);
      const texts = this.blocks(node).map(e => e.textContent.replace(/\s+/g, ' ').trim());
      this.pending.delete(key);
      const r = this.runner(rec, ch, texts); return r.promise;
    })().catch(e => { console.warn('tradução adiantada', e); this.pending.delete(key); });
    this.pending.set(key, boot);
  },
  // a chapter is translated in small passages (~2 pages each), in the order you will read them, and each passage is kept as soon
  // as it is ready. Whoever needs it (the page you are on, the voice, the next chapter) waits only for the passages it needs.
  runner(rec, ch, texts) {
    const key = this.key(rec, ch), old = this.pending.get(key);
    if (old && old.r && old.r.texts.length === texts.length) return old.r;
    const r = { texts, tr: null, order: null, subs: new Set(), waits: [], failed: new Set(), done: false, error: null };
    const settle = () => { r.waits = r.waits.filter(w => { if (r.done || w.idx.every(i => r.tr[i] || r.failed.has(i))) { w.ok(); return false; } return true; }); };
    r.promise = (async () => {
      let tr = await DB.get('kv', key).catch(() => null);
      if (!Array.isArray(tr) || tr.length !== texts.length) tr = new Array(texts.length).fill(null);
      r.tr = tr; settle();
      for (;;) {
        const order = r.order || texts.map((_, i) => i);
        const todo = order.filter(i => !tr[i] && !r.failed.has(i) && texts[i]);
        if (!todo.length) break;
        // two passages at a time (the first two pages arrive together)
        const slices = []; let q = todo.slice();
        while (q.length && slices.length < 2) { const sl = []; let n = 0; for (const i of q) { if (sl.length && n + texts[i].length > 2600) break; sl.push(i); n += texts[i].length; } slices.push(sl); q = q.slice(sl.length); }
        let stop = false;
        await Promise.all(slices.map(async slice => {
          let got;
          try { got = await this.translateTexts(rec, slice.map(i => texts[i])); } catch (e) { r.error = e; stop = true; return; }
          slice.forEach((i, k) => { if (got[k]) tr[i] = got[k]; else r.failed.add(i); });
          DB.put('kv', key, tr).catch(() => { });
          for (const f of [...r.subs]) { try { f(slice); } catch (e) { console.warn(e); } }
          settle();
        }));
        if (stop) break;
      }
      for (let i = 0; i < texts.length; i++) if (!texts[i] && !tr[i]) tr[i] = '';
      r.done = true; settle();
      for (const f of [...r.subs]) { try { f(null); } catch (e) { console.warn(e); } }
      return tr;
    })().finally(() => { if (this.pending.get(key) === r.promise) this.pending.delete(key); });
    r.promise.r = r;
    this.pending.set(key, r.promise);
    return r;
  },
  waitFor(r, idx) {
    if (r.done || (r.tr && idx.every(i => r.tr[i] || r.failed.has(i)))) return Promise.resolve();
    return new Promise(ok => r.waits.push({ idx, ok }));
  },
  // the book follows the app language: a book only in the other language opens already translated.
  // Nothing is spent until the book is opened; each chapter is translated once and kept on this device.
  // If the reader picks a mode by hand (Original / Bilingual), that choice is kept for this book.
  async auto(rec, data, sib) {
    if (!rec || rec.trPick || rec.kind === 'comic') return;
    const app = S.lang === 'en' ? 'en' : 'pt', src = (rec.lang || (data && data.lang) || '').slice(0, 2);
    const hasOwn = sib && (sib.lang || '').slice(0, 2) === app;    // the same book exists in the app language: no need
    if (src && src !== app && !hasOwn && AI.fn) {
      if (rec.trMode !== 'tr' || rec.trTo !== app) { rec.trMode = 'tr'; rec.trTo = app; rec.trAuto = true; await saveRec(rec); }
    } else if (rec.trAuto && rec.trMode !== 'orig' && (src === app || hasOwn)) { rec.trMode = 'orig'; rec.trAuto = false; await saveRec(rec); }
  },
  // called by the reader for every chapter before it is laid out
  // The pages around where you are come first (about two pages): the chapter opens as soon as they are ready and the rest is
  // swapped in while you read, the pages laid out again around your place. With the voice on (or for the voice), the whole
  // chapter is waited for, so nothing is ever narrated in the original language.
  async apply(wrap, ch, rec, opts = {}) {
    const mode = this.mode(rec); if (mode === 'orig') return wrap;
    setTimeout(() => this.ahead(rec, ch + 1), 1500);
    const key = this.key(rec, ch);
    const bl = this.blocks(wrap), texts = bl.map(e => e.textContent.replace(/\s+/g, ' ').trim());
    let tr = await DB.get('kv', key).catch(() => null), r = null;
    const complete = Array.isArray(tr) && tr.length === texts.length && !tr.some(x => x === null);
    if (!complete) {
      if (!AI.fn) { toast(t('aiNeedKey')); return wrap; }
      // (the next chapter may just be starting in the background: join it instead of waiting for all of it)
      for (let k = 0; k < 50 && this.pending.get(key) && !this.pending.get(key).r; k++) await sleep(100);
      if (GemTTS.over()) { toast(t('gemBudgetHit', { b: GemTTS.money(GemTTS.budget()) }), 5000); if (!Array.isArray(tr)) return wrap; }
      r = this.runner(rec, ch, texts);
      // (by letters, not paragraphs: where you land is a point in the text; ~1 page before it and ~2 after)
      const N = texts.length, tot = texts.reduce((x, y) => x + y.length, 0), want = (opts.focus || 0) * tot;
      let c0 = 0, acc = 0; while (c0 < N - 1 && acc + texts[c0].length < want) { acc += texts[c0].length; c0++; }
      let a = c0, n = 0; while (a > 0 && n < 1400) { a--; n += texts[a].length; }
      let b = c0; n = 0; while (b < N && (n < 3000 || b - a < 4)) { n += texts[b].length; b++; }
      const win = []; for (let i = a; i < b; i++) win.push(i);
      const after = []; for (let i = b; i < N; i++) after.push(i);
      const before = []; for (let i = a - 1; i >= 0; i--) before.push(i);
      r.order = [...win, ...after, ...before];
      const full = opts.full || (typeof TTS !== 'undefined' && TTS.playing);
      const need = full ? texts.map((_, i) => i) : win;
      const prog = () => { const tt = r.tr || []; busy(t('trChapter', { n: Math.round(need.filter(i => tt[i] || r.failed.has(i)).length / need.length * 100) })); };
      if (!opts.quiet) { prog(); r.subs.add(prog); }
      try { await this.waitFor(r, need); } finally { r.subs.delete(prog); if (!opts.quiet) busy(null); }
      if (r.error && !(r.tr || []).some(Boolean)) { toast(AI.errText(r.error)); return wrap; }
      tr = r.tr;
    }
    const gl = await this.glossary(rec), tgt = this.target(rec);
    const put = (e, i) => {
      const x = this.fixTerms(tr[i], gl, rec);
      if (!x) {
        if (r && !r.done && !r.failed.has(i) && texts[i]) e.classList.add('tr-wait');
        else if (texts[i]) { e.classList.add('tr-miss'); e.setAttribute('data-miss', t('trMissing')); }
        return;
      }
      if (mode === 'tr') { e.textContent = x; e.setAttribute('lang', tgt); }
      else {
        const c = document.createElement(e.tagName === 'LI' ? 'div' : e.tagName); c.className = 'bi-tr'; c.textContent = x; c.setAttribute('lang', tgt);
        e.classList.add('bi-or'); e.after(c);
      }
    };
    bl.forEach(put);
    wrap.classList.toggle('bilingual', mode === 'bi');
    if (r && !r.done) {
      const upd = (slice) => {
        const idx = (slice || bl.map((_, i) => i)).filter(i => bl[i] && bl[i].classList.contains('tr-wait'));
        if (!slice) r.subs.delete(upd);
        if (!idx.length) return;
        const swap = () => { for (const i of idx) { bl[i].classList.remove('tr-wait'); put(bl[i], i); } };
        if (typeof Book !== 'undefined' && Book.flow && Book.flow.contains(wrap) && Book.pages) Book.keepPlace(swap); else swap();
      };
      r.subs.add(upd);
    }
    return wrap;
  },
  sheetGroup(rec, after) {
    const src = this.src(rec), tgt = this.target(rec);
    return wGroup(t('readingLang'),
      wSeg([['orig', t('trOrig') + ' (' + (src === 'en' ? 'EN' : 'PT') + ')'], ['tr', t('trTrans') + ' (' + (tgt === 'en' ? 'EN' : 'PT') + ')'], ['bi', t('trBi')]], this.mode(rec), async x => {
        if (x !== 'orig' && !AI.fn) { Sheets.closeAll(); return aiKeySheet(); }
        rec.trMode = x; rec.trPick = true; if (x !== 'orig') rec.trTo = rec.trTo || this.target(rec); await saveRec(rec); after && after();
      }, 'wrap'),
      el('p', { class: 'muted', style: { fontSize: '12.5px', lineHeight: 1.45, margin: '8px 2px 0' }, text: t('trNote') }));
  },
};

/* how to get the free Gemini key, and where to paste it */
function aiKeySheet() {
  Sheets.open({
    title: t('aiKeyTitle'), body: b => {
      const inp = el('input', { class: 'inp', placeholder: t('gemKeyPh'), value: S.gemKey || '' });
      b.append(
        el('p', { style: { lineHeight: 1.5, marginTop: 0 }, text: t('aiKeyIntro') }),
        el('ol', { class: 'steps' }, ...[t('gemStep1'), t('gemStep2'), t('gemStep3'), t('gemStep4')].map(s => el('li', { text: s }))),
        inp,
        el('p', { class: 'muted', style: { fontSize: '12.5px', lineHeight: 1.45 }, text: t('gemPrivacy') }),
        el('button', { class: 'btn primary block', text: t('save'), onclick: async () => { setS('gemKey', inp.value.trim()); await AI.init(); Sheets.close(); toast(AI.fn ? t('gemOk') : t('gemRemoved')); } }));
    },
  });
}

/* words saved while reading, with the sentence they came from */
const Vocab = {
  async all() { return (await DB.get('kv', 'vocab').catch(() => null)) || []; },
  async add(w, ctx, rec, tr) {
    const list = await this.all(); w = w.trim(); if (!w) return;
    if (!list.some(x => x.w.toLowerCase() === w.toLowerCase())) list.unshift({ w, ctx: (ctx || '').slice(0, 300), tr: tr || '', book: rec ? rec.title : '', lang: rec ? Trans.src(rec) : '', at: Date.now() });
    await DB.put('kv', 'vocab', list); toast(t('vocabSaved'));
  },
  async sheet() {
    const list = await this.all();
    Sheets.open({
      title: t('vocabTitle'), body: b => {
        if (!list.length) { b.append(el('p', { class: 'muted', text: t('vocabEmpty') })); return; }
        const L = el('div', { class: 'list' });
        const draw = () => { L.replaceChildren(...list.map((x, i) => el('div', { class: 'li vocab' },
          el('div', { class: 'lt' }, el('b', { text: x.w }), x.tr ? el('div', { class: 'vtr', text: x.tr }) : '', el('small', { text: '“' + x.ctx + '” · ' + x.book })),
          el('button', { class: 'icon', onclick: async () => { list.splice(i, 1); await DB.put('kv', 'vocab', list); draw(); } }, icon('trash'))))); };
        draw(); b.append(L);
      },
    });
  },
};
