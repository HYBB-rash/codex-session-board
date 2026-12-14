"""Offline CPU decode for just the two fixed, ASCII-only lab prompts."""

import itertools
import json
import re
import struct
import sys
from pathlib import Path

import numpy as np

model = json.loads(Path("tokenizer.json").read_bytes())["model"]
ranks = {tuple(pair.split()): i for i, pair in enumerate(model["merges"])}
words = {i: word for word, i in model["vocab"].items()}


def encode(text):
    result = []
    for piece in re.findall(r" ?[a-zA-Z]+|[,.?]|\n", text):
        tokens = list(piece.replace(" ", "Ġ").replace("\n", "Ċ"))
        while len(tokens) > 1:
            rank, i = min(
                (ranks.get((a, b), 10**6), i) for i, (a, b) in enumerate(itertools.pairwise(tokens))
            )
            if rank == 10**6:
                break
            tokens[i : i + 2] = [tokens[i] + tokens[i + 1]]
        result.extend(model["vocab"][token] for token in tokens)
    assert decode(result) == text
    return result


def decode(ids):
    return "".join(words[i] for i in ids).replace("Ġ", " ").replace("Ċ", "\n")


def weights():
    with open("model.safetensors", "rb") as f:
        directory = json.loads(f.read(struct.unpack("<Q", f.read(8))[0]))
        origin = f.tell()
        for name, spec in directory.items():
            if name == "__metadata__":
                continue
            assert spec["dtype"] == "BF16"
            a, b = spec["data_offsets"]
            f.seek(origin + a)
            data = np.frombuffer(f.read(b - a), dtype="<u2").astype("<u4")
            yield name, (data << 16).view("<f4").reshape(spec["shape"])


def norm(x, scale):
    return x * (1 / np.sqrt(np.mean(x * x, axis=-1, keepdims=True) + 1e-5)) * scale


def predict(tokens, position):
    x = w["model.embed_tokens.weight"][tokens]
    positions = np.arange(position, position + len(tokens), dtype="f")
    angles = positions[:, None] * 100000.0 ** (-np.arange(32, dtype="f") / 32)
    cos, sin = np.cos(angles), np.sin(angles)
    mask = np.arange(position + len(tokens))[None, :] > positions[:, None]

    def project(kind, heads):
        y = (
            (z @ w[layer + "self_attn." + kind + "_proj.weight"].T)
            .reshape(len(x), heads, 64)
            .transpose(1, 0, 2)
        )
        if kind == "v":
            return y
        a, b = np.split(y, 2, axis=-1)
        return np.concatenate([a * cos - b * sin, b * cos + a * sin], axis=-1)

    for i in range(30):
        layer = f"model.layers.{i}."
        z = norm(x, w[layer + "input_layernorm.weight"])
        q, k, v = project("q", 9), project("k", 3), project("v", 3)
        if position:
            k = np.concatenate([cache[i][0], k], axis=1)
            v = np.concatenate([cache[i][1], v], axis=1)
        cache[i] = k, v
        scores = (q @ k.repeat(3, axis=0).transpose(0, 2, 1)) / 8
        scores[:, mask] = -np.inf
        prob = np.exp(scores - scores.max(axis=-1, keepdims=True))
        value = (prob / prob.sum(axis=-1, keepdims=True)) @ v.repeat(3, axis=0)
        x += value.transpose(1, 0, 2).reshape(len(x), 576) @ w[layer + "self_attn.o_proj.weight"].T
        z = norm(x, w[layer + "post_attention_layernorm.weight"])
        gate = z @ w[layer + "mlp.gate_proj.weight"].T
        up = z @ w[layer + "mlp.up_proj.weight"].T
        x += (gate / (1 + np.exp(-gate)) * up) @ w[layer + "mlp.down_proj.weight"].T
    logits = w["model.embed_tokens.weight"] @ norm(x[-1], w["model.norm.weight"])
    assert np.isfinite(logits).all()
    return int(logits.argmax())


question = sys.argv[1]
assert question in ("What is the capital of France?", "What is the capital of Italy?")
ids = (
    [1]
    + encode("system\nYou are a helpful AI assistant named SmolLM, trained by Hugging Face")
    + [2, 198]
)
ids += [1] + encode("user\n" + question) + [2, 198, 1] + encode("assistant\n")
w, cache = dict(weights()), {}
next_id = predict(ids, 0)
answer = []
for _ in range(40):
    if next_id == 2:
        break
    print(json.dumps({"token": next_id}), flush=True)
    if not answer and "--pause" in sys.argv:
        assert sys.stdin.readline().strip() == "continue"
    next_id, previous = predict([next_id], len(ids) + len(answer)), next_id
    answer.append(previous)
print(json.dumps({"eos": next_id == 2, "answer": decode(answer)}))
