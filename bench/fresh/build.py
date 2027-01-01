"""Builds a held-out set from public data written and labelled by people outside this project.

  wiki    SQuAD 2.0 training split, only articles no earlier set here uses (CC BY-SA 4.0)
  paper   QASPER test split, whole NLP papers. Every annotator agrees on whether it has an answer (CC BY 4.0)
  pairs   PAWS test (Google, free use) and VitaminC test, real Wikipedia revisions (CC BY-SA 3.0)

A private salt orders everything by hash, so nobody picked a question and nobody can rebuild the set from
this file alone. The salt, questions and keys stay in .cache. Only the hash of the result is published.
Needs pyarrow and the raw files in .cache/fresh1/raw.
  python3 bench/fresh/build.py fresh1            # wiki, papers and pairs
  python3 bench/fresh/build.py fresh2 papers     # papers only, none from fresh1, for models trained on SQuAD
  python3 bench/fresh/build.py fresh3 final      # for one last check: QASPER training papers, IBM support pages
                                                 # (TechQA, Apache 2.0) and new pairs, nothing from an earlier set
  python3 bench/fresh/build.py fresh4 final short # the same again, without questions over 300 characters, which the product refuses
  python3 bench/fresh/build.py fresh5 claims      # claim pairs only, 300 true and 600 wrong, for a check that may change a verdict
  python3 bench/fresh/build.py fresh6 last        # QASPER test and dev papers nobody has used, with a second group of
                                                 # unanswerable questions borrowed from a similar paper ("borrowed")
  python3 bench/fresh/build.py practice-claims claims rest  # not a test: other claim pairs, for work on the engine
  python3 bench/fresh/build.py practice rest      # not a test: the training papers that no locked set uses, for work on the engine
"""
import collections, hashlib, json, math, pathlib, re, secrets, sys

import pyarrow.parquet as pq

CACHE = pathlib.Path(__file__).resolve().parents[2] / ".cache"
RAW, FIRST = CACHE / "fresh1" / "raw", CACHE / "fresh1" / "set.json"
NAME, PAPERS, FINAL, SHORT, REST, CLAIMS, LAST = sys.argv[1], *(x in sys.argv for x in ("papers", "final", "short", "rest", "claims", "last"))
SHORT = SHORT or LAST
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


def papers(most=(40, 40), files=("test",), skip=(), annotators=2, longest=10**9):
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
        if len(doc["content"]) > longest:
            continue
        for qa in p["qas"]:
            got = [a["answer"] for a in qa["answers"]]
            q = {"id": qa["question_id"], "q": qa["question"].strip()}
            if SHORT and len(q["q"]) > 300:
                continue
            if len(got) >= annotators and all(a["unanswerable"] for a in got):
                no.append((doc, {**q, "gold": [], "answers": []}))
            elif not any(a["unanswerable"] for a in got):
                short = [a for a in got if len(a["extractive_spans"]) == 1 and len(a["extractive_spans"][0].split()) <= 12]
                gold = sorted({paras.index(e) for a in got for e in a["evidence"] if e in paras})
                answers = sorted({a["extractive_spans"][0].strip() for a in short})
                if len(short) == len(got) and gold and all(any(s in paras[i] for i in gold) for s in answers):
                    yes.append((doc, {**q, "gold": gold, "answers": answers}))
    picked = {}
    for side, each in zip((yes, no), most):
        for doc, q in sorted(side, key=lambda x: rank(x[1]["id"]))[:each]:
            picked.setdefault(doc["title"], {**doc, "qs": []})["qs"].append(q)
    return list(picked.values())


def borrow(docs, want=60):
    """Questions from a similar paper that name something this paper never mentions. Nobody has checked that the paper does not answer them."""
    words = lambda s: {w for w in norm(s).split() if len(w) > 3}
    pool = [p for f in ("test", "dev") for p in json.loads((RAW / f"qasper-{f}-v0.3.json").read_text()).values()]
    seen = collections.Counter(w for p in pool for w in words(p["abstract"] + " ".join(x for s in p["full_text"] for x in s["paragraphs"])))
    rare = lambda w: math.log(len(pool) / (1 + seen[w]))
    subject, given, taken = {p["title"]: words(p["title"] + " " + p["abstract"]) for p in pool}, 0, set()
    for d in sorted(docs, key=lambda d: rank(d["title"])):
        have = words(d["content"])
        for p in sorted((p for p in pool if p["title"] != d["title"]), key=lambda p: -sum(rare(w) for w in subject[d["title"]] & subject[p["title"]]))[:15]:
            found = [qa for qa in sorted(p["qas"], key=lambda qa: rank(qa["question_id"])) if qa["question_id"] not in taken and len(qa["question"]) <= 300
                     and not any(a["answer"]["unanswerable"] for a in qa["answers"]) and words(qa["question"]) & have
                     and any(w not in have and rare(w) > 2 for w in words(qa["question"]))]
            if found:
                taken.add(found[0]["question_id"])
                d["qs"].append({"id": f"{found[0]['question_id']}-borrowed", "q": found[0]["question"].strip(), "gold": [], "answers": [], "borrowed": True})
                given += 1
                break
        if given == want:
            return docs
    return docs


