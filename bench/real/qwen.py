"""Fine-tunes the Qwen3 reranker to pick the conditions and exceptions that belong to an answer.
Local only, no network. Run conditions-dump.ts first.
  .venv/bin/python bench/real/qwen.py train OUT [--limit N]
  .venv/bin/python bench/real/qwen.py score check|held OUT.json [ADAPTER]
  .venv/bin/python bench/real/qwen.py ask ADAPTER "question" page.txt
Works in small batches with rests, waits when macOS reports heat, and stops if that lasts ten minutes."""
import ctypes
import ctypes.util
import json
import random
import sys
import time
from pathlib import Path

import torch
from transformers import AutoModelForCausalLM, AutoTokenizer

ROOT = Path(__file__).resolve().parents[2]
SPEC = json.loads((ROOT / "scripts/neural-models.json").read_text())["full"]["rank"]
BASE = ROOT / ".cache/pairs" / SPEC["revision"]
DATA = ROOT / ".cache/tune"
TASK = "Given a question about a page, judge whether the passage states the answer, or a rule, condition or exception that the answer depends on"
REST = 0.3  # share of the working time spent idle

MAC = sys.platform == "darwin"
DEVICE = "cuda" if torch.cuda.is_available() else "mps" if torch.backends.mps.is_available() else "cpu"
if MAC:
    objc = ctypes.CDLL(ctypes.util.find_library("objc"))
    ctypes.CDLL("/System/Library/Frameworks/Foundation.framework/Foundation")
    for f in (objc.objc_getClass, objc.sel_registerName):
        f.restype, f.argtypes = ctypes.c_void_p, [ctypes.c_char_p]


def send(kind, target, name):
    return ctypes.cast(objc.objc_msgSend, ctypes.CFUNCTYPE(kind, ctypes.c_void_p, ctypes.c_void_p))(target, objc.sel_registerName(name))


INFO = send(ctypes.c_void_p, objc.objc_getClass(b"NSProcessInfo"), b"processInfo") if MAC else None
hottest = 0


def cool(worked):
    """0 is normal, 1 fair, 2 serious, 3 critical."""
    global hottest
    if not MAC:  # heat is only read on macOS
        return
    time.sleep(worked * REST)
    since = time.time()
    while (state := send(ctypes.c_long, INFO, b"thermalState")) >= 2:
        hottest = max(hottest, state)
        print(f"hot ({state}), waiting", flush=True)
        if time.time() - since > 600:
            raise SystemExit("still hot after ten minutes, stopped")
        time.sleep(20)
    hottest = max(hottest, state)


tokenizer = AutoTokenizer.from_pretrained(BASE, local_files_only=True, padding_side="left")
NO, YES = tokenizer.convert_tokens_to_ids(["no", "yes"])


def windows(r, order=None, most=900):
    """Pieces of the page, each read in one pass. A mark follows every sentence, and the score is read there."""
    head = f"{TASK}.\nQuestion: {r['q']}\nPage:"
    pieces, ids, marks, last = [], tokenizer(head).input_ids, [], None
    start = list(ids)
    for i in order if order is not None else range(len(r["units"])):
        u = r["units"][i]
        title = f"\n\n# {u['head']}" if u["slice"] != last else ""
        lead = f"\n({u['lead'][:200]})" if u["lead"] and (title or r["units"][i - 1]["lead"] != u["lead"]) else ""
        new = tokenizer(f"{title}{lead}\n{u['text'][:600]} =>").input_ids
        if marks and len(ids) + len(new) > most:
            pieces.append((ids, marks))
            new = tokenizer(f"\n\n# {u['head']}{lead}\n{u['text'][:600]} =>").input_ids
            ids, marks = list(start), []
        ids, last = ids + new, u["slice"]
        marks.append((len(ids) - 1, i))
    return pieces + [(ids, marks)] if marks else pieces


def read(model, window):
    """How much more likely yes is than no after each sentence."""
    ids, marks = window
    ids = ids + [NO] * (-len(ids) % 128)  # after the last mark, so it changes no score; few sizes keep memory flat
    at = [m for m, _ in marks]
    at += [at[-1]] * (-len(at) % 32)
    inner = model.base_model.model if type(model).__name__.startswith("Peft") else model
    hidden = inner.model(input_ids=torch.tensor([ids], device=DEVICE), use_cache=False).last_hidden_state[0, at]
    out = torch.nn.functional.linear(hidden.float(), inner.lm_head.weight[[NO, YES]].float())
    return out[:, 1] - out[:, 0]


def base():
    if DEVICE == "mps":
        torch.mps.set_per_process_memory_fraction(0.45)  # the Mac has other work to do
    return AutoModelForCausalLM.from_pretrained(BASE, local_files_only=True, dtype=torch.bfloat16).to(DEVICE)


def rows(part):
    return json.loads((DATA / f"cq-{part}.json").read_text())


@torch.inference_mode()
def score(part, out, adapter=None):
    model = base()
    if adapter:
        from peft import PeftModel

        model = PeftModel.from_pretrained(model, adapter).merge_and_unload()
    model.eval()
    scores, began, tokens, worked = [], time.time(), 0, 0.0
    for n, r in enumerate(rows(part)):
        found, t = [-99.0] * len(r["units"]), time.time()
        for w in windows(r):
            tokens += len(w[0])
            for (_, i), s in zip(w[1], read(model, w).tolist()):
                found[i] = round(s, 3)
        worked += time.time() - t
        cool(time.time() - t)
        if DEVICE == "mps":
            torch.mps.empty_cache()
        scores.append(found)
        if n % 50 == 49:
            print(f"{n + 1} questions in {time.time() - began:.0f}s", flush=True)
    Path(out).write_text(json.dumps(scores))
    print(f"{worked / len(scores):.2f}s and {tokens / len(scores):.0f} model tokens a question, hottest state {hottest}")


