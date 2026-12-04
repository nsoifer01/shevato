#!/usr/bin/env bash
# Runs a command until it succeeds, at most four times, 10, 20 and 30 s apart.
# For workflow steps that reach a service we do not control (curl, git fetch,
# git push, gh release upload, playwright install): one dropped connection or
# 5xx used to end the run red. Only for commands that are safe to repeat.
#   scripts/retry.sh <command> [args...]
# RETRY_DELAYS overrides the waits (space-separated seconds), for the tests.
set -u
delays=(${RETRY_DELAYS:-10 20 30})
attempt=1
for delay in "${delays[@]}" ''; do
  "$@" && exit 0
  status=$?
  if [ -z "$delay" ]; then
    echo "::error::retry.sh: '$*' failed $attempt times, last exit $status" >&2
    exit "$status"
  fi
  echo "::warning::retry.sh: '$*' exited $status (attempt $attempt); retrying in ${delay}s" >&2
  sleep "$delay"
  attempt=$((attempt + 1))
done