def support(want=40, skip=()):
    """Support pages with a short answer copied from the page. TechQA names no page for its unanswerable questions, so none are used."""
    docs = {}
    for r in sorted(json.loads((RAW / "techqa.json").read_text()), key=lambda r: rank(r["id"])):
        if r["is_impossible"] or len(r["contexts"]) != 1 or len(r["question"]) > (300 if SHORT else 400) or len(r["answer"].split()) > 25:
            continue
        name, page = r["contexts"][0]["filename"], r["contexts"][0]["text"]
        paras = [x.strip() for x in page.split("\n") if x.strip()]
        gold = [i for i, x in enumerate(paras) if r["answer"].strip() in x]
        if gold and len(page) < 60000 and name not in docs and paras[0][:120] not in skip:
            title = paras[0][:120]
            docs[name] = {"kind": "support", "title": title, "paras": paras, "content": "\n\n".join(paras), "qs": [{"id": r["id"], "q": re.sub(r"\s+", " ", r["question"]).strip(), "gold": gold, "answers": [r["answer"].strip()]}]}
    return list(docs.values())[:want]


def tidy(s):
    s = re.sub(r"\s+([,.;:!?%)\]])", r"\1", s.replace("``", '"').replace("''", '"'))
    return re.sub(r"\s+", " ", re.sub(r"([(\[$£€])\s+", r"\1", re.sub(r"\s+('s|n't|'re|'ve|'ll|'d)\b", r"\1", s))).strip()


def pairs(old=(), most=(25, 25, 50, 25, 25)):
    paws, vita, seen = {1: [], 0: []}, {}, {norm(p["page"]) for p in old if "page" in p}
    bag = lambda s: " ".join(sorted(norm(s).split()))  # PAWS pairs are often the same words in another order
    before, known = {p["id"] for p in old}, {bag(p[k]) for p in old for k in ("claim", "evidence")} if CLAIMS else set()
    for r in sorted(pq.read_table(RAW / "paws-test.parquet").to_pylist(), key=lambda r: rank(f"paws{r['id']}")):
        a, b = tidy(r["sentence1"]), tidy(r["sentence2"])
        if a != b and f"paws-{r['id']}" not in before and not {bag(a), bag(b)} & known:
            paws[r["label"]].append({"id": f"paws-{r['id']}", "source": "paws", "claim": b, "evidence": a, "label": "same" if r["label"] else "different"})
    rows = [json.loads(line) for line in (RAW / "vitaminc-test.jsonl").open()]
    for r in sorted(rows, key=lambda r: rank(r["unique_id"])):
        if r["revision_type"] != "real" or "\ufffd" in r["claim"] + r["evidence"] or norm(r["page"]) in seen or norm(r["page"]) in used:
            continue
        seen.add(norm(r["page"]))  # one per page, so pairs are independent
        label = {"SUPPORTS": "same", "REFUTES": "refuted", "NOT ENOUGH INFO": "not_enough"}[r["label"]]
        vita.setdefault(label, []).append({"id": f"vita-{r['unique_id']}", "source": "vitaminc", "claim": tidy(r["claim"]), "evidence": tidy(r["evidence"]), "page": r["page"].replace("_", " "), "label": label})
    return [p for side, n in zip((paws[1], vita["same"], paws[0], vita["refuted"], vita["not_enough"]), most) for p in side[:n]]


# Every set locked before this one. Nothing from them is used again.
earlier = [json.loads(f.read_text()) for f in sorted(CACHE.glob("fresh*/set.json"))] if PAPERS or FINAL or REST or CLAIMS or LAST else []
titles = {d["title"] for s in earlier for d in s["docs"]}
if CLAIMS:
    docs = []
elif LAST:
    # Also leaves out every paper that work on the engine has read, by title, whichever dataset it came from.
    avoid = {norm(t) for t in titles} | {norm(t) for t in json.loads((CACHE / "practice" / "engine-titles.json").read_text())}
    skip = {p["title"] for f in ("test", "dev") for p in json.loads((RAW / f"qasper-{f}-v0.3.json").read_text()).values() if norm(p["title"]) in avoid}
    docs = borrow(papers((120, 40), ("test", "dev"), skip, 1, 64000))
elif REST:
    docs = papers((10**9, 10**9), ("train",), titles, 1, 64000)
elif FINAL:
    docs = papers((120, 90) if SHORT else (100, 100), ("train",), titles, 1, 64000) + support(40, titles)  # what the answering model can read whole
elif PAPERS:
    docs = papers((60, 60), ("test", "dev"), titles)
else:
    docs = wiki() + papers()
out = {"docs": docs, "pairs": pairs([p for s in earlier for p in s["pairs"]], (150, 150, 300, 150, 150)) if CLAIMS else [] if PAPERS or REST or LAST else pairs([p for s in earlier for p in s["pairs"]])}
data = json.dumps(out, ensure_ascii=False, sort_keys=True)
OUT.write_text(data)
(DIR / "SALT").write_text(SALT)
qs = [q for d in docs for q in d["qs"]]
print({"documents": len(docs), "answerable": sum(bool(q["answers"]) for q in qs), "unanswerable": sum(not q["answers"] for q in qs),
       "true pairs": sum(p["label"] == "same" for p in out["pairs"]), "wrong pairs": sum(p["label"] != "same" for p in out["pairs"])})
print("sha256", hashlib.sha256(data.encode()).hexdigest())
