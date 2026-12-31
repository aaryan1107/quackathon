"""Builds a held-out set from public data written and labelled by people outside this project.

  wiki    SQuAD 2.0 training split, only articles no earlier set here uses (CC BY-SA 4.0)
  paper   QASPER test split, whole NLP papers. Every annotator agrees on whether it has an answer (CC BY 4.0)
  pairs   PAWS test (Google, free use) and VitaminC test, real Wikipedia revisions (CC BY-SA 3.0)

A private salt orders everything by hash, so nobody picked a question and nobody can rebuild the set from
this file alone. The salt, questions and keys stay in .cache. Only the hash of the result is published.
Needs pyarrow and the raw files in .cache/fresh1/raw.
  python3 bench/fresh/build.py fresh1            # wiki, papers and pairs
  python3 bench/fresh/build.py fresh2 papers     # papers only, none from fresh1, for models trained on SQuAD
"""
import hashlib, json, pathlib, re, secrets, sys

import pyarrow.parquet as pq

CACHE = pathlib.Path(__file__).resolve().parents[2] / ".cache"
RAW, FIRST = CACHE / "fresh1" / "raw", CACHE / "fresh1" / "set.json"
NAME, PAPERS = sys.argv[1], "papers" in sys.argv
DIR = CACHE / NAME
DIR.mkdir(exist_ok=True)
OUT = DIR / "set.json"
if OUT.exists():
    raise SystemExit("The set is locked. Use a new folder for a new set.")
SALT = secrets.token_hex(16)


def rank(text):
    return hashlib.sha256(f"{SALT}{text}".encode()).hexdigest()


def norm(title):
    return re.sub(r"[^a-z0-9]+", " ", title.lower()).strip()


used = {norm(t) for t in json.loads((CACHE / "fresh1" / "used-titles.json").read_text())}


def wiki(articles=15):
    found = {}
    for r in pq.read_table(RAW / "squad-train.parquet").to_pylist():
        a = found.setdefault(r["title"], {"paras": {}, "qs": []})
        para = a["paras"].setdefault(r["context"], len(a["paras"]))
        if para < 40:
            a["qs"].append({"id": r["id"], "q": r["question"].strip(), "gold": [para], "answers": sorted(set(r["answers"]["text"]))})
    docs = []
    for title in sorted(found, key=rank):
        a, name = found[title], title.replace("_", " ")
        paras, qs = list(a["paras"])[:40], sorted(a["qs"], key=lambda q: rank(q["id"]))
        qs = [q for q in qs if q["answers"]][:4] + [q for q in qs if not q["answers"]][:4]
        if norm(name) in used or len(paras) < 20 or len(qs) < 8:
            continue
        docs.append({"kind": "wiki", "title": name, "paras": paras, "content": f"# {name}\n\n" + "\n\n".join(paras), "qs": qs})
        if len(docs) == articles:
            return docs


def papers(each=40, files=("test",), skip=()):
    yes, no = [], []
    for pid, p in [x for f in files for x in json.loads((RAW / f"qasper-{f}-v0.3.json").read_text()).items()]:
        if p["title"] in skip:
            continue
        paras, lines = [], [f"# {p['title']}", p["abstract"]]
        paras.append(p["abstract"])
        for s in p["full_text"]:
            lines.append(f"## {(s['section_name'] or 'Section').replace(' ::: ', ': ')}")
            for x in s["paragraphs"]:
                if x.strip():
                    paras.append(x)
                    lines.append(x)
        doc = {"kind": "paper", "title": p["title"], "paras": paras, "content": "\n\n".join(lines)}
        for qa in p["qas"]:
            got = [a["answer"] for a in qa["answers"]]
            q = {"id": qa["question_id"], "q": qa["question"].strip()}
            if len(got) >= 2 and all(a["unanswerable"] for a in got):
                no.append((doc, {**q, "gold": [], "answers": []}))
            elif not any(a["unanswerable"] for a in got):
                short = [a for a in got if len(a["extractive_spans"]) == 1 and len(a["extractive_spans"][0].split()) <= 12]
                gold = sorted({paras.index(e) for a in got for e in a["evidence"] if e in paras})
                answers = sorted({a["extractive_spans"][0].strip() for a in short})
                if len(short) == len(got) and gold and all(any(s in paras[i] for i in gold) for s in answers):
                    yes.append((doc, {**q, "gold": gold, "answers": answers}))
    picked = {}
    for side in (yes, no):
        for doc, q in sorted(side, key=lambda x: rank(x[1]["id"]))[:each]:
            picked.setdefault(doc["title"], {**doc, "qs": []})["qs"].append(q)
    return list(picked.values())


def tidy(s):
    s = re.sub(r"\s+([,.;:!?%)\]])", r"\1", s.replace("``", '"').replace("''", '"'))
    return re.sub(r"\s+", " ", re.sub(r"([(\[$£€])\s+", r"\1", re.sub(r"\s+('s|n't|'re|'ve|'ll|'d)\b", r"\1", s))).strip()


def pairs():
    paws, vita, seen = {1: [], 0: []}, {}, set()
    for r in sorted(pq.read_table(RAW / "paws-test.parquet").to_pylist(), key=lambda r: rank(f"paws{r['id']}")):
        a, b = tidy(r["sentence1"]), tidy(r["sentence2"])
        if a != b:
            paws[r["label"]].append({"id": f"paws-{r['id']}", "source": "paws", "claim": b, "evidence": a, "label": "same" if r["label"] else "different"})
    rows = [json.loads(line) for line in (RAW / "vitaminc-test.jsonl").open()]
    for r in sorted(rows, key=lambda r: rank(r["unique_id"])):
        if r["revision_type"] != "real" or "\ufffd" in r["claim"] + r["evidence"] or r["page"] in seen or norm(r["page"]) in used:
            continue
        seen.add(r["page"])  # one per page, so pairs are independent
        label = {"SUPPORTS": "same", "REFUTES": "refuted", "NOT ENOUGH INFO": "not_enough"}[r["label"]]
        vita.setdefault(label, []).append({"id": f"vita-{r['unique_id']}", "source": "vitaminc", "claim": tidy(r["claim"]), "evidence": tidy(r["evidence"]), "page": r["page"].replace("_", " "), "label": label})
    return paws[1][:25] + vita["same"][:25] + paws[0][:50] + vita["refuted"][:25] + vita["not_enough"][:25]


if PAPERS:
    docs = papers(60, ("test", "dev"), {d["title"] for d in json.loads(FIRST.read_text())["docs"]})
else:
    docs = wiki() + papers()
out = {"docs": docs, "pairs": [] if PAPERS else pairs()}
data = json.dumps(out, ensure_ascii=False, sort_keys=True)
OUT.write_text(data)
(DIR / "SALT").write_text(SALT)
qs = [q for d in docs for q in d["qs"]]
print({"documents": len(docs), "answerable": sum(bool(q["answers"]) for q in qs), "unanswerable": sum(not q["answers"] for q in qs),
       "true pairs": sum(p["label"] == "same" for p in out["pairs"]), "wrong pairs": sum(p["label"] != "same" for p in out["pairs"])})
print("sha256", hashlib.sha256(data.encode()).hexdigest())
