/* ================= AI voice (Gemini TTS) read live by the app, with the listener's own key =================
   The app reads the book aloud as you listen, a few minutes ahead; what was already heard stays on the phone.
   Every request is counted: tokens → dollars, per month, with a budget that stops the voice when it is reached. */
const GEMINI_VOICES = [
  ['Sulafat', 'f', 'gemVWarm'], ['Leda', 'f', 'gemVYoung'], ['Despina', 'f', 'gemVSmooth'], ['Aoede', 'f', 'gemVLight'], ['Kore', 'f', 'gemVFirm'],
  ['Charon', 'm', 'gemVDeep'], ['Algieba', 'm', 'gemVSmooth'], ['Umbriel', 'm', 'gemVEasy'], ['Achird', 'm', 'gemVFriendly'], ['Orus', 'm', 'gemVFirm'], ['Enceladus', 'm', 'gemVBreathy'],
];
// names that open a chapter and tell whose eyes we see it through (romances with two narrators)
const FEMALE_NAMES = new Set(('hannah grace sabrina allie summer brenna demi taylor mackenzie mack ivy diana gigi sarah anna ana maria julia laura ' +
  'emma olivia sophia sofia isabella mia amelia charlotte ava lucy lily rose kate katie jess jessica jenna jenny claire chloe zoe ellie ' +
  'hermione luna ginny mikasa elizabeth bella alice clara beatriz helena mariana camila larissa karina paula amanda').split(' '));
