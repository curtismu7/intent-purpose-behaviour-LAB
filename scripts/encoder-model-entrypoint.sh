#!/bin/sh
# Root is needed only to repair ownership of a fresh bind-mount or named volume.
# Drop it before running the network fetch, and clear the bounding set too so
# the downloader cannot regain a capability through a file capability or suid.
set -eu
# A fresh named volume may be writable before it contains a model. Only repair
# an unwritable directory, then always verify or fetch through the non-root downloader.
setpriv --reuid 1000 --regid 1000 --clear-groups --inh-caps=-all --ambient-caps=-all --bounding-set=-all --no-new-privs test -w /models || chown 1000:1000 /models
exec setpriv --reuid 1000 --regid 1000 --clear-groups --inh-caps=-all --ambient-caps=-all --bounding-set=-all --no-new-privs /bin/sh /scripts/encoder-model.sh
