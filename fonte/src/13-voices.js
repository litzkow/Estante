/* ================= natural voices: free neural voices that run on the phone, or Microsoft with a key =================
   neural  → English: Kokoro (kokoro-js), Portuguese: Piper (vits-web). Both run on the device, free, no limit.
   azure   → Microsoft Azure Speech with the user's own key (official free tier, then paid).
   system  → the phone's built-in voice (works everywhere, sounds robotic).
   Audio is generated per passage, cached on the device and played through an <audio> element,
   so it keeps playing with the screen locked and shows on the lock screen. */
const KOKORO_VOICES = [
  ['af_heart', 'Heart', 'f', 'ttsVWarm'], ['af_bella', 'Bella', 'f', 'ttsVExpressive'], ['af_nicole', 'Nicole', 'f', 'ttsVCalm'],
  ['am_michael', 'Michael', 'm', 'ttsVCalm'], ['am_fenrir', 'Fenrir', 'm', 'ttsVDeep'], ['am_puck', 'Puck', 'm', 'ttsVExpressive'],
  ['bf_emma', 'Emma', 'f', 'ttsVBritish'], ['bm_george', 'George', 'm', 'ttsVBritishDeep'], ['bm_fable', 'Fable', 'm', 'ttsVStory'],
];
// fast voices (Piper), kept inside the app too
const PIPER_VOICES = {
  pt: [['pt_BR-faber-medium', 'Faber', 'm', 'ttsVCalm']],
  en: [['en_US-ryan-medium', 'Ryan', 'm', 'ttsVDeep']],
};
const AZURE_VOICES = {
  pt: [['pt-BR-FranciscaNeural', 'Francisca', 'f'], ['pt-BR-AntonioNeural', 'Antonio', 'm'], ['pt-BR-ThalitaMultilingualNeural', 'Thalita', 'f']],
  en: [['en-US-AvaNeural', 'Ava', 'f'], ['en-US-AndrewNeural', 'Andrew', 'm'], ['en-US-JennyNeural', 'Jenny', 'f'], ['en-US-GuyNeural', 'Guy', 'm'], ['en-GB-SoniaNeural', 'Sonia', 'f'], ['en-GB-RyanNeural', 'Ryan', 'm']],
};
const Voices = {
  warm: {},
  engine() { return S.ttsEngine === 'azure' ? 'azure' : (S.ttsEngine === 'gemini' || (S.gemKey && S.ttsEngine !== 'neural')) ? 'gemini' : 'neural'; },
  // voices to offer for this book's language (only what is really available)
  async list(lang) {
    const e = this.engine();
    // narrated audiobooks of this book come first: ready, no pauses
    const ab = (e === 'neural' || e === 'gemini') && Book.rec ? (await AudioBook.voices(Book.rec)).filter(v => v.lang === lang).map(v => ({ id: v.id, name: v.name, desc: t(v.g === 'f' ? 'ttsFemale' : 'ttsMale') + ' · ' + t(v.hd ? 'abReadyHD' : 'abReady') })) : [];
    if (ab.length) return ab.concat(await this.listLive(lang));
    return this.listLive(lang);
  },
  async listLive(lang) {
    const e = this.engine();
    if (e === 'azure') return (AZURE_VOICES[lang] || AZURE_VOICES.pt).map(([id, name, g]) => ({ id, name, desc: t(g === 'f' ? 'ttsFemale' : 'ttsMale') + ' · Microsoft' }));
    if (e === 'gemini') return [{ id: 'g:auto', name: t('gemName'), desc: S.gemDual ? t('gemDualDesc', { f: S.gemF || 'Sulafat', m: S.gemM || 'Charon' }) : (S.gemVoice || 'Charon') + ' · ' + t('gemPerHour', { p: GemTTS.money(GemTTS.perHour()) }) }];
    if (lang === 'en') return KOKORO_VOICES.map(([id, name, g, d]) => ({ id: 'k:' + id, name, desc: t(g === 'f' ? 'ttsFemale' : 'ttsMale') + ' · ' + t(d) + ' · ' + t('vozNatural') }))
      .concat(PIPER_VOICES.en.map(([id, name, g, d]) => ({ id: 'p:' + id, name, desc: t(g === 'f' ? 'ttsFemale' : 'ttsMale') + ' · ' + t(d) + ' · ' + t('vozFast') })));
    return PIPER_VOICES.pt.map(([id, name, g, d]) => ({ id: 'p:' + id, name, desc: t(g === 'f' ? 'ttsFemale' : 'ttsMale') + ' · ' + t(d) }));
  },
  current(lang, list) {
    const want = S['ttsN_' + this.engine() + '_' + lang];
    // a book with a ready audiobook always plays it (the most natural one first); a picked audiobook voice is kept
    const abs = (list || []).filter(v => v.id.startsWith('a:'));
    if (abs.length) return abs.find(v => v.id === want) || (abs.find(v => /Gemini/.test(v.id)) || abs.find(v => /Chirp3-HD/.test(v.id))) || abs[0];
    return (list || []).find(v => v.id === want) || (list || [])[0] || null;
  },
  // text → audio blob (wav or mp3)
  async synth(text, voiceId, lang, progress) {
    const e = this.engine();
    lang = (lang || 'pt').slice(0, 2);
    // a voice that doesn't fit the engine or the language is replaced by that language's chosen voice
    if (e === 'gemini') return GemTTS.synth(text, (voiceId || '').startsWith('g:') && voiceId !== 'g:auto' ? voiceId.slice(2) : GemTTS.voiceNow(), lang, !!progress);
    const okId = id => typeof id === 'string' && (e === 'azure' ? id.toLowerCase().startsWith(lang) : lang === 'en' ? (id.startsWith('k:') || /^p:en_/.test(id)) : /^p:pt_/.test(id));
    if (!okId(voiceId)) { const v = this.current(lang, await this.list(lang)); if (!v) throw new Error(t('ttsNoVoices')); voiceId = v.id; }
    if (e === 'azure') {
      const key = S.azKey, region = S.azRegion || 'eastus';
      if (!key) throw new Error(t('azNoKey'));
      const esc = s => s.replace(/[<&>"']/g, c => ({ '<': '&lt;', '&': '&amp;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
      const loc = voiceId.split('-').slice(0, 2).join('-');
      const r = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
        method: 'POST', headers: { 'Ocp-Apim-Subscription-Key': key, 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3' },
        body: `<speak version="1.0" xml:lang="${loc}"><voice name="${voiceId}">${esc(text)}</voice></speak>`,
      });
      if (r.status === 401 || r.status === 403) throw new Error(t('azBadKey'));
      if (r.status === 429) throw new Error(t('azQuota'));
      if (!r.ok) throw new Error('Microsoft: ' + r.status);
      return r.blob();
    }
    // natural voices: downloaded once into the app, then generated in their own thread
    const kind = voiceId[0], vid = voiceId.slice(2);
    if (!(await VozPack.ready(kind, vid))) await VozPack.get(kind, vid, progress);
    const first = !this.warm[voiceId]; this.warm[voiceId] = true;
    if (progress && first) progress(-1);
    return VozWorker.synth(voiceId.startsWith('k:') ? 'kokoro' : 'piper', text, vid, first);
  },
};
function wavBlob(f32, rate) {
  const n = f32.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) { const s = Math.max(-1, Math.min(1, f32[i])); v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
  return new Blob([buf], { type: 'audio/wav' });
}

/* a short record of what the voice player did, sent to the family library so problems on the phone can be seen */
const VLog = {
  list: [],
  // (kept on the phone: when the iPhone closes the app, the next start still shows what happened just before, then "app aberto")
  init() { if (this.on) return; this.on = true; try { this.list = JSON.parse(localStorage.getItem('vlog') || '[]').slice(-200); } catch (e) { } this.list.push(new Date().toISOString().slice(11, 19) + ' ---- app aberto ----'); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && this.list.length) { clearTimeout(this.tm); this.send(); } }); },
  add(...a) {
    const line = new Date().toISOString().slice(11, 19) + ' ' + a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ') + (document.visibilityState === 'hidden' ? ' [tela bloqueada]' : '');
    this.init(); this.list.push(line); if (this.list.length > 300) this.list.shift(); console.log('[voz]', line);
    clearTimeout(this.tm); this.tm = setTimeout(() => this.send(), 4000);
    clearTimeout(this.tl); this.tl = setTimeout(() => { try { localStorage.setItem('vlog', JSON.stringify(this.list.slice(-200))); } catch (e) { } }, 1000);
  },
  async send() {
    if (typeof Family === 'undefined' || !Family.on) return;
    try { await Family.putJSON('diag/voz-' + GemTTS.devId() + '.json', { at: Date.now(), ua: navigator.userAgent, book: (Book.rec || {}).title, ch: Book.ch, log: this.list.slice(-300) }, 'Estante: registro da voz'); } catch (e) { }
  },
};
/* AI voice audio shared by the family: each passage, once made, is turned into a small MP3 and kept in the family library,
   so the other phone plays it without asking Google again, and nothing is lost when a phone clears its own copy */
