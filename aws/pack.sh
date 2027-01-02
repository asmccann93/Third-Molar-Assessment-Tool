#!/usr/bin/env bash
# Puts the server's files into one zip for AWS. No build step: they are the files in
# this repository, unchanged, plus a line that says which version they are.
#
#   aws/pack.sh server.zip [version]
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
out=$1; case "$out" in /*) ;; *) out="$PWD/$out" ;; esac
version=${2:-$(git -C "$root" rev-parse HEAD)}
stage=$(mktemp -d); trap 'rm -rf "$stage"' EXIT
mkdir "$stage/aws" "$stage/api"
cp "$root"/aws/{index,transcribe,extract,audit,_cases,_models,_ticket,_ask,_sign,_logging}.mjs "$stage/aws/"
cp "$root"/api/{_pass,_prompt,_checklists,_teeth,_wording,_second,_audit}.mjs "$stage/api/"
echo "export { handler } from './aws/index.mjs';" > "$stage/index.mjs"
echo "$version" > "$stage/version.txt"
rm -f "$out"
(cd "$stage" && zip -qrX "$out" .)
