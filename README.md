# Second Click

For student developers: it uses a password reset link twice, and only a real login counts as proof that it is broken.

Live: https://anudeepb.tech/hackathon/genhacks

![The same reset link opens the gate twice and comes back marked Proven](docs/media/proven.gif)

A reset link should work once. If it still works later, anyone who finds one old email can set a new password on the account. [Lemmy](https://github.com/LemmyNet/lemmy/pull/4719) had this hole and fixed it. [Wasp](https://github.com/wasp-lang/wasp/issues/1933), a starter that new projects copy, has an open issue about it.

## The three checks

1. **Same link twice.** Use a link, use it again, then log in with the second password.
2. **Old link after a new one.** Ask for two links, then use the older one.
3. **Which emails exist.** Ask the forgot-password page about an email with an account and one without, and compare the answers.

A link check is marked proven only when a login succeeds with a password set through a link that should be dead. Anything short of that login is dropped, which means it is not counted as a hole. Each proven row says what an attacker would need first. The rule is plain code in [lib/findings.ts](lib/findings.ts). No AI decides a verdict.

## On the page

The live page runs the checks on a small practice app built into it. A reset link is a ticket and the app is a station gate. Push the ticket in twice. If the gate opens again, the hole is proven and you can turn on the fix and try again. Every push is one real request to the practice app. No real email is sent.

## Check your own app

This runs on your computer, against an app on your computer. It needs Node 22.18 or newer.

Try it on the practice app first:

```
npm install
npm run practice                             # leave this running
npm run check -- examples/practice.json      # in a second terminal
```

```
Practice app at http://127.0.0.1:4310
tried 3 proven 2 dropped 1
  Which emails exist: proven. a known and an unknown address get status 200 vs 404, a different message
    An attacker needs first: nothing
  Same link twice: proven. the same link was used 2 times and a login succeeded with a password set on a later use
    An attacker needs first: one old link
  Old link after a new one: dropped. the old link did not produce a working login after a newer reset was sent
```

Stop it, start `npm run practice -- --fixed`, and the same command says `tried 3 proven 0 dropped 3`.

For your own app:

1. Copy [examples/practice.json](examples/practice.json) and fill in your address and the paths and field names of your sign-up, forgot, reset and login requests. Add `"as": "form"` to a request that posts a form instead of JSON.
2. In `login.worked`, say what a login that worked looks like: a `status`, a `location` it redirects to, or `bodyIncludes`.
3. In `mail`, say where reset mail lands while you develop: `{ "file": "path/to/log" }` if your app prints it, or `{ "mailpit": "http://localhost:8025" }` for [Mailpit](https://mailpit.axllent.org). `link` is a pattern whose first group is the token.
4. Run `npm run check -- my-app.json`. The first time, it prints one line to serve at `/.well-known/second-click.txt`. That file is how you show the app is yours.

What it does to keep the answer honest:

- It only talks to `localhost`. Any other address is refused before a request is sent, and redirects are not followed.
- It first checks that a right password logs in and a wrong one does not. If your `worked` rule cannot tell them apart, it stops.
- It asks the forgot page about a second email with no account. If two strangers get different answers, that check is marked not tested.

It signs up four test accounts ending in `@sc.test` in your development database each time. The command ends with 0 when nothing was proven, 1 when something was, and 2 when it could not run.

It cannot do forms that need a CSRF token, a cookie or a CAPTCHA yet.

## A run on code I did not write

I ran the same three checks on my own machine against a popular open-source login library on its default settings, with the reset mail caught in memory. Tried 3, proven 1, dropped 2. The library's security policy asks for private reports first, so its name, the check and the run log are not in this repo.

## Run the page and the tests

```
npm run build
npm run start
npm test             # 41 tests: the rules, the runner and the local command
```

## Not built yet

- Testing an app on the public web. That needs a real inbox. `npm run spike` is a first test of Agentboxd for it, and it needs a key.
- Finding the sign-up and forgot-password forms for you. Today you write them in the JSON file.

AI helped write this code: I used Claude Code. No AI runs when you use the page or the command.
