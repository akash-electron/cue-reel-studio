# Cue (Mac app for reel-machine)

Script paste karo → **Make Reel** → baaki background me. Koi terminal command nahi.

## Kaise chalaye
- Double click **`reel-studio/Cue.app`** (Dock me daal sakte ho). Ya `cd reel-studio && npm run app`.
- Window band karne par app menu bar me chalta rehta hai (tray me % dikhta hai). Quit: tray → Quit ya ⌘Q.
- "Start at login" toggle app ke andar. App tootne par dobara banana ho: `./make-app.sh`.

## Use
1. Script box me reel-machine JSON paste karo, ya seedhe lines (ek line = ek scene: pehli hook, last cta). **Voice lines Devanagari me likho** (Roman me Whisper check fail hota hai).
2. Make Reel → queue me jata hai, ek time pe ek job. Job card kholo → 9 step cards (click karke explanation + live detail).
3. Pause / Resume / Stop har job pe. Fail ho to 3 baar apne aap retry (sleep/network issue me bhi), phir "Needs attention" + notification.
4. Final checks step plays the file back automatically: full ffmpeg decode, audio present and not silent, audio/video length, black/frozen frames, filmstrip, and a Play Preview button. Decode/audio/length failures make the job retry.
5. Done → video player + caption.txt + Approve / Reject (wahi `approve` / `reject` commands). Posting kabhi nahi hoti.
6. Toggles: Auto-approve (default off), Voice check (on), Music (on), Start at login.
7. Right panel: projects (default `dev_electron reels` = `reel-machine/`). Naye project ka alag workspace `reel-studio/data/projects/<id>/` (alag drafts/queue/posted, tools shared). Delete sirf list se hatata hai, files disk par rehti hain.

## Claude se bhejna (MCP)
MCP server name `cue`: `reel-studio/mcp/server.mjs` registered hai (Claude desktop config + `~/.claude.json`). Tools: `submit_script(project, script)`, `list_jobs`, `job_status`, `pause_job`, `resume_job`, `stop_job`. App band ho to MCP use khud start kar deta hai.

## Under the hood
- `app/main.js`: Electron + HTTP API `127.0.0.1:47821` (Bearer token `data/token`, chmod 600; kabhi chat/memory me nahi) + queue worker. State: `data/state.json`.
- `reel-machine/tools/reel.py` ab `@@EV {...}` progress lines print karta hai (terminal me bhi chalta hai). Env: `REEL_VOICECHECK=0`, `REEL_MUSIC=0`, `REEL_STUDIO=1` (native notification band, app khud dikhata hai).
- Sab free/open-source: Electron, MCP SDK, Remotion, Chatterbox, Whisper, ffmpeg.

## More features
- **Styles tab**: Light, Dark neon, Midnight, Mono, Tinted + 8 colour presets + custom. Background mode Default / Random / Manual. Saved per project.
- **Voices tab**: cloned voice (default), Chatterbox built-in, Piper/Kokoro download cards (preview only). Test box plays audio. Indic Parler-TTS is gated on Hugging Face: accept terms + `hf auth login` yourself first.
- **Images**: drop screenshots into the script box, it inserts `{img:name.png}`; a line with that tag becomes an `image` scene (device frame, zoom, parallax, highlight). JSON: `{"type":"image","screen":{"image":"shots/x.png","frame":"mac|phone|card","words":["Paste a","[script]"],"highlight":{"x":4,"y":30,"w":67,"h":24,"shape":"box|circle|arrow","at":26}},"hold":2.8}`. `hold` = seconds for silent scenes.
- Each render also makes `cover.jpg` and a full `caption.txt` (Ollama if running, else template).

