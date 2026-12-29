#!/usr/bin/env bash
# Runs the model for as long as the app keeps our input open. When the app closes, even
# after a crash, the input closes too and the model is stopped, so it never stays behind.
exec 3<&0
bash "$(dirname "$0")/run_qwen.sh" "$@" </dev/null 3<&- &
model=$!
{ cat <&3 >/dev/null; kill "$model" 2>/dev/null; } &
wait "$model"
