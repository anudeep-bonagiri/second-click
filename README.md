# Second Click

For student developers: it uses a password reset link twice, and only calls it broken when a real login gets through.

Live: https://anudeepb.tech/hackathon/genhacks

![The same reset link opens the gate twice and comes back marked Proven](docs/media/proven.gif)

A reset link should work once. If it still works later, anyone who finds one old email can set a new password on the account. [Lemmy](https://github.com/LemmyNet/lemmy/pull/4719) had this hole and fixed it. [Wasp](https://github.com/wasp-lang/wasp/issues/1933), a full-stack framework, has an open issue about it.

## The three checks

1. **Same link twice.** Use a link, use it again, then log in with the second password.
2. **Old link after a new one.** Ask for two links, use the newer one, then use the older one. Many apps keep the older link alive until then, and that is not counted as a hole.
3. **Which emails exist.** Ask the forgot-password page about an email with an account and one without, and compare the answers.

A link check is marked **proven** only when a login succeeds with a password set through a link that should be dead. **No hole found** means the check really ran and that login failed. **Not tested** means it could not be made, and that is not a pass. Each proven row says what an attacker would need first. The rule is plain code in [lib/findings.ts](lib/findings.ts). No AI decides a verdict.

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
3 tried: 2 proven, 1 no hole found
  Which emails exist: proven. a known and an unknown address get status 200 vs 404, a different message
    An attacker needs first: nothing
  Same link twice: proven. the same link was used 2 times and a login succeeded with a password set on a later use
    An attacker needs first: one old link
  Old link after a new one: no hole found. once the newer link was used, the older one set no working password
```

Stop it, start `npm run practice -- --fixed`, and the same command says `3 tried: 0 proven, 3 no hole found`.

For your own app:

1. Copy [examples/practice.json](examples/practice.json) and fill in your address and the paths and field names of your sign-up, forgot, reset and login requests. Add `"as": "form"` to a request that posts a form instead of JSON. Any field can use `{email}`, `{password}` and `{token}`; `{username}` is filled from your address for a form that needs a login name as well.
2. In `login.worked`, say what a login that worked looks like: a `status`, a `location` it redirects to, or `bodyIncludes`. If your app refuses two logins in the same second, add `"retry": true` to `login` and it tries once more after a short pause; a wrong password still fails both times.
3. In `mail`, say where reset mail lands while you develop: `{ "file": "path/to/log" }` if your app prints it, or `{ "mailpit": "http://localhost:8025" }` for [Mailpit](https://mailpit.axllent.org). To use real email, see [the next section](#with-real-email-through-agentboxd). `link` is a pattern whose first group is the token.
4. Run `npm run check -- my-app.json`. The first time, it prints one line to serve at `/.well-known/second-click.txt`. That file is how you show the app is yours.

To run one check, name it: `npm run check -- my-app.json --only link-reuse`. The others are `old-link-after-new` and `account-existence`, and you can list more than one with commas. The setup and login checks still run first, and the result covers only the checks you named.

What it does to keep the answer honest:

- It only tests an app on `localhost`. Any other address is refused before a request is sent, and redirects are not followed.
- It first checks that a right password logs in and a wrong one does not. If your `worked` rule cannot tell them apart, it stops.
- Every check signs up its own account and logs in first. The link has to work once before a second use means anything.
- If the app sends one mail a minute, or sends the same link again, there is no older link to try. That check is marked not tested.
- It asks the forgot page about a second email with no account, and about the first one again. If two strangers get different answers, or the same email does, that check is marked not tested. So an app that starts refusing requests is not called a leak, whatever status it uses.

An earlier version got these wrong and accused correct apps. The tests in [lib/localApp.test.ts](lib/localApp.test.ts) now run it on five correct apps that are easy to accuse, and on one whose setup file is wrong.

It signs up one test account for the login check and one for each check it runs, in your development database. The addresses end in `@sc.test`, or are Agentboxd inboxes if you use real email. The command ends with 0 when every check it was asked for ran and found nothing, 1 when a hole was proven, and 2 when a check could not run.

It cannot do forms that need a CSRF token, a cookie or a CAPTCHA yet.

## With real email, through Agentboxd

[Agentboxd](https://agentboxd.com) gives a program its own email inboxes. Here an inbox is used to test the link inside the mail. The command makes a fresh address for each test account, your app mails the reset link there, and the command waits for that mail, takes the link out, uses it, uses it again and tries to log in.

1. Get a free key at [agentboxd.com](https://agentboxd.com) and put `AGENTBOXD_API_KEY=your-key` in `.env.local`. Git ignores that file.
2. In your JSON file, set `"mail": { "type": "agentboxd" }`. Your app has to send real email, the way it does for its users.
3. Run `npm run check -- my-app.json` as before.

To try it on the practice app, which then sends real email to Agentboxd inboxes and nowhere else:

```
npm run practice -- --real-mail reset@your-domain        # leave this running
npm run check -- examples/practice-agentboxd.json --only link-reuse
```

```
Practice app at http://127.0.0.1:4310
1 tried: 1 proven, 0 no hole found
  Same link twice: proven. the same link was used 2 times and a login succeeded with a password set on a later use
    An attacker needs first: one old link
Mail to rc7l…ia12@tmp.agentboxd.com, 2.3 seconds after the request
  From: Practice app <practice-app@anudeepb.tech>
  Subject: Second Click practice app: reset your password
  Link: http://127.0.0.1:4310/reset?token=be77…f727
2 Agentboxd inboxes made for this run, 2 deleted.
```

I ran all three checks this way on December 25, 2026, once with two holes open and once with every hole closed. It said 2 proven, then 0 proven. The six mails arrived 1.7 to 1.8 seconds after the request, and each run took under 10 seconds. The full output is in [docs/PROOF.md](docs/PROOF.md).

- It waits up to 60 seconds for each mail. If none comes, or Agentboxd holds it back as suspicious, the check says **not tested**.
- A full run makes 6 temporary inboxes, and one link check makes 2. The free plan allows 60 an hour. They are deleted at the end, also after an error or Ctrl+C, and wipe themselves after 15 minutes if that fails.
- Your app still has to be on your computer and serve the owner file. Its test accounts use only inboxes made for the run.
- The practice app sends on port 25, which many home networks block. Your own app sends mail however it already does.

## On a real app: Lemmy before and after its own fix

[Lemmy](https://github.com/LemmyNet/lemmy) is an open-source Reddit alternative. Before release 0.19.4, its password reset link still worked after it had been used. The project fixed that in the open in [PR #4719](https://github.com/LemmyNet/lemmy/pull/4719).

This run is about that one fix, so it makes one check: same link twice. I ran it on the official images, on my own computer, on the last release before the fix and the first one with it. I ran each twice from an empty database on December 24, 2026, and got the same answer both times. Nothing was pointed at a public Lemmy server.

To repeat it you need Docker. Start the small proxy in one terminal and leave it running:

```
node examples/lemmy-proxy.ts
```

Then, in a second terminal:

```
LEMMY_VERSION=0.19.3 bash examples/lemmy-up.sh
npm run check -- examples/lemmy.json --only link-reuse
```

```
Lemmy (local) at http://127.0.0.1:48620
1 tried: 1 proven, 0 no hole found
  Same link twice: proven. the same link was used 2 times and a login succeeded with a password set on a later use
    An attacker needs first: one old link
```

```
LEMMY_VERSION=0.19.4 bash examples/lemmy-up.sh
npm run check -- examples/lemmy.json --only link-reuse
```

```
Lemmy (local) at http://127.0.0.1:48620
1 tried: 0 proven, 1 no hole found
  Same link twice: no hole found. the second use set no working password
```

`bash examples/lemmy-down.sh` removes the containers, the network and the database when you are done.

The proxy is there because Lemmy has no place to put the owner file. [examples/lemmy-proxy.ts](examples/lemmy-proxy.ts) serves `/.well-known/second-click.txt` and passes every other request on to Lemmy. [examples/lemmy-up.sh](examples/lemmy-up.sh) starts Lemmy, Postgres and Mailpit on `127.0.0.1` only, opens sign-up and raises the sign-up limit so the test accounts can be made.

Thank you to the Lemmy maintainers for fixing it in the open. That is what lets anyone check the before and the after.

## A run on code I did not write

I ran the same three checks on my own machine against a popular open-source login library on its default settings, with the reset mail caught in memory. Tried 3, proven 1, no hole found in 2. The library's security policy asks for private reports first, so its name, the check and the run log are not in this repo.

## Run the page and the tests

```
npm run build
npm run start
npm test             # 72 tests: the rules, the runner, the local command and the inboxes
```

## Not built yet

- Two clicks at the same moment. An app that reads a link before it marks it used can take it twice, and this does not catch that.
- How long a link lives, and mail scanners that open a link before the person does.
- Testing an app on the public web. The inboxes for it work now, but the command still only takes an app on `localhost`.
- Finding the sign-up and forgot-password forms for you. Today you write them in the JSON file.

AI helped write this code: I used Claude Code. No AI runs when you use the page or the command. If you turn on real email, Agentboxd screens the mail with its own model. That can hold a mail back, but it never proves a hole.
