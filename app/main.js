// Cue: Electron shell + local API (127.0.0.1) + job queue calling reel-machine
const { app, BrowserWindow, Tray, Menu, Notification, nativeImage, powerMonitor, powerSaveBlocker, shell } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { icon } = require('./png');

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'data');
const MACHINE = path.resolve(ROOT, '..', 'reel-machine');
const PREVIEWS = '/Users/akash/CueData/previews';   // remocn thumbnails, kept outside iCloud/Desktop
const PORT = 47821;
const MAX_TRIES = 3;
const STEPS = [
  ['script', 2], ['voice', 25], ['whisper', 8], ['timing', 2], ['music', 5], ['render', 40], ['mix', 8], ['loudness', 2], ['final', 8],
];
fs.mkdirSync(path.join(DATA, 'jobs'), { recursive: true });
fs.mkdirSync(path.join(DATA, 'projects'), { recursive: true });

// ---------- token (local file, mode 600) ----------
const TOKEN_FILE = path.join(DATA, 'token');
if (!fs.existsSync(TOKEN_FILE)) fs.writeFileSync(TOKEN_FILE, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
const TOKEN = fs.readFileSync(TOKEN_FILE, 'utf8').trim();

// ---------- state ----------
const STATE_FILE = path.join(DATA, 'state.json');
let state = { projects: [{ id: 'dev_electron', name: 'dev_electron reels', dir: MACHINE }], jobs: [], settings: { autoApprove: false, voiceCheck: true, music: true, login: false, ctaOn: true, ctaKeyword: 'LINK', effects: {} } };
try { state = { ...state, ...JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) }; } catch {}
state.settings = { autoApprove: false, voiceCheck: true, music: true, login: false, ctaOn: true, ctaKeyword: 'LINK', effects: {}, ...state.settings };
let saveT = null;
const save = () => { clearTimeout(saveT); saveT = setTimeout(() => fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 1)), 150); };
const newSteps = () => Object.fromEntries(STEPS.map(([id]) => [id, { status: 'waiting', detail: '', pct: null }]));
const proj = id => state.projects.find(p => p.id === id);
const jobOf = id => state.jobs.find(j => j.id === id);
// jobs that were running when the app quit: run again (no attempt counted)
state.jobs.forEach(j => { if (['running', 'paused'].includes(j.status) && !j.pid) { j.status = 'queued'; j.steps = newSteps(); } });

const PRESETS = [['cream', 'Cream', '#F2F0EB', '#3B5BDB', '#2FB344', '#F26B3A'], ['mint', 'Mint', '#E3F3EA', '#0F9D74', '#3B82F6', '#F59E0B'], ['lavender', 'Lavender', '#ECE7FA', '#7C3AED', '#0EA5E9', '#F26B3A'],
  ['peach', 'Peach', '#FBE9DF', '#F26B3A', '#3B5BDB', '#2FB344'], ['midnight', 'Midnight', '#141828', '#6EA8FF', '#34D399', '#FBBF24'], ['sand', 'Sand', '#EFE6D3', '#B45309', '#15803D', '#1D4ED8'],
  ['rose', 'Rose', '#FCE7EE', '#E11D48', '#2563EB', '#F59E0B'], ['slate', 'Slate', '#E8ECF1', '#2563EB', '#16A34A', '#EA580C']].map(([id, name, bg, a, b, c]) => ({ id, name, bg, a, b, c }));
