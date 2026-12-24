#!/bin/sh
# Runs the three checks against the bundled practice site on the live page: every flaw on, then every flaw fixed.
# Fails unless the first run proves all three and the second proves none.
U=${1:-https://anudeepb.tech/hackathon/genhacks}
run() {
  curl -sSf -m 60 -X POST "$U/api/run" -H 'content-type: application/json' -d "{\"allowLinkReuse\":$1,\"allowOldLinkAfterNew\":$1,\"discloseAccountExistence\":$1}" | python3 -c "
import sys, json
d = json.load(sys.stdin); t = d['tally']; print('flaws on: $1. tried', t['tried'], 'proven', t['proven'], 'no hole found', t['dropped'])
for f in d['findings']: print('  ' + f['check'] + ': ' + f['verdict'] + '. ' + f['because'])
sys.exit(t['tried'] != 3 or t['proven'] != $2)"
}
echo "Bundled practice site on $U. No real email is sent and no sponsor service is used."
run true 3 && run false 0
