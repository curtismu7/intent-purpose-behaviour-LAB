#!/bin/sh
# Fetch the Apache-2.0 model once. No source model is bundled in this repository.
set -eu
dir=/models
name=nomic-embed-text-v1.5.Q8_0.gguf
sha=3e24342164b3d94991ba9692fdc0dd08e3fd7362e0aacc396a9a5c54a544c3b7
url=https://huggingface.co/nomic-ai/nomic-embed-text-v1.5-GGUF/resolve/0188c9bf409793f810680a5a431e7b899c46104c/nomic-embed-text-v1.5.Q8_0.gguf
[ "$(id -u)" -ne 0 ] || { echo 'encoder-model must not run as root' >&2; exit 1; }
if [ -f "$dir/$name" ] && printf '%s  %s\n' "$sha" "$dir/$name" | sha256sum -c - >/dev/null 2>&1; then
  echo 'Verified intent encoder model already present.'
  exit 0
fi
# A malformed existing file is replaced only after a complete verified download.
tmp="$dir/.$name.download.$$"
trap 'rm -f "$tmp"' EXIT HUP INT TERM
mkdir -p "$dir"
# The digest protects content; the protocol and redirect limit keep this fetch
# on HTTPS rather than accepting a downgrade or an unbounded redirect chain.
curl --fail --location --proto '=https' --proto-redir '=https' --max-redirs 5 --silent --show-error --max-time 1800 --output "$tmp" "$url"
[ "$(wc -c < "$tmp")" -eq 146146432 ] || { echo 'Encoder model has the wrong size; download discarded.' >&2; exit 1; }
printf '%s  %s\n' "$sha" "$tmp" | sha256sum -c - >/dev/null || { echo 'Encoder model has the wrong SHA-256; download discarded.' >&2; exit 1; }
mv "$tmp" "$dir/$name"
trap - EXIT HUP INT TERM
echo 'Verified nomic-embed-text-v1.5.Q8_0.gguf (Apache-2.0).'