const VDIR = path.join(DATA, 'voices'); const VPY = path.join(MACHINE, 'voice', '.venv', 'bin', 'python');
const VOICES = [
  { id: 'cloned', name: 'My cloned voice', engine: 'Chatterbox Multilingual', license: 'MIT', gender: 'Your voice', lang: 'Hindi + English', size: 'installed', pipeline: true, desc: 'Cloned from my_voice.wav. The default.' },
  { id: 'default', name: 'Chatterbox built-in', engine: 'Chatterbox Multilingual', license: 'MIT', gender: 'Neutral', lang: 'Hindi + English', size: 'installed', pipeline: true, desc: 'Stock voice, no reference audio.' },
  { id: 'parler_male_hi', name: 'Parler Hindi Male (Rohit)', engine: 'Indic Parler-TTS (AI4Bharat)', license: 'Apache-2.0', gender: 'Male', lang: 'Hindi', size: 'installed (3.75 GB, shared)', pipeline: true, styles: ['normal', 'energetic', 'calm'], sample: 'hi-m', desc: 'Preset speaker Rohit. Ready. Styles: normal, energetic, calm.' },
  { id: 'parler_female_hi', name: 'Parler Hindi Female (Divya)', engine: 'Indic Parler-TTS (AI4Bharat)', license: 'Apache-2.0', gender: 'Female', lang: 'Hindi', size: 'installed (3.75 GB, shared)', pipeline: true, styles: ['normal', 'energetic', 'calm'], sample: 'hi-f', desc: 'Preset speaker Divya. Ready. Styles: normal, energetic, calm.' },
  { id: 'parler_male_en', name: 'Parler English Male (Thoma)', engine: 'Indic Parler-TTS (AI4Bharat)', license: 'Apache-2.0', gender: 'Male', lang: 'English (Indian)', size: 'installed (3.75 GB, shared)', pipeline: true, styles: ['normal', 'energetic', 'calm'], sample: 'en-m', desc: 'Preset speaker Thoma. Ready. Styles: normal, energetic, calm.' },
  { id: 'parler_female_en', name: 'Parler English Female (Mary)', engine: 'Indic Parler-TTS (AI4Bharat)', license: 'Apache-2.0', gender: 'Female', lang: 'English (Indian)', size: 'installed (3.75 GB, shared)', pipeline: true, styles: ['normal', 'energetic', 'calm'], sample: 'en-f', desc: 'Preset speaker Mary. Ready. Styles: normal, energetic, calm.' },
  { id: 'kokoro_hi', name: 'Kokoro Hindi (Alpha)', engine: 'Kokoro-82M (local)', license: 'Apache-2.0', gender: 'Female', lang: 'Hindi', size: '~354 MB', avail: 'download', desc: 'Natural voice. Preview only for now.' },
  { id: 'kokoro_hi_m', name: 'Kokoro Hindi (Omega)', engine: 'Kokoro-82M (local)', license: 'Apache-2.0', gender: 'Male', lang: 'Hindi', size: '~354 MB', avail: 'download', desc: 'Same model files as Kokoro Alpha.' },
  { id: 'piper_hi', name: 'Piper Hindi (Pratham)', engine: 'Piper (local, fast)', license: 'MIT engine', gender: 'Male', lang: 'Hindi', size: '~63 MB + engine', avail: 'download', note: 'Check the voice licence at the source before commercial use.', desc: 'Small and quick. Preview only for now.' },
  { id: 'openvoice_v2', name: 'OpenVoice v2', engine: 'OpenVoice (voice cloning)', license: 'MIT', gender: 'Cloner', lang: 'Multilingual', size: 'size varies', avail: 'soon', note: 'Not wired into Cue yet.', desc: 'Not downloaded.' },
  { id: 'bark', name: 'Bark', engine: 'Bark (Suno)', license: 'MIT', gender: 'Mixed', lang: 'Multilingual', size: '~5 GB', avail: 'soon', note: 'Not wired into Cue yet. Slow on CPU.', desc: 'Not downloaded.' },
];
const vfiles = { kokoro_hi_m: ['kokoro/kokoro-v1.0.onnx', 'kokoro/voices-v1.0.bin'], piper_hi: ['piper/hi_IN-pratham-medium.onnx', 'piper/hi_IN-pratham-medium.onnx.json'], kokoro_hi: ['kokoro/kokoro-v1.0.onnx', 'kokoro/voices-v1.0.bin'] };
const installed = v => (VOICES.find(x => x.id === v)?.avail && !vfiles[v]) ? false : !vfiles[v] || (vfiles[v].every(f => fs.existsSync(path.join(VDIR, f))) && fs.existsSync(path.join(VDIR, 'venv', 'bin', 'python')));
const dl = {}, tests = {};
function download(id) {
  if (dl[id]?.status === 'downloading') return; dl[id] = { status: 'downloading', msg: 'starting' };
  const py = path.join(VDIR, 'venv', 'bin', 'python'), sub = id.split('_')[0]; fs.mkdirSync(path.join(VDIR, sub), { recursive: true });
  const hf = 'https://huggingface.co/rhasspy/piper-voices/resolve/main/hi/hi_IN/pratham/medium/hi_IN-pratham-medium', gh = 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/';
  const out = f => path.join(VDIR, f);
  const cmds = [...(fs.existsSync(py) ? [] : [['engine env', 'python3', ['-m', 'venv', path.join(VDIR, 'venv')]]]),
    ['engine', py, ['-m', 'pip', 'install', '-q', ...(id === 'piper_hi' ? ['piper-tts'] : ['kokoro-onnx', 'soundfile'])]],
    ...(id === 'piper_hi' ? [['model', 'curl', ['-fL', '-o', out(vfiles[id][0]), hf + '.onnx']], ['config', 'curl', ['-fL', '-o', out(vfiles[id][1]), hf + '.onnx.json']]]
      : [['model', 'curl', ['-fL', '-o', out(vfiles[id][0]), gh + 'kokoro-v1.0.onnx']], ['voices', 'curl', ['-fL', '-o', out(vfiles[id][1]), gh + 'voices-v1.0.bin']]])];
  (function next(i) { if (i >= cmds.length) { dl[id] = { status: 'done' }; return; } const [n, c, a] = cmds[i]; dl[id].msg = `${n} (${i + 1}/${cmds.length})`;
    const ch = spawn(c, a, { env: env() }); let err = ''; ch.stderr.on('data', d => err = (err + d).slice(-300));
    ch.on('close', code => code === 0 ? next(i + 1) : (dl[id] = { status: 'error', msg: `${n} failed: ${err.trim().split('\n').pop()}` })); ch.on('error', e => { dl[id] = { status: 'error', msg: String(e) }; }); })(0);
}
const EFFECTS_FILE = path.join(MACHINE, 'src', 'effects.json');
const effectsList = () => { try { return JSON.parse(fs.readFileSync(EFFECTS_FILE, 'utf8')); } catch { return []; } };
const slugOf = t => String(t || 'carousel').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'carousel';
// ---------- AI models: provider per task, keys in a local 0600 file (never returned to the UI) ----------
const KEYS_FILE = path.join(DATA, 'keys.json'); let keys = {}; try { keys = JSON.parse(fs.readFileSync(KEYS_FILE, 'utf8')); } catch {}
const saveKeys = () => fs.writeFileSync(KEYS_FILE, JSON.stringify(keys), { mode: 0o600 });
const PROVIDERS = [
  { id: 'ollama', name: 'Local (Ollama, Mac GPU)', cost: 'Free', model: 'llama3.1:8b', note: 'Runs on this Mac through Metal. Nothing leaves the machine.' },
  { id: 'openrouter', name: 'OpenRouter', cost: 'Low cost, pay per use', model: 'deepseek/deepseek-chat', note: 'One key, many models. Check current prices on openrouter.ai.' },
  { id: 'gemini', name: 'Gemini Flash', cost: 'Low cost / free tier', model: 'gemini-2.0-flash', note: 'Fast and cheap. Check Google AI Studio for limits.' },
  { id: 'deepseek', name: 'DeepSeek', cost: 'Very low cost', model: 'deepseek-chat', note: 'Cheap per token. Check platform.deepseek.com for prices.' },
  { id: 'anthropic', name: 'Claude Haiku', cost: 'Low cost', model: 'claude-haiku-5-5', note: 'Small fast Claude model. Check Anthropic pricing.' },
];
const AI_TASKS = [['script', 'Write script from an idea'], ['caption', 'Caption and hashtags'], ['hook', 'Hook score tips'], ['review', 'Script review']];
const aiTasks = () => { const t = state.settings.ai || {}; return Object.fromEntries(AI_TASKS.map(([id]) => [id, { provider: 'ollama', model: PROVIDERS[0].model, ...(t[id] || {}) }])); };
async function ollamaInfo() {
  const bin = ['/opt/homebrew/bin/ollama', '/usr/local/bin/ollama'].find(x => fs.existsSync(x));
  try { const r = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(1500) }); const d = await r.json(); return { installed: !!bin, running: true, models: (d.models || []).map(m => ({ name: m.name, size: m.size })) }; } catch { return { installed: !!bin, running: false, models: [] }; }
}
function startOllama() { const bin = ['/opt/homebrew/bin/ollama', '/usr/local/bin/ollama'].find(x => fs.existsSync(x)); if (!bin) return false; const c = spawn(bin, ['serve'], { detached: true, stdio: 'ignore', env: env() }); c.unref(); return true; }
async function callLLM(task, prompt, json = false) {
  const cfg = aiTasks()[task], pv = cfg.provider, model = cfg.model, key = keys[pv];
  const post = async (url, headers, body) => { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(180000) }); const d = await r.json(); if (!r.ok) throw new Error((d.error && (d.error.message || d.error)) || `HTTP ${r.status}`); return d; };
  if (pv === 'ollama') { const d = await post('http://127.0.0.1:11434/api/generate', {}, { model, prompt, stream: false, ...(json ? { format: 'json' } : {}), options: { temperature: 0.7 } }); return d.response; }
  if (!key) throw new Error(`Add your ${PROVIDERS.find(x => x.id === pv).name} API key in the AI tab first`);
  if (pv === 'openrouter' || pv === 'deepseek') { const d = await post(pv === 'openrouter' ? 'https://openrouter.ai/api/v1/chat/completions' : 'https://api.deepseek.com/chat/completions', { Authorization: 'Bearer ' + key }, { model, messages: [{ role: 'user', content: prompt }] }); return d.choices[0].message.content; }
  if (pv === 'gemini') { const d = await post(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { 'x-goog-api-key': key }, { contents: [{ parts: [{ text: prompt }] }] }); return d.candidates[0].content.parts[0].text; }
  if (pv === 'anthropic') { const d = await post('https://api.anthropic.com/v1/messages', { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, { model, max_tokens: 2000, messages: [{ role: 'user', content: prompt }] }); return d.content[0].text; }
  throw new Error('unknown provider');
}
const SCRIPT_PROMPT = idea => `You write short Instagram reel scripts for @dev_electron (a developer in Delhi who builds scalable apps, automations and AI, learning in public).
Topic: ${idea}
Return ONLY valid JSON in exactly this format:
{"title":"short title","scenes":[{"type":"hook","screen":{"lines":["BIG","[BLUE] {GREEN}","TEXT."]},"voice":"..."},{"type":"terminal","screen":{"cmd":"npm run build","out":["✓ done"]},"voice":"..."},{"type":"text","screen":{"lines":["Aaj seekha","one clear lesson"],"card":true},"voice":"..."},{"type":"cta","screen":{"next":"Kal milte hain","handle":"@dev_electron"},"voice":"..."}],"caption":"caption ending with a Aaj seekha line","hashtags":["coding","developer"]}
FORMULA (follow it in this order, set \"formula\" on each scene): hook, promise, value, loop1, value, loop2, value, cta. The hook grabs, the promise says what they will get, each loop is an open question teased before the next value, the cta asks for a comment or follow. Rules: 5 to 8 scenes, total spoken time under 28 seconds. Every "voice" is Hinglish written in Devanagari script (Hindi words in Devanagari, tech terms like npm or API may stay in English letters), each voice line 12 to 22 words max... keep it punchy. Coder language, simple, no fluff. First scene is a strong hook with a number, question or bold claim. Never use the word "machine". Allowed scene types: hook, terminal, pipeline, code, text, counter, cta. Output JSON only.`;
function hookScore(text) {
  let sc; try { sc = JSON.parse(text); } catch { sc = null; }
  const lines = sc ? sc.scenes.map(x => x.voice || '').filter(Boolean) : text.split(/\n+/).map(x => x.trim()).filter(Boolean);
  const first = (lines[0] || '').trim(), words = first.split(/\s+/).filter(Boolean), tips = []; let score = 40;
  if (!first) return { score: 0, tips: ['Add a first line: that is your hook.'] };
  if (words.length <= 10) score += 15; else tips.push(`Hook is ${words.length} words. Aim for 10 or fewer.`);
  if (/[0-9०-९]|\?|？|क्या|कैसे|क्यों|kya|kaise|kyun/i.test(first)) score += 12; else tips.push('Add a number or a question in the first line.');
  if (/गलती|मत|रुको|सच|फ्री|सीक्रेट|सिर्फ|bas|stop|never|free|secret|mistake|मैंने|सीधे/i.test(first)) score += 10; else tips.push('Use a strong word (mistake, stop, free, secret, "maine...").');
  if (/[\u0900-\u097F]/.test(first)) score += 5; else tips.push('Write the voice line in Devanagari for better pronunciation.');
  if (lines.length >= 4 && lines.length <= 8) score += 8; else tips.push('5 to 7 scenes works best.');
  if (sc && /aaj seekha/i.test(sc.caption || '')) score += 5; else tips.push('Add an "Aaj seekha" line in the caption.');
  if (sc && sc.scenes.some(x => x.type === 'cta')) score += 5; else tips.push('End with a cta scene.');
  if (sc) { const F = sc.scenes.map(x => (x.formula || '').toLowerCase()), V = lines.join(' ');
    const hasP = F.includes('promise') || /बताऊँगा|बताऊंगा|सीखोगे|मिलेगा|दिखाऊँगा|दिखाऊंगा|will show|you'll|aaj main/i.test(V), loops = F.filter(x => x.startsWith('loop')).length || (V.match(/लेकिन|मगर|एक और|रुको|अभी बाकी|but |wait/gi) || []).length, hasC = F.includes('cta') || /comment|कमेंट|follow|फॉलो/i.test(V);
    if (hasP) score += 4; else tips.push('Formula: add a promise line right after the hook (what they will get).');
    if (loops >= 2) score += 6; else if (loops === 1) { score += 3; tips.push('Formula: add a second open loop before the last value.'); } else tips.push('Formula: add at least one open loop ("but there is one more thing").');
    if (!hasC) tips.push('Formula: end with a CTA (comment a keyword or follow).'); }
  const total = lines.join(' ').split(/\s+/).length; if (total <= 85) score += 5; else tips.push(`About ${Math.round(total / 2.8)} s of speech. Keep under 30 s.`);
  return { score: Math.min(100, score), tips };
}
// ---------- CPU / GPU meter ----------
let meter = { cpu: 0, gpu: 0 }, lastCpu = null;
setInterval(() => { try { const c = require('os').cpus().reduce((a, x) => { for (const k in x.times) a.t += x.times[k]; a.i += x.times.idle; return a; }, { t: 0, i: 0 });
    if (lastCpu) meter.cpu = Math.round(100 * (1 - (c.i - lastCpu.i) / Math.max(1, c.t - lastCpu.t))); lastCpu = c; } catch {}
  if (running()) require('child_process').exec('ioreg -r -d 1 -w0 -c IOAccelerator', { timeout: 1500 }, (e, out) => { const m = /"Device Utilization %"=(\d+)/.exec(out || ''); if (m) meter.gpu = +m[1]; }); }, 2000);
