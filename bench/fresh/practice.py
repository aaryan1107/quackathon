"""Practice questions for engine work, never a test: QASPER training papers (CC BY 4.0) that no locked set uses.

Answers are explanations, lists and short phrases. Keys are the sentences that hold the spans an annotator marked,
or, for answers in the annotator's own words, the marked paragraphs. Questions with "borrowed" come from a similar
paper and name something this paper never mentions. Nobody has checked that the paper does not answer them.
Also writes the hashed titles of every locked document, so other practice data can leave them out.
  python3 bench/fresh/practice.py
"""
import collections, hashlib, json, math, pathlib, re

CACHE = pathlib.Path(__file__).resolve().parents[2] / ".cache"
norm = lambda t: re.sub(r"[^a-z0-9]+", " ", t.lower()).strip()
words = lambda t: set(w for w in norm(t).split() if len(w) > 3)
locked = {norm(d["title"]) for f in CACHE.glob("fresh*/set.json") for d in json.loads(f.read_text())["docs"]}
OUT = CACHE / "practice"
OUT.mkdir(exist_ok=True)
(OUT / "locked-titles.sha256.json").write_text(json.dumps(sorted(hashlib.sha256(t.encode()).hexdigest() for t in locked)))

docs = []
for p in json.loads((CACHE / "fresh1/raw/qasper-train-v0.3.json").read_text()).values():
    paras = [p["abstract"]] + [x for s in p["full_text"] for x in s["paragraphs"] if x.strip()]
    lines = [f"# {p['title']}", p["abstract"]]
    for s in p["full_text"]:
        lines += [f"## {(s['section_name'] or 'Section').replace(' ::: ', ': ')}"] + [x for x in s["paragraphs"] if x.strip()]
    content = "\n\n".join(lines)
    if norm(p["title"]) in locked or len(content) > 64000:
        continue
    qs = []
    for qa in p["qas"]:
        got = [a["answer"] for a in qa["answers"]]
        q = {"id": qa["question_id"], "q": qa["question"].strip()}
        if all(a["unanswerable"] for a in got):
            qs.append({**q, "type": "unanswerable", "answers": [], "keys": [], "gold": []})
        elif not any(a["unanswerable"] or a["yes_no"] is not None for a in got):
            gold = sorted({paras.index(e) for a in got for e in a["evidence"] if e in paras})
            spans = [s.strip() for a in got for s in a["extractive_spans"] if s.strip()]
            keys = [s for i in gold for s in re.split(r"(?<=[.!?])\s+(?=[A-Z\[(])", paras[i]) if any(x in s for x in spans)]
            kind = "explanation" if not spans else "list" if any(len(a["extractive_spans"]) > 1 for a in got) else "phrase" if max(len(s.split()) for s in spans) <= 12 else "explanation"
            if gold and (keys or not spans):
                qs.append({**q, "type": kind, "answers": sorted({a["free_form_answer"] for a in got if a["free_form_answer"]} | set(spans)), "keys": list(dict.fromkeys(keys)), "gold": gold})
    docs.append({"title": p["title"], "content": content, "paras": paras, "qs": qs})

seen = collections.Counter(w for d in docs for w in words(d["content"]))
rare = lambda w: math.log(len(docs) / (1 + seen[w]))
subject = [words(d["title"] + " " + d["paras"][0]) for d in docs]
for i, d in enumerate(docs):
    want = sum(q["type"] != "unanswerable" for q in d["qs"]) - sum(q["type"] == "unanswerable" for q in d["qs"])
    have, own = words(d["content"]), []
    for j in sorted((j for j in range(len(docs)) if j != i), key=lambda j: -sum(rare(w) for w in subject[i] & subject[j]))[:15]:
        for q in docs[j]["qs"]:
            asked = words(q["q"])
            if q["type"] not in ("unanswerable", "borrowed") and asked & have and any(w not in have and rare(w) > 2 for w in asked) and len(own) < want:
                own.append({"id": f"{q['id']}-in-{i}", "q": q["q"], "type": "borrowed", "answers": [], "keys": [], "gold": []})
    d["add"] = own
for d in docs:
    d["qs"] += d.pop("add")
docs = [d for d in docs if d["qs"]]
assert all(k in d["content"] for d in docs for q in d["qs"] for k in q["keys"])
(OUT / "explain.json").write_text(json.dumps({"docs": docs}, ensure_ascii=False))
print(len(docs), "papers", dict(collections.Counter(q["type"] for d in docs for q in d["qs"])))
