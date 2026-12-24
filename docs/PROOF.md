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