const procs = {}; // jobId -> child
let tray, win, blocker = null, retryTimer = null;

// ---------- helpers ----------
const env = (voice, testRun) => ({ ...process.env, REEL_VOICE: voice || '', PATH: `/opt/homebrew/bin:/opt/homebrew/opt/node@20/bin:/usr/local/bin:${process.env.PATH || ''}`, REEL_STUDIO: '1', REEL_NATURAL: String(state.settings.natural || 0), REEL_TEST: testRun ? '1' : '',
  REEL_VOICECHECK: state.settings.voiceCheck ? '1' : '0', REEL_MUSIC: state.settings.music ? '1' : '0', LANG: 'en_US.UTF-8' });

function ensureWorkspace(p) {
  if (p.dir) return p.dir;
  const d = path.join(DATA, 'projects', p.id); fs.mkdirSync(d, { recursive: true });
  for (const n of ['node_modules', 'src', 'tools', 'voice', 'sfx', 'public', 'package.json', 'soundtrack.py', 'music.py', 'sound.py', 'build_timeline.py', '.venv'])
    if (fs.existsSync(path.join(MACHINE, n)) && !fs.existsSync(path.join(d, n))) fs.symlinkSync(path.join(MACHINE, n), path.join(d, n));
  for (const n of ['drafts', 'queue', 'posted', 'out', 'scripts']) fs.mkdirSync(path.join(d, n), { recursive: true });
  if (!fs.existsSync(path.join(d, 'out/voicecache'))) fs.symlinkSync(path.join(MACHINE, 'out/voicecache'), path.join(d, 'out/voicecache'));
  p.dir = d; save(); return d;
}
function usedDays(dir, test) {
  const s = new Set();
  for (const sub of test ? ['tests'] : ['drafts', 'queue', 'posted']) try { fs.readdirSync(path.join(dir, sub)).forEach(n => { const m = /^day(\d+)$/.exec(n); if (m) s.add(+m[1]); }); } catch {}
  return s;
}
function toScript(text, dir, test) {
  let s = null; const t = text.trim();
  if (t.startsWith('{')) { try { s = JSON.parse(t); } catch (e) { throw new Error('Invalid JSON: ' + e.message); } }
  else {
    const lines = t.split(/\n+/).map(x => x.trim()).filter(Boolean); const IMGRE = /\{img:([\w.-]+)(?:\s+(mac|phone|card))?\}/;
    if (lines.length < 2) throw new Error('Need at least 2 lines');
    const words = lines[0].split(/\s+/); const per = Math.ceil(words.length / Math.min(3, words.length));
    const hook = []; for (let i = 0; i < words.length; i += per) hook.push(words.slice(i, i + per).join(' ').toUpperCase());
    s = { title: lines[0].slice(0, 40), caption: lines.join(' '), hashtags: ['coding', 'developer'], scenes: lines.map((l, i) => IMGRE.test(l) ? (m => ({ type: 'image', screen: { image: 'shots/' + m[1], frame: m[2] || 'mac', words: [] }, voice: l.replace(IMGRE, '').trim() }))(IMGRE.exec(l)) : i === 0 ? { type: 'hook', screen: { lines: hook }, voice: l }
      : i === lines.length - 1 ? { type: 'cta', screen: { next: 'See you tomorrow', handle: '@dev_electron' }, voice: l } : { type: 'text', screen: { lines: [l.slice(0, 48)] }, voice: l }) };
  }
  if (s.kind === 'carousel') { if (!s.slides || s.slides.length < 2) throw new Error("carousel needs 'slides' (2 or more)"); s.title = s.title || 'Carousel'; s.caption = s.caption || s.title; return s; }
  if (!s.scenes || !s.scenes.length) throw new Error("'scenes' is empty");
  s.title = s.title || 'Untitled'; s.caption = s.caption || s.title;
  const used = usedDays(dir, test); state.jobs.forEach(j => j.project && j.status !== 'deleted' && j.day && !!j.test === !!test && used.add(j.day));
  if (!s.day) { let d = 1; while (used.has(d)) d++; s.day = d; }
  return s;
}
function weights(j) {
  let tot = 0, got = 0;
  for (const [id, w] of STEPS) { tot += w; const st = j.steps[id]; got += st.status === 'done' ? w : st.status === 'running' ? w * (st.pct != null ? st.pct / 100 : 0.4) : 0; }
  return Math.round(100 * got / tot);
}
function jobDir(j) {
  const d = proj(j.project)?.dir; if (!d) return null;
  if (j.kind === 'carousel') { for (const sub of j.test ? ['tests'] : ['carousels', 'tests']) { const x = path.join(d, sub, j.slug || ''); if (j.slug && fs.existsSync(x)) return x; } return null; }
  const dn = j.dn || 'day' + String(j.day).padStart(2, '0');
  for (const sub of j.test ? ['tests'] : ['queue', 'drafts', 'posted', 'tests']) { const x = path.join(d, sub, dn); if (fs.existsSync(path.join(x, 'reel.mp4')) || fs.existsSync(x) && sub !== 'tests') return x; }
  if (j.rel && fs.existsSync(path.join(d, j.rel))) return path.join(d, j.rel);
  return null;
}
const probe = f => { try { const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { env: env() }); const v = parseFloat(String(r.stdout)); return isFinite(v) ? Math.round(v * 10) / 10 : null; } catch { return null; } };
const ETA_DEF = { script: [2000, 0], voice: [25000, 1], whisper: [3000, 1], timing: [1000, 0], music: [5000, 0], render: [60, 2], mix: [6000, 0], loudness: [3000, 0], final: [12000, 0] };
function jobUnits(j, id) {
  try {
    if (id === 'voice' || id === 'whisper') { const sc = JSON.parse(fs.readFileSync(path.join(DATA, 'jobs', j.id, 'script.json'), 'utf8')); return Math.max(1, (sc.scenes || sc.slides || []).filter(x => x.voice !== '').length); }
    if (id === 'render') return Math.max(1, (j.steps.render && j.steps.render.units) || 0) || 1800;
  } catch {}
  return id === 'render' ? ((j.steps.render && j.steps.render.units) || 1800) : 1;
}
function etaFor(j) {
  const hist = state.settings.history || {}, est = {}; let remaining = 0, sawRunning = false;
  for (const [id] of STEPS) {
    const st = j.steps[id] || {}, def = ETA_DEF[id][0], h = (hist[id] || []).filter(x => x && x.ms > 0 && x.units > 0);
    const per = h.length ? h.reduce((a, x) => a + x.ms / x.units, 0) / h.length : def;
    const perUnit = ETA_DEF[id][1] === 0 && !h.length ? def : per;
    const units = (id === 'script' || id === 'timing' || id === 'music' || id === 'mix' || id === 'loudness' || id === 'final') ? 1 : jobUnits(j, id);
    const e = Math.round(perUnit * units); est[id] = e;
    if (j.status === 'done' || st.status === 'done') continue;
    if (st.status === 'running' && st.startedAt) { sawRunning = true; const el = Date.now() - st.startedAt; const byPct = st.pct > 5 ? Math.max(0, el * (100 - st.pct) / st.pct) : 0; remaining += st.pct > 5 ? byPct : Math.max(e - el, e * 0.1); }
    else remaining += e;
  }
  return { est, remainingMs: Math.round(remaining), finishAt: Date.now() + Math.round(remaining) };
}
function recordHistory(j) {
  const h = state.settings.history = state.settings.history || {};
  for (const [id] of STEPS) { const s = j.steps[id]; if (!s || !(s.ms > 0)) continue;
    const units = (id === 'script' || id === 'timing' || id === 'music' || id === 'mix' || id === 'loudness' || id === 'final') ? 1 : jobUnits(j, id);
    (h[id] = h[id] || []).push({ ms: s.ms, units }); if (h[id].length > 20) h[id].splice(0, h[id].length - 20); }
}
const fmtDur = ms => { const s = Math.round(ms / 1000); return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`; };
function pub(j) {
  const o = { ...j, progress: j.status === 'done' ? 100 : weights(j), script: undefined };
  try { const e = etaFor(j); o.steps = Object.fromEntries(Object.entries(j.steps).map(([k, st]) => [k, { ...st, estMs: e.est[k], doneMs: st.ms }])); if (j.status === 'running') o.eta = { remainingMs: e.remainingMs, finishAt: e.finishAt }; } catch {}
  if (j.status === 'done') { const d = jobDir(j); o.missing = !d || (j.kind !== 'carousel' && !fs.existsSync(path.join(d, 'reel.mp4')));
    if (!o.missing && j.kind !== 'carousel' && j.duration == null) { j.duration = probe(path.join(d, 'reel.mp4')) || 0; o.duration = j.duration; }
    if (!o.missing && j.kind === 'carousel' && !j.slides) { try { j.slides = JSON.parse(fs.readFileSync(path.join(d, 'slides.json'), 'utf8')).slides.length; } catch { j.slides = 0; } o.slides = j.slides; } }
  return o;
}
// import reels made outside Cue (drafts, queue, posted, tests, carousels) so the Library shows everything
function importExisting() {
  const pr = state.projects[0]; if (!pr?.dir) return; const have = new Set(state.jobs.map(j => { const d = jobDir(j); return d ? path.relative(pr.dir, d) : null; }).filter(Boolean)); let added = 0;
  for (const sub of ['queue', 'drafts', 'posted', 'tests', 'carousels']) {
    let names = []; try { names = fs.readdirSync(path.join(pr.dir, sub)); } catch { continue; }
    for (const n of names) { const rel = path.join(sub, n), abs = path.join(pr.dir, rel); if (have.has(rel) || !fs.statSync(abs).isDirectory()) continue;
      const isCar = sub === 'carousels' || fs.existsSync(path.join(abs, 'slides')); if (!isCar && !fs.existsSync(path.join(abs, 'reel.mp4'))) continue;
      let sc = null; try { sc = JSON.parse(fs.readFileSync(path.join(abs, 'script.json'), 'utf8')); } catch {}
      let cap = ''; try { cap = fs.readFileSync(path.join(abs, 'caption.txt'), 'utf8').split('\n')[0]; } catch {}
      const m = /^day(\d+)$/.exec(n); const mt = fs.statSync(abs).mtimeMs;
      if (!isCar && !fs.existsSync(path.join(abs, 'cover.jpg'))) spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', '1.0', '-i', path.join(abs, 'reel.mp4'), '-frames:v', '1', '-vf', 'scale=720:-2', '-q:v', '3', path.join(abs, 'cover.jpg')], { env: env() });
      const id = 'imp_' + crypto.createHash('sha1').update(rel).digest('hex').slice(0, 8); fs.mkdirSync(path.join(DATA, 'jobs', id), { recursive: true }); if (sc) fs.writeFileSync(path.join(DATA, 'jobs', id, 'script.json'), JSON.stringify(sc));
      state.jobs.push({ id, project: pr.id, title: (sc && sc.title) || cap.slice(0, 50) || n, day: m ? +m[1] : 0, dn: n, rel, status: 'done', imported: true, stage: sub === 'posted' ? 'posted' : sub === 'queue' ? 'queued' : sub === 'tests' ? 'test' : 'draft',
        approved: sub === 'queue' || sub === 'posted', test: sub === 'tests', kind: isCar ? 'carousel' : 'reel', slug: isCar ? n : undefined, steps: newSteps(), attempts: 0, createdAt: mt, finishedAt: mt, log: [] }); added++; } }
  if (added) { state.jobs.sort((a, b) => b.createdAt - a.createdAt); save(); }
}
state.jobs.sort((a, b) => b.createdAt - a.createdAt);
const notify = (title, body) => { try { const n = new Notification({ title, body, silent: false }); n.on('click', showWin); n.show(); } catch {} };
function showWin() { if (!win) makeWin(); win.show(); win.focus(); }

// ---------- worker ----------
function running() { return state.jobs.find(j => j.status === 'running' || (j.status === 'paused' && procs[j.id])); }
function tick() {
  if (running()) return;
  const now = Date.now();
  const j = state.jobs.find(x => x.status === 'queued' || (x.status === 'retrying' && x.retryAt <= now));
  if (j) startJob(j); else updateTray();
}
function startJob(j) {
  const p = proj(j.project); if (!p) { j.status = 'attention'; j.error = 'project not found'; save(); return; }
  const dir = ensureWorkspace(p);
  const sp = path.join(DATA, 'jobs', j.id, 'script.json');
  j.status = 'running'; j.steps = newSteps(); j.startedAt = Date.now(); j.error = ''; j.log = [];
  if (!blocker) blocker = powerSaveBlocker.start('prevent-app-suspension');
  const args = j.kind === 'carousel' ? ['tools/reel.py', 'carousel', sp] : ['tools/reel.py', 'make', sp, ...(j.force ? ['--force'] : [])];
  let rv = p.voice, rs = p.voiceStyle; try { const sj = JSON.parse(fs.readFileSync(sp, 'utf8')); if (sj.reelVoice && VOICES.find(x => x.id === sj.reelVoice && x.pipeline)) { rv = sj.reelVoice; rs = sj.reelVoiceStyle || rs; } } catch { }
  const c = spawn('python3', args, { cwd: dir, env: { ...env(rv, j.test), REEL_VOICE_STYLE: rs || 'normal' }, detached: true });
  procs[j.id] = c; j.pid = c.pid; save(); updateTray();
  let buf = '';
  const onData = d => {
    buf += d.toString(); let i;
    while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).replace(/\r/g, ''); buf = buf.slice(i + 1); onLine(j, line); }
  };
  c.stdout.on('data', onData); c.stderr.on('data', onData);
  c.on('error', e => { j.error = String(e); });
  c.on('close', code => finish(j, code));
}
function onLine(j, line) {
  if (line.startsWith('@@EV ')) {
    try { const e = JSON.parse(line.slice(5)); const s = j.steps[e.step]; if (s) { const now = Date.now(); if (e.status === 'running' && !s.startedAt) s.startedAt = now; if (e.status === 'done') { if (!s.startedAt) s.startedAt = now; s.ms = now - s.startedAt; } if (e.status === 'running' && e.step === 'voice') { const m = /(\d+)\s*(?:\/|of)\s*(\d+)/.exec(e.detail || ''); if (m) s.units = +m[2]; } if (e.step === 'render') { const m = /frame\s+(\d+)\s+of\s+(\d+)/i.exec(e.detail || ''); if (m) s.units = +m[2]; } s.status = e.status; if (e.detail) s.detail = e.detail; if (e.pct != null) s.pct = e.pct; if (e.status === 'done') s.pct = 100; } } catch {}
    updateTray(); return;
  }
  if (line.trim()) { j.log.push(line.slice(0, 300)); if (j.log.length > 60) j.log.shift(); }
}
function finish(j, code) {
  delete procs[j.id]; j.pid = null;
  if (blocker !== null && !running()) { powerSaveBlocker.stop(blocker); blocker = null; }
  if (j.status === 'stopped') { save(); updateTray(); return; }
  const dir = proj(j.project)?.dir;
  if (code === 0) {
    j.status = 'done'; j.finishedAt = Date.now(); j.dir = j.kind === 'carousel' ? `${j.test ? 'tests' : 'carousels'}/${j.slug}` : `${j.test ? 'tests' : 'drafts'}/day${String(j.day).padStart(2, '0')}`;
    Object.values(j.steps).forEach(s => { s.status = 'done'; });
    try { recordHistory(j); } catch {}
    const took = j.startedAt ? ' · took ' + fmtDur(j.finishedAt - j.startedAt) : '';
    j.tookMs = j.startedAt ? j.finishedAt - j.startedAt : undefined;
    notify('✅ Reel ready', `${j.title} · draft is ready${took}`);
    if (state.settings.autoApprove && j.kind !== 'carousel') runCmd(dir, ['approve', 'day' + j.day]).then(r => { j.approved = r.ok; save(); });
  } else {
    j.attempts = (j.attempts || 0) + 1;
    const err = (j.log || []).filter(l => /❌|Error|failed/i.test(l)).slice(-3).join(' | ') || (j.log || []).slice(-2).join(' | ');
    j.error = err || `exit ${code}`;
    const cur = Object.entries(j.steps).find(([, s]) => s.status === 'running'); if (cur) cur[1].status = 'failed';
    if (j.attempts < MAX_TRIES) { j.status = 'retrying'; j.retryAt = Date.now() + 20000 * j.attempts; }
    else { j.status = 'attention'; notify('⚠️ Reel needs attention', `${j.title}: ${j.error.slice(0, 120)}`); }
  }
  save(); updateTray();
}
function runCmd(dir, args) {
  return new Promise(res => { const c = spawn('python3', ['tools/reel.py', ...args], { cwd: dir, env: env() }); let out = ''; c.stdout.on('data', d => out += d); c.stderr.on('data', d => out += d); c.on('close', code => res({ ok: code === 0, out })); });
}
function runCmdRaw(dir, args) { return new Promise(r => { const c = spawn('python3', args, { cwd: dir, env: env() }); let o = ''; c.stdout.on('data', d => o += d); c.stderr.on('data', d => o += d); c.on('close', code => r({ ok: code === 0, out: o })); }); }
function ctl(j, action) {
  const c = procs[j.id];
  if (action === 'pause') { if (c && j.status === 'running') { process.kill(-c.pid, 'SIGSTOP'); j.status = 'paused'; } else if (['queued', 'retrying'].includes(j.status)) j.status = 'paused'; }
  else if (action === 'resume') { if (c && j.status === 'paused') { process.kill(-c.pid, 'SIGCONT'); j.status = 'running'; } else if (j.status === 'paused') j.status = 'queued'; }
  else if (action === 'stop') { if (c) { j.status = 'stopped'; try { process.kill(-c.pid, 'SIGCONT'); process.kill(-c.pid, 'SIGKILL'); } catch {} } else if (!['done'].includes(j.status)) j.status = 'stopped'; }
  else if (action === 'retry') { if (!c) { j.status = 'queued'; j.attempts = 0; j.error = ''; j.steps = newSteps(); } }
  save(); updateTray(); setTimeout(tick, 50);
}

// ---------- tray ----------
function updateTray() {
  if (!tray) return;
  const r = running();
  tray.setTitle(r ? (r.status === 'paused' ? ' ⏸ ' : ' ') + weights(r) + '%' : (state.jobs.some(j => j.status === 'queued') ? ' …' : ''));
  const q = state.jobs.filter(j => j.status === 'queued').length;
  let eta = ''; try { if (r && r.status === 'running') eta = ' · ~' + fmtDur(etaFor(r).remainingMs) + ' left'; } catch {}
  const lastDone = state.jobs.filter(j => j.status === 'done' && j.tookMs).sort((a, b) => b.finishedAt - a.finishedAt)[0];
  tray.setToolTip(r ? `Cue: ${r.title} ${weights(r)}%${eta}` : (lastDone ? `Cue: idle · last reel took ${fmtDur(lastDone.tookMs)}` : 'Cue: idle'));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: r ? `${r.title} — ${weights(r)}%` : 'No job running', enabled: false },
    ...(q ? [{ label: `${q} in queue`, enabled: false }] : []),
    r ? { label: r.status === 'paused' ? 'Resume' : 'Pause', click: () => ctl(r, r.status === 'paused' ? 'resume' : 'pause') } : { label: 'Idle', enabled: false },
    { type: 'separator' }, { label: 'Open Cue', click: showWin }, { label: 'Quit', click: () => { app.isQuitting = true; app.quit(); } },
  ]));
  if (win && !win.isDestroyed() && process.platform === 'darwin' && app.dock) try { app.dock.setBadge(r ? weights(r) + '%' : ''); } catch {}
}

// ---------- API ----------
let ftPrep = { status: 'idle' }, ftTrain = { status: 'idle', losses: [] }; const ftDur = {};
function body(req) { return new Promise(r => { let b = ''; req.on('data', d => { b += d; if (b.length > 5e6) req.destroy(); }); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } }); }); }
const send = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
const UI = path.join(__dirname, 'ui');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.mp4': 'video/mp4', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json', '.jpg': 'image/jpeg' };

function serveFile(req, res, f, headers = {}, ctype) {
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end('not found'); }
  const st = fs.statSync(f), type = ctype || MIME[path.extname(f)] || 'application/octet-stream';
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  if (m) { const a = m[1] ? +m[1] : 0, b = m[2] ? +m[2] : st.size - 1;
    res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${a}-${b}/${st.size}`, 'Accept-Ranges': 'bytes', 'Content-Length': b - a + 1, ...headers }); fs.createReadStream(f, { start: a, end: b }).pipe(res); }
  else { res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache', ...headers }); fs.createReadStream(f).pipe(res); }
}

