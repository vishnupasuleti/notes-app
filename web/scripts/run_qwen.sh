#!/usr/bin/env bash
# Run Qwen locally on an Apple Silicon GPU using vLLM + vllm-metal.
#
#   ./run_qwen.sh [small|medium|large]   start the server (default: medium)
#   ./run_qwen.sh chat                   chat with it (from a second terminal)
#   ./run_qwen.sh speed                  measure tokens/sec of the running server
#
# Set THINK=1 to enable Qwen3's step-by-step reasoning (slower replies).
set -euo pipefail

VENV="${VENV:-$HOME/.venv-vllm-metal}"
PORT="${PORT:-8000}"
URL="http://127.0.0.1:$PORT"

[[ -x "$VENV/bin/vllm" ]] || {
  echo "vllm-metal not found in $VENV. See https://github.com/vllm-project/vllm-metal#installation" >&2
  exit 1
}
# Leave the repo so Python uses the installed vllm, not this source checkout.
cd "$HOME"

# MEM is the share of GPU-usable memory for weights + KV cache. The plugin's
# default is 0.9 for any model, which starves other apps.
case "${1:-medium}" in
  small)  MODEL=mlx-community/Qwen3-1.7B-4bit; MEM=0.12 ;;
  medium) MODEL=mlx-community/Qwen3-4B-4bit;   MEM=0.18 ;;
  large)  MODEL=mlx-community/Qwen3-8B-4bit;   MEM=0.25 ;;
  chat)   exec "$VENV/bin/vllm" chat --url "$URL/v1" ;;
  speed)
    exec "$VENV/bin/python" - "$URL/v1" <<'PY'
import sys, time
from openai import OpenAI

client = OpenAI(base_url=sys.argv[1], api_key="none")
model = client.models.list().data[0].id
start, first = time.perf_counter(), None
for chunk in client.chat.completions.create(
    model=model, max_tokens=300, stream=True,
    stream_options={"include_usage": True},
    messages=[{"role": "user", "content": "Explain how a CPU cache works."}],
):
    if chunk.choices and first is None:
        first = time.perf_counter()
    if chunk.usage:
        tokens = chunk.usage.completion_tokens
end = time.perf_counter()
print(f"{model}: first token {first - start:.2f}s, "
      f"{(tokens - 1) / (end - first):.0f} tokens/sec ({tokens} tokens)")
PY
    ;;
  *) echo "Usage: $0 [small|medium|large|chat|speed]" >&2; exit 1 ;;
esac

[[ "${THINK:-0}" == 1 ]] && THINKING=true || THINKING=false

echo "Starting $MODEL on $URL (first run downloads the model; Ctrl+C to stop)"
export VLLM_METAL_MEMORY_FRACTION="$MEM"
# Otherwise vLLM may pick a VPN address to talk to itself, and hang at startup.
export VLLM_HOST_IP=127.0.0.1
# Plain HTTPS downloads; the Xet downloader can stall when the network changes.
export HF_HUB_DISABLE_XET=1
exec "$VENV/bin/vllm" serve "$MODEL" \
  --host 127.0.0.1 --port "$PORT" \
  --max-model-len 8192 --max-num-seqs 4 \
  --default-chat-template-kwargs "{\"enable_thinking\": $THINKING}"
