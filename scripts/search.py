"""Orders the passages of a page for a question: by meaning, then a closer look at the best of them.

Input and output are newline-delimited JSON over private pipes. An order is not a claim that a passage answers.
"""
import hashlib
import json
import sys
from pathlib import Path

import torch
from transformers import AutoModel, AutoModelForSequenceClassification, AutoTokenizer

registry = json.loads(Path(__file__).with_name("neural-models.json").read_text())["search"]
torch.set_num_threads(4)
device = "mps" if torch.backends.mps.is_available() else "cpu"
ASKED = "Represent this sentence for searching relevant passages: "
# Half precision is twice as fast on the graphics chip and moves a score by less than 0.02.
half = torch.float16 if device == "mps" else torch.float32
CLOSER = 40  # passages each ranking may send to the closer look
known = {}  # vectors by content. They live as long as this process and are never written to disk.


def load(task, kind, **extra):
    directory = Path(".cache/pairs") / registry[task]["revision"]
    tokenizer = AutoTokenizer.from_pretrained(directory, local_files_only=True)
    model = kind.from_pretrained(directory, local_files_only=True, dtype=half, use_safetensors=True, **extra)
    return tokenizer, model.eval().to(device)


embedder = load("embed", AutoModel, add_pooling_layer=False)
ranker = load("closer", AutoModelForSequenceClassification)
used = 0


def batches(pair, texts, first=None, size=32, limit=320):
    """Runs similar lengths together, and gives results back in the order asked."""
    global used
    tokenizer, model = pair
    order = sorted(range(len(texts)), key=lambda i: len(texts[i]))
    out = [None] * len(texts)
    for start in range(0, len(order), size):
        part = order[start : start + size]
        chosen = [texts[i] for i in part]
        inputs = tokenizer([first] * len(part), chosen, truncation="only_second", padding=True, max_length=limit, return_tensors="pt") if first else tokenizer(chosen, truncation=True, padding=True, max_length=limit, return_tensors="pt")
        used += int(inputs.attention_mask.sum())
        output = model(**inputs.to(device))
        rows = torch.nn.functional.normalize(output.last_hidden_state[:, 0], dim=1) if first is None else output.logits[:, -1]
        for i, row in zip(part, rows.float().cpu()):
            out[i] = row
    return out


def vectors(texts):
    keys = [hashlib.sha256(t.encode()).digest() for t in texts]
    new = {k: t for k, t in zip(keys, texts) if k not in known}
    if new:
        if len(known) > 50000:
            known.clear()
            new = dict(zip(keys, texts))
        known.update(zip(new, batches(embedder, list(new.values()))))
    return torch.stack([known[k] for k in keys])


def ranks(scores):
    place = [0] * len(scores)
    for n, i in enumerate(sorted(range(len(scores)), key=lambda i: -scores[i])):
        place[i] = n
    return place


@torch.inference_mode()
def search(question, passages, words):
    """words is the word ranker's score for each passage. The three orders are added up by reciprocal rank.
    The closer look counts double and the words half, which did best across all kinds of practice page."""
    headed = [f"{p['head']}. {p['text']}" if p["head"] else p["text"] for p in passages]
    asked = batches(embedder, [ASKED + question])[0]
    by_word, by_meaning = ranks(words), ranks((vectors(headed) @ asked).tolist())
    close = [i for i in range(len(passages)) if min(by_word[i], by_meaning[i]) < CLOSER]
    # The brackets show the ranker which sentence is meant. It was tuned on passages marked this way.
    whole = [" ".join(filter(None, [f"{p['head']}." if p["head"] else "", p["before"], f"[ {p['text']} ]", p["after"]])) for p in (passages[i] for i in close)]
    closer = [float(x) for x in batches(ranker, whole, question)]
    looked = dict(zip(close, ranks(closer)))
    given = dict(zip(close, closer))
    order = [0.5 / (61 + by_word[i]) + 1 / (61 + by_meaning[i]) + 2 / (61 + looked.get(i, len(passages))) for i in range(len(passages))]
    return order, [given.get(i) for i in range(len(passages))]


# A question may carry a page of background. Its opening is enough, and leaves room for the passage.
for line in sys.stdin:
    request = json.loads(line)
    used = 0
    scores, closer = search(request["question"][:700], request["passages"], request["words"])
    print(json.dumps({"scores": scores, "closer": closer, "tokens": used}, allow_nan=False), flush=True)