## AI Models tab, Idea box, Hook score, GPU meter
- AI Models: choose provider + model per task (script from idea, caption, hook tips, review). Local Ollama (Metal GPU) is default; Cue starts `ollama serve` at launch if installed. Cloud keys (OpenRouter, Gemini, DeepSeek, Claude Haiku) are pasted in the app and kept in `reel-studio/data/keys.json` (chmod 600, never shown again, never in memory notes).
- Studio Idea box writes a script with the selected local model; Hook score (0-100, tips, warns under 80, never blocks) updates as you type.
- A GPU/CPU meter appears while a job runs.
- Benchmark (M4): Remotion render of 240 frames took 7 s with default encode and 7 s with `--hardware-acceleration=if-possible` (file 2.7x larger), so the default is kept. Chatterbox already runs on mps; Whisper check uses faster-whisper (CPU).

## Skills + credits (25 Nov 2026)
Installed as Claude Code skills in `.claude/skills/` (copied, nothing executed; see `.claude/skills/SOURCES.md`): instagram-agent-skill (Jake Schincariol, MIT), 6 skills from marketingskills (Corey Haines, MIT), 3 official Remotion skills (remotion-dev/skills). Karaoke captions effect: `{"type":"effect","screen":{"effect":"karaoke-captions"},"voice":"..."}` (Whisper word timestamps via `voice/words.py`). remocn (MIT, github.com/Remocn/remocn) is cloned for reading only, its effects are NOT ported yet; credit it here when they are.

## remocn + GPU Whisper (25 Nov 2026)
- remocn (MIT, github.com/Remocn/remocn, Copyright (c) 2026 Remocn): 929 components browsable in the Effects tab (search, Add). Add copies the source from `reel-machine/src/vendor/remocn/artifacts` (nothing downloaded or executed); use `{"type":"effect","screen":{"effect":"remocn:NAME","props":{...}}}`. Components were made for 1280x720, so check each one in the 1080x1920 frame. No animated previews yet.
- Whisper check runs on the Mac GPU via mlx-whisper (`reel-studio/data/mlx-venv`), falls back to CPU (`REEL_WHISPER=cpu` forces CPU). Benchmark on 5 short lines: CPU 10 s, GPU 6 to 9 s after the first run (first run downloads the model).
- Ollama models: llama3.1:8b, llama3.2:3b, qwen2.5:7b-instruct.

## Fine-tune tab (27 Nov 2026)
Voice ko behtar banane ka alag section. Recordings: `reel-machine/my-voice-for training/` (m4a/wav/mp3).
1. **Prepare clips**: `app/ft_prepare.py` (mlx-venv) har recording ko pauses par 4-11.5 s clips me todta hai, loudnorm + 0.8 s silence tail, mlx-whisper (small, hi) se transcript. Output `data/finetune/clips/` + `clips.json`. Edit kiye transcripts dobara prepare par bhi bache rehte hain.
2. Clip suno, best select karo, transcript exact karo (Save text).
3. Generate: F5-Hindi (`tts_lab/f5_lines.py`) us clip ko reference bana ke test line bolta hai. Speed / Tempo / Seed / Takes.
4. **Use as my voice**: clip `data/finetune/active/ref.wav|txt` me copy, settings `data/finetune/active.json` me. **Auto-apply** on ho to har naye reel ke script me (agar usme apna `voice_style` nahi hai) ye `voice_style` lag jata hai: `{"engine":"f5hindi","ref":...,"ref_text":...,"speed":...}`.
5. Deep fine-tune meter: kitne minute recording hai vs 30 min target. Backup of the old main.js / index.html: `data/backup-ft/`.
- v2 (28 Nov): real training. `app/ft_train.py` (f5hindi venv) fine-tunes SPRINGLab F5-Hindi (F5TTS_Small) on the non-skipped clips: live `@@TR` loss lines, a sample wav every 1/5 of training (`data/finetune/run/samples/`), exports `data/finetune/model/model.safetensors`. Tab shows stats, waveform with scored clip regions, prepare stages, loss chart, spectrogram of the latest sample, Base vs Trained compare. `f5_lines.py --ckpt` + `voice_style.ckpt` use the trained model in reels. Quitting Cue stops training.
