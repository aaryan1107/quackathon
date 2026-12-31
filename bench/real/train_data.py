"""Builds tuning and held-out pages from two public datasets, in .cache/tune. Needs pyarrow.

  wiki   SQuAD 2.0 training split, from Hugging Face (rajpurkar/squad_v2, CC BY-SA 4.0). None of these
         articles are in the 26 used by data.mjs, which come from the validation split.
  slack  The Slack part of QAConv (salesforce/QAConv, dataset released under CC0): public Python and Racket
         help channels with the names replaced, and questions about them.

A hash picks the pages, their part and their questions. Nothing here is stored in this repository.
  python3 bench/real/train_data.py
"""
import hashlib, io, json, pathlib, urllib.request, zipfile

import pyarrow.parquet as pq

DIR = pathlib.Path(__file__).resolve().parents[2] / ".cache" / "tune"
DIR.mkdir(parents=True, exist_ok=True)
SQUAD = "https://huggingface.co/datasets/rajpurkar/squad_v2/resolve/main/squad_v2/train-00000-of-00001.parquet"
QACONV = "https://raw.githubusercontent.com/salesforce/QAConv/HEAD/dataset/QAConv-V1.1.zip"


def fetch(url, name):
    path = DIR / name
    if not path.exists():
        with urllib.request.urlopen(url, timeout=300) as r:
            path.write_bytes(r.read())
    return path


def rank(text):
    return hashlib.sha256(f"quacklens-tune-1{text}".encode()).hexdigest()


def pick(qs, yes, no):
    qs = sorted(qs, key=lambda q: rank(q["id"]))
    return [q for q in qs if q["answers"]][:yes] + [q for q in qs if not q["answers"]][:no]


def split(pages, parts):
    """parts: name -> how many pages. Pages are whole, so no text is in two parts."""
    pages = sorted(pages, key=lambda p: rank(p["title"]))
    out, at = {}, 0
    for name, n in parts.items():
        out[name] = pages[at : at + n]
        at += n
    return out


def wiki():
    articles = {}
    for r in pq.read_table(fetch(SQUAD, "squad-train.parquet")).to_pylist():
        a = articles.setdefault(r["title"], {"paras": {}, "qs": []})
        para = a["paras"].setdefault(r["context"], len(a["paras"]))
        if para < 40:  # about 5,000 tokens, like the articles in data.mjs
            a["qs"].append({"id": r["id"], "q": r["question"].strip(), "para": para, "answers": sorted(set(r["answers"]["text"]))})
    pages = []
    for title, a in articles.items():
        title, paras, qs = title.replace("_", " "), list(a["paras"])[:40], pick(a["qs"], 4, 4)
        if len(paras) >= 20 and len(qs) == 8:
            pages.append({"title": title, "paras": paras, "qs": qs, "content": f"# {title}\n\n" + "\n\n".join(paras)})
    return split(pages, {"train": 90, "check": 30, "sealed": 40})


def slack():
    with zipfile.ZipFile(fetch(QACONV, "qaconv.zip")) as z:
        load = lambda name: json.load(io.TextIOWrapper(z.open(f"QAConv-V1.1/{name}.json"), "utf8"))
        segments, asked = load("article_segment"), load("trn") + load("val") + load("tst")
    # Consecutive pieces of one channel make a page, as a channel export would.
    number = lambda k: int(k.split("-")[1])
    keys = sorted((k for k in segments if k.startswith("openslack-")), key=number)
    channel = lambda k: segments[k]["seg_dialog"][0]["id"].split("-")[1]
    names = {"pythondevhelp": "Python help channel", "racketgeneral": "Racket general channel"}
    questions = {}
    for q in asked:
        if q["article_segment_id"].startswith("openslack-") and not q["QG"]:  # written by people
            questions.setdefault(q["article_segment_id"], []).append(q)
    blocks = {}
    for k in keys:
        blocks.setdefault((channel(k), number(k) // 20), []).append(k)
    pages = []
    for (chan, n), ks in blocks.items():
        paras, seen, qs = [], set(), []
        for k in ks:
            lines = [f"**{m['speaker']}:** {m['text']}" for m in segments[k]["seg_dialog"] if not (m["id"] in seen or seen.add(m["id"]))]
            paras.append("\n\n".join(lines))
            for q in questions.get(k, []):
                qs.append({"id": q["id"], "q": q["question"].strip(), "para": len(paras) - 1, "answers": q["answers"]})
        title = f"{names[chan]}, part {n}"
        pages.append({"title": names[chan], "part": title, "paras": paras, "qs": qs, "content": f"# {names[chan]}\n\n" + "\n\n".join(paras)})
    pages = [p for p in pages if len(p["paras"]) >= 10]
    # Few of these questions were written to have no answer, so each page also borrows four from other pages.
    order = sorted(pages, key=lambda p: rank(p["part"]))
    third = {"train": order[:120], "check": order[120:160], "sealed": order[160:]}
    for part in third.values():
        chosen = [pick(p["qs"], 4, 4) for p in part]
        for i, p in enumerate(part):
            donors = [q for step in (1, 2, 3, 5) for q in chosen[(i + step) % len(part)][:1] if q["answers"]]
            low = p["content"].lower()
            borrowed = [{**q, "id": f"{q['id']}@{i}", "answers": [], "borrowed": True, "para": None} for q in donors if not any(a.lower() in low for a in q["answers"])]
            p["qs"] = chosen[i] + borrowed
    return third


for name, parts in (("wiki", wiki()), ("slack", slack())):
    for part, pages in parts.items():
        (DIR / f"{name}-{part}.json").write_text(json.dumps(pages))
        qs = [q for p in pages for q in p["qs"]]
        print(name, part, len(pages), "pages,", sum(bool(q["answers"]) for q in qs), "answerable,", sum(not q["answers"] and not q.get("borrowed") for q in qs), "written to have no answer,", sum(bool(q.get("borrowed")) for q in qs), "borrowed")
