"""Single-model worker. Input and output are newline-delimited JSON over private pipes."""
import json
import sys
from pathlib import Path

import torch
from transformers import AutoModelForCausalLM, AutoModelForSeq2SeqLM, AutoModelForSequenceClassification, AutoTokenizer

profile, task = sys.argv[1:]
spec = json.loads(Path(__file__).with_name("neural-models.json").read_text())[profile][task]
directory = Path(".cache/pairs") / spec["revision"]
compact = profile == "compact"
rank = task == "rank"
torch.set_num_threads(4)
device = "mps" if not compact and torch.backends.mps.is_available() else "cpu"
tokenizer = AutoTokenizer.from_pretrained(directory, local_files_only=True)
factory = AutoModelForSequenceClassification if compact else AutoModelForCausalLM if rank else AutoModelForSeq2SeqLM
model = factory.from_pretrained(directory, local_files_only=True, weights_only=True, dtype="auto").eval().to(device)
if rank and not compact:
    tokenizer.padding_side = "left"


@torch.inference_mode()
def score(query, texts):
    against = None  # how likely each passage is to contradict the claim, where the model says so
    if compact:
        repeated = [query] * len(texts)
        inputs = tokenizer(*(repeated, texts) if rank else (texts, repeated), padding=True, return_tensors="pt")
    elif rank:
        prompts = [
            "<|im_start|>system\nJudge whether the Document meets the requirements based on the Query "
            'and the Instruct provided. Note that the answer can only be "yes" or "no".<|im_end|>\n'
            "<|im_start|>user\n<Instruct>: Given a web search query, retrieve relevant passages that answer the query"
            f"\n<Query>: {query}\n<Document>: {text}<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n"
            for text in texts
        ]
        inputs = tokenizer(prompts, padding=True, return_tensors="pt")
    else:
        prompts = [f"predict: {text}{tokenizer.eos_token}{query}" for text in texts]
        inputs = tokenizer(prompts, padding=True, return_tensors="pt")
    if inputs.input_ids.size(1) > (512 if compact else 1024):
        raise ValueError("pair token limit")
    tokens = int(inputs.attention_mask.sum())
    inputs = inputs.to(device)
    if compact:
        logits = model(**inputs).logits
        chances = logits.softmax(-1)
        scores = logits[:, 0].sigmoid() if rank else chances[:, model.config.label2id["entailment"]]
        against = None if rank else chances[:, model.config.label2id["contradiction"]].tolist()
    elif rank:
        logits = model(**inputs, use_cache=False, logits_to_keep=1).logits[:, -1].float()
        scores = logits[:, tokenizer.convert_tokens_to_ids(["no", "yes"])].softmax(-1)[:, 1]
    else:
        start = torch.zeros((len(texts), 1), dtype=torch.long, device=device)
        logits = model(**inputs, decoder_input_ids=start, use_cache=False).logits[:, 0].float()
        scores = logits[:, [3, 209]].softmax(-1)[:, 1]
        tokens += len(texts)
    return {"scores": scores.tolist(), "tokens": tokens, **({"against": against} if against else {})}


for line in sys.stdin:
    print(json.dumps(score(**json.loads(line)), allow_nan=False), flush=True)
