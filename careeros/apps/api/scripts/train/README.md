# Fine-tuning the local Qwen model (opt-in data only)

Trains a LoRA adapter on approved work from workspaces that turned on
**AI models → Learning → Help improve the shared model**. Personal details (names, emails,
phone numbers, links) are removed when each example is saved. Turning sharing off deletes the copies.

Needs a Mac with Apple silicon (MLX) and Ollama. Run from `apps/api`:

```sh
# 1. Export the dataset (super admin session cookie; or use the admin page link)
curl -b cookies.txt -H 'X-Requested-With: careeros' http://localhost:4000/api/admin/ai-training/export.jsonl -o /tmp/careeros-train.jsonl

# 2. Train, fuse and register with Ollama as careeros-qwen
scripts/train/train.sh /tmp/careeros-train.jsonl

# 3. Use it: set FREE_AI_MODEL=careeros-qwen in .env and restart the API
```

At least 50 examples are required, and a held-out 10% is used for validation. Compare
drafts from `careeros-qwen` and `qwen2.5:3b` on the same jobs before switching; keep
`qwen2.5:3b` if the new one isn't clearly better. The fact guard runs on every model's
output either way.
