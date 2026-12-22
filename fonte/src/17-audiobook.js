/* ================= ready-made audiobooks =================
   The whole book is narrated ahead of time (on GitHub, with the natural voices) into one MP3 per chapter,
   plus the time of every sentence. The phone only plays it: no waiting, no pauses, screen locked like Spotify,
   and the text follows the voice. Books in the app's site: audio/<book>/<voice>/. */
const AB_VOICES = {
  af_heart: ['Heart', 'f', 'en'], bm_george: ['George', 'm', 'en'], bf_emma: ['Emma', 'f', 'en'], am_michael: ['Michael', 'm', 'en'], bm_fable: ['Fable', 'm', 'en'],
  pf_dora: ['Dora', 'f', 'pt'], pm_alex: ['Alex', 'm', 'pt'], pm_santa: ['Santa', 'm', 'pt'],
};
// voice id → [name, gender, language]; Google voices: en-GB-Chirp3-HD-Charon
const CHIRP_F = /^(Achernar|Aoede|Autonoe|Callirrhoe|Despina|Erinome|Gacrux|Kore|Laomedeia|Leda|Pulcherrima|Sulafat|Vindemiatrix|Zephyr)$/;
function abVoice(v) {
  if (AB_VOICES[v]) return AB_VOICES[v];
  const m = /^([a-z]{2})-[A-Z]{2}-(?:Chirp3-HD|Gemini38|GeminiFlash|GeminiPro)-(\w+)$/.exec(v);
  if (m) return [m[2], CHIRP_F.test(m[2]) ? 'f' : 'm', m[1], true];
  return [v, '', ''];
}
const AudioBook = {
  idx: null, idxAt: 0, maps: new Map(),
  base() { return /github\.io$/.test(location.hostname) ? new URL('audio/', location.href).href : (window.AUDIO_BASE || 'https://litzkow.github.io/Estante/audio/'); },
  // books that came with the app are known by file name; your own books by their fingerprint (same on every phone)
  key(rec) {
    if (!rec) return '';
    if (!rec.fileOf && rec.fname && (S.starterGot || []).includes(rec.fname)) return rec.fname.replace(/\.[a-z0-9]+$/i, '');
    return (rec.fp || rec.id || '').replace(/[^a-z0-9]+/gi, '-');
  },
  // the app's site (books that came with it) + the family's private repository (your own books)
  async index() {
    if (this.idx && Date.now() - this.idxAt < 10 * 60000) return this.idx;
    const idx = {}; let got = false;
    try { const r = await fetch(this.base() + 'index.json', { cache: 'no-cache' }); if (r.ok) { got = true; for (const [k, v] of Object.entries(await r.json())) idx[k] = Object.assign(v, { src: 'pub' }); } } catch (e) { }
    if (Family.on) { try { const r = await Family.api(Family.repo() + '/contents/audio/index.json', { raw: true, ok404: true }); if (r.ok) { got = true; for (const [k, v] of Object.entries(await r.json())) idx[k] = Object.assign(v, { src: 'priv' }); } } catch (e) { } }
    if (got) {
      // ready audio that was taken away (even all of it) is forgotten, and its files leave the phone
      const old = (await DB.get('kv', 'ab:index').catch(() => null)) || {};
      for (const k of Object.keys(old)) if (!idx[k]) {
        DB.delPrefix('files', 'aud:' + k).catch(() => { });
        try { caches.open('estante-audio').then(c => c.keys().then(ks => ks.forEach(q => { if (q.url.includes('/' + k + '/')) c.delete(q); }))); } catch (e) { }
      }
      this.idx = idx; this.idxAt = Date.now(); DB.put('kv', 'ab:index', idx).catch(() => { });
    }
    else this.idx = (await DB.get('kv', 'ab:index').catch(() => null)) || {};
    return this.idx;
  },
  // narrated voices ready for this book
  async voices(rec) {
    const e = (await this.index())[this.key(rec)]; if (!e) return [];
    // the most natural (Google) first
    return Object.keys(e.voices || {}).map(v => { const x = abVoice(v); return { id: 'a:' + v, name: x[0], g: x[1], lang: x[2], hd: !!x[3], chapters: e.voices[v].chapters || [] }; }).sort((a, b) => (/Gemini/.test(b.id) - /Gemini/.test(a.id)) || (b.hd - a.hd));
  },
  async has(rec, voice, ch) { return (await this.voices(rec)).some(v => v.id === voice && v.chapters.includes(ch)); },
  async src(rec) { const e = (await this.index())[this.key(rec)]; return e ? e.src : 'pub'; },
  // family audio is kept on the phone after the first download (Cache Storage), so a chapter downloads only once
  async cached(id) {
    try { const b = await DB.get('files', 'aud:' + id); if (b && b.size > 1000) return b; } catch (e) { }
    try { const c = await caches.open('estante-audio'); const r = await c.match('https://estante.local/' + id); return r ? await r.blob() : null; } catch (e) { return null; }
  },
  async keep(id, blob) { try { await DB.put('files', 'aud:' + id, blob); } catch (e) { } },
  async getFile(rec, path, asJson, onProg, ver) {
    if ((await this.src(rec)) === 'priv') {
      const id = path + (ver ? '?v=' + ver : '');
      if (!asJson) { const hit = await this.cached(id); if (hit) { onProg && onProg(100); return URL.createObjectURL(new Blob([hit], { type: 'audio/mpeg' })); } }
      const r = await Family.api(Family.repo() + '/contents/audio/' + path, { raw: true });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      if (asJson) return r.json();
      // read in pieces to show how much is left
      const total = +r.headers.get('content-length') || Math.round((+ver || 0) * 6000), // (GitHub doesn't always say the size: 48 kbps = 6000 bytes a second)
         parts = []; let got = 0;
      if (r.body && r.body.getReader) {
        const rd = r.body.getReader();
        for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; if (total && onProg) onProg(Math.min(99, Math.floor(got * 100 / total))); }
      } else parts.push(new Uint8Array(await r.arrayBuffer()));
      // the iPhone only plays a downloaded file when it's labeled as MP3
      const blob = new Blob(parts, { type: 'audio/mpeg' }); this.keep(id, blob);
      return URL.createObjectURL(blob);
    }
    if (!asJson) return this.base() + path;
    const r = await fetch(this.base() + path); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json();
  },
  async chapter(rec, voice, ch) {
    const k = this.key(rec) + '/' + voice + '/' + String(ch).padStart(3, '0');
    if (!this.maps.has(k)) this.maps.set(k, (async () => { const m = await this.getFile(rec, k + '.json', true); m.url = await this.getFile(rec, k + '.mp3', false, p => this.prog && this.prog(k, p), m.dur); return m; })());
    try { const m = await this.maps.get(k); return { url: m.url, times: m.times || [], dur: m.dur, len: m.len }; }
    catch (e) { this.maps.delete(k); throw e; }
  },
  // chapter music (opening / ending), when the book has it: audio/<book>/musica/inicio-001.mp3, fim-001.mp3
  async music(rec, kind, ch) {
    const e = (await this.index())[this.key(rec)];
    if (!e || !e.musica || !(e.musica[kind] || []).includes(ch)) return null;
    const k = 'm:' + this.key(rec) + '/' + kind + '/' + ch;
    if (!this.maps.has(k)) this.maps.set(k, this.getFile(rec, this.key(rec) + '/musica/' + kind + '-' + String(ch).padStart(3, '0') + '.mp3', false).then(url => ({ url })));
    try { return (await this.maps.get(k)).url; } catch (e) { this.maps.delete(k); return null; }
  },
  async downloadAll(rec, voice, onProg) {
    if ((await this.src(rec)) !== 'priv') return -1; // books that came with the app stream from the site
    const v = (await this.voices(rec)).find(x => x.id === voice); if (!v) return 0;
    const e = (await this.index())[this.key(rec)] || {}, mus = e.musica || {}, pad = n => String(n).padStart(3, '0');
    let n = 0;
    for (const ch of v.chapters) {
      onProg && onProg(n, v.chapters.length);
      const k = this.key(rec) + '/' + voice.slice(2) + '/' + pad(ch);
      const m = await this.getFile(rec, k + '.json', true);
      if (!(await this.cached(k + '.mp3?v=' + m.dur))) URL.revokeObjectURL(await this.getFile(rec, k + '.mp3', false, null, m.dur));
      for (const kind of ['inicio', 'fim']) if ((mus[kind] || []).includes(ch)) {
        const p = this.key(rec) + '/musica/' + kind + '-' + pad(ch) + '.mp3';
        if (!(await this.cached(p))) URL.revokeObjectURL(await this.getFile(rec, p, false));
      }
      n++;
    }
    onProg && onProg(n, v.chapters.length); return n;
  },
  posKey(rec, voice, ch) { return 'abpos:' + this.key(rec) + '|' + voice + '|' + ch; },
  savePos(rec, voice, ch, t, off) { try { localStorage.setItem(this.posKey(rec, voice, ch), JSON.stringify({ t: Math.round(t * 10) / 10, off, at: Date.now() })); } catch (e) { } },
  getPos(rec, voice, ch) { try { return JSON.parse(localStorage.getItem(this.posKey(rec, voice, ch)) || 'null'); } catch (e) { return null; } },
  clearPos(rec, voice, ch) { try { localStorage.removeItem(this.posKey(rec, voice, ch)); } catch (e) { } },
  // the next chapter is fetched while this one plays, so the change is instant (even with the screen locked)
  prefetch(rec, voice, ch) { this.has(rec, 'a:' + voice, ch).then(ok => { if (ok) { this.chapter(rec, voice, ch).catch(() => { }); if (S.abMusic !== false) this.music(rec, 'inicio', ch).catch(() => { }); } }); if (this.maps.size > 6) { const [k0, p0] = this.maps.entries().next().value; this.maps.delete(k0); p0.then(m => { if (m.url.startsWith('blob:')) URL.revokeObjectURL(m.url); }).catch(() => { }); } },
  // export what the narrator needs: each chapter's sentences exactly as the app shows them
  async exportBook() {
    const out = { title: Book.rec.title, key: this.key(Book.rec), lang: (Book.flow.lang || '').slice(0, 2), chapters: [] };
    for (let i = 0; i < Book.data.count; i++) {
      await Book.render(i, { frac: 0 }); TTS.build();
      out.chapters.push({ i, label: Book.tocLabel ? Book.tocLabel(i) : '', len: (Book.rootText || '').length, segs: TTS.segs.map(s => [s.s, s.e, s.t, s.lang, s.blk, s.h ? 1 : 0]) });
    }
    return out;
  },
};
