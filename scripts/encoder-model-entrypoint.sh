#!/bin/sh
# Root is needed only to repair ownership of a fresh bind-mount or named volume.
# Drop it before running the network fetch, and clear the bounding set too so
# the downloader cannot regain a capability through a file capability or suid.
set -eu
# An already-prepared model directory is not modified; in particular the
# encoder's read-only bind cannot fail just because its ownership is correct.
[ ! -w /models ] || exit 0
chown 1000:1000 /models
exec setpriv --reuid 1000 --regid 1000 --clear-groups --inh-caps=-all --ambient-caps=-all --bounding-set=-all --no-new-privs /bin/sh /scripts/encoder-model.sh
