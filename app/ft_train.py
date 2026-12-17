"""Real fine-tune of F5-Hindi (SPRINGLab, F5TTS_Small) on my clips. Run with tts_lab/f5hindi/.venv python.
   python app/ft_train.py <finetune_dir> <steps>
   reads <dir>/clips.json + clips/*.wav, writes <dir>/run/ (samples/update_N_gen.wav), exports <dir>/model/model.safetensors + meta.json
   stdout: @@TR {json} lines (phase / step+loss / done) for the Cue UI."""
import os, sys, json, math, time, shutil
os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")

def ev(**k): print("@@TR " + json.dumps(k, ensure_ascii=False), flush=True)

def main():
    D, steps = sys.argv[1], int(sys.argv[2])
    clips = [c for c in json.load(open(os.path.join(D, "clips.json"), encoding="utf-8")) if c.get("text", "").strip() and not c.get("skip")]
    if len(clips) < 3: ev(phase="error", msg="kam se kam 3 clips chahiye"); sys.exit(1)
    ev(phase="load", msg="Loading F5-Hindi base model")
    import torch
    from importlib.resources import files
    from omegaconf import OmegaConf
    from hydra.utils import get_class
    from huggingface_hub import hf_hub_download as h
    from datasets import Dataset
    from f5_tts.infer.utils_infer import load_model
    from f5_tts.model import Trainer
    from f5_tts.model.dataset import CustomDataset
    cfg = OmegaConf.load(str(files("f5_tts").joinpath("configs/F5TTS_Small.yaml")))
    ckpt, vocab = h("SPRINGLab/F5-Hindi-24KHz", "model_2500000.safetensors"), h("SPRINGLab/F5-Hindi-24KHz", "vocab.txt")
    dev = "mps" if torch.backends.mps.is_available() else "cpu"
    model = load_model(get_class(f"f5_tts.model.{cfg.model.backbone}"), cfg.model.arch, ckpt, mel_spec_type="vocos", vocab_file=vocab, device=dev)
    model = model.to(torch.float32); model.train()

    ev(phase="data", msg=f"Building dataset from {len(clips)} clips")
    rows = [{"audio_path": os.path.join(D, "clips", c["name"] + ".wav"), "text": c["text"].strip(), "duration": float(c["dur"]) + 0.8} for c in clips]
    ms = dict(target_sample_rate=24000, n_mel_channels=100, hop_length=256, win_length=1024, n_fft=1024, mel_spec_type="vocos")
    ds = CustomDataset(Dataset.from_list(rows), durations=[r["duration"] for r in rows], preprocessed_mel=False, **ms)
    BF = 3000  # frames per batch (~32 s audio), small enough for Mac memory
    frames = sum(r["duration"] * 24000 / 256 for r in rows); bpe = max(1, math.ceil(frames / BF))
    epochs = max(1, math.ceil(steps / bpe)); total = epochs * bpe; every = max(10, total // 5)

    run = os.path.join(D, "run"); shutil.rmtree(run, ignore_errors=True); os.makedirs(run)
    tr = Trainer(model, epochs=epochs, learning_rate=1e-5, num_warmup_updates=max(5, total // 10), save_per_updates=every,
                 keep_last_n_checkpoints=0, checkpoint_path=run, batch_size_per_gpu=BF, batch_size_type="frame", max_samples=8,
                 grad_accumulation_steps=1, max_grad_norm=1.0, logger=None, log_samples=True, last_per_updates=10 ** 9,
                 mel_spec_type="vocos", ema_kwargs=dict(beta=0.99, update_after_step=0, update_every=1))
    log0, t0 = tr.accelerator.log, time.time()
    def log(values, step=None, **k):
        if "loss" in values: ev(phase="train", step=int(step or 0), total=total, loss=round(float(values["loss"]), 4), lr=float(values.get("lr", 0)), sec=round(time.time() - t0, 1))
        return log0(values, step=step, **k)
    tr.accelerator.log = log
    ev(phase="train", step=0, total=total, msg=f"{epochs} epochs x {bpe} batches, sample every {every} steps")
    tr.train(ds, num_workers=1)

    ev(phase="export", msg="Saving trained model")
    from safetensors.torch import save_file
    sd = tr.ema_model.ema_model.state_dict() if hasattr(tr, "ema_model") else tr.accelerator.unwrap_model(tr.model).state_dict()
    sd = {"ema_model." + k: v.detach().to("cpu", torch.float32).contiguous() for k, v in sd.items() if "mel_spec" not in k}
    md = os.path.join(D, "model"); os.makedirs(md, exist_ok=True); save_file(sd, os.path.join(md, "model.safetensors"))
    for f in os.listdir(run):
        if f.endswith(".pt"): os.remove(os.path.join(run, f))
    meta = {"steps": total, "clips": len(clips), "minutes": round(sum(float(c["dur"]) for c in clips) / 60, 2), "at": int(time.time() * 1000), "sec": round(time.time() - t0)}
    json.dump(meta, open(os.path.join(md, "meta.json"), "w")); ev(phase="done", **meta)

if __name__ == "__main__":
    try: main()
    except SystemExit: raise
    except Exception as e: ev(phase="error", msg=f"{type(e).__name__}: {e}"[:300]); raise
