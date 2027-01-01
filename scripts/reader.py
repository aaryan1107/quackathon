"""Two extractive readers. For each passage: how strongly both hold that its own words answer the question.

Input and output are newline-delimited JSON over private pipes. A reader can only point at words that are there.
"""
import json
import sys
from pathlib import Path

import torch
from transformers import AutoModelForQuestionAnswering, AutoTokenizer

spec = json.loads(Path(__file__).with_name("neural-models.json").read_text())["reader"]
torch.set_num_threads(4)
device = "mps" if torch.backends.mps.is_available() else "cpu"
# Half precision is twice as fast on the graphics chip and moves a score by less than 0.1.
half = torch.float16 if device == "mps" else torch.float32
LONGEST = 30


def load(task):
    directory = Path(".cache/pairs") / spec[task]["revision"]
    tokenizer = AutoTokenizer.from_pretrained(directory, local_files_only=True)
    model = AutoModelForQuestionAnswering.from_pretrained(directory, local_files_only=True, dtype=half, use_safetensors=True)
    return tokenizer, model.eval().to(device)


readers = [load("first"), load("second")]


@torch.inference_mode()
def read(reader, question, passages):
    """The best span inside the quote, against 'no answer'. The lines around the quote are read but cannot be the answer."""
    tokenizer, model = reader
    texts = [p["before"] + p["text"] + p["after"] for p in passages]
    inputs = tokenizer([question] * len(texts), texts, padding=True, return_tensors="pt", return_offsets_mapping=True)
    if inputs.input_ids.size(1) > 512:
        raise ValueError("reader token limit")
    offsets = inputs.pop("offset_mapping")
    tokens = int(inputs.attention_mask.sum())
    output = model(**inputs.to(device))
    starts, ends = output.start_logits.float().cpu(), output.end_logits.float().cpu()
    found = []
    for i, p in enumerate(passages):
        low, high = len(p["before"]), len(p["before"]) + len(p["text"])
        inside = [n for n, s in enumerate(inputs.sequence_ids(i)) if s == 1 and low <= offsets[i][n][0] < offsets[i][n][1] <= high]
        if not inside:
            found.append((-99.0, ""))
            continue
        a, b = inside[0], inside[-1] + 1
        spans = starts[i, a:b, None] + ends[i, None, a:b]
        allowed = torch.ones_like(spans, dtype=torch.bool).triu().tril(LONGEST - 1)
        best, at = spans.masked_fill(~allowed, float("-inf")).flatten().max(0)
        s, e = divmod(int(at), b - a)
        found.append((float(best - starts[i, 0] - ends[i, 0]), texts[i][offsets[i][a + s][0] : offsets[i][a + e][1]]))
    return found, tokens


# A question may carry a page of background. Its opening is enough, and leaves room for the passage.
for line in sys.stdin:
    request = json.loads(line)
    results = [read(r, request["question"][:700], request["passages"]) for r in readers]
    (first, n1), (second, n2) = results
    scores = [[a[0], b[0]] for a, b in zip(first, second)]
    print(json.dumps({"scores": scores, "answers": [b[1] for b in second], "tokens": n1 + n2}, allow_nan=False), flush=True)
