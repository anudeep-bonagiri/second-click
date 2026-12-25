# Proof it runs live

Newest last. Each entry is a real run of the sponsor's tech in this project.
- `hack prove -- <command>` runs the command with .env.local loaded and records what it printed.
- `hack prove --saw "what you saw"` records a run only a person can do: a camera on your face, a phone, a device.

## 2026-12-24 00:57 PASS command: `sh scripts/live-run.sh`
Commit: b12c6d5
Exit 0 in 0 s
```
Bundled practice site on https://anudeepb.tech/hackathon/genhacks. No real email is sent and no sponsor service is used.
flaws on: true. tried 3 proven 3 dropped 0
  account-existence: proven. a known and an unknown address get status 200 vs 404, a different message
  link-reuse: proven. the same link was used 2 times and a login succeeded with a password set on a later use
  old-link-after-new: proven. a newer reset was sent, yet a login succeeded with a password set through the old link
flaws on: false. tried 3 proven 0 dropped 3
  account-existence: dropped. a known and an unknown address get the same answer, so no account is disclosed
  link-reuse: dropped. the link was used again but no later login succeeded, so reuse is not proven
  old-link-after-new: dropped. the old link did not produce a working login after a newer reset was sent
```

## 2026-12-24 20:51 PASS command: `npm run check -- examples/lemmy.json --only link-reuse`
Commit: 0437da6
Lemmy before and after its own fix for a reset link that could be used again (https://github.com/LemmyNet/lemmy/pull/4719). Official images on this computer, two runs each from an empty database, the same output both times. Copied from the terminal by hand, because the command ends with 1 when it proves a hole.

Lemmy 0.19.3, the last release before the fix. Exit 1.
```
Lemmy (local) at http://127.0.0.1:48620
1 tried: 1 proven, 0 no hole found
  Same link twice: proven. the same link was used 2 times and a login succeeded with a password set on a later use
    An attacker needs first: one old link
```
Lemmy 0.19.4, the first release with it. Exit 0.
```
Lemmy (local) at http://127.0.0.1:48620
1 tried: 0 proven, 1 no hole found
  Same link twice: no hole found. the second use set no working password
```

## 2026-12-25 10:12 PASS command: `npm run -s spike -- practice-app@anudeepb.tech`
Commit: 76ef237
Exit 0 in 4 s
```
Mail to youn…7j7i@tmp.agentboxd.com came back 2.1 seconds after it was sent
  From: Practice app <practice-app@anudeepb.tech>
  Subject: Second Click practice app: reset your password
  Link: http://127.0.0.1:4310/reset?token=983d…d098
The token that came back is the one that was sent.
Inboxes left behind: 0
```

## 2026-12-25 10:12 PASS command: `sh -c 'npm run -s check -- examples/practice-agentboxd.json; code=$?; echo "Exit $code. 1 means a hole was proven."; test $code -eq 1'`
Commit: 982f6ee
Exit 0 in 9 s
```
Practice app at http://127.0.0.1:4310
3 tried: 2 proven, 1 no hole found
  Which emails exist: proven. a known and an unknown address get status 200 vs 404, a different message
    An attacker needs first: nothing
  Same link twice: proven. the same link was used 2 times and a login succeeded with a password set on a later use
    An attacker needs first: one old link
  Old link after a new one: no hole found. once the newer link was used, the older one set no working password
Mail to frpr…xni9@tmp.agentboxd.com, 1.8 seconds after the request
  From: Practice app <practice-app@anudeepb.tech>
  Subject: Second Click practice app: reset your password
  Link: http://127.0.0.1:4310/reset?token=b34a…e3e4
Mail to 8xj5…ltge@tmp.agentboxd.com, 1.7 seconds after the request
  From: Practice app <practice-app@anudeepb.tech>
  Subject: Second Click practice app: reset your password
  Link: http://127.0.0.1:4310/reset?token=97a2…3f9e
Mail to 8xj5…ltge@tmp.agentboxd.com, 1.7 seconds after the request
  From: Practice app <practice-app@anudeepb.tech>
  Subject: Second Click practice app: reset your password
  Link: http://127.0.0.1:4310/reset?token=e546…b6e1
6 Agentboxd inboxes made for this run, 6 deleted.
Exit 1. 1 means a hole was proven.
```

## 2026-12-25 10:12 PASS command: `npm run -s check -- examples/practice-agentboxd.json`
Commit: 982f6ee
Exit 0 in 8 s
```
Practice app at http://127.0.0.1:4310
3 tried: 0 proven, 3 no hole found
  Which emails exist: no hole found. a known and an unknown address get the same answer, so no account is disclosed
  Same link twice: no hole found. the second use set no working password
  Old link after a new one: no hole found. once the newer link was used, the older one set no working password
Mail to s1t0…67l4@tmp.agentboxd.com, 1.7 seconds after the request
  From: Practice app <practice-app@anudeepb.tech>
  Subject: Second Click practice app: reset your password
  Link: http://127.0.0.1:4310/reset?token=7601…a603
Mail to mdek…4hjh@tmp.agentboxd.com, 1.7 seconds after the request
  From: Practice app <practice-app@anudeepb.tech>
  Subject: Second Click practice app: reset your password
  Link: http://127.0.0.1:4310/reset?token=5e7a…64fd
Mail to mdek…4hjh@tmp.agentboxd.com, 1.7 seconds after the request
  From: Practice app <practice-app@anudeepb.tech>
  Subject: Second Click practice app: reset your password
  Link: http://127.0.0.1:4310/reset?token=731e…893a
6 Agentboxd inboxes made for this run, 6 deleted.
```