async function api(req, res, u) {
  const auth = (req.headers.authorization || '') === 'Bearer ' + TOKEN || u.searchParams.get('t') === TOKEN;
  if (!auth) return send(res, 401, { error: 'token required' });
  const p = u.pathname, M = req.method;
  if (p === '/api/state' && M === 'GET') return send(res, 200, { presets: PRESETS, voices: VOICES.map(v => ({ ...v, installed: installed(v.id), dl: dl[v.id] })), meter: running() ? meter : null, pendingScript: state.pendingScript || null, projects: state.projects.map(({ id, name, style, voice, voiceStyle }) => ({ id, name, style, voice: voice || 'cloned', voiceStyle: voiceStyle || 'normal' })), jobs: state.jobs.filter(j => j.status !== 'deleted').map(pub), settings: state.settings });
  if (p === '/api/jobs' && M === 'POST') {
    const b = await body(req); const pr = proj(b.project || 'dev_electron') || proj(state.projects.find(x => x.name === b.project)?.id);
    if (!pr) return send(res, 404, { error: 'project not found' });
    let s; try { s = toScript(String(b.script || ''), ensureWorkspace(pr), !!b.test); } catch (e) { return send(res, 400, { error: e.message }); }
    const bad = (s.scenes || []).find(sc => sc.type === 'effect' && state.settings.effects[sc.screen?.effect] === false); if (bad) return send(res, 400, { error: `Effect "${bad.screen.effect}" is switched off in the Effects tab` });
    const kw = String(b.keyword || state.settings.ctaKeyword || 'LINK').replace(/[^\w ]/g, '').slice(0, 20) || 'LINK', ctaOn = b.cta !== undefined ? !!b.cta : !!state.settings.ctaOn;
    if (s.kind === 'carousel') { s.slides = s.slides || []; if (ctaOn && !s.slides.some(x => x.type === 'cta')) s.slides.push({ type: 'cta', keyword: kw }); if (ctaOn) s.cta = { keyword: (s.slides.find(x => x.type === 'cta') || {}).keyword || kw }; s.slug = s.slug || slugOf(s.title); }
    else if (ctaOn && !s.noCta && !(s.scenes || []).some(x => x.cta)) { s.scenes.push({ type: 'text', hold: 2.6, cta: true, screen: { lines: ['Comment', '{' + kw.toUpperCase() + '}', 'to get the link'] }, voice: '' }); s.caption += `\n\nComment ${kw.toUpperCase()} to get the link.`; }
    const ps = pr.style || { style: 'light', preset: 'cream' }; const hexok = h => /^#[0-9a-fA-F]{6}$/.test(h || ''); let look = null;
    if (!s.style && !s.theme) {
      if (ps.style === 'dark') { s.theme = 'dark'; look = { style: 'dark', name: 'Dark neon' }; }
      else {
        const mode = ps.bgMode || 'default'; let pre = PRESETS.find(x => x.id === ps.preset) || PRESETS[0]; let c = ps.preset === 'custom' && ps.colors && ['bg', 'a', 'b'].every(k => hexok(ps.colors[k])) ? { ...ps.colors, id: 'custom', name: 'Custom' } : pre;
        if (mode === 'random') { const pool = PRESETS.filter(x => x.id !== pr.lastPreset); c = pool[Math.floor(Math.random() * pool.length)]; }
        else if (mode === 'manual' && b.preset) c = PRESETS.find(x => x.id === b.preset) || c;
        s.style = ps.style; s.colors = { bg: c.bg, a: c.a, b: c.b, c: c.c || c.a }; look = { style: ps.style, preset: c.id, name: c.name, colors: s.colors, mode }; pr.lastPreset = c.id;
      }
    }
    const id = Date.now().toString(36) + crypto.randomBytes(2).toString('hex');
    fs.mkdirSync(path.join(DATA, 'jobs', id), { recursive: true });
    if (state.settings.ftAuto && !s.voice_style) { try { s.voice_style = JSON.parse(fs.readFileSync(path.join(DATA, 'finetune', 'active.json'), 'utf8')).voice_style; } catch {} } // Fine-tune tab: my tuned voice
    fs.writeFileSync(path.join(DATA, 'jobs', id, 'script.json'), JSON.stringify(s, null, 1));
    const j = { id, project: pr.id, title: s.title, day: +s.day, status: 'queued', test: !!b.test, kind: s.kind === 'carousel' ? 'carousel' : 'reel', slug: s.kind === 'carousel' ? s.slug : undefined, look, steps: newSteps(), attempts: 0, createdAt: Date.now(), log: [], force: true };
    state.jobs.unshift(j); save(); setTimeout(tick, 50); return send(res, 200, pub(j));
  }
  let m = /^\/api\/jobs\/([\w]+)\/(\w+)$/.exec(p);
  if (m && M === 'POST') {
    const j = jobOf(m[1]); if (!j) return send(res, 404, { error: 'job not found' });
    const a = m[2], dir = proj(j.project)?.dir, name = 'day' + j.day;
    if (['pause', 'resume', 'stop', 'retry'].includes(a)) { ctl(j, a); return send(res, 200, pub(j)); }
    if (a === 'approve') { const r = await runCmd(dir, ['approve', name]); if (r.ok) { j.approved = true; save(); } return send(res, r.ok ? 200 : 500, { ok: r.ok, out: r.out.slice(-300) }); }
    if (a === 'reject') { const b = await body(req); const r = await runCmd(dir, ['reject', name, b.note || 'rejected from Cue']); if (r.ok) { j.rejected = true; save(); } return send(res, r.ok ? 200 : 500, { ok: r.ok, out: r.out.slice(-300) }); }
    if (a === 'delete') { if (procs[j.id]) ctl(j, 'stop'); j.status = 'deleted'; save(); return send(res, 200, { ok: true }); }
  }
  if (p === '/api/projects' && M === 'POST') {
    const b = await body(req); const name = String(b.name || '').trim().slice(0, 40); if (!name) return send(res, 400, { error: 'name required' });
    let id = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'project'; while (proj(id)) id += '_2';
    const pr = { id, name }; state.projects.push(pr); ensureWorkspace(pr); save(); return send(res, 200, { id, name });
  }
  m = /^\/api\/projects\/([\w]+)$/.exec(p);
  if (m && M === 'DELETE') {
    if (state.projects.length <= 1) return send(res, 400, { error: 'cannot delete the last project' });
    state.jobs.filter(j => j.project === m[1]).forEach(j => { if (procs[j.id]) ctl(j, 'stop'); j.status = 'deleted'; });
    state.projects = state.projects.filter(x => x.id !== m[1]); save(); return send(res, 200, { ok: true });  // folder + drafts stay on disk (nothing deleted)
  }
  m = /^\/api\/projects\/([\w]+)\/style$/.exec(p);
  if (m && M === 'POST') { const pr = proj(m[1]); if (!pr) return send(res, 404, { error: 'project not found' }); const b = await body(req);
    if (!['light', 'dark', 'tinted', 'midnight', 'mono'].includes(b.style)) return send(res, 400, { error: 'bad style' });
    pr.style = { style: b.style, preset: String(b.preset || 'cream').slice(0, 20), colors: b.colors, bgMode: ['default', 'random', 'manual'].includes(b.bgMode) ? b.bgMode : 'default' }; save(); return send(res, 200, pr.style); }
  m = /^\/api\/projects\/([\w]+)\/voice$/.exec(p);
  if (m && M === 'POST') { const pr = proj(m[1]), b = await body(req), v = VOICES.find(x => x.id === b.voice); if (!pr || !v || !v.pipeline) return send(res, 400, { error: 'this voice is preview only' }); pr.voice = v.id; pr.voiceStyle = (v.styles || []).includes(b.style) ? b.style : (v.styles ? 'normal' : undefined); save(); return send(res, 200, { voice: v.id, style: pr.voiceStyle }); }
  m = /^\/api\/voices\/(\w+)\/download$/.exec(p);
  if (m && M === 'POST') { if (!vfiles[m[1]]) return send(res, 400, { error: 'nothing to download' }); download(m[1]); return send(res, 200, dl[m[1]]); }
  if (p === '/api/voices/ab' && M === 'POST') { // same text, old settings vs Natural: two audio ids
    const b = await body(req), v = VOICES.find(x => x.id === (b.voice || 'cloned')); const text = String(b.text || '').slice(0, 300).trim(); if (!v || !v.pipeline || !text) return send(res, 400, { error: 'pick a cloned or Chatterbox voice and type some text' });
    const nat = Math.max(0.3, Math.min(1, Number(b.natural) || 0.8)), ids = { old: crypto.randomBytes(4).toString('hex'), neu: crypto.randomBytes(4).toString('hex') };
    const run = (id, n) => new Promise(r => { const out = path.join(DATA, `test_${id}.wav`); tests[id] = { status: 'running', out }; const c = spawn(VPY, [path.join(__dirname, 'tts_test.py'), v.id, text, out, 'x', 'x', String(n)], { env: env() }); let err = ''; c.stderr.on('data', d => err = (err + d).slice(-400)); c.on('close', code => { tests[id].status = code === 0 && fs.existsSync(out) ? 'done' : 'error'; tests[id].error = err.trim().split('\n').pop(); r(); }); });
    run(ids.old, 0).then(() => run(ids.neu, nat)); return send(res, 200, ids); }
  if (p === '/api/voices/test' && M === 'POST') {
    const b = await body(req), v = VOICES.find(x => x.id === b.voice); const text = String(b.text || '').slice(0, 300).trim();
    if (!v || !text || !installed(v.id)) return send(res, 400, { error: 'pick an installed voice and type some text' });
    const id = crypto.randomBytes(4).toString('hex'), out = path.join(DATA, `test_${id}.wav`); tests[id] = { status: 'running', out };
    const c = spawn(VPY, [path.join(__dirname, 'tts_test.py'), v.id, text, out], { env: { ...env(), REEL_VOICE_STYLE: (v.styles || []).includes(b.style) ? b.style : 'normal' } }); let err = ''; c.stderr.on('data', d => err = (err + d).slice(-400));
    c.on('close', code => { tests[id].status = code === 0 && fs.existsSync(out) ? 'done' : 'error'; tests[id].error = err.trim().split('\n').pop(); }); return send(res, 200, { id });
  }
  m = /^\/api\/voices\/test\/(\w+)$/.exec(p); if (m && M === 'GET') { const t = tests[m[1]]; return send(res, t ? 200 : 404, t ? { status: t.status, error: t.error } : {}); }
  m = /^\/api\/voices\/sample\/((?:hi|en)-[mf]-(?:normal|energetic|calm))$/.exec(p); if (m && M === 'GET') { const f = path.join(VDIR, m[1] + '.wav'); return fs.existsSync(f) ? serveFile(req, res, f, {}, 'audio/wav') : send(res, 404, {}); }
  m = /^\/api\/voices\/audio\/(\w+)$/.exec(p); if (m && M === 'GET' && tests[m[1]]) return serveFile(req, res, tests[m[1]].out, {}, 'audio/wav');
  // ---- Fine-tune tab: recordings -> clips (quality, waveform) -> reference + settings -> real F5-Hindi training -> use for new reels
  if (p.startsWith('/api/ft')) {
    const FT = path.join(DATA, 'finetune'), REC = path.join(MACHINE, 'my-voice-for training'), CJ = path.join(FT, 'clips.json'), AJ = path.join(FT, 'active.json'), F5PY = path.join(MACHINE, 'tts_lab', 'f5hindi', '.venv', 'bin', 'python'), MODEL = path.join(FT, 'model', 'model.safetensors');
    fs.mkdirSync(FT, { recursive: true }); const rj = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } }; const clips = () => rj(CJ, []);
    const lines = (c, tag, on) => { let buf = ''; c.stdout.on('data', d => { buf += d; const ls = buf.split('\n'); buf = ls.pop(); for (const l of ls) if (l.startsWith(tag)) { try { on(JSON.parse(l.slice(tag.length))); } catch {} } }); };
    if (p === '/api/ft' && M === 'GET') { const recs = fs.existsSync(REC) ? fs.readdirSync(REC).filter(n => /\.(m4a|wav|mp3|aac|ogg|opus|flac)$/i.test(n)).map(n => { const f = path.join(REC, n), st = fs.statSync(f), k = n + st.mtimeMs; if (!ftDur[k]) { const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { env: env(), encoding: 'utf8' }); ftDur[k] = +(r.stdout || 0) || 0; } return { name: n, sec: Math.round(ftDur[k]) }; }) : [];
      const sd = path.join(FT, 'run', 'samples'), samples = fs.existsSync(sd) ? fs.readdirSync(sd).map(f => +(/^update_(\d+)_gen\.wav$/.exec(f) || [])[1]).filter(Boolean).sort((a, b) => a - b) : [];
      return send(res, 200, { recordings: recs, seconds: recs.reduce((a, r) => a + r.sec, 0), clips: clips(), waves: rj(path.join(FT, 'recs.json'), []), active: rj(AJ, null), auto: !!state.settings.ftAuto, prep: ftPrep, train: { ...ftTrain, proc: undefined }, samples, model: fs.existsSync(MODEL) ? rj(path.join(FT, 'model', 'meta.json'), {}) : null, f5: fs.existsSync(F5PY) }); }
    if (p === '/api/ft/open' && M === 'POST') { fs.mkdirSync(REC, { recursive: true }); shell.openPath(REC); return send(res, 200, { ok: true }); }
    if (p === '/api/ft/prepare' && M === 'POST') { if (ftPrep.status === 'running' || ftTrain.status === 'running') return send(res, 409, { error: 'already running' });
      ftPrep = { status: 'running', stage: 'decode', i: 0, n: 1, done: [] }; const c = spawn(path.join(DATA, 'mlx-venv', 'bin', 'python'), [path.join(__dirname, 'ft_prepare.py'), REC, FT], { env: env() }); let err = '';
      lines(c, '@@FT ', e => { Object.assign(ftPrep, e); if (e.clip) ftPrep.done = [...ftPrep.done, { clip: e.clip, file: e.i, start: e.start, dur: e.dur, score: e.score }]; }); c.stderr.on('data', d => err = (err + d).slice(-400));
      c.on('close', code => { ftPrep.status = code === 0 ? 'done' : 'error'; if (code) ftPrep.msg = err.trim().split('\n').pop() || 'failed'; }); return send(res, 200, { ok: true }); }
    if (p === '/api/ft/clip' && M === 'POST') { const b = await body(req), cs = clips(), c = cs.find(x => x.name === b.name); if (!c) return send(res, 404, {}); if (b.text !== undefined) { c.text = String(b.text).slice(0, 400).trim(); c.edited = true; } if (b.skip !== undefined) c.skip = !!b.skip; fs.writeFileSync(CJ, JSON.stringify(cs, null, 1)); return send(res, 200, c); }
    let m2 = /^\/api\/ft\/clipaudio\/(r\d+_\d+)$/.exec(p); if (m2 && M === 'GET') { const f = path.join(FT, 'clips', m2[1] + '.wav'); return fs.existsSync(f) ? serveFile(req, res, f, {}, 'audio/wav') : send(res, 404, {}); }
    m2 = /^\/api\/ft\/rec\/(\d+)$/.exec(p); if (m2 && M === 'GET') { const ns = fs.existsSync(REC) ? fs.readdirSync(REC).filter(n => /\.(m4a|wav|mp3|aac|ogg|opus|flac)$/i.test(n)) : [], n = ns[+m2[1]]; if (!n) return send(res, 404, {}); const ext = path.extname(n).slice(1).toLowerCase(); return serveFile(req, res, path.join(REC, n), {}, { m4a: 'audio/mp4', aac: 'audio/aac', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac' }[ext]); }
    m2 = /^\/api\/ft\/sample\/(\d+)$/.exec(p); if (m2 && M === 'GET') { const f = path.join(FT, 'run', 'samples', `update_${m2[1]}_gen.wav`); return fs.existsSync(f) ? serveFile(req, res, f, {}, 'audio/wav') : send(res, 404, {}); }
    if (p === '/api/ft/train' && M === 'POST') { const b = await body(req); if (ftTrain.status === 'running' || ftPrep.status === 'running') return send(res, 409, { error: 'already running' }); if (!fs.existsSync(F5PY)) return send(res, 400, { error: 'F5-Hindi is not installed (tts_lab/f5hindi/.venv)' });
      const steps = Math.round(Math.max(50, Math.min(3000, Number(b.steps) || 500))); ftTrain = { status: 'running', phase: 'load', msg: 'Starting…', step: 0, total: steps, losses: [], startedAt: Date.now() };
      const c = spawn(F5PY, [path.join(__dirname, 'ft_train.py'), FT, String(steps)], { cwd: MACHINE, env: env() }); ftTrain.proc = c; let err = '';
      lines(c, '@@TR ', e => { const { losses } = ftTrain; Object.assign(ftTrain, e); ftTrain.losses = losses; if (e.loss !== undefined) { losses.push([e.step, e.loss]); if (losses.length > 4000) losses.splice(0, losses.length - 4000); } });
      c.stderr.on('data', d => err = (err + d).slice(-600)); c.on('close', code => { if (ftTrain.status === 'running') { ftTrain.status = code === 0 ? 'done' : 'error'; if (code && ftTrain.phase !== 'error') ftTrain.msg = err.trim().split('\n').pop() || 'failed'; } ftTrain.proc = null; }); return send(res, 200, { ok: true }); }
    if (p === '/api/ft/train/stop' && M === 'POST') { if (ftTrain.proc) { ftTrain.status = 'stopped'; ftTrain.msg = 'Stopped'; ftTrain.proc.kill('SIGTERM'); } return send(res, 200, { ok: true }); }
    const num = (v, lo, hi, d) => { v = Number(v); return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };
    const refOf = b => { const c = clips().find(x => x.name === b.clip); if (!c) return null; const t = path.join(FT, 'clips', c.name + '.txt'); fs.writeFileSync(t, c.text.replace(/[।.\s]*$/, '') + '। '); return { c, wav: path.join(FT, 'clips', c.name + '.wav'), txt: t }; };
    if (p === '/api/ft/test' && M === 'POST') { const b = await body(req), r = refOf(b), text = String(b.text || '').slice(0, 300).trim();
      if (!r || !text) return send(res, 400, { error: 'pick a clip and type some text' }); if (!fs.existsSync(F5PY)) return send(res, 400, { error: 'F5-Hindi is not installed (tts_lab/f5hindi/.venv)' });
      if (b.model === 'trained' && !fs.existsSync(MODEL)) return send(res, 400, { error: 'no trained model yet' });
      const id = crypto.randomBytes(4).toString('hex'), od = path.join(DATA, 'ft_' + id), lj = od + '.json'; fs.writeFileSync(lj, JSON.stringify({ t: text })); tests[id] = { status: 'running', out: path.join(od, 't.wav') };
      const args = [path.join(MACHINE, 'tts_lab', 'f5_lines.py'), '--engine', 'f5hindi', '--lines', lj, '--outdir', od, '--ref', r.wav, '--ref-text', r.txt, '--speed', String(num(b.speed, 0.6, 1.2, 0.85)), '--seed', String(Math.round(num(b.seed, 0, 9999, 0))), '--takes', String(Math.round(num(b.takes, 1, 3, 1)))];
      if (num(b.tempo, 0.8, 1.3, 1) !== 1) args.push('--tempo', String(num(b.tempo, 0.8, 1.3, 1))); if (b.model === 'trained') args.push('--ckpt', MODEL);
      const c = spawn(F5PY, args, { cwd: MACHINE, env: env() }); let err = ''; c.stderr.on('data', d => err = (err + d).slice(-400));
      c.on('close', code => { tests[id].status = code === 0 && fs.existsSync(tests[id].out) ? 'done' : 'error'; tests[id].error = err.trim().split('\n').pop(); }); return send(res, 200, { id }); }
    if (p === '/api/ft/use' && M === 'POST') { const b = await body(req), r = refOf(b); if (!r) return send(res, 400, { error: 'pick a clip first' });
      const AD = path.join(FT, 'active'); fs.mkdirSync(AD, { recursive: true }); fs.copyFileSync(r.wav, path.join(AD, 'ref.wav')); fs.copyFileSync(r.txt, path.join(AD, 'ref.txt'));
      const vs = { engine: 'f5hindi', ref: path.join(AD, 'ref.wav'), ref_text: path.join(AD, 'ref.txt'), speed: num(b.speed, 0.6, 1.2, 0.85) }; const tp = num(b.tempo, 0.8, 1.3, 1); if (tp !== 1) vs.tempo = tp;
      if (b.model === 'trained' && fs.existsSync(MODEL)) { fs.copyFileSync(MODEL, path.join(AD, 'model.safetensors')); vs.ckpt = path.join(AD, 'model.safetensors'); }
      const a = { clip: r.c.name, text: r.c.text, model: vs.ckpt ? 'trained' : 'base', savedAt: Date.now(), voice_style: vs }; fs.writeFileSync(AJ, JSON.stringify(a, null, 1)); return send(res, 200, a); }
    if (p === '/api/ft/auto' && M === 'POST') { const b = await body(req); state.settings.ftAuto = !!b.on; save(); return send(res, 200, { auto: state.settings.ftAuto }); }
    return send(res, 404, {});
  }
  if (p === '/api/upload' && M === 'POST') { // raw image body, saved to reel-machine/public/shots
    const name = path.basename(u.searchParams.get('name') || 'img.png').replace(/[^\w.-]/g, '_'); if (!/\.(png|jpe?g|webp)$/i.test(name)) return send(res, 400, { error: 'png, jpg or webp only' });
    const chunks = []; let n = 0; for await (const c of req) { n += c.length; if (n > 15e6) return send(res, 413, { error: 'max 15 MB' }); chunks.push(c); }
    fs.mkdirSync(path.join(MACHINE, 'public', 'shots'), { recursive: true }); fs.writeFileSync(path.join(MACHINE, 'public', 'shots', name), Buffer.concat(chunks)); return send(res, 200, { name });
  }
  m = /^\/api\/jobs\/(\w+)\/slide\/([\w.-]+)$/.exec(p);
  if (m && M === 'GET') { const j = jobOf(m[1]); const d = j && proj(j.project)?.dir; const jd = j && j.kind === 'carousel' ? jobDir(j) : null; if (!jd) return send(res, 404, {}); return serveFile(req, res, path.join(jd, 'slides', m[2])); }
  if (p === '/api/remocn' && M === 'GET') { let cat = []; try { cat = JSON.parse(fs.readFileSync(path.join(MACHINE, 'src', 'remocn-catalog.json'), 'utf8')); } catch {}
    let reg = ''; try { reg = fs.readFileSync(path.join(MACHINE, 'src', 'remocn-installed.js'), 'utf8'); } catch {}
    const q = (u.searchParams.get('q') || '').toLowerCase(), have = {}; const okDep = d => (have[d] ??= fs.existsSync(path.join(MACHINE, 'node_modules', d)));
    let fit = {}; try { fit = JSON.parse(fs.readFileSync(path.join(MACHINE, 'src', 'remocn-fit.json'), 'utf8')); } catch {}
    const rows = cat.filter(c => !q || c.title.toLowerCase().includes(q) || c.id.includes(q) || c.desc.toLowerCase().includes(q)).slice(0, 60).map(c => { const f = fit[c.id]; const fm = f && (typeof f === 'string' ? f : f.mode); return { id: c.id, title: c.title, desc: c.desc, added: reg.includes(`'${c.id}':`), canAdd: c.deps.every(okDep), missing: c.deps.filter(d => !okDep(d)), fit: fm || 'contain', verticalReady: !!(f && f.verticalReady), preview: fs.existsSync(path.join(PREVIEWS, c.id + '.png')) }; });
    return send(res, 200, { total: cat.length, rows }); }
  if (p === '/api/remocn/previews/status' && M === 'GET') { let done = 0, total = 0; try { done = fs.readdirSync(PREVIEWS).filter(f => f.endsWith('.png')).length; total = JSON.parse(fs.readFileSync(path.join(MACHINE, 'src', 'remocn-catalog.json'), 'utf8')).length; } catch {} return send(res, 200, { done, total, paused: fs.existsSync(path.join(DATA, 'pause-previews')) }); }
  m = /^\/api\/remocn\/preview\/([a-z0-9-]+)\.png$/; m = m.exec(p); if (m && M === 'GET') return serveFile(req, res, path.join(PREVIEWS, m[1] + '.png'), { 'Cache-Control': 'max-age=3600' });
  m = /^\/api\/remocn\/preview\/([a-z0-9-]+)\.mp4$/.exec(p); if (m && M === 'GET') return serveFile(req, res, path.join(PREVIEWS, m[1] + '.mp4'), { 'Cache-Control': 'max-age=3600' }, 'video/mp4');
  if (p === '/api/remocn/fit' && M === 'POST') { const b = await body(req); const n = String(b.name || ''); if (!/^[a-z0-9-]+$/.test(n) || !['contain', 'cover', 'card'].includes(b.mode)) return send(res, 400, { error: 'bad name or mode' }); const fp = path.join(MACHINE, 'src', 'remocn-fit.json'); let fit = {}; try { fit = JSON.parse(fs.readFileSync(fp, 'utf8')); } catch {} const o = fit[n]; fit[n] = { ...(o && typeof o === 'object' ? o : {}), mode: b.mode, manual: true }; fs.writeFileSync(fp + '.tmp', JSON.stringify(fit, null, 2)); fs.renameSync(fp + '.tmp', fp); return send(res, 200, { ok: true, mode: b.mode }); }
  m = /^\/api\/remocn\/add$/.exec(p);
  if (m && M === 'POST') { const b = await body(req); const n = String(b.name || ''); if (!/^[a-z0-9-]+$/.test(n)) return send(res, 400, { error: 'bad name' }); const r = await runCmdRaw(MACHINE, ['tools/remocn_add.py', n]); return send(res, r.ok ? 200 : 500, { ok: r.ok, out: r.out.trim().split('\n').pop() }); }
  if (p === '/api/effects' && M === 'GET') return send(res, 200, effectsList().map(e => ({ ...e, enabled: state.settings.effects[e.id] !== false })));
  m = /^\/api\/effects\/([\w-]+)$/.exec(p); if (m && M === 'POST') { const b = await body(req); state.settings.effects[m[1]] = !!b.enabled; save(); return send(res, 200, { ok: true }); }
  if (p === '/api/code' && M === 'POST') { // code sent from the VS Code extension -> a ready code-typing script waiting in Studio
    const b = await body(req); const code = String(b.code || '').slice(0, 6000); if (!code.trim()) return send(res, 400, { error: 'no code' });
    const file = path.basename(String(b.file || 'snippet.txt')).slice(0, 60);
    const sc = { title: 'Code: ' + file, caption: 'Aaj seekha: ' + file + '\n\nComment CODE for the snippet.', hashtags: ['coding', 'developer', 'vscode'], scenes: [{ type: 'effect', hold: Math.max(8, Math.min(24, Math.round(code.length / 22))), screen: { effect: 'code-typing', code, file, lang: b.language || '', theme: 'light' }, voice: '' }] };
    state.pendingScript = JSON.stringify(sc, null, 1); save(); return send(res, 200, { ok: true }); }
  if (p === '/api/code/clear' && M === 'POST') { delete state.pendingScript; save(); return send(res, 200, { ok: true }); }
  if (p === '/api/ai' && M === 'GET') return send(res, 200, { providers: PROVIDERS.map(x => ({ ...x, keySet: x.id === 'ollama' ? null : !!keys[x.id] })), tasks: aiTasks(), taskNames: AI_TASKS, ollama: await ollamaInfo() });
  if (p === '/api/ai/task' && M === 'POST') { const b = await body(req); if (!AI_TASKS.find(x => x[0] === b.task) || !PROVIDERS.find(x => x.id === b.provider)) return send(res, 400, { error: 'bad task or provider' });
    state.settings.ai = { ...(state.settings.ai || {}), [b.task]: { provider: b.provider, model: String(b.model || PROVIDERS.find(x => x.id === b.provider).model).slice(0, 80) } }; save(); return send(res, 200, aiTasks()); }
  if (p === '/api/ai/key' && M === 'POST') { const b = await body(req); if (!PROVIDERS.find(x => x.id === b.provider) || b.provider === 'ollama') return send(res, 400, { error: 'bad provider' }); if (b.key) keys[b.provider] = String(b.key).trim(); else delete keys[b.provider]; saveKeys(); return send(res, 200, { ok: true, keySet: !!keys[b.provider] }); }
  if (p === '/api/ai/ollama/start' && M === 'POST') return send(res, 200, { started: startOllama() });
  if (p === '/api/ai/script' && M === 'POST') { const b = await body(req); const idea = String(b.idea || '').trim().slice(0, 400); if (!idea) return send(res, 400, { error: 'type an idea first' });
    try { let out = await callLLM('script', SCRIPT_PROMPT(idea), true); out = out.replace(/^```(?:json)?|```$/gm, '').trim(); const j = JSON.parse(out); if (!j.scenes) throw new Error('model returned no scenes'); return send(res, 200, { script: JSON.stringify(j, null, 1), hook: hookScore(out) }); } catch (e) { return send(res, 500, { error: String(e.message || e) }); } }
  if (p === '/api/ai/hook' && M === 'POST') { const b = await body(req); const out = hookScore(String(b.script || ''));
    try { // Jake Schincariol's hookscore.py (MIT, local, offline) on the first spoken line
      let first = ''; try { const j = JSON.parse(String(b.script || '')); first = ((j.scenes || []).find(x => x.voice) || {}).voice || ''; } catch { first = String(b.script || '').split(/\n+/).map(x => x.trim()).filter(Boolean)[0] || ''; }
      const hs = path.resolve(ROOT, '..', '.claude', 'skills', 'ig-reel', 'hookscore.py');
      if (first && fs.existsSync(hs)) { const r = spawnSync('python3', [hs, '--hook', first.slice(0, 200)], { env: env(), timeout: 5000 }); const m = /HOOK SCORE\s+#*\.*\s*([\d.]+)\s+(\w+)/.exec(String(r.stdout)); if (m) { out.ig = { score: +m[1], label: m[2] }; if (+m[1] < 60) out.tips.unshift(`Instagram hook scorer: ${m[1]} (${m[2]}). Try a stronger formula (specific number, tension word, payload early).`); } }
    } catch {}
    return send(res, 200, out); }
  if (p === '/api/settings' && M === 'POST') {
    const b = await body(req); for (const k of ['autoApprove', 'voiceCheck', 'music', 'login', 'ctaOn']) if (typeof b[k] === 'boolean') state.settings[k] = b[k]; if (typeof b.natural === 'number') state.settings.natural = Math.max(0, Math.min(1, b.natural)); if (typeof b.ctaKeyword === 'string') state.settings.ctaKeyword = b.ctaKeyword.replace(/[^\w ]/g, '').slice(0, 20) || 'LINK';
    app.setLoginItemSettings({ openAtLogin: !!state.settings.login }); save(); return send(res, 200, state.settings);
  }
  m = /^\/api\/jobs\/([\w]+)\/file\/([\w.]+)$/.exec(p);
  if (m && M === 'GET') {
    const j = jobOf(m[1]); const d = j && proj(j.project)?.dir; if (!d) return send(res, 404, {});
    const base = jobDir(j); if (!base) return send(res, 404, {});
    const f = { 'reel.mp4': 'reel.mp4', 'caption.txt': 'caption.txt', 'preview.png': 'preview.png', 'report.txt': 'report.txt', 'verify.json': 'verify.json', 'cover.jpg': 'cover.jpg', 'slides.json': 'slides.json', 'filmstrip.png': 'filmstrip.png' }[m[2]];
    if (!f) return send(res, 404, {}); return serveFile(req, res, path.join(base, f));
  }
  if (p === '/api/shot' && M === 'GET') { // token-protected: screenshot of the app window (for docs/testing)
    showWin(); await win.webContents.executeJavaScript(`document.querySelectorAll('.modal,.toast').forEach(e=>e.remove());document.querySelectorAll('video,audio').forEach(v=>v.pause());0`); const jb = u.searchParams.get('job'), op = (u.searchParams.get('open') || '').split(',').filter(Boolean);
    await win.webContents.executeJavaScript(u.searchParams.get('tab') ? `openJob=null;setTab(${JSON.stringify(u.searchParams.get('tab'))});0` : jb ? `tab='studio';openJob=${JSON.stringify(jb)};builtFor=null;openSteps=new Set(${JSON.stringify(op)});render();0` : `openJob=null;builtFor=null;$('#view').innerHTML='';render();0`);
    await new Promise(r => setTimeout(r, 1800)); if (u.searchParams.get('js')) { await win.webContents.executeJavaScript(u.searchParams.get('js')); await new Promise(r => setTimeout(r, 900)); } if (op.includes('final')) { await win.webContents.executeJavaScript(`document.getElementById('main').style.scrollBehavior='auto';document.getElementById('main').scrollTop=1e5;0`); await new Promise(r => setTimeout(r, 600)); } const img = await win.webContents.capturePage();
    res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(img.toPNG());
  }
  if (p === '/api/screenflow/capture' && M === 'POST') { // drives the Cue window: steps [{click:'Library'|'click Library'|selector, label}] -> flow.json
    const b = await body(req); if (!Array.isArray(b.steps) || !b.steps.length) return send(res, 400, { error: 'steps[] required' });
    try { showWin(); return send(res, 200, await require('./screenflow').capture(win, b.steps, path.join(MACHINE, 'public/shots/flow'))); } catch (e) { return send(res, 500, { error: e.message }); }
  }
  if (p === '/api/ping') return send(res, 200, { ok: true });
  send(res, 404, { error: 'unknown' });
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (u.pathname.startsWith('/api/')) return api(req, res, u).catch(e => send(res, 500, { error: String(e) }));
  const f = path.join(UI, u.pathname === '/' ? 'index.html' : path.normalize(u.pathname).replace(/^(\.\.[/\\])+/, ''));
  if (!f.startsWith(UI)) { res.writeHead(403); return res.end(); }
  serveFile(req, res, f);
});

// ---------- window / app ----------
function makeWin() {
  win = new BrowserWindow({ width: 1240, height: 820, minWidth: 980, minHeight: 640, title: 'Cue', backgroundColor: '#f7f3ea', titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 18 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: false, contextIsolation: true } });
  win.loadURL(`http://127.0.0.1:${PORT}/`);
  win.on('close', e => { if (!app.isQuitting) { e.preventDefault(); win.hide(); } });
}
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', showWin);
app.on('before-quit', () => { app.isQuitting = true; if (ftTrain.proc) ftTrain.proc.kill('SIGTERM'); });
app.on('activate', showWin);
app.on('window-all-closed', () => {});
app.whenReady().then(() => {
  app.setName('Cue');
  server.listen(PORT, '127.0.0.1');
  const ti = nativeImage.createFromBuffer(icon(44, 'tray'), { scaleFactor: 2 }); ti.setTemplateImage(true);
  tray = new Tray(ti); tray.on('click', () => tray.popUpContextMenu());
  try { app.dock.setIcon(nativeImage.createFromBuffer(icon(512, 'app'))); } catch {}
  importExisting();
  ollamaInfo().then(o => { if (o.installed && !o.running) startOllama(); });
  updateTray(); makeWin();
  setInterval(tick, 1500);
  powerMonitor.on('resume', () => {
    // after sleep: running jobs whose process died get retried soon; waiting retries go sooner
    state.jobs.forEach(j => { if (j.status === 'retrying') j.retryAt = Math.min(j.retryAt, Date.now() + 5000); });
    save(); setTimeout(tick, 5000);
  });
  app.setLoginItemSettings({ openAtLogin: !!state.settings.login });
  if (process.argv.includes('--hidden')) win.hide();
});