const VShare = {
  on() { return Voices.engine() === 'gemini' && typeof Family !== 'undefined' && Family.on && !!Book.rec; },
  path(k, rec) { return 'vivo/' + AudioBook.key(rec || Book.rec) + '/' + String(k).replace(/[^A-Za-z0-9-]/g, '_') + '.mp3'; },
  async fetch(k) {
    if (!this.on()) return null;
    try {
      const r = await Family.api(Family.repo() + '/contents/' + this.path(k), { raw: true, ok404: true }); if (!r.ok) return null;
      const b = await r.blob(); if (b.size < 1000) return null; VLog.add('trecho veio da estante da família'); return new Blob([b], { type: 'audio/mpeg' });
    } catch (e) { return null; }
  },
  // the MP3 is made in the background (a separate worker), never slowing the voice
  async worker() {
    if (this.w) return this.w;
    const lib = await (await fetch('lib/lame.min.js')).text();
    const code = lib + `
onmessage = e => {
  const { id, buf } = e.data; try {
    const dv = new DataView(buf), rate = dv.getUint32(24, true) || 24000, n = (buf.byteLength - 44) >> 1, pcm = new Int16Array(n);
    for (let i = 0; i < n; i++) pcm[i] = dv.getInt16(44 + 2 * i, true);
    const enc = new lamejs.Mp3Encoder(1, rate, 48), out = [];
    for (let i = 0; i < n; i += 1152) { const b = enc.encodeBuffer(pcm.subarray(i, i + 1152)); if (b.length) out.push(b); }
    const f = enc.flush(); if (f.length) out.push(f);
    postMessage({ id, blob: new Blob(out, { type: 'audio/mpeg' }) });
  } catch (err) { postMessage({ id, err: String(err) }); }
};`;
    this.w = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
    this.waiting = new Map(); this.n = 0;
    this.w.onmessage = e => { const p = this.waiting.get(e.data.id); this.waiting.delete(e.data.id); if (p) e.data.err ? p.no(new Error(e.data.err)) : p.ok(e.data.blob); };
    return this.w;
  },
  async mp3(wav) {
    const w = await this.worker(), id = ++this.n, buf = await wav.arrayBuffer();
    return new Promise((ok, no) => { this.waiting.set(id, { ok, no }); w.postMessage({ id, buf: buf.slice(0) }); }); // (a copy: handing over the original was leaving the passage waiting to play empty)
  },
  // one at a time, in order: make the MP3, keep it on the phone in place of the big WAV, send it to the family library
  save(k, wav) {
    if (!this.on() || !wav || wav.type === 'audio/mpeg') return;
    const rec = Book.rec;
    this.q = (this.q || Promise.resolve()).then(async () => {
      try {
        const m = await this.mp3(wav);
        await DB.put('kv', k, m).catch(() => { }); GemTTS.remember(k, m.size);
        const u8 = new Uint8Array(await m.arrayBuffer()); let bin = ''; for (let i = 0; i < u8.length; i += 32768) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 32768));
        const r = await Family.api(Family.repo() + '/contents/' + this.path(k, rec), { method: 'PUT', ok404: true, body: JSON.stringify({ message: 'Estante: áudio narrado', content: btoa(bin) }) });
        VLog.add('trecho guardado na estante da família ' + Math.round(m.size / 1024) + ' KB' + (r && r.ok ? '' : ' (' + (r && r.status) + ')'));
      } catch (e) { VLog.add('não deu para guardar na família: ' + (e && e.message)); }
    });
  },
};
/* plays passages one after another, generating ahead and caching on the device */
// passages found with speech that is not in the book: the copy on the phone is thrown away once (the fixed one comes from the family library)
const BAD_PASSAGES = ['au:gemini:-1071728039'];
async function dropBadPassages() {
  if (S.badDrop === BAD_PASSAGES.join()) return;
  for (const k of BAD_PASSAGES) await DB.del('kv', k);
  setS('badDrop', BAD_PASSAGES.join()); VLog.add('trecho com defeito apagado do celular');
}
const NeuralPlayer = {
  audio: null, chunks: [], k: 0, ahead: new Map(), urls: [], token: 0, busy: false, behind: 0,
  init() {
    if (this.audio) return;
    const a = this.audio = new Audio(); a.preload = 'auto'; a.setAttribute('playsinline', ''); a.preservesPitch = true;
    const done = () => { if (this.announcing) return; if (this.handoff && !this.ab) return; if (this.silent) { this.silent = false; return; } if (TTS.playing && TTS.engineAudio() && !this.loadingNow) this.next(); };
    a.addEventListener('ended', () => VLog.add('ended k=' + this.k + ' t=' + a.currentTime.toFixed(1)));
    for (const ev of ['play', 'playing', 'pause', 'stalled', 'waiting', 'emptied']) a.addEventListener(ev, () => VLog.add(ev + ' k=' + this.k + ' t=' + a.currentTime.toFixed(1) + ' d=' + (a.duration || 0).toFixed(1) + ' silent=' + !!this.silent));
    a.addEventListener('error', () => VLog.add('ERRO áudio ' + (a.error && a.error.code) + ' k=' + this.k));
    a.addEventListener('ended', done);
    a.addEventListener('error', () => { if (this.recovering) return; if (a.error && a.error.code === 4 && this.cur && !this.silent && a.getAttribute('src') && Voices.engine() === 'gemini' && this.recover(this.cur.tok, this.cur.c, this.cur.k, 'erro 4')) return; if (this.silent || !a.getAttribute('src')) { this.silent = false; return; } this.lastErr = 'media ' + (a.error && a.error.code); if (this.ab && TTS.playing) { TTS.fail(new Error(t('abNet'))); return; } done(); });
    if ('mediaSession' in navigator) {
      const ms = navigator.mediaSession;
      try {
        ms.setActionHandler('play', () => TTS.play()); ms.setActionHandler('pause', () => TTS.pause());
        // (lock screen, headphones and car buttons: 30 seconds back or ahead, like the buttons in the app)
        ms.setActionHandler('seekbackward', () => TTS.skip30(-1)); ms.setActionHandler('seekforward', () => TTS.skip30(1));
        ms.setActionHandler('previoustrack', () => TTS.skip30(-1)); ms.setActionHandler('nexttrack', () => TTS.skip30(1));
      } catch (e) { }
    }
  },
  // passages of whole sentences, up to ~220 characters, never mixing languages (the voice model reads short input fully)
  build() {
    this.chunks = (Voices.engine() === 'gemini' && this.fromLay(Book.ch, TTS.segs)) || this.chunkify(TTS.segs);
    // (the passage still playing, or its silent tail, keeps its audio: the next chapter starts while it plays)
    const cur = this.audio && this.audio.src; this.ahead.clear(); for (const u of this.urls) if (u !== cur) URL.revokeObjectURL(u); this.urls = this.urls.filter(u => u === cur);
    if (this.long) { URL.revokeObjectURL(this.long.url); this.long = null; if (this.audio) this.audio.ontimeupdate = null; }
  },
  // startAt: where you are starting to listen in the middle of a chapter; a short passage starts exactly there, so the voice begins in seconds
  chunkify(segs, startAt = 0) {
    const chunks = []; let cur = null, from = -1;
    const gem = Voices.engine() === 'gemini';
    // the chapter title (first line) is a passage of its own, so the spoken announcement can replace it
    const head = segs[0] && TTS.isHeadSeg(segs[0].t);
    segs.forEach((s, i) => {
      if (startAt > 0 && i === startAt) { cur = null; from = chunks.length; }
      // AI voice: the first passages grow little by little (≈30 s, 1 min, 1 min 50 s, 2 min 50 s, then 3 min 30 s of audio), so each next one is
      // ready before the one playing ends (making one takes about a quarter of its length); then long passages, fewer requests
      const base = from >= 0 ? from : (head ? 1 : 0), n = chunks.length - 1 - base; // index (from the start point) of the passage being filled
      const lim = !gem ? 220 : n <= 0 ? 450 : n === 1 ? 900 : n === 2 ? 1600 : n === 3 ? 2400 : 3000;
      if (cur && !(head && cur.first === 0) && cur.lang === s.lang && cur.t.length + s.t.length < lim && s.s - cur.e < 4) { cur.t += ' ' + s.t; cur.e = s.e; cur.last = i; }
      else { cur = { s: s.s, e: s.e, t: s.t, first: i, last: i, lang: s.lang }; chunks.push(cur); }
    });
    return chunks;
  },
  // the passages of a chapter, once decided, are kept: coming back later finds the same passages (already made, nothing to pay or wait)
  layKey(ch, n) { return Book.rec ? 'lay2:' + AudioBook.key(Book.rec) + '|' + ch + '|' + n : ''; },
  saveLay(ch, segs, chunks) { try { localStorage.setItem(this.layKey(ch, segs.length), JSON.stringify(chunks.map(c => [c.first, c.last]))); } catch (e) { } },
  fromLay(ch, segs) {
    let lay = null; try { lay = JSON.parse(localStorage.getItem(this.layKey(ch, segs.length)) || 'null'); } catch (e) { }
    if (!Array.isArray(lay) || !lay.length) return null;
    if (Voices.engine() === 'gemini' && lay.length > 4) { const ls = lay.map(([f, l]) => segs.slice(f, l + 1).reduce((x, g) => x + ((g && g.t) || '').length, 0)).sort((x, y) => x - y); if (ls[ls.length >> 1] < 200) return null; }
    let nx = 0; for (const [f, l] of lay) { if (f !== nx || l < f || !segs[l]) return null; nx = l + 1; } if (nx !== segs.length) return null;
    return lay.map(([f, l]) => ({ s: segs[f].s, e: segs[l].e, t: segs.slice(f, l + 1).map(x => x.t).join(' '), first: f, last: l, lang: segs[f].lang }));
  },
  // before playing: the saved passages; or, the first time, a short passage right where you start (with ~15 s of recap)
  async layout(fromSeg, voice) {
    const segs = TTS.segs, ch = Book.ch; if (!segs.length) return;
    const saved = this.fromLay(ch, segs); if (saved) { this.chunks = saved; this.ahead.clear(); return; }
    let at = fromSeg || 0;
    const pos = this.livePos();
    if (pos && pos.s != null && pos.at > (Book.manualAt || 0)) { const si = segs.findIndex(g => g.s <= pos.s && pos.s < g.e + 1); if (si >= 0) at = si; }
    for (let back = 0; at > 0 && back < 210; ) { at--; back += segs[at].t.length + 1; } // ~15 s before
    const def = this.chunkify(segs, 0), j = def.findIndex(c => c.first <= at && at <= c.last);
    const have = j >= 0 && voice && await DB.get('kv', this.key(def[j], voice)).catch(() => null);
    this.chunks = have || at === 0 || (j >= 0 && def[j].first === at) ? def : this.chunkify(segs, at);
    this.ahead.clear(); this.saveLay(ch, segs, this.chunks);
  },
  // AI voice: the whole chapter is made ahead while you listen, and then the next chapter (its translation first, if needed),
  // so the narration never has to wait for Google in the middle of the story
  async fillAll(tok) {
    if (this.filling) return; this.filling = true;
    const rec = Book.rec, ch = Book.ch;
    try {
      for (let j = this.k + 1; j < this.chunks.length; j++) {
        if (tok !== this.token && !TTS.playing) return;
        if (Book.rec !== rec || Book.ch !== ch) return;
        try { await this.get(j, this.voice, this.lang); } catch (e) { console.warn('voz adiantada', e); return; }
        // (saved on the phone and in the family library; kept in memory only if it is the very next one: holding the whole
        // chapter's audio, ~10 MB a passage, made a locked iPhone close the app)
        if (j > this.k + 1) this.ahead.delete(j);
      }
      await TTS.annPrep(TTS.annText(ch, 'end')).catch(() => { });
      await this.prepChapter(rec, ch + 1);
    } finally { this.filling = false; }
  },
  async prepChapter(rec, ch) {
    if (String(this.voice || '').startsWith('a:') || (await AudioBook.voices(rec).catch(() => [])).some(v => v.chapters.includes(ch))) return; // ready audio: nothing to narrate (or pay)
    if (!Book.data || ch >= Book.data.count || Book.rec !== rec) return;
    const done = 'chprep:' + AudioBook.key(rec) + '|' + ch + '|' + (this.voice || '') + '|' + GemTTS.voiceNow(); if (this.prepped && this.prepped.has(done)) return;
    if (Trans.mode(rec) !== 'orig') { Trans.ahead(rec, ch); const pend = Trans.pending.get(Trans.key(rec, ch)); if (pend) await pend; }
    if (Book.rec !== rec) return;
    let node = await Book.data.chapter(ch); node = await Trans.apply(node, ch, rec, { full: true, quiet: true });
    // a translated book: if the translation of that chapter failed (all or part), nothing is narrated ahead in the original language;
    // it is tried again when you get there
    if (Trans.mode(rec) !== 'orig' && (node.querySelector('.tr-miss') || !node.querySelector('[lang="' + Trans.target(rec) + '"]'))) { VLog.add('capítulo ' + ch + ' sem tradução completa: não narro adiantado'); return; }
    const segs = TTS.segsFor(node, node.textContent || ''), chunks = this.fromLay(ch, segs) || this.chunkify(segs);
    this.saveLay(ch, segs, chunks);
    // cached under the same voice id the player uses (usually g:auto), made with the voice this chapter gets (two narrators: by its first line)
    const voice = this.voice || 'g:auto', speak = voice === 'g:auto' ? 'g:' + GemTTS.voiceNow(el('div', {}, node)) : voice;
    await TTS.annPrep(TTS.annText(ch, 'start')).catch(() => { });
    for (const c of chunks) {
      if (Book.rec !== rec || !TTS.open) return;
      const lang = c.lang || TTS.lang(), k = this.key(c, voice);
      if (await DB.get('kv', k).catch(() => null)) continue;
      const got = await VShare.fetch(k); if (got) { await DB.put('kv', k, got).catch(() => { }); GemTTS.remember(k, got.size); continue; }
      const b = await Voices.synth(c.t, speak, lang, null);
      await DB.put('kv', k, b).catch(() => { }); GemTTS.remember(k, b.size); VShare.save(k, b);
    }
    (this.prepped = this.prepped || new Set()).add(done);
  },
  // the voice for a passage: the listener's choice for that language
  async voiceFor(lang) {
    if (Voices.engine() === 'gemini') return 'g:' + GemTTS.voiceNow();
    this.vcache = this.vcache || {};
    const k = Voices.engine() + ':' + lang + ':' + (S['ttsN_' + Voices.engine() + '_' + lang] || '');
    if (!this.vcache[k]) { const v = Voices.current(lang, await Voices.list(lang)); this.vcache[k] = v ? v.id : null; }
    return this.vcache[k];
  },
  // AI voice: the version of the narrator's instructions is part of the key, so a new version makes every passage again
  key(c, voice) {
    if (String(voice || '').startsWith('a:')) voice = 'g:auto'; // (a ready audiobook has no live passages: never a second, paid copy under its name)
    // (automatic voice: the book's own voice is part of the key, so a book never mixes passages made by two voices)
    if (voice === 'g:auto' && Voices.engine() === 'gemini' && !GemTTS.twoPov()) voice = 'g:' + GemTTS.autoVoice();
    let h = 0; const s = voice + '|' + (Voices.engine() === 'gemini' ? GemTTS.VER + '|' : '') + c.t; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return 'au:' + Voices.engine() + ':' + h; },
  // the copy on the phone would not play ("not supported"): thrown away and fetched again (family library, or Google), then it goes on.
  // Once per passage; returns false when it already tried (then the usual handling)
  recover(tok, c, k0, why, at) {
    if (tok !== this.token || !c || !TTS.playing) return false;
    const f = this.fixed = this.fixed || new Set(); if (f.has(c.t)) return false;
    f.add(c.t); this.recovering = true; this.sid = (this.sid || 0) + 1; VLog.add('trecho ' + k0 + ' não tocou (' + why + '): buscando de novo');
    DB.del('kv', this.key(c, this.voice)).catch(() => { }); this.ahead.delete(k0); if (at > 0) this.resumeAt = at;
    setTimeout(() => { this.recovering = false; if (tok === this.token && TTS.playing && this.k === k0) this.start(tok); }, 300);
    return true;
  },
  // a passage ready to hand to the iPhone's player: WAV in memory (an MP3 is decoded; a WAV is copied)
  // tail: seconds of silence added at the end. The next passage is started while that silence is still playing, so for the iPhone
  // the audio never stops between passages (when it stopped, a locked iPhone sometimes froze the app right there: the "travadas")
  async playable(b, tail = 0) {
    if (!b || b.size < 1000) throw new Error('vazio');
    const buf = await b.arrayBuffer(), u = new Uint8Array(buf, 0, 4);
    if (String.fromCharCode(u[0], u[1], u[2], u[3]) === 'RIFF') {
      const dv = new DataView(buf), rate = dv.getUint32(24, true) || 24000, extra = Math.round(tail * rate) * 2, out = new Uint8Array(buf.byteLength + extra);
      out.set(new Uint8Array(buf)); const o = new DataView(out.buffer); o.setUint32(4, out.length - 8, true); o.setUint32(40, out.length - 44, true);
      return new Blob([out], { type: 'audio/wav' });
    }
    const C = window.OfflineAudioContext || window.webkitOfflineAudioContext; if (!C) return new Blob([buf], { type: 'audio/mpeg' });
    const ctx = new C(1, 24000, 24000);
    const ab = await new Promise((ok, no) => { const p = ctx.decodeAudioData(buf.slice(0), ok, no); if (p && p.then) p.then(ok, no); });
    if (!ab || ab.duration < 0.3) throw new Error('áudio curto demais');
    const ch = ab.getChannelData(0); let loud = 0; for (let i = 0; i < ch.length; i += 997) if (Math.abs(ch[i]) > 0.01) loud++;
    if (loud < 3) throw new Error('áudio mudo');
    // (written straight to 16-bit, silence included: no extra full-size copy in memory)
    const n = ch.length + Math.round(tail * ab.sampleRate), out = new ArrayBuffer(44 + n * 2), dv = new DataView(out), rate = ab.sampleRate;
    const w = (o, t) => { for (let i = 0; i < t.length; i++) dv.setUint8(o + i, t.charCodeAt(i)); };
    w(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, rate, true); dv.setUint32(28, rate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, n * 2, true);
    const pcm = new Int16Array(out, 44, n); for (let i = 0; i < ch.length; i++) { const v = ch[i]; pcm[i] = v < -1 ? -32768 : v > 1 ? 32767 : v * 32767; }
    return new Blob([out], { type: 'audio/wav' });
  },
  // the voice has finished the passage and only its silent tail is playing: the next one starts now (already prepared, as a rule);
  // if it is not ready yet, the silence keeps looping until it is
  tailTick() {
    const a = this.audio, d = a.duration; if (!(d > 0) || !this.tailSec || this.ab || this.long) return;
    const end = d - this.tailSec; if (a.currentTime < end + 0.1) return;
    if (!this.handoff) { this.handoff = 1; if (TTS.playing && TTS.engineAudio() && !this.loadingNow) this.next(); return; }
    if (d - a.currentTime < 2) { try { a.currentTime = end + 0.3; } catch (e) { } }
  },
  // the audio really is audio: read in full (a broken stored copy fails here) and starts like WAV, MP3 or ID3
  async sound(b) {
    try {
      const buf = await b.arrayBuffer(); if (buf.byteLength < 1000) return null;
      const u = new Uint8Array(buf, 0, 4), tag = String.fromCharCode(u[0], u[1], u[2], u[3]);
      const mp3 = u[0] === 0xFF && (u[1] & 0xE0) === 0xE0;
      if (tag !== 'RIFF' && tag.slice(0, 3) !== 'ID3' && !mp3) return null;
      return new Blob([buf], { type: b.type || (tag === 'RIFF' ? 'audio/wav' : 'audio/mpeg') });
    } catch (e) { return null; }
  },
  async get(i, voice, lang, show) {
    const c = this.chunks[i]; if (!c) return null;
    if (this.ahead.has(i)) return this.ahead.get(i);
    const p = (async () => {
      lang = c.lang || lang || TTS.lang();
      if (lang !== this.lang || !voice) voice = await this.voiceFor(lang);
      const k = this.key(c, voice);
      // every step has a time limit: nothing here may hang the voice (the iPhone's storage sometimes stops answering)
      const within = (pr, ms, v) => Promise.race([Promise.resolve(pr).catch(() => v), sleep(ms).then(() => v)]);
      if (show) VLog.add('busca do trecho ' + i + ': no celular');
      let b = await within(DB.get('kv', k), 8000, null);
      if (b && !(b = await within(this.sound(b), 8000, null))) { VLog.add('cópia do trecho ' + i + ' estragada no celular: buscando de novo'); DB.del('kv', k).catch(() => { }); }
      if (b && Voices.engine() === 'gemini' && !(this.ok || (this.ok = new Set())).has(k)) {
        // older passages (made before the pitch matching) are matched once and saved; 'tom:' marks the ones already done
        const fx = await within(GemTTS.fixBlob(b), 8000, null);
        if (fx === 'bad') { DB.del('kv', k).catch(() => { }); b = null; }
        else { if (fx) { b = fx; DB.put('kv', k, b).catch(() => { }); } this.ok.add(k); }
      }
      if (!b && show && VShare.on()) VLog.add('busca do trecho ' + i + ': na estante da família');
      if (!b && (b = await within(VShare.fetch(k), 25000, null))) { DB.put('kv', k, b).catch(() => { }); GemTTS.remember(k, b.size); }
      if (!b && show) VLog.add('busca do trecho ' + i + ': narrando agora');
      if (!b) { b = await Voices.synth(c.t, voice, lang, show ? pc => TTS.loading(pc) : null); DB.put('kv', k, b).then(() => { if (Voices.engine() === 'gemini') GemTTS.remember(k, b.size); }).catch(() => { }); VShare.save(k, b); }
      return b;
    })();
    this.ahead.set(i, p); p.catch(() => this.ahead.delete(i));
    return p;
  },
  async play(fromSeg, voice, lang) {
    if (voice && voice.startsWith('a:')) return this.abPlay(fromSeg, voice);
    this.ab = null;
    this.init();
    const tok = ++this.token; this.voice = voice; this.lang = lang; this.handoff = 0;
    if (Voices.engine() === 'gemini') { await this.layout(fromSeg, voice); if (tok !== this.token) return; }
    VLog.add('play ch=' + Book.ch + ' de=' + fromSeg + ' frases=' + TTS.segs.length + ' trechos=' + this.chunks.length);
    this.k = Math.max(0, this.chunks.findIndex(c => c.last >= fromSeg));
    // where the voice stopped last time: the exact passage and second (unless you moved the page yourself since)
    this.resumeAt = 0;
    const pos = this.livePos();
    if (pos && pos.at > (Book.manualAt || 0) && voice) {
      for (let d = 0; d < this.chunks.length; d++) for (const j of [this.k + d, this.k - d]) {
        const c = this.chunks[j]; if (!c || this.resumeAt) continue;
        if (this.key(c, voice) === pos.k) {
          // come back 15 s before where you stopped (a short recap); if that falls in the passage before, start near its end
          if (pos.t >= 15.5 || j === 0) { this.k = j; this.resumeAt = Math.max(0.01, pos.t - 15); }
          else { this.k = j - 1; this.resumeFromEnd = 15 - pos.t; this.resumeAt = 0.01; }
        }
      }
      // going back into the passage before only if it is already made (never wait for Google just for the recap)
      if (this.resumeFromEnd && !(await DB.get('kv', this.key(this.chunks[this.k], voice)).catch(() => null))) { this.k++; this.resumeFromEnd = 0; this.resumeAt = 0.01; }
      if (tok !== this.token) return;
      // the passages changed (another voice, other passage sizes): go by the sentence itself
      if (!this.resumeAt && pos.s != null) {
        const si = TTS.segs.findIndex(g => g.s <= pos.s && pos.s < g.e + 1), j = si < 0 ? -1 : this.chunks.findIndex(c => c.first <= si && si <= c.last);
        if (j >= 0) {
          const c = this.chunks[j]; let before = 0, tot = 0;
          for (let i = c.first; i <= c.last; i++) { const n = (TTS.segs[i] || { t: '' }).t.length + 1; if (i < si) before += n; tot += n; }
          this.k = j; this.resumeFrac = tot ? before / tot : 0;
        }
      }
    }
    await this.start(tok);
  },
  // a ready audiobook is chosen but its chapter is still downloading (nothing plays yet)
  abWaiting() { return !this.ab && String(this.voice || '').startsWith('a:'); },
  async start(tok) {
    if (this.abWaiting()) { VLog.add('narração pronta ainda baixando: voz ao vivo não entra'); return; }
    for (const j of [...this.ahead.keys()]) if (j < this.k) this.ahead.delete(j);
    let c = this.chunks[this.k];
    // no passage here but the chapter has text: the passages are rebuilt instead of skipping the whole chapter
    if (!c && this.k < TTS.segs.length && TTS.segs.length && (this.chunks.length === 0 || this.chunks[this.chunks.length - 1].last < TTS.segs.length - 1)) {
      VLog.add('sem trecho k=' + this.k + ' de ' + this.chunks.length + ', frases=' + TTS.segs.length + ': refazendo a divisão');
      this.chunks = this.chunkify(TTS.segs); this.ahead.clear(); this.saveLay(Book.ch, TTS.segs, this.chunks);
      this.k = Math.max(0, this.chunks.findIndex(x => x.last >= TTS.i)); c = this.chunks[this.k];
    }
    if (!c) { VLog.add('fim do capítulo ' + Book.ch + ' (k=' + this.k + '/' + this.chunks.length + ')'); return TTS.nextChapter(); }
    TTS.i = c.first; TTS.follow(c);
    let b;
    if (this.long) return this.playLong(tok);
    if (!this.voice) { this.lang = this.lang || TTS.lang(); this.voice = await this.voiceFor(this.lang); }
    this.loadingNow = true;
    const waitFrom = Date.now(), wasAhead = this.ahead.has(this.k);
    VLog.add('start k=' + this.k + '/' + this.chunks.length + ' ch=' + Book.ch + ' voz=' + this.voice + ' tok=' + tok + ' pronto=' + wasAhead);
    try { TTS.loading(0); b = await this.get(this.k, this.voice, this.lang, true); }
    catch (e) { this.loadingNow = false; TTS.loading(null); VLog.add('ERRO get ' + (e && e.message)); if (tok === this.token) TTS.fail(e); return; }
    if (b && b.size < 1000) {
      VLog.add('trecho ' + this.k + ' veio vazio: buscando de novo'); this.ahead.delete(this.k);
      try { b = await this.get(this.k, this.voice, this.lang, true); } catch (e) { b = null; }
      if (!b || b.size < 1000) { this.loadingNow = false; TTS.loading(null); DB.del('kv', this.key(c, this.voice)).catch(() => { }); this.ahead.delete(this.k); try { b = await this.get(this.k, this.voice, this.lang, true); } catch (e) { if (tok === this.token) TTS.fail(e); return; } }
    }
    VLog.add('get ok k=' + this.k + ' bytes=' + (b && b.size) + ' espera=' + (Date.now() - waitFrom) + 'ms tok=' + tok + '/' + this.token + ' playing=' + TTS.playing);
    this.loadingNow = false;
    TTS.loading(null);
    // the phone is generating slower than it reads: say so once, with what helps
    if (wasAhead && this.k > 0 && Date.now() - waitFrom > 2500 && ++this.behind === 2 && !this.toldBehind) { this.toldBehind = true; toast(t('vozBehind'), 7000); }
    if (tok !== this.token || !TTS.playing) return;
    // played as plain WAV, made fresh in memory: the iPhone now and then stalls on an MP3 (the compact copy kept on the phone and in
    // the family library) and only gives up minutes later. Turning it back into WAV takes a fraction of a second and also proves
    // the copy is whole: one that cannot be opened is thrown away and fetched again right away
    let tail = this.k >= this.chunks.length - 1 ? 5 : 3;
    // (the conversion has a time limit too: if the iPhone does not answer, the passage plays as it is, without the silent tail)
    const conv = async (x) => { const r = await Promise.race([this.playable(x, tail), sleep(10000).then(() => null)]); if (r) return r; VLog.add('conversão sem resposta: tocando como está'); tail = 0; return x; };
    try { b = await conv(b); }
    catch (e) {
      VLog.add('cópia do trecho ' + this.k + ' não abre (' + (e && e.message) + '): buscando de novo');
      DB.del('kv', this.key(c, this.voice)).catch(() => { }); this.ahead.delete(this.k);
      try { b = await conv(await this.get(this.k, this.voice, this.lang, true)); } catch (e2) { VLog.add('ERRO trecho ' + this.k + ' ' + (e2 && e2.message)); if (tok === this.token) TTS.fail(e2); return; }
    }
    if (tok !== this.token || !TTS.playing) return;
    const u = URL.createObjectURL(b); this.urls.push(u); if (this.urls.length > 2) URL.revokeObjectURL(this.urls.shift());
    this.cur = { tok, c, k: this.k };
    const a = this.audio; this.silent = false; a.ontimeupdate = null; a.src = u; a.playbackRate = S.ttsRate || 1; this.handoff = 0; this.tailSec = tail; this.seeking = 0;
    let at = this.resumeAt; this.resumeAt = 0; const frac = this.resumeFrac; this.resumeFrac = 0;
    try {
      const fromEnd = this.resumeFromEnd; this.resumeFromEnd = 0;
      if (frac > 0 || fromEnd > 0) { await new Promise(r => { if (a.readyState >= 1) r(); else { a.addEventListener('loadedmetadata', r, { once: true }); setTimeout(r, 3000); } }); if (a.duration > 0) { const sd = a.duration - tail; at = fromEnd > 0 ? Math.max(0, sd - fromEnd) : Math.max(0, frac * sd - 15); } }
      if (at > 0) { await new Promise(r => { if (a.readyState >= 1) r(); else { a.addEventListener('loadedmetadata', r, { once: true }); setTimeout(r, 3000); } }); try { a.currentTime = at; } catch (e) { } }
    } catch (e) { }
    // stuck at the start ("stalled"): load the same passage again, up to twice, instead of sitting in silence.
    // Watched from the moment it is asked to play (the iPhone can hang inside play itself, which is when it went silent)
    // stuck at the start: one reload after 5 s, a fresh start after 12 s, then just wait (reloading every few seconds was itself
    // keeping the iPhone from ever starting). Only the watcher of the latest start acts.
    const k0 = this.k, from0 = at > 0 ? at : 0; let reloads = 0; const sid = this.sid = (this.sid || 0) + 1;
    const live = () => sid === this.sid && tok === this.token && TTS.playing && this.k === k0 && !(a.currentTime > from0 + 0.05);
    setTimeout(async () => {
      if (!live()) return;
      if (this.recover(tok, c, k0, 'parado 5 s', from0)) return;
      VLog.add('áudio parado no começo do trecho ' + k0 + ': carregando de novo');
      reloads++;
      try { const u2 = URL.createObjectURL(b); this.urls.push(u2); this.silent = false; a.src = u2; a.playbackRate = S.ttsRate || 1; if (from0) { await new Promise(r => { a.addEventListener('loadedmetadata', r, { once: true }); setTimeout(r, 2000); }); try { a.currentTime = from0; } catch (e) { } } a.play().catch(() => { }); } catch (e) { VLog.add('recarga falhou ' + (e && e.name)); }
      setTimeout(() => { if (!live()) return; const n = (this.restarts = this.restarts || {}), key = Book.ch + ':' + k0; if (n[key]) { VLog.add('trecho ' + k0 + ' ainda parado: esperando'); return; } n[key] = 1; VLog.add('trecho ' + k0 + ' ainda parado: começando de novo'); this.ahead.delete(k0); this.start(++this.token); }, 7000);
    }, 5000);
    try {
      const r = await Promise.race([a.play(), sleep(12000).then(() => 'late')]); NeuralPlayer.unlocked = true; this.playedCh = true; VLog.add(r === 'late' ? 'play sem resposta (o vigia cuida)' : 'play ok at=' + at);
    } catch (e) {
      // (a reload by the watcher interrupts the first request to play: that is fine, the new one plays)
      if (e && (e.name === 'NotSupportedError' || (a.error && a.error.code === 4)) && this.recover(tok, c, k0, e.name)) return;
      if (!(e && e.name === 'AbortError' && reloads > 0)) {
        VLog.add('ERRO play ' + (e && e.name) + ' ' + (e && e.message)); if (tok !== this.token) return; TTS.pause(); if (e && e.name === 'NotAllowedError') toast(t('tapToPlay'), 5000); return;
      }
      NeuralPlayer.unlocked = true; this.playedCh = true;
    }
    if (tok !== this.token) return;
    this.posAt = 0; a.ontimeupdate = () => { this.liveTick(c); this.tailTick(); };
    this.meta();
    // generate the next passages while this one plays (one at a time: the phone does the work)
    if (Voices.engine() === 'gemini') { this.fillAll(tok); return; }
    const ahead = 6;
    for (let j = 1; j <= ahead; j++) { if (this.k + j < this.chunks.length) { try { await this.get(this.k + j, this.voice, this.lang); } catch (e) { break; } } if (tok !== this.token) return; }
  },
  // whole chapter prepared ahead: one long audio file plays to the end even with the screen locked
  async prepare(onProgress) {
    const lang = TTS.lang(), list = await Voices.list(lang), v = Voices.current(lang, list); if (!v) throw new Error(t('ttsNoVoices'));
    this.voice = v.id; this.lang = lang;
    const from = this.k, blobs = [];
    for (let i = from; i < this.chunks.length; i++) { blobs.push(await this.get(i, v.id, lang, false)); await new Promise(r => setTimeout(r, 0)); onProgress && onProgress(Math.round((i - from + 1) / (this.chunks.length - from) * 100)); }
    const cat = await wavConcat(blobs); if (!cat) return false;
    if (this.long) URL.revokeObjectURL(this.long.url);
    this.long = { url: URL.createObjectURL(cat.blob), starts: cat.starts, from };
    return true;
  },
  async playLong(tok) {
    const L = this.long, a = this.audio;
    if (a.src !== L.url) { this.silent = false; a.src = L.url; }
    const k0 = Math.max(0, this.k - L.from); a.currentTime = L.starts[k0] || 0; a.playbackRate = S.ttsRate || 1;
    a.ontimeupdate = () => { if (!this.long) return; let j = 0; while (j + 1 < L.starts.length && L.starts[j + 1] <= a.currentTime) j++; if (L.from + j !== this.k) { this.k = L.from + j; const c = this.chunks[this.k]; if (c) { TTS.i = c.first; if (document.visibilityState === 'visible') TTS.follow(c); } } };
    try { await a.play(); NeuralPlayer.unlocked = true; } catch (e) { TTS.pause(); if (e && e.name === 'NotAllowedError') toast(t('tapToPlay'), 5000); return; }
    this.meta();
  },
  // ---------- narrated audiobook ----------
  // a book you have been listening to: its chapter's ready audio starts downloading as soon as the book opens, so Play starts right away
  warmReady(rec) {
    setTimeout(async () => {
      try {
        if (Book.rec !== rec || TTS.playing || !['neural', 'gemini'].includes(Voices.engine())) return;
        const kk = AudioBook.key(rec); let heard = false;
        for (let i = 0; i < localStorage.length && !heard; i++) { const n = localStorage.key(i) || ''; heard = n.startsWith('livepos:' + kk + '|') || n.startsWith('abpos:' + kk + '|'); }
        if (!heard) return;
        const lang = TTS.lang(), v = Voices.current(lang, await Voices.list(lang)), ch = Book.ch;
        if (!v || !v.id.startsWith('a:') || Book.rec !== rec || !(await AudioBook.has(rec, v.id, ch))) return;
        await AudioBook.chapter(rec, v.id.slice(2), ch);
      } catch (e) { }
    }, 2500);
  },
  async abPlay(fromSeg, voice) {
    this.init(); const tok = ++this.token; this.voice = voice; this.ab = null; this.abPhase = 'main'; this.handoff = 0; this.tailSec = 0; this.abJump = 0;
    try { this.audio.ontimeupdate = null; } catch (e) { }
    VLog.add('narração pronta: capítulo ' + Book.ch + ', frase ' + fromSeg);
    if (this.long) { URL.revokeObjectURL(this.long.url); this.long = null; }
    const rec = Book.rec, ch = Book.ch;
    if (!(await AudioBook.has(rec, voice, ch))) {
      if (!TTS.segs.length) return TTS.nextChapter(); // nothing to read in this chapter
      // no robotic stand-in: stop here and say the chapter isn't narrated yet
      TTS.pause(); toast(t('abMissing'), 6000); return;
    }
    // where you stopped last time in this chapter (only if you didn't move to another page since)
    const salvo = AudioBook.getPos(rec, voice, ch), volta = salvo && salvo.t > 15 && !((Book.manualAt || 0) > salvo.at) ? salvo : null;
    const musica = S.abMusic !== false ? Promise.all([fromSeg > 0 || volta ? null : AudioBook.music(rec, 'inicio', ch), AudioBook.music(rec, 'fim', ch)]).catch(() => [null, null]) : null;
    let m;
    AudioBook.prog = (k, p) => { if (tok === this.token) TTS.loading(p >= 100 ? 0 : Math.max(1, p), 'ab'); };
    try { TTS.loading(0); m = await AudioBook.chapter(rec, voice.slice(2), ch); }
    catch (e) { this.lastErr = 'download ' + (e && e.message); TTS.loading(null); if (tok === this.token) TTS.fail(new Error(t('abNet'))); return; }
    TTS.loading(null);
    if (tok !== this.token || !TTS.playing) return;
    this.ab = Object.assign({}, m, { ch, sync: !m.len || m.len === (Book.rootText || '').length || (m.times.length > 0 && m.times[m.times.length - 1][1] === TTS.segs.length - 1), volta: volta ? Math.max(0, volta.t - 15) : 0 });
    // music: before the narrator (only when the chapter starts from the beginning) and after the last sentence; never under the voice
    if (S.abMusic !== false) {
      const [ini, fim] = await musica;
      if (tok !== this.token || !TTS.playing) return;
      this.ab.fim = fim;
      if (ini) {
        this.abPhase = 'inicio'; const a = this.audio; a.ontimeupdate = null; this.silent = false; a.src = ini; a.playbackRate = 1;
        try { await a.play(); this.unlocked = true; } catch (e) { this.lastErr = 'play ' + (e && e.name); if (tok === this.token) { TTS.pause(); if (e && e.name === 'NotAllowedError') toast(t('tapToPlay'), 5000); } return; }
        this.meta(); return;
      }
    }
    return this.abMain(fromSeg, tok);
  },
  async abMain(fromSeg, tok) {
    const m = this.ab, rec = Book.rec, voice = this.voice, ch = m.ch; this.abPhase = 'main';
    const a = this.audio; a.ontimeupdate = null; this.silent = false; a.src = m.url; a.playbackRate = S.ttsRate || 1;
    let st = 0; if (this.ab.sync && fromSeg > 0) { const x = m.times.find(x => x[1] >= fromSeg); if (x) st = x[0]; }
    if (m.volta) st = m.volta; // continue 15 s before where you stopped (a short recap)
    if (this.abJump) { st = clamp(st + this.abJump, 0, Math.max(0, (m.dur || 1e9) - 1)); this.abJump = 0; } // the jumps asked for while it was downloading
    VLog.add('narração pronta tocando em ' + Math.round(st) + ' s');
    this.posAt = 0;
    try {
      if (st) { await new Promise(r => { if (a.readyState >= 1) r(); else a.addEventListener('loadedmetadata', r, { once: true }); }); a.currentTime = st; }
      await a.play();
      this.unlocked = true;
    } catch (e) { this.lastErr = 'play ' + (e && e.name); if (tok === this.token) { TTS.pause(); if (e && e.name === 'NotAllowedError') toast(t('tapToPlay'), 5000); } return; }
    a.ontimeupdate = () => this.abTick();
    this.meta();
    AudioBook.prefetch(rec, voice.slice(2), ch + 1);
  },
  abTick() {
    const A = this.ab; if (!A || this.abPhase !== 'main') return;
    const ct = this.audio.currentTime;
    // remember the exact spot every few seconds (works even when the text can't follow the voice)
    if (Date.now() - (this.posAt || 0) > 2000 && ct > 1) { this.posAt = Date.now(); AudioBook.savePos(Book.rec, this.voice, A.ch, ct, Book.curOff || 0); }
    if (!A.sync || !A.times.length) return; let lo = 0, hi = A.times.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (A.times[mid][0] <= ct) lo = mid; else hi = mid - 1; }
    const si = A.times[lo][1];
    if (si !== TTS.i) { TTS.i = si; if (document.visibilityState === 'visible') TTS.follow(); }
  },
  next() {
    if (this.abWaiting()) return;
    if (this.ab && this.abPhase === 'inicio') return this.abMain(0, this.token);
    if (this.ab && this.abPhase === 'main') AudioBook.clearPos(Book.rec, this.voice, this.ab.ch);
    if (this.ab && this.abPhase === 'main' && this.ab.fim && S.abMusic !== false) { this.abPhase = 'fim'; const a = this.audio; a.ontimeupdate = null; this.silent = false; a.src = this.ab.fim; a.playbackRate = 1; a.play().catch(() => { }); return; }
    if (this.ab) { this.ab = null; this.abPhase = 'main'; this.audio.ontimeupdate = null; if (TTS.sleepAt && Date.now() > TTS.sleepAt) { TTS.sleepAt = 0; TTS.pause(); toast(t('ttsSlept')); return; } return TTS.nextChapter(); }
    if (this.long && this.audio.src === this.long.url) { this.long = null; this.audio.ontimeupdate = null; this.k = this.chunks.length; return TTS.nextChapter(); }
    if (TTS.sleepAt && Date.now() > TTS.sleepAt) { TTS.sleepAt = 0; TTS.pause(); toast(t('ttsSlept')); return; }
    this.k++; this.start(++this.token);
  },
  // ±30 s inside the audio already playing: instant, and pressing again adds up exactly. Only past the start or end of a passage
  // does it move to the one before or after (landing at the right second), with this one paused meanwhile so it never keeps
  // talking and jumps minutes later. (It used to skip a whole passage, up to 3½ minutes, and wait for it to load.)
  seekSec(sec) {
    if (this.abWaiting()) { this.abJump = (this.abJump || 0) + sec; VLog.add('pulo de ' + sec + ' s guardado: a narração pronta está baixando'); return; }
    const a = this.audio; if (!a || this.ab || !this.chunks.length) return this.seek(sec > 0 ? 1 : -1);
    if (this.loadingNow || this.handoff || (this.seeking && Date.now() - this.seeking < 15000)) return; // (still moving to another passage: one press at a time)
    const end = Math.max(0, (a.duration || 0) - (this.tailSec || 0)), t = (a.currentTime || 0) + sec;
    if (t >= 0 && t < end - 0.5) { try { a.currentTime = t; } catch (e) { } this.liveTick(this.chunks[this.k]); this.saveLive(this.chunks[this.k]); return; }
    if (t < 0 && this.k === 0) { try { a.currentTime = 0; } catch (e) { } return; }
    if (t >= end - 0.5 && this.k >= this.chunks.length - 1) { try { a.currentTime = Math.max(0, end - 0.5); } catch (e) { } return; }
    try { a.pause(); } catch (e) { } this.seeking = Date.now();
    if (t < 0) { this.k--; this.resumeFromEnd = -t; this.resumeAt = 0.01; }
    else { this.k++; this.resumeAt = Math.max(0.01, t - end); }
    VLog.add('pulo de ' + sec + ' s: trecho ' + this.k);
    if (TTS.playing) this.start(++this.token); else { const c = this.chunks[this.k]; if (c) { TTS.i = c.first; TTS.follow(c); } }
  },
  seek(d) {
    if (this.abWaiting()) { this.abJump = (this.abJump || 0) + d * 15; return; }
    if (this.ab && this.abPhase !== 'main') { if (d > 0) this.next(); return; } // skip the music
    if (this.ab) { const a = this.audio; a.currentTime = clamp(a.currentTime + d * 15, 0, Math.max(0, (a.duration || this.ab.dur || 0) - 0.5)); return; }
    this.k = clamp(this.k + d, 0, Math.max(0, this.chunks.length - 1)); if (this.long && this.k < this.long.from) { this.long = null; this.audio.ontimeupdate = null; } if (TTS.playing) this.start(++this.token); else { const c = this.chunks[this.k]; if (c) { TTS.i = c.first; TTS.follow(c); } } },
  // live voice: which sentence is being read (by how far into the passage we are) and where to come back to
  livePosKey() { const r = Book.rec; return r ? 'livepos:' + AudioBook.key(r) + '|' + Book.ch : ''; },
  livePos() { try { return JSON.parse(localStorage.getItem(this.livePosKey()) || 'null'); } catch (e) { return null; } },
  saveLive(c) {
    if (this.abWaiting()) return;
    const a = this.audio; if (!a || !c || this.ab || this.long || !this.voice || !(a.currentTime > 0)) return;
    const seg = TTS.segs[TTS.i] || TTS.segs[c.first];
    try { localStorage.setItem(this.livePosKey(), JSON.stringify({ k: this.key(c, this.voice), t: this.handoff ? 0.01 : Math.round(a.currentTime * 10) / 10, s: seg ? seg.s : null, at: Date.now() })); } catch (e) { }
    // the book's reading place follows the voice too, even with the screen locked (opening the book later lands on this sentence)
    if (seg && Book.rec && Book.rootText) {
      try {
        const off = seg.s; Book.curOff = off;
        Book.rec.pos = { ch: Book.ch, off, frac: Book.pages ? Book.pageOfOffset(off) / Book.pages : 0, anchor: Book.rootText.slice(off, off + 64), tr: Trans.mode(Book.rec) };
        // listening counts as reading: the percentage moves and the book shows up in "Lendo agora"
        const sz = Book.data && Book.data.spine && Book.data.spine[Book.ch] ? Book.data.spine[Book.ch].size : 0;
        if (sz && Book.total && Book.cum) { const pc = clamp((Book.cum[Book.ch] + (Book.rootText.length ? off / Book.rootText.length : 0) * sz) / Book.total, 0, 1); if (pc > 0) Book.rec.pct = Math.max(0.001, pc); }
        Book.rec.posAt = Date.now(); Resume.save(Book.rec);
        if (Date.now() - (this.recAt || 0) > 20000) { this.recAt = Date.now(); saveRec(Book.rec).catch(() => { }); }
      } catch (e) { }
    }
  },
  liveTick(c) {
    const a = this.audio; if (this.ab || this.long || this.chunks[this.k] !== c) return;
    if (Date.now() - (this.posAt || 0) > 2000) { this.posAt = Date.now(); this.saveLive(c); }
    const dur = a.duration - (this.tailSec || 0); if (!(dur > 0)) return;
    let tot = 0; for (let i = c.first; i <= c.last; i++) tot += (TTS.segs[i] || { t: '' }).t.length + 1;
    let want = a.currentTime / dur * tot, si = c.first;
    for (let i = c.first; i <= c.last; i++) { want -= (TTS.segs[i] || { t: '' }).t.length + 1; if (want < 0) { si = i; break; } si = i; }
    if (si !== TTS.i) { TTS.i = si; if (document.visibilityState === 'visible') TTS.follow(); }
  },
  pause() { this.token++; if (this.audio) this.audio.pause(); if (!this.ab) this.saveLive(this.chunks[this.k]); if (this.ab && this.abPhase === 'main' && this.audio.currentTime > 1) AudioBook.savePos(Book.rec, this.voice, this.ab.ch, this.audio.currentTime, Book.curOff || 0); },
  resume() { if (this.handoff || this.abWaiting()) return false; if (this.long && this.audio.src !== this.long.url) return false; if (this.audio && this.audio.src && this.audio.currentTime > 0 && !this.audio.ended) { this.audio.play().catch(() => { }); this.meta(); return true; } return false; },
  stop() { this.token++; this.handoff = 0; this.tailSec = 0; this.ab = null; this.abPhase = 'main'; if (this.audio) { this.audio.pause(); this.audio.ontimeupdate = null; this.audio.removeAttribute('src'); } this.ahead.clear(); if (this.long) { URL.revokeObjectURL(this.long.url); this.long = null; } },
  rate(r) { if (this.audio) this.audio.playbackRate = r; },
  meta() {
    if (!('mediaSession' in navigator) || !window.MediaMetadata) return;
    try {
      const rec = Book.rec || {}; const art = [];
      if (recCover(rec) instanceof Blob) { if (!this.coverUrl || this.coverFor !== rec.id || this.coverBlob !== recCover(rec)) { if (this.coverUrl) URL.revokeObjectURL(this.coverUrl); this.coverUrl = URL.createObjectURL(recCover(rec)); this.coverFor = rec.id; this.coverBlob = recCover(rec); } art.push({ src: this.coverUrl, sizes: '512x512', type: recCover(rec).type || 'image/jpeg' }); }
      navigator.mediaSession.metadata = new MediaMetadata({ title: niceLabel(Book.tocLabel ? Book.tocLabel(Book.ch) : '') || bTitle(rec), artist: rec.author || '', album: bTitle(rec) || '', artwork: art });
    } catch (e) { }
  },
};

