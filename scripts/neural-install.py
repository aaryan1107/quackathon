"""Explicit model installation only. The inference worker never downloads models."""
import hashlib
import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

registry = json.loads(Path(__file__).with_name("neural-models.json").read_text())


def install(spec):
    destination = Path(".cache/pairs") / spec["revision"]
    destination.mkdir(parents=True, exist_ok=True)
    weight = "pytorch_model.bin" if spec["model"].startswith("lytang/") else "model.safetensors"
    for name in (*spec.get("files", ("config.json", "tokenizer_config.json", "tokenizer.json")), weight):
        target = destination / name
        if target.exists():
            continue
        base = spec.get("url") or f"https://huggingface.co/{spec['model']}/resolve/{spec['revision']}"
        url = f"{base}/{name}"
        digest = spec["sha256"] if name == weight else spec.get("digests", {}).get(name)
        part = destination / (name + ".part")
        subprocess.run(["curl", "--proto", "=https", "-fsSL", "--retry", "3", "-C", "-", "-o", part, url], check=True)
        if digest:
            with part.open("rb") as data:
                if hashlib.file_digest(data, "sha256").hexdigest() != digest:
                    part.unlink()
                    raise ValueError(f"digest mismatch: {name}")
        part.replace(target)
    print("Installed", spec["model"], flush=True)


with ThreadPoolExecutor(max_workers=2) as pool:
    list(pool.map(install, registry[sys.argv[1]].values()))
