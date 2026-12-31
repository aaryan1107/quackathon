"""Bounded local ZIP staging for the NotebookLM export. Never extract arbitrary paths."""
import pathlib
import stat
import subprocess
import sys
import tempfile
import zipfile

def stage(archive, target):
    if archive.stat().st_size > 32_000_000:
        raise ValueError("archive too large")
    total = 0
    with zipfile.ZipFile(archive) as package:
        if len(package.infolist()) > 100:
            raise ValueError("too many members")
        for entry in package.infolist():
            path = pathlib.PurePosixPath(entry.filename)
            if (path.is_absolute() or ".." in path.parts or "\\" in entry.filename
                    or ":" in entry.filename or stat.S_ISLNK(entry.external_attr >> 16)):
                raise ValueError("unsafe archive path")
            if entry.is_dir():
                continue
            if path.suffix not in (".jsonl", ".md", ".json") or entry.file_size > 4_000_000:
                raise ValueError("unexpected member")
            total += entry.file_size
            if total > 24_000_000:
                raise ValueError("expanded archive too large")
            if path.suffix == ".jsonl":
                with package.open(entry) as source, (target / path.name).open("xb") as dest:
                    data = source.read(4_000_001)
                    if len(data) != entry.file_size:
                        raise ValueError("size mismatch")
                    dest.write(data)

if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        stage(pathlib.Path(sys.argv[1]), pathlib.Path(directory))
        subprocess.run(["node", "--env-file-if-exists=.env", "--import", "tsx",
                        "scripts/corpus.ts", directory], check=True)