// join WAV passages into one file (same voice → same format); returns start time of each passage
async function wavConcat(blobs) {
  const parts = []; let rate = 0, ch = 1, bits = 16, total = 0; const starts = [];
  for (const b of blobs) {
    const buf = await b.arrayBuffer(), v = new DataView(buf);
    if (buf.byteLength < 44 || String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3)) !== 'RIFF') return null;
    let o = 12, fmt = null, data = null;
    while (o + 8 <= buf.byteLength) {
      const id = String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3)), sz = v.getUint32(o + 4, true);
      if (id === 'fmt ') fmt = { ch: v.getUint16(o + 10, true), rate: v.getUint32(o + 12, true), bits: v.getUint16(o + 22, true) };
      if (id === 'data') { data = new Uint8Array(buf, o + 8, Math.min(sz, buf.byteLength - o - 8)); break; }
      o += 8 + sz + (sz & 1);
    }
    if (!fmt || !data) return null;
    if (!rate) { rate = fmt.rate; ch = fmt.ch; bits = fmt.bits; } else if (fmt.rate !== rate || fmt.ch !== ch || fmt.bits !== bits) return null;
    starts.push(total / (rate * ch * bits / 8)); parts.push(data); total += data.length;
  }
  const h = new DataView(new ArrayBuffer(44)), w = (o, s) => { for (let i = 0; i < 4; i++) h.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); h.setUint32(4, 36 + total, true); w(8, 'WAVE'); w(12, 'fmt '); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, ch, true);
  h.setUint32(24, rate, true); h.setUint32(28, rate * ch * bits / 8, true); h.setUint16(32, ch * bits / 8, true); h.setUint16(34, bits, true); w(36, 'data'); h.setUint32(40, total, true);
  return { blob: new Blob([h.buffer, ...parts], { type: 'audio/wav' }), starts };
}
