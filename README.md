# Second Click

For student developers: an agent clicks your reset link twice and reports only what it proved.

You paste the URL of an app you own and place a token file on it to prove it is yours. Plain code then tries the known password-reset mistakes against your own app: the same reset link used again, an old link used after a newer one was sent, and a forgot-password page that reveals which emails have accounts. A finding is marked PROVEN only when a login succeeds with a password set through a link that should be dead. Everything short of that login is DROPPED. Each proven row says what an attacker would need first.

## What runs today

- The checks and the proven rule, as plain TypeScript. Covered by tests.
- A practice target bundled with the tool, with a switch for each flaw. Turn a switch off to stand in for the fix and rerun.
- The report screen: each reset link drawn as a ticket you can tap, a live log, a results table, and the top line (tried, proved, dropped).
- An ownership gate: a run is refused unless the target serves a matching token at `/.well-known/second-click.txt`.

Run it:

```
npm install
npm run build
npm run start        # open the printed URL: the three checks run on load
npm test             # 25 tests for the core logic
```

## Not wired yet

The email reset path against your own real app needs an Agentboxd inbox and its wait call. That turns on once `AGENTBOXD_API_KEY` is set; until then the screen says "not connected" and the report runs against the bundled practice target only. The spike that proves the live mechanic:

```
npm run spike        # creates a real inbox, waits for mail; prints what is missing if no key
```

Agentboxd's terms forbid using its inboxes to create accounts on services in breach of their terms, which is why the ownership gate is required, not optional.
