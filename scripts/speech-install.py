"""Installs the local speech model once: uv pip install, then two downloads with their checksums checked.

Listening itself never goes online. Run it with the project's own Python: .venv/bin/python scripts/speech-install.py
"""
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path

spec = json.loads(Path(__file__).with_name("speech-model.json").read_text())
home = Path(os.environ.get("QUACK_SPEECH_DIR") or Path(__file__).parent.parent / ".cache/speech")
home.mkdir(parents=True, exist_ok=True)


def fetch(name, sha256):
    target = home / name
    part = home / (name + ".part")
    subprocess.run(["curl", "--proto", "=https", "-fL", "--progress-bar", "--retry", "3", "-C", "-", "-o", part, f"{spec['source']}/{name}"], check=True)
    with part.open("rb") as data:
        if hashlib.file_digest(data, "sha256").hexdigest() != sha256:
            part.unlink()
            raise SystemExit(f"{name}: checksum mismatch. Nothing was installed. Try again.")
    part.replace(target)
    return target


subprocess.run(["uv", "pip", "install", "--python", sys.executable, *spec["runtime"]], check=True)
detector, recognizer = spec["detector"], spec["recognizer"]
if not (home / detector["file"]).exists():
    fetch(detector["file"], detector["sha256"])
if not (home / recognizer["folder"] / "tokens.txt").exists():
    archive = fetch(recognizer["folder"] + ".tar.bz2", recognizer["sha256"])
    # Unpacked beside its place and moved there last, so an interrupted run never looks finished.
    fresh = home / "unpacking"
    shutil.rmtree(fresh, ignore_errors=True)
    with tarfile.open(archive) as files:
        files.extractall(fresh, filter="data")
    shutil.rmtree(home / recognizer["folder"], ignore_errors=True)
    (fresh / recognizer["folder"]).replace(home / recognizer["folder"])
    shutil.rmtree(fresh, ignore_errors=True)
    archive.unlink()
print("Speech model ready in", home)
