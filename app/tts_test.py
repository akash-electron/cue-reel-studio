"""Voice test: python tts_test.py <voice> <text> <out.wav>   (cloned | default | piper_hi | kokoro_hi)"""
import sys, os, subprocess
voice, text, out = sys.argv[1:4]
NAT = float(sys.argv[6]) if len(sys.argv) > 6 else 0.0
HERE = os.path.dirname(os.path.abspath(__file__)); DATA = os.path.join(HERE, "..", "data", "voices"); MACHINE = os.path.join(HERE, "..", "..", "reel-machine")
PARLER = {"parler_male_hi": "hi-m", "parler_female_hi": "hi-f", "parler_male_en": "en-m", "parler_female_en": "en-f"}
if voice in PARLER:
    v = os.path.join(MACHINE, "voice")
    subprocess.run([os.path.join(v, ".venv-parler", "bin", "python"), os.path.join(v, "parler_speak.py"), "--voice", PARLER[voice],
                    "--style", os.environ.get("REEL_VOICE_STYLE") or "normal", "--text", text, "--out", out], check=True)
elif voice in ("cloned", "default"):
    os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")
    import torch, torchaudio as ta
    dev = "mps" if torch.backends.mps.is_available() else "cpu"
    _l = torch.load; torch.load = lambda *a, **k: _l(*a, **{"map_location": torch.device(dev), **k})
    from chatterbox.mtl_tts import ChatterboxMultilingualTTS
    m = ChatterboxMultilingualTTS.from_pretrained(device=dev); torch.manual_seed(0)
    kw = {"audio_prompt_path": os.path.join(MACHINE, "voice", "my_voice.wav")} if voice == "cloned" else {}
    gk = {"exaggeration": 0.5 + 0.3 * NAT, "cfg_weight": 0.5 - 0.2 * NAT} if NAT > 0 else {}
    ta.save(out, m.generate(text, language_id="hi", **gk, **kw).cpu(), m.sr)
    if NAT > 0:
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", out, "-af", "highpass=f=70,equalizer=f=3000:t=q:w=1:g=1.5,acompressor=threshold=0.1:ratio=2.5:attack=8:release=120,aecho=0.8:0.88:35:0.12", out + ".p.wav"], check=True); os.replace(out + ".p.wav", out)
    # cut the low noise / mumble Chatterbox sometimes leaves after the last word (both A and B, so the compare is fair)
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", out, "-af", "areverse,silenceremove=start_periods=1:start_threshold=-33dB:start_silence=0.3,areverse", out + ".t.wav"], check=True); os.replace(out + ".t.wav", out)
elif voice == "piper_hi":
    py = os.path.join(DATA, "venv", "bin", "python")
    subprocess.run([py, "-m", "piper", "-m", os.path.join(DATA, "piper", "hi_IN-pratham-medium.onnx"), "-f", out], input=text.encode(), check=True)
elif voice in ("kokoro_hi", "kokoro_hi_m"):
    py = os.path.join(DATA, "venv", "bin", "python")
    code = "import sys,soundfile as sf;from kokoro_onnx import Kokoro;k=Kokoro(sys.argv[1],sys.argv[2]);s,r=k.create(sys.argv[3],voice=sys.argv[5],speed=1.0,lang='hi');sf.write(sys.argv[4],s,r)"
    subprocess.run([py, "-c", code, os.path.join(DATA, "kokoro", "kokoro-v1.0.onnx"), os.path.join(DATA, "kokoro", "voices-v1.0.bin"), text, out, "hm_omega" if voice == "kokoro_hi_m" else "hf_alpha"], check=True)
