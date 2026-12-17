"""Fine-tune prep: recordings (m4a/wav/mp3) -> 24 kHz mono clips cut at pauses (3-11.5 s, 0.8 s silence tail),
   quality score per clip (SNR, loudness, clipping), waveform peaks per recording, Hindi transcripts (mlx-whisper).
   data/mlx-venv/bin/python app/ft_prepare.py <recordings_dir> <out_dir>   -> <out_dir>/clips/*.wav, clips.json, recs.json
   stdout: @@FT {json} progress lines for the Cue UI."""
import sys, os, re, json, subprocess, glob
import numpy as np
src, out = sys.argv[1], sys.argv[2]
cd = os.path.join(out, "clips"); os.makedirs(cd, exist_ok=True)
CJ = os.path.join(out, "clips.json")
old = {c["name"]: c for c in json.load(open(CJ, encoding="utf-8"))} if os.path.exists(CJ) else {}
def ev(**k): print("@@FT " + json.dumps(k, ensure_ascii=False), flush=True)
ff = lambda *a: subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *a], check=True)
def pcm(f):  # mono float32 @24k
    r = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", f, "-f", "f32le", "-ac", "1", "-ar", "24000", "-"], capture_output=True, check=True)
    return np.frombuffer(r.stdout, np.float32)
def quality(x):
    fr = x[: len(x) // 480 * 480].reshape(-1, 480); e = 10 * np.log10((fr ** 2).mean(1) + 1e-10)  # 20 ms frames
    snr = float(np.percentile(e, 90) - np.percentile(e, 10)); rms = float(10 * np.log10((x ** 2).mean() + 1e-10)); clip = float((np.abs(x) > 0.99).mean() * 100)
    speech = float((e > np.percentile(e, 10) + 12).mean() * 100)
    dur = len(x) / 24000
    score = np.clip((snr - 18) * 3.5, 0, 60) + (15 if -26 < rms < -14 else 5) + (15 if clip < 0.05 else 0) + (10 if 6 <= dur <= 11.5 else 4) - (10 if speech < 45 else 0)
    return {"snr": round(snr, 1), "rms": round(rms, 1), "clip": round(clip, 3), "speech": round(speech), "score": int(np.clip(score, 0, 100))}
files = sorted(f for f in glob.glob(os.path.join(src, "*")) if re.search(r"\.(m4a|wav|mp3|aac|ogg|opus|flac)$", f, re.I))
clips, recs, N = [], [], len(files)
for fi, f in enumerate(files):
    base = os.path.basename(f)
    ev(stage="decode", i=fi, n=N, file=base)
    full = os.path.join(out, f"_full{fi}.wav")
    ev(stage="clean", i=fi, n=N, file=base)
    ff("-i", f, "-af", "highpass=f=70,afftdn=nf=-25,loudnorm=I=-18:TP=-2", "-ar", "24000", "-ac", "1", full)
    x = pcm(full); D = len(x) / 24000
    pk = np.abs(x[: len(x) // 400 * 400].reshape(400, -1)).max(1) if len(x) >= 400 else np.zeros(400)
    ev(stage="split", i=fi, n=N, file=base)
    sd = subprocess.run(["ffmpeg", "-i", full, "-af", "silencedetect=n=-28dB:d=0.25", "-f", "null", "-"], capture_output=True, text=True).stderr
    gaps = [(float(a) + float(b)) / 2 for a, b in zip(re.findall(r"silence_start: ([\d.]+)", sd), re.findall(r"silence_end: ([\d.]+)", sd))]
    cuts, s, last = [], 0.0, None  # cut at the latest pause that keeps a clip <= 11.5 s
    for g in gaps + [D]:
        while g - s > 11.5:
            e = last if last and last - s >= 3 else s + 11.5
            cuts.append((s, e)); s, last = e, None
        if g - s >= 4 or g == D: last = g
    if D - s >= 3: cuts.append((s, D))
    rc = []
    for ci, (a, b) in enumerate(cuts):
        if b - a < 3: continue
        name = f"r{fi + 1}_{ci + 1:02d}"; w = os.path.join(cd, name + ".wav")
        ff("-ss", f"{a:.2f}", "-to", f"{b:.2f}", "-i", full, "-af", "afade=t=in:d=0.03,areverse,afade=t=in:d=0.08,areverse,apad=pad_dur=0.8", w)
        q = quality(x[int(a * 24000): int(b * 24000)])
        ev(stage="transcribe", i=fi, n=N, file=base, clip=name, start=round(a, 2), dur=round(b - a, 2), score=q["score"])
        o = old.get(name, {})
        text = o["text"] if o.get("edited") else None
        if text is None:
            import mlx_whisper
            text = mlx_whisper.transcribe(w, path_or_hf_repo="mlx-community/whisper-small-mlx", language="hi", verbose=None)["text"].strip()
        c = {"name": name, "src": base, "start": round(a, 2), "dur": round(b - a, 2), "text": text, "edited": bool(o.get("edited")), "skip": bool(o.get("skip")), **q}
        clips.append(c); rc.append({k: c[k] for k in ("name", "start", "dur", "score")})
    recs.append({"name": base, "dur": round(D, 2), "peaks": [round(float(v), 3) for v in pk], "clips": rc})
    os.remove(full)
json.dump(clips, open(CJ, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
json.dump(recs, open(os.path.join(out, "recs.json"), "w"))
ev(stage="done", n=N, clips=len(clips), msg=f"{len(clips)} clips ready")
