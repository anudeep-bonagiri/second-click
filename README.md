# Second Click

For student developers: an agent clicks your reset link twice and reports only what it proved.

You paste the URL of an app you own and place a token file on it to prove it is yours. Plain code then tries the known password-reset mistakes against your own app: the same reset link used again, an old link used after a newer one was sent, and a forgot-password page that reveals which emails have accounts. A finding is marked PROVEN only when a login succeeds with a password set through a link that should be dead. Everything short of that login is DROPPED. Each proven row says what an attacker would need first.

## What runs today

- The checks and the proven rule, as plain TypeScript. Covered by tests.
- A practice target bundled with the tool, with a switch for each flaw. Turn a switch on to stand in for the fix and push a new link through. It starts with two holes open and one closed, so a first run shows both outcomes.
- The gate screen: each reset link is a card you drag or tap into a station gate. Every push is one real request to the practice target, and the gate shows the request and its status. On arrival the page makes the first push itself and runs the other two tests, so it opens on 2 tried, 1 proved, 1 dropped. The second push is yours: if the gate opens for the same link again, the link comes back marked PROVEN with what an attacker needs. A refused link comes back VOID and is dropped, which means left out of the report. Below it: the counts, the results table and the log.
- An ownership gate: a run is refused unless the target serves a matching token at `/.well-known/second-click.txt`.

Run it:

```
npm install
npm run build
npm run start        # open the printed URL and push the link into the gate
npm test             # 30 tests for the core logic and the HTTP runner
```

## Runs against a library I did not write

`lib/httpRun.ts` runs the same three checks over real HTTP, with the same rule in `lib/findings.ts`. I ran it on my own machine against a widely used open-source login library on its default settings, with the reset mail caught in memory. Tried 3, proven 1, dropped 2. The library's security policy asks for private reports first, so its name, the check and the run log are not in this repo.

## Not wired yet

The email reset path against your own real app needs an Agentboxd inbox and its wait call. That turns on once `AGENTBOXD_API_KEY` is set; until then the screen says "not connected" and the report runs against the bundled practice target only. The spike that proves the live mechanic:

```
npm run spike        # creates a real inbox, waits for mail; prints what is missing if no key
```

Agentboxd's terms forbid using its inboxes to create accounts on services in breach of their terms, which is why the ownership gate is required, not optional.