const GemTTS = {
  MODEL: 'gemini-3.8-flash-tts',
  EAR: 'gemini-flash-lite-latest', // listens to the end of each passage
  VER: 'n2', // narrador único, sem mexer na altura da voz (01/12/2026)
  // Google's price for this model (per 1M tokens): promo until 31 Dec 2026, doubles on 1 Jan 2027. Audio = 25 tokens per second.
  price() { return Date.now() < Date.UTC(2027, 0, 1) ? { in: 0.5, out: 9 } : { in: 1, out: 18 }; },
  perHour() { return 90000 * this.price().out / 1e6; },
  month() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); },
  today() { return new Date().toISOString().slice(0, 10); },
  spend() {
    let s = null; try { s = JSON.parse(localStorage.getItem('gemSpend') || 'null'); } catch (e) { }
    if (!s || s.m !== this.month()) s = { m: this.month(), usd: 0, sec: 0, req: 0, warned: false, hist: (s && s.hist) || [] };
    if (s.d !== this.today()) { s.d = this.today(); s.dreq = 0; }
    return s;
  },
  save(s) { try { localStorage.setItem('gemSpend', JSON.stringify(s)); } catch (e) { } },
  budget() { return +S.gemBudget || 10; },
  // a closed month goes into the history (last 12)
  roll() {
    let s = null; try { s = JSON.parse(localStorage.getItem('gemSpend') || 'null'); } catch (e) { }
    if (s && s.m !== this.month() && s.usd > 0) { const h = (s.hist || []).concat([{ m: s.m, usd: s.usd, sec: s.sec }]).slice(-12); this.save({ m: this.month(), usd: 0, sec: 0, req: 0, hist: h }); }
  },
  summary() {
    const s = this.spend(), b = this.budget();
    return { usd: s.usd, sec: s.sec, req: s.req, dreq: s.dreq || 0, budget: b, pct: Math.min(1, s.usd / b), hist: s.hist || [] };
  },
  money(x) { return '$' + (x < 1 ? x.toFixed(2) : x.toFixed(2)).replace('.', ','); },
  // whose chapter is it? The first line of the chapter when it is just a name (HANNAH, Garrett…)
  pov(fl0) {
    const fl = fl0 || Book.flow, txt = fl ? [...fl.querySelectorAll('h1,h2,h3,h4,h5,p')].slice(0, 5).map(x => (x.textContent || '').trim()).filter(Boolean) : [];
    const r = Book.rec || {}, skip = [r.title, r.series, r.seriesT && r.seriesT.pt, r.seriesT && r.seriesT.en, r.titles && r.titles.pt, r.titles && r.titles.en].filter(Boolean).map(x => String(x).toLowerCase());
    for (const l of txt.slice(0, 4)) {
      if (skip.includes(l.toLowerCase())) continue; // the book's own name (DUNA) is not a narrator
      const m = l.match(/^([A-ZÀ-Ý][A-Za-zÀ-ÿ'’-]{1,15})$/);
      if (m && !/^(cap[ií]tulo|chapter|parte|part|ep[ií]logo|epilogue|pr[oó]logo|prologue)$/i.test(m[1])) return m[1][0] + m[1].slice(1).toLowerCase();
    }
    return null;
  },
  gender(name) {
    if (!name) return null;
    const o = (S.gemPov || {})[name.toLowerCase()]; if (o) return o;
    const n = name.toLowerCase();
    return FEMALE_NAMES.has(n) || /a$/.test(n) ? 'f' : 'm';
  },
  // which voice reads this chapter
  // each book or series can have its own narration (e.g. a romance told only by a female voice)
  bookKey() { const r = Book.rec || {}; return r.series || r.work || r.id || ''; },
  bookPick() { return (S.gemBook || {})[this.bookKey()] || 'default'; },
  // the voice that fits the book, chosen automatically (the reader can still pick another one for that book)
  autoVoice(rec) {
    const r = rec || Book.rec || {}, k = [r.series, r.seriesT && r.seriesT.pt, r.seriesT && r.seriesT.en, r.title, r.titles && r.titles.pt, r.titles && r.titles.en, r.author].filter(Boolean).join(' ').toLowerCase();
    const rules = [
      [/harry potter|duna|dune|tolkien|senhor dos an[eé]is|lord of the rings|gelo e fogo|ice and fire|game of thrones|guerra dos tronos|dr[aá]cula|frankenstein|odisseia|odyssey|il[ií]ada|iliad|cavaleiro dos sete reinos/, 'Charon'], // épico, sombrio: grave e solene
      [/alice|grimm|contos de fadas|fairy|pequeno pr[ií]ncipe|little prince|peter pan|o[sz] de oz|wizard of oz/, 'Sulafat'], // contos e infância: feminina e calorosa
      [/dom casmurro|br[aá]s cubas|machado de assis|cortiço|iracema|quixote|quijote|m[aá]quina do tempo|time machine|wells/, 'Algieba'], // clássicos com narrador irônico: masculina e suave
      [/walking dead|the boys|invincible|invenc[ií]vel|stephen king|thriller|terror/, 'Orus'], // ação e suspense: firme
    ];
    for (const [re, v] of rules) if (re.test(k)) return v;
    return S.gemVoice || 'Charon';
  },
  twoPov(rec) { const r = rec || Book.rec || {}; return /off-?campus|briar/i.test((r.series || '') + ' ' + ((r.seriesT && r.seriesT.en) || '')); },
  voiceNow(fl) {
    const bp = this.bookPick();
    if (bp === 'dualF' || bp === 'dual') { const g = this.gender(this.pov(fl)); return g === 'f' ? (S.gemF || 'Sulafat') : (S.gemM || 'Charon'); }
    if (bp === 'f') return S.gemF || 'Sulafat';
    if (bp === 'm') return S.gemM || 'Charon';
    // automatic: two narrators (a woman's chapters, a man's chapters) only in books told that way (Off-Campus); every other book, its one voice
    if (!this.twoPov()) return this.autoVoice();
    const g = this.gender(this.pov(fl));
    return g === 'f' ? (S.gemF || 'Sulafat') : (S.gemM || 'Charon');
  },
  style(lang) {
    return lang === 'en'
      ? 'This passage continues directly from the previous one, in the middle of an audiobook: keep exactly the same narrator voice, pitch, volume, energy and timbre from start to finish, including titles, quotations and epigraphs (read them in the same register, without changing the voice). Professional audiobook narration, natural, warm and immersive voice. Calm, natural pace with nuance: tension in tense moments, lightness and humor in funny moments, emotion in sad moments, intimacy in romantic moments. A single narrator from start to finish: dialogue comes alive only through intonation and pace, never by switching to another voice, not even for women, old people or children.'
      : 'Este trecho é a continuação direta do anterior, no meio de um audiolivro: mantenha exatamente a mesma voz, altura, volume, energia e timbre do narrador, do começo ao fim, inclusive em títulos, citações e epígrafes (leia-os no mesmo registro, sem mudar a voz). Narração brasileira de audiolivro profissional, voz natural, calorosa e envolvente. Ritmo calmo e natural, com nuances: tensão nos momentos de tensão, leveza e humor nos momentos engraçados, emoção nos momentos tristes, intimidade nos momentos românticos. Um único narrador do começo ao fim: as falas ganham vida só pela entonação e pelo ritmo, nunca trocando de voz, nem para personagens mulheres, idosos ou crianças.';
  },
  async synth(text, voice, lang, urgent) {
    if (!S.gemKey) throw new Error(t('gemNoKey'));
    const s = this.spend(), b = this.budget();
    if (s.usd >= b) throw new Error(t('gemBudgetHit', { b: this.money(b) }));
    // lower temperature and a fixed seed per voice: the same narrator every passage, without drifting into another voice
    const body = JSON.stringify({
      contents: [{ role: 'user', parts: [{ text, speechMetadata: { style: this.style(lang) } }] }],
      generationConfig: Object.assign({ responseModalities: ['AUDIO'] }, this.plain ? {} : { temperature: 0.5, seed: 1009 + voice.length }, { speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } }),
    });
    // every passage is checked before it plays: long silences are shortened (the voice sometimes "freezes" while the clock runs),
    // and a passage much shorter or longer than its text (the voice skipped sentences or rambled) is asked for again, once
    let f = null, rate = 24000, j = null, usd = 0, best = null; const lim = 2;
    // the same narrator through the whole book: each request to Google comes back a little higher or lower (up to ~2 semitones),
    // which sounds like another voice. Long passages are measured; one more than 1 semitone away from the book's own pitch is asked
    // for once more, and the closer of the two is kept (nothing is reshaped: the voice itself stays untouched).
    // (not while you are waiting for the voice to start: then the first one is used)
    const ref = this.refPitch(voice);
    for (let tries = 0; tries < lim; tries++) {
      const r1 = await this.ask(body, text);
      j = r1.j; usd += r1.usd;
      const g = this.squeeze(r1.f, r1.rate), dur = g.length / r1.rate, ratio = text.length < 80 ? 1 : dur / (text.length / 14);
      const noisy = this.noise(g, r1.rate).length > 0, odd = ratio < 0.6 || ratio > 1.65 || noisy;
      let m = 0; if (dur >= 20) { try { m = this.f0(g, r1.rate); } catch (e) { } }
      const semis = ref && m ? 12 * Math.log2(m / ref) : 0, far = Math.abs(semis) > 1;
      const score = Math.abs(Math.log(ratio)) + (noisy ? 5 : 0) + Math.max(0, Math.abs(semis) - 1) * 0.5;
      if (!best || score < best.score) best = { f: g, rate: r1.rate, score, m, dur };
      if (!odd && (!far || urgent)) break;
      if (tries + 1 >= lim) break;
      if (odd) { VLog.add('trecho estranho: duração ' + ratio.toFixed(2) + ' do esperado, pedindo de novo'); }
      else VLog.add('tom ' + Math.round(m) + ' Hz, longe do livro (' + Math.round(ref) + ' Hz): pedindo de novo');
    }
    f = best.f; rate = best.rate;
    // the voice sometimes goes on talking after the text is over (once, 13 s of made-up chat in English): what isn't in the book is cut off
    const tl = await this.trimTail(f, rate, text, urgent);
    if (tl.f) f = tl.f;
    else if (tl.bad) { // could not find where to cut: asked for again, once
      VLog.add('sobra no fim sem ponto de corte: pedindo de novo');
      try {
        const r2 = await this.ask(body, text); usd += r2.usd;
        const g2 = this.squeeze(r2.f, r2.rate), t2 = await this.trimTail(g2, r2.rate, text, urgent);
        if (!t2.bad) { f = t2.f || g2; rate = r2.rate; best.m = 0; }
      } catch (e) { VLog.add('sobra no fim: ' + (e && e.message)); }
    }
    const bad = this.noise(f, rate);
    if (bad.length) this.mute(f, rate, bad);
    if (best.m) { if (Math.abs(12 * Math.log2(best.m / (this.refPitch(voice) || best.m))) <= 1.5) this.notePitch(voice, best.m, best.dur); VLog.add('tom ' + Math.round(best.m) + ' Hz (livro ' + Math.round(this.refPitch(voice) || best.m) + ' Hz)'); }
    const blob = wavBlob(f, rate), sec = f.length / rate;
    VLog.add('voz gerada ' + sec.toFixed(1) + 's de ' + text.length + ' letras: ' + text.slice(0, 40));
    const s2 = this.spend(); s2.usd += usd; s2.sec += sec; s2.req++; s2.dreq = (s2.dreq || 0) + 1;
    if (!s2.warned && s2.usd >= b * 0.8) { s2.warned = true; setTimeout(() => toast(t('gemBudget80', { u: this.money(s2.usd), b: this.money(b) }), 7000), 50); }
    this.save(s2);
    this.report();
    if (S.gemNotify && Date.now() - (this.lastCheck || 0) > 5 * 60000) { this.lastCheck = Date.now(); setTimeout(() => this.checkFamily(), 2000); }
    return blob;
  },
  // ---------- words that are not in the book ----------
  words(x) { return String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean); },
  // the silence (0.2 s or more) that starts closest to a given second, up to 3 s away
  gapNear(f, rate, sec) {
    const fl = Math.round(rate * 0.02), nf = Math.floor(f.length / fl); let best = -1, bd = 3, st = -1;
    for (let k = Math.max(0, Math.floor((sec - 4) / 0.02)); k <= Math.min(nf, Math.ceil((sec + 5) / 0.02)); k++) {
      let q = false; if (k < nf) { let sq = 0; for (let i = k * fl; i < (k + 1) * fl; i++) sq += f[i] * f[i]; q = Math.sqrt(sq / fl) < 0.012; }
      if (q && st < 0) st = k;
      if (!q && st >= 0) { if (k - st >= 10) { const d = Math.abs(st * 0.02 - sec); if (d < bd) { bd = d; best = st * 0.02; } } st = -1; }
    }
    return best;
  },
  // listens to the last 30 s (a cheap text model, a fraction of a cent) and says what was spoken after the passage's last words
  async hearTail(f, rate, text, ms) {
    const st = Math.max(1, Math.round(rate / 12000)), from = Math.max(0, f.length - Math.round(rate * 30)), n = Math.floor((f.length - from) / st), x = new Float32Array(n);
    for (let i = 0; i < n; i++) { let a = 0; for (let j = 0; j < st; j++) a += f[from + i * st + j]; x[i] = a / st; }
    const u8 = new Uint8Array(await wavBlob(x, Math.round(rate / st)).arrayBuffer()); let b = ''; for (let i = 0; i < u8.length; i += 32768) b += String.fromCharCode.apply(null, u8.subarray(i, i + 32768));
    const end = text.trim().slice(-160);
    const ask = 'This audio is the end of an audiobook passage. The passage must finish with exactly these words: «' + end + '». ' +
      'Listen until the very end of the audio. Return JSON: "fim" = the second (number, from the start of this audio) when the last of those words finishes being spoken; ' +
      '"sobra" = every word spoken AFTER that, transcribed in the language spoken, or "" when nothing else is spoken; "completo" = true when those final words were really spoken.';
    const ac = new AbortController(), tm = setTimeout(() => ac.abort(), ms);
    try {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + this.EAR + ':generateContent', { method: 'POST', signal: ac.signal, headers: { 'Content-Type': 'application/json', 'x-goog-api-key': S.gemKey },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'audio/wav', data: btoa(b) } }, { text: ask }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json' } }) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json(); this.addText(j.usageMetadata);
      const o = JSON.parse(((((j.candidates || [])[0] || {}).content || {}).parts || []).filter(p => !p.thought).map(p => p.text || '').join(''));
      return { fim: from / rate + (+o.fim || 0), sobra: String(o.sobra || ''), completo: o.completo !== false };
    } finally { clearTimeout(tm); }
  },
  // → {} fine · { f } cut · { bad: true } there is extra speech and no safe place to cut. Never stops the reading when the check itself fails.
  async trimTail(f, rate, text, urgent) {
    const extra = h => { const w = this.words(h.sobra), known = new Set(this.words(text.slice(-400))); return w.length >= 3 && w.filter(x => !known.has(x)).length / w.length > 0.5; };
    try {
      const h = await this.hearTail(f, rate, text, urgent ? 5000 : 15000);
      if (!extra(h)) return {};
      const at = h.completo ? this.gapNear(f, rate, h.fim) : -1;
      if (at > 0) {
        const g = f.slice(0, Math.min(f.length, Math.round((at + 0.4) * rate))), fade = Math.round(rate * 0.05);
        for (let i = 0; i < fade; i++) g[g.length - 1 - i] *= i / fade;
        const h2 = await this.hearTail(g, rate, text, urgent ? 5000 : 15000); // heard again: the cut must keep the last words and nothing else
        if (h2.completo && !extra(h2)) { VLog.add('sobra cortada no fim (' + ((f.length - g.length) / rate).toFixed(1) + ' s): ' + h.sobra.slice(0, 60)); return { f: g }; }
      }
      return { bad: true };
    } catch (e) { VLog.add('conferência do fim não feita: ' + (e && e.message)); return {}; }
  },
  async ask(body, text) {
    let j = null;
    // too many requests in a minute (429) is normal for this voice: wait and try again (up to ~1.5 min) instead of stopping the book.
    // Only Google's daily limit stops it.
    const waits = [5, 10, 15, 25, 35];
    for (let k = 0; k <= waits.length; k++) {
      let r;
      try { r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + this.MODEL + ':generateContent', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': S.gemKey }, body }); }
      catch (e) { if (k < waits.length) { await sleep(waits[k] * 1000); continue; } throw new Error(t('gemNet')); }
      if (r.ok) { j = await r.json(); break; }
      VLog.add('Google respondeu ' + r.status + ' (tentativa ' + (k + 1) + ')');
      if (r.status === 429) {
        const msg = await r.text().catch(() => '');
        if (/PerDay|per day|daily/i.test(msg) || k >= waits.length) throw new Error(t('gemDayLimit'));
        await sleep(waits[k] * 1000); continue;
      }
      if (r.status >= 500 && k < waits.length) { await sleep(waits[k] * 1000); continue; }
      if (r.status === 400 && !this.plain) { this.plain = true; const o = JSON.parse(body); delete o.generationConfig.temperature; delete o.generationConfig.seed; body = JSON.stringify(o); k--; continue; }
      if (r.status === 400 || r.status === 401 || r.status === 403) throw new Error(t('gemBadKey'));
      if (r.status === 402) throw new Error(t('gemNoCredit'));
      throw new Error('Gemini: ' + r.status);
    }
    const part = ((((j.candidates || [])[0] || {}).content || {}).parts || []).find(p => p.inlineData);
    if (!part) throw new Error(t('gemEmpty'));
    const raw = Uint8Array.from(atob(part.inlineData.data), c => c.charCodeAt(0));
    // every passage comes back at the same loudness, so a new passage never sounds like a different voice
    // Google's WAV carries a signature block (C2PA) AFTER the sound: only the 'data' part is audio.
    // Reading to the end of the file turned that block into a loud burst of static at the end of every passage.
    const isWav = raw[0] === 0x52 && raw[1] === 0x49 && raw[2] === 0x46 && raw[3] === 0x46;
    let rate = +((part.inlineData.mimeType || '').match(/rate=(\d+)/) || [0, 24000])[1], off = 0, len = raw.length;
    if (isWav) {
      const dv = new DataView(raw.buffer); let o = 12; len = 0;
      while (o + 8 <= raw.length) {
        const id = String.fromCharCode(raw[o], raw[o + 1], raw[o + 2], raw[o + 3]), sz = dv.getUint32(o + 4, true);
        if (id === 'fmt ') rate = dv.getUint32(o + 12, true) || 24000;
        if (id === 'data') { off = o + 8; len = Math.min(sz, raw.length - off); break; }
        o += 8 + sz + (sz & 1);
      }
      if (!off) { off = 44; len = raw.length - 44; }
    }
    const i16 = new Int16Array(raw.buffer.slice(off, off + (len >> 1) * 2));
    const f = new Float32Array(i16.length); let sq = 0, n = 0;
    for (let i = 0; i < i16.length; i++) { const v = i16[i] / 32768; f[i] = v; if (Math.abs(v) > 0.01) { sq += v * v; n++; } }
    const rms = n ? Math.sqrt(sq / n) : 0, gain = rms > 0 ? Math.min(3, 0.12 / rms) : 1;
    if (Math.abs(gain - 1) > 0.05) for (let i = 0; i < f.length; i++) f[i] = Math.max(-0.98, Math.min(0.98, f[i] * gain));
    // count what Google will charge
    const sec = f.length / rate, u = j.usageMetadata || {}, p = this.price();
    const tin = u.promptTokenCount || Math.ceil(text.length / 4) + 80, tout = u.candidatesTokenCount || Math.ceil(sec * 25);
    return { j, f, rate, usd: (tin * p.in + tout * p.out) / 1e6 };
  },
  // static bursts: loud stretches (20 ms frames) that cross zero like white noise, lasting 0.2 s or more. Speech never does that.
  noise(f, rate) {
    const fl = Math.round(rate * 0.02), nf = Math.floor(f.length / fl), out = [];
    let start = -1;
    for (let k = 0; k <= nf; k++) {
      let hit = false;
      if (k < nf) {
        let z = 0, sq = 0; const s = k * fl;
        for (let i = s + 1; i < s + fl; i++) { if ((f[i] >= 0) !== (f[i - 1] >= 0)) z++; sq += f[i] * f[i]; }
        hit = z / fl > 0.4 && Math.sqrt(sq / fl) > 0.15;
      }
      if (hit && start < 0) start = k;
      if (!hit && start >= 0) { if (k - start >= 15) out.push([start * fl, k * fl]); start = -1; }
    }
    return out;
  },
  // silences longer than 1.6 s become 0.8 s
  squeeze(f, rate) {
    const fl = Math.round(rate * 0.02), nf = Math.floor(f.length / fl), keep = Math.round(0.8 / 0.02), quiet = new Uint8Array(nf);
    for (let k = 0; k < nf; k++) { let sq = 0; for (let i = k * fl; i < (k + 1) * fl; i++) sq += f[i] * f[i]; quiet[k] = Math.sqrt(sq / fl) < 0.008 ? 1 : 0; }
    const parts = []; let k = 0, last = 0, cut = false;
    while (k < nf) {
      if (!quiet[k]) { k++; continue; }
      let e = k; while (e < nf && quiet[e]) e++;
      if (e - k > 80 && e < nf) { parts.push(f.subarray(last, (k + keep / 2) * fl)); last = (e - keep / 2) * fl; cut = true; }
      k = e;
    }
    if (!cut) return f;
    parts.push(f.subarray(last));
    const out = new Float32Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  },
  // ---------- same pitch through the whole book ----------
  // each request to Google comes back a little higher or lower (up to ~2 semitones apart), which sounds like a different voice.
  // Every passage is measured (the voice's fundamental pitch) and gently moved to the book's own reference pitch.
  f0(f, rate) {
    const st = 2, sr = rate / st, fl = Math.round(sr * 0.04), hop = Math.round(sr * 0.1), lo = Math.round(sr / 300), hi = Math.round(sr / 60), vals = [];
    const n = Math.floor(f.length / st), x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = f[i * st];
    for (let s0 = 0; s0 + fl + hi < n; s0 += hop) {
      let e = 0; for (let i = s0; i < s0 + fl; i++) e += x[i] * x[i];
      if (Math.sqrt(e / fl) < 0.03) continue;
      let best = 0, bl = 0;
      for (let lag = lo; lag <= hi; lag++) {
        let c = 0, e2 = 0; for (let i = s0; i < s0 + fl; i++) { c += x[i] * x[i + lag]; e2 += x[i + lag] * x[i + lag]; }
        const r = c / Math.sqrt(e * e2 + 1e-9); if (r > best) { best = r; bl = lag; }
      }
      if (best > 0.5 && bl) vals.push(sr / bl);
    }
    if (vals.length < 20) return 0;
    vals.sort((a, b) => a - b); return vals[vals.length >> 1];
  },
  refKey(voice) { return 'f0ref:' + this.bookKey() + '|' + voice; },
  // the book's own pitch for this voice: the middle of its first long passages (kept, so it never drifts)
  // (learned only from long passages of plain narration: a short epigraph or chapter opening is often read in another register;
  // until there are three, the voice's own known pitch)
  refPitch(voice) {
    let l = []; try { l = JSON.parse(localStorage.getItem('f0ref3:' + this.bookKey() + '|' + voice) || '[]'); } catch (e) { }
    return l.length >= 3 ? l.slice().sort((a, b) => a - b)[l.length >> 1] : ({ Charon: 106 })[voice] || 0;
  },
  notePitch(voice, m, dur) {
    if (dur < 60) return;
    const k = 'f0ref3:' + this.bookKey() + '|' + voice; let l = []; try { l = JSON.parse(localStorage.getItem(k) || '[]'); } catch (e) { }
    if (l.length >= 5) return; l.push(m); try { localStorage.setItem(k, JSON.stringify(l)); } catch (e) { }
  },

  // pitch moved by resampling, then the length put back with WSOLA (overlap-add that keeps the rhythm of speech)
  shift(f, r) {
    const n = Math.floor(f.length / r), y = new Float32Array(n);
    for (let i = 0; i < n; i++) { const p = i * r, k = Math.floor(p), w = p - k; y[i] = (f[k] || 0) * (1 - w) + (f[k + 1] || 0) * w; }
    const N = 480, Hs = N / 2, Ha = Hs / r, T = 120, out = new Float32Array(f.length + N), win = new Float32Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
    let prev = 0;
    for (let k = 0; k * Hs + N < out.length; k++) {
      const nom = Math.round(k * Ha); if (nom + N + T >= n) break;
      let pos = nom;
      if (k > 0) {
        const nat = prev + Hs; let best = -Infinity;
        for (let d = -T; d <= T; d += 2) {
          const q = nom + d; if (q < 0) continue; let c = 0;
          for (let i = 0; i < N; i += 4) c += y[q + i] * y[nat + i];
          if (c > best) { best = c; pos = q; }
        }
      }
      const o = k * Hs; for (let i = 0; i < N; i++) out[o + i] += y[pos + i] * win[i];
      prev = pos;
    }
    return out.subarray(0, f.length);
  },
  match(f, rate, voice) {
    const m = this.f0(f, rate); if (!m) return { f, m: 0, ref: 0 };
    let list = []; try { list = JSON.parse(localStorage.getItem(this.refKey(voice)) || '[]'); } catch (e) { }
    if (list.length < 5) { list.push(m); try { localStorage.setItem(this.refKey(voice), JSON.stringify(list)); } catch (e) { } }
    // the narrator's natural pitch, measured on many passages: the book follows it (an epigraph read in another register no longer sets the tone)
    const KNOWN = { Charon: 101 };
    const ref = KNOWN[voice] || list.slice().sort((a, b) => a - b)[list.length >> 1];
    let semis = 12 * Math.log2(ref / m); if (Math.abs(semis) < 0.25) return { f, m, ref };
    semis = Math.max(-2.5, Math.min(2.5, semis));
    return { f: this.shift(f, Math.pow(2, semis / 12)), m, ref };
  },
  mute(f, rate, bad) {
    const fade = Math.round(rate * 0.015);
    for (const [a, b] of bad) for (let i = Math.max(0, a - fade); i < Math.min(f.length, b + fade); i++) {
      const g = i < a ? (a - i) / fade : i >= b ? (i - b) / fade : 0; f[i] *= Math.min(1, g);
    }
  },
  // audio already kept on the phone: the static burst at its end (from the old reading) is cut off, free, without asking Google again.
  // Returns the fixed audio, 'bad' if it has static in the middle (made again), or null when it is fine.
  async fixBlob(blob, voice) {
    try {
      if (blob.type === 'audio/mpeg') return null; // (MP3: already checked when it was made)
      const buf = await blob.arrayBuffer(); if (buf.byteLength < 48 || new TextDecoder().decode(new Uint8Array(buf, 0, 4)) !== 'RIFF') return null;
      const dv = new DataView(buf), rate = dv.getUint32(24, true) || 24000, n = (buf.byteLength - 44) >> 1, f = new Float32Array(n);
      for (let i = 0; i < n; i++) f[i] = dv.getInt16(44 + i * 2, true) / 32768;
      // the tail: from the last 0.6 s, find where loud noise starts (20 ms frames) and cut there
      // (the voice always ends in a moment of silence; the burst jumps in right after it, far louder than speech)
      const fl = Math.round(rate * 0.02); let cut = -1, prev = 1;
      for (let s0 = Math.max(0, n - Math.round(rate * 0.6)); s0 + fl <= n; s0 += fl) {
        let sq = 0; for (let i = s0; i < s0 + fl; i++) sq += f[i] * f[i];
        const r = Math.sqrt(sq / fl);
        if (r > 0.2 && prev < 0.05) { cut = s0; break; }
        prev = r;
      }
      let g = f, fixed = false;
      if (cut >= 0) { g = f.slice(0, cut); fixed = true; }
      if (this.noise(g, rate).length) return 'bad';

      return fixed ? wavBlob(g, rate) : null;
    } catch (e) { return null; }
  },
  // translation and other text AI also go into the same monthly count (estimated from the tokens Google reports)
  addText(u) {
    if (!u) return;
    const tin = u.promptTokenCount || 0, tout = (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0);
    const usd = (tin * 0.75 + tout * 4.5) / 1e6; if (!usd) return;
    const s2 = this.spend(), b = this.budget(); s2.usd += usd; s2.req++; s2.dreq = (s2.dreq || 0) + 1;
    if (!s2.warned && s2.usd >= b * 0.8) { s2.warned = true; setTimeout(() => toast(t('gemBudget80', { u: this.money(s2.usd), b: this.money(b) }), 7000), 50); }
    this.save(s2); this.report();
  },
  over() { return this.spend().usd >= this.budget(); },
  // ---------- family spending: each device writes its month to gastos/<device>.json; only the payer's device adds it up and alerts ----------
  devId() { if (!S.devId) setS('devId', Math.random().toString(36).slice(2, 10)); return S.devId; },
  devName() { return /iPad|Tablet/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent)) ? t('gemTablet') : t('gemPhone'); },
  report(now) {
    if (!Family.on) return;
    clearTimeout(this.repT);
    this.repT = setTimeout(async () => {
      const s = this.spend(); if (!s.usd && !now) return;
      try { await Family.putJSON('gastos/' + this.devId() + '.json', { m: s.m, usd: +s.usd.toFixed(4), sec: Math.round(s.sec), name: this.devName(), at: Date.now() }, 'Estante: gasto da voz de IA'); } catch (e) { console.warn('gasto', e); }
    }, now ? 0 : 60000);
  },
  async family() {
    const r = await Family.api(Family.repo() + '/contents/gastos', { ok404: true }); if (!r.ok) return null;
    const files = (await r.json()).filter(f => f.type === 'file' && /\.json$/.test(f.name));
    const out = [];
    for (const f of files) { const j = await Family.getJSON('gastos/' + f.name); if (j && j.m === this.month()) out.push(Object.assign({ me: f.name === this.devId() + '.json' }, j)); }
    return out;
  },
  cap() { return +S.gemCap || 30; },
  async notify(title, body) {
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
        if (reg) { await reg.showNotification(title, { body, icon: 'lib/icon-192.png', badge: 'lib/icon-192.png', tag: 'gasto-' + Date.now() }); return; }
        new Notification(title, { body, icon: 'lib/icon-192.png' }); return;
      }
    } catch (e) { }
    toast(title + ' · ' + body, 8000);
  },
  // spending alerts: every $5 of the household's month, and at 80% / 100% of the Google monthly limit
  async checkFamily() {
    if (!S.gemNotify || !Family.on) return;
    const list = await this.family().catch(() => null); if (!list) return;
    // this device's own spend is always the freshest
    const me = this.spend(); const mine = list.find(x => x.me); if (mine) mine.usd = Math.max(mine.usd, me.usd); else if (me.usd) list.push({ me: true, usd: me.usd, name: this.devName() });
    const tot = list.reduce((a, x) => a + (x.usd || 0), 0); this.famTot = { tot, list };
    const key = 'gemAlert_' + this.month(); let st = {}; try { st = JSON.parse(localStorage.getItem(key) || '{}'); } catch (e) { }
    const parts = list.map(x => x.name + ' ' + this.money(x.usd || 0)).join(' · ');
    const step = Math.floor(tot / 5) * 5;
    if (tot >= this.cap() && !st.full) { st.full = true; st.p80 = true; await this.notify(t('gemNFullT'), t('gemNFullB', { u: this.money(tot), c: this.money(this.cap()), p: parts })); }
    else if (tot >= this.cap() * 0.8 && !st.p80) { st.p80 = true; await this.notify(t('gemN80T'), t('gemN80B', { u: this.money(tot), c: this.money(this.cap()), p: parts })); }
    else if (step >= 5 && step > (st.step || 0)) { await this.notify(t('gemNStepT', { u: this.money(step) }), t('gemNStepB', { u: this.money(tot), c: this.money(this.cap()), p: parts })); }
    st.step = Math.max(st.step || 0, step);
    try { localStorage.setItem(key, JSON.stringify(st)); } catch (e) { }
  },
  // the AI voice audio stays on the phone so listening again costs nothing (and the phone is asked to keep it for good);
  // only past ~3 GB (about 17 hours of audio, or half of the space the phone gives the app) the oldest goes
  async remember(key, size) {
    if (!this.persistAsked) { this.persistAsked = true; try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) { } }
    // (about 6 hours of voice; everything heard is also in the family library, so older passages come back from there when needed)
    if (!this.capAt) { this.capAt = 6e8; try { const q = navigator.storage && navigator.storage.estimate ? (await navigator.storage.estimate()).quota : 0; if (q) this.capAt = Math.min(6e8, q * 0.2); } catch (e) { } }
    let idx = []; try { idx = JSON.parse(localStorage.getItem('gemCache') || '[]'); } catch (e) { }
    idx = idx.filter(x => x[0] !== key); idx.push([key, size]);
    let tot = idx.reduce((a, x) => a + x[1], 0);
    while (tot > this.capAt && idx.length > 1) { const [k, sz] = idx.shift(); tot -= sz; try { await DB.del('kv', k); } catch (e) { } }
    try { localStorage.setItem('gemCache', JSON.stringify(idx)); } catch (e) { }
  },
  cacheMB() { try { return JSON.parse(localStorage.getItem('gemCache') || '[]').reduce((a, x) => a + x[1], 0) / 1e6; } catch (e) { return 0; } },
  // settings block (inside the voice sheet)
  box(onChange) {
    const sm = this.summary();
    const vopts = g => GEMINI_VOICES.filter(v => !g || v[1] === g).map(([n, gg, d]) => el('option', { value: n, text: n + ' · ' + t(gg === 'f' ? 'ttsFemale' : 'ttsMale') + ' · ' + t(d) }));
    const sel = (key, g, def) => { const s = el('select', { class: 'inp', onchange: e => { setS(key, e.target.value); NeuralPlayer.vcache = {}; onChange && onChange(); } }, ...vopts(g)); s.value = S[key] || def; return s; };
    const lbl = txt => el('div', { class: 'muted', style: { fontSize: '12.5px', margin: '10px 2px 4px' }, text: txt });
    const pov = this.pov();
    const single = el('div', { class: S.gemDual ? 'hide' : '' }, lbl(t('gemVoiceOne')), sel('gemVoice', null, 'Charon'));
    const dual = el('div', { class: S.gemDual ? '' : 'hide' }, lbl(t('gemVoiceF')), sel('gemF', 'f', 'Sulafat'), lbl(t('gemVoiceM')), sel('gemM', 'm', 'Charon'),
      pov ? el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', margin: '10px 2px 0' } },
        el('span', { class: 'muted', style: { fontSize: '12.5px', flex: 1 }, text: t('gemPovNow', { n: pov, g: t(this.gender(pov) === 'f' ? 'ttsFemale' : 'ttsMale').toLowerCase() }) }),
        el('button', { class: 'btn', style: { padding: '6px 12px' }, text: t('gemPovSwap'), onclick: () => { const m = Object.assign({}, S.gemPov || {}); m[pov.toLowerCase()] = this.gender(pov) === 'f' ? 'm' : 'f'; setS('gemPov', m); NeuralPlayer.vcache = {}; onChange && onChange(true); } })) : '');
    const rec = Book.rec || {}, bname = rec.series || rec.title || '';
    const perBook = bname ? el('div', {}, lbl(t('gemThisBook', { n: bname })),
      wSeg([['default', t('gemBookDefault') + ' (' + (this.twoPov() ? t('gemBookDual').toLowerCase() : this.autoVoice()) + ')'], ['dual', t('gemBookDual')], ['f', t('gemBookOnly', { v: S.gemF || 'Sulafat' })], ['m', t('gemBookOnly', { v: S.gemM || 'Charon' })]], this.bookPick(),
        x => { const m = Object.assign({}, S.gemBook || {}); if (x === 'default') delete m[this.bookKey()]; else m[this.bookKey()] = x; setS('gemBook', m); NeuralPlayer.vcache = {}; onChange && onChange(); }, 'wrap')) : '';
    const bar = el('div', { class: 'gem-bar' }, el('i', { style: { width: Math.round(sm.pct * 100) + '%', background: sm.pct >= 0.8 ? '#e5484d' : '' } }));
    const hrs = sm.sec / 3600;
    return el('div', { class: 'gem-box' },
      el('input', { class: 'inp', type: 'password', autocomplete: 'off', placeholder: t('gemKeyPh'), value: S.gemKey || '', oninput: e => { setS('gemKey', e.target.value.trim()); if (S.gemKey.length > 20) { setS('ttsEngine', 'gemini'); NeuralPlayer.vcache = {}; } } }),
      el('p', { class: 'muted', style: { fontSize: '12px', lineHeight: 1.45, margin: '6px 2px 0' }, text: t('gemKeyHelp') }),
      Family.on && S.gemKeyFam && !S.gemSharedKey ? el('p', { class: 'gem-ok', text: '✓ ' + t('gemFromFam') }) :
      Family.on && S.gemSharedKey && S.gemSharedKey === S.gemKey ? el('p', { class: 'gem-ok', text: '✓ ' + t('gemSharedOk') }) :
      Family.on ? el('button', { class: 'btn block', style: { marginTop: '8px' }, text: t('gemShare'), onclick: async e => {
        const b = e.currentTarget; if (!S.gemKey) { toast(t('gemNoKey')); return; }
        b.disabled = true; b.textContent = t('gemSharing');
        try { await Family.shareKey(S.gemKey); b.replaceWith(el('p', { class: 'gem-ok', text: '✓ ' + t('gemSharedOk') })); toast(t('gemShared'), 5000); } catch (err) { b.disabled = false; b.textContent = t('gemShare'); toast(err.message || String(err), 5000); }
      } }) : '',
      lbl(t('gemMode')),
      wSeg([[1, t('gemDual')], [0, t('gemOne')]], S.gemDual ? 1 : 0, x => { setS('gemDual', !!x); single.classList.toggle('hide', !!x); dual.classList.toggle('hide', !x); NeuralPlayer.vcache = {}; onChange && onChange(); }),
      single, dual, perBook,
      el('div', { class: 'gem-spend' },
        el('div', { class: 'gem-row' }, el('b', { text: t('gemThisMonth') }), el('span', { text: this.money(sm.usd) + ' / ' + this.money(sm.budget) })),
        bar,
        el('div', { class: 'muted', style: { fontSize: '12px', marginTop: '6px', lineHeight: 1.45 }, text: t('gemSpendLine', { h: hrs < 1 ? Math.round(sm.sec / 60) + ' min' : hrs.toFixed(1).replace('.', ',') + ' h', r: sm.dreq, c: Math.round(this.cacheMB()) }) }),
        el('div', { class: 'muted', style: { fontSize: '12px', marginTop: '4px', lineHeight: 1.45 }, text: t('gemPriceLine', { p: this.money(this.perHour()) }) }),
        sm.hist.length ? el('div', { class: 'muted', style: { fontSize: '12px', marginTop: '4px' }, text: t('gemHist') + ' ' + sm.hist.slice(-3).map(h => h.m.slice(5) + '/' + h.m.slice(2, 4) + ': ' + this.money(h.usd)).join(' · ') }) : ''),
      Family.on ? el('div', { class: 'gem-spend' },
        el('div', { class: 'gem-row' }, el('b', { text: t('gemFamMonth') }), el('span', { class: 'gem-fam', text: this.famTot ? this.money(this.famTot.tot) + ' / ' + this.money(this.cap()) : '…' })),
        el('div', { class: 'muted gem-famlist', style: { fontSize: '12px', marginTop: '6px', lineHeight: 1.45 }, text: this.famTot ? this.famTot.list.map(x => x.name + ': ' + this.money(x.usd || 0)).join(' · ') : '' }),
        el('div', { style: { marginTop: '10px' } }, wToggle(t('gemNotifyLbl'), t('gemNotifySub'), !!S.gemNotify, async v => {
          setS('gemNotify', v);
          if (v && 'Notification' in window && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch (e) { } }
          if (v) { this.checkFamily(); toast(t('gemNotifyOn')); }
        }))) : '',
      lbl(t('gemBudgetLbl')),
      wSeg([[5, '$5'], [10, '$10'], [20, '$20'], [40, '$40']], this.budget(), x => { setS('gemBudget', x); const s = this.spend(); s.warned = s.usd >= x * 0.8; this.save(s); onChange && onChange(true); }));
  },
};
