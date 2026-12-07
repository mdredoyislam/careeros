#!/usr/bin/env bash
# LoRA fine-tune of Qwen2.5-3B-Instruct on the CareerOS opt-in export, then registers it in Ollama as careeros-qwen.
# Usage: scripts/train/train.sh <export.jsonl> [iters]
set -euo pipefail
DATA=${1:?usage: train.sh <export.jsonl> [iters]}
ITERS=${2:-600}
BASE=${TRAIN_BASE_MODEL:-Qwen/Qwen2.5-3B-Instruct}
NAME=${TRAIN_OLLAMA_NAME:-careeros-qwen}
WORK=${TRAIN_DIR:-$HOME/.careeros-train}
mkdir -p "$WORK/data"

N=$(grep -c . "$DATA" || true)
if [ "$N" -lt 50 ]; then echo "Only $N examples; need at least 50 before training is worth it." >&2; exit 1; fi

# 90/10 split, shuffled with a fixed seed so runs are comparable.
python3 - "$DATA" "$WORK/data" <<'PY'
import json, random, sys
rows = [l for l in open(sys.argv[1]) if l.strip()]
for l in rows: json.loads(l)  # fail early on a bad line
random.Random(7).shuffle(rows)
k = max(5, len(rows) // 10)
open(f"{sys.argv[2]}/valid.jsonl", "w").writelines(rows[:k])
open(f"{sys.argv[2]}/train.jsonl", "w").writelines(rows[k:])
print(f"train {len(rows) - k}, valid {k}")
PY

[ -d "$WORK/venv" ] || python3 -m venv "$WORK/venv"
"$WORK/venv/bin/pip" install -q 'mlx-lm>=0.20'

"$WORK/venv/bin/mlx_lm.lora" --model "$BASE" --train --data "$WORK/data" --iters "$ITERS" \
  --batch-size 2 --num-layers 16 --learning-rate 1e-5 --adapter-path "$WORK/adapter"
"$WORK/venv/bin/mlx_lm.fuse" --model "$BASE" --adapter-path "$WORK/adapter" --save-path "$WORK/fused"

cat > "$WORK/Modelfile" <<MF
FROM $WORK/fused
PARAMETER temperature 0.4
MF
ollama create "$NAME" -f "$WORK/Modelfile"
echo "Done. Set FREE_AI_MODEL=$NAME in .env (or add it on the AI models page) and restart the API."