@torch.inference_mode()
def ask(adapter, question, page):
    """Scores every line of a text file. A line starting with "# " names the section of the lines below it."""
    from peft import PeftModel

    units, head = [], ""
    for line in Path(page).read_text().splitlines():
        if line.startswith("# "):
            head = line[2:].strip()
        elif line.strip():
            units.append({"text": line.strip(), "head": head, "lead": "", "slice": head})
    model = PeftModel.from_pretrained(base(), adapter).merge_and_unload().eval()
    found = [(s, i) for w in windows({"q": question, "units": units}) for (_, i), s in zip(w[1], read(model, w).tolist())]
    for s, i in sorted(found, reverse=True)[:6]:
        if s >= -1:
            print(f"{s:6.2f}  {units[i]['text']}")


def examples(seed):
    """The sections that hold a marked passage, those main would show, and one other. In page order."""
    rng = random.Random(seed)
    made = []
    for r in rows("train"):
        cond = {i for g in r["conditions"] for i in g["units"]}
        good = cond | {i for g in r["evidence"] for i in g["units"]}
        if not good and not r["unanswerable"]:
            continue
        near = [i for i in r["ranked"]["candidates"][:2] + r["ranked"]["near"][:2] if i >= 0]
        want = list(dict.fromkeys(r["units"][i]["slice"] for i in [*sorted(cond), *sorted(good), *near, rng.randrange(len(r["units"]))]))[:5]
        for ids, marks in windows(r, [i for i, u in enumerate(r["units"]) if u["slice"] in want], 700)[:2]:
            made.append((ids, marks, [float(i in good) for _, i in marks], [2.0 if i in cond else 1.0 for _, i in marks]))
    rng.shuffle(made)
    return made


def train(out, limit=None):
    """Saves every 50 steps and carries on from there if run again."""
    from peft import LoraConfig, PeftModel, get_peft_model

    torch.manual_seed(1)
    saved = Path(out) / "adapter_config.json"
    if saved.exists():
        model = PeftModel.from_pretrained(base(), out, is_trainable=True)
    else:
        model = get_peft_model(base(), LoraConfig(r=16, lora_alpha=32, lora_dropout=0.05, target_modules=["q_proj", "k_proj", "v_proj", "o_proj"], task_type="CAUSAL_LM"))
    model.enable_input_require_grads()
    model.gradient_checkpointing_enable({"use_reentrant": False})  # slower, a fraction of the memory
    model.train()
    parts = [p for p in model.parameters() if p.requires_grad]
    optimizer = torch.optim.AdamW(parts, lr=2e-4, weight_decay=0.01)
    made = examples(1)[:limit]
    steps = len(made) // 4
    print(f"{len(made)} windows, {sum(len(m[0]) for m in made)} tokens, {sum(map(len, (m[1] for m in made)))} sentences, {sum(sum(m[2]) for m in made):.0f} marked, {steps} steps", flush=True)
    state = Path(out) / "optimizer.pt"
    start = int((Path(out) / "step").read_text()) if (Path(out) / "step").exists() else 0
    if state.exists():
        optimizer.load_state_dict(torch.load(state, map_location=DEVICE, weights_only=True))
    began, seen = time.time(), []

    def save(done):
        model.save_pretrained(out)
        torch.save(optimizer.state_dict(), state)
        (Path(out) / "step").write_text(str(done))

    for step in range(start, steps):
        for g in optimizer.param_groups:
            g["lr"] = 2e-4 * min(1, (step + 1) / 20) * (1 - 0.9 * step / steps)
        for ids, marks, y, w in made[step * 4 : step * 4 + 4]:
            t = time.time()
            said = read(model, (ids, marks))
            pad = [0.0] * (len(said) - len(y))
            y, w, real = torch.tensor(y + pad, device=DEVICE), torch.tensor(w + pad, device=DEVICE), len(y)
            loss = torch.nn.functional.binary_cross_entropy_with_logits(said, y, weight=w, pos_weight=torch.tensor(3.0, device=DEVICE), reduction="sum") / real
            (loss / 4).backward()
            seen.append(loss.item())
            cool(time.time() - t)
        torch.nn.utils.clip_grad_norm_(parts, 1.0)
        optimizer.step()
        optimizer.zero_grad()
        if DEVICE == "mps":
            torch.mps.empty_cache()
        if step % 10 == 9 or step == steps - 1:
            print(f"step {step + 1}/{steps} loss {sum(seen[-80:]) / len(seen[-80:]):.3f} {time.time() - began:.0f}s, {torch.mps.driver_allocated_memory() / 1e9 if DEVICE == "mps" else 0:.1f} GB, hottest {hottest}", flush=True)
        if step % 50 == 49:
            save(step + 1)
    save(steps)


if __name__ == "__main__":
    mode, *rest = sys.argv[1:]
    if mode == "ask":
        ask(*rest)
    elif mode == "score":
        score(*rest)
    else:
        train(rest[0], int(rest[2]) if len(rest) > 2 else None)
