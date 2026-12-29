# Human check: a self-hosted game CAPTCHA

Sign-in and sign-up are guarded by a check that runs entirely on your own Worker, with no third party.

Two goals pull against each other: a person should barely notice it, and a script should not get through.
So the work is split.

- **Most people signing in see nothing.** In Invisible mode, the default, the browser solves a small
  proof-of-work in the background while the server scores the request.
- **Sign-up, and anything that looks risky, gets one short puzzle: two taps.** A texture slides across
  the picture. Inside one circle it slides the opposite way. Tap that circle, then the next one.
  [Try it](captcha-demo.html).

There is nothing to drag, spell or read, any spot on the circle counts, and a swipe that starts on the
picture still scrolls the page. Risky requests, and a retry after a miss, get three taps instead of two.

## Why bots find it hard

Every frame is random noise in every cell, so the circle exists only as movement. Our own bots, 400 to
1,500 rounds each (`npm run test:captcha:attack`):

| Attacker | Passes 2 taps | Passes 3 taps |
| --- | --- | --- |
| Taps the most likely places | 3–4% | 1% |
| One screenshot | 1% | 0.1–0.3% |
| Difference between two screenshots | 1% | 0.1–0.4% |
| Long exposure of all frames | 0.5–1% | 0–0.1% |
| A solver written for this game, tapping like a hand | 100% | 100% |
| The same solver clicking through Playwright | 0% clean pass | 0% clean pass |

The approach has independent support. A 2026 study of motion-defined CAPTCHAs measured 99.6% accuracy for
people and at most 16.8% for GUI agents, close to random guessing
([arXiv:2609.27461](https://arxiv.org/abs/2609.27461)). Their puzzles are not ours, so read that as
evidence for the idea, not as a score for this game.

**The limit:** the solver rows. Someone who studies this game and also imitates a human hand passes it.
After that, proof-of-work, rate limits and per-account limits are what slow them down. No CAPTCHA you
host yourself removes that limit.

## What it assumes

The attacker can read everything the browser receives, change any client code, send any request, and drive
a real browser. So nothing here depends on hiding code, checking answers in the browser, or one tell such
as `navigator.webdriver`. The aim is to make passing expensive at scale and to catch ordinary automation,
without blocking a real person.

## The steps

1. The browser asks for a challenge. The server picks the puzzle and stores its answer; the browser gets a
   random reference, the picture and a proof-of-work to solve.
2. The browser solves the proof-of-work in the background and records the taps.
3. The server checks the binding, the proof-of-work, the recording, the risk score and the answer. It then
   asks for another round, or issues a token.
4. Sign-in or sign-up redeems that token once. A token for another action, host or caller is refused.

## The layers

| Layer | What it does |
| --- | --- |
| Random references | 256 bits each. Only their SHA-256 is stored, so a leaked database holds nothing usable. |
| Binding | A challenge and its token belong to one action, one host name and one caller. |
| Single use | One atomic update redeems a token, so replays and parallel submits get nothing. |
| Short life | By default 120 seconds for a challenge and 5 minutes for a token. |
| Proof-of-work | 16 bits by default. Each recent failure from a network doubles the next one, up to 64×. |
| The taps are the answer | The server reads them from the recorded events; the browser never knows if they were right. |
| Real time | A recording can't be longer than the time that really passed. |
| Rate limits | An IPv6 /64 counts as one visitor, because one customer owns every address in it. |

### The risk score

Signals add up, and a round is refused at 60. No single signal reaches 60 on its own, so a keyboard user, a
VPN, Linux or a privacy browser is not a reason to be blocked.

- **How the taps look:** a mouse that never travels to its target, presses that last no time, a fixed rhythm.
- **The browser:** automation globals, scripted events, headless hints and software rendering. Capped at 45
  as a group, because a client can fake all of them.
- **The request:** a browser that leaves out headers every browser sends, or that comes from a data center.
- **The connection:** the TLS version and cipher changing between solving and redeeming. Only a keyed hash
  is stored.
- **Recent failures** from the same network, and a little for the same provider.

The way a person taps is added up across correct rounds, so forged telemetry that scores "medium" twice is
refused. Reasons go to the server log only; the visitor always sees the same generic message.

**Traps.** Requests that touch fake debug endpoints or flip a planted "already solved" flag get a puzzle that
looks real and can never issue a token.

An admin can switch off *Enforce risk blocking* to record scores without refusing anyone, and watch the
numbers under **Admin → Settings → Human check** before turning it on.

## Warm-up games

An admin can add older games (slide, rotate, connect, sort and others) before the final puzzle. They carry
their answer in the data they send, and a bot passes most of them every time, so they are never the last
puzzle and add friction more than safety. They are off by default.

## Without a pointer

**Use arrows** opens a version for screen readers, keyboards and people who asked their device for less motion
(they start there). It has on-screen arrows, so it works on a phone. The browser has to know which arrows to
show, which makes it the easiest lane to script. So it takes two rounds and 8× the proof-of-work, and opens
at most 12 times per 10 minutes from one network. There is no audio version.

## What it costs to run

A sign-up takes 3 to 4 Worker requests and about as many database writes. The heavy work, the
proof-of-work, runs in the visitor's browser; building a puzzle takes the server about 1 ms and sends 22 KB.
Rate limits and failure counts live in a Durable Object, so a flood can't use up the daily KV writes.
Expired rows are removed by the 03:00 UTC cron run.

## Known limits

- **A solver written for this game passes it**, as the table shows.
- **Recordings come from the client.** Good enough forged input looks like a person.
- **No reputation from other sites.** Cloudflare Turnstile and reCAPTCHA know what an address did on millions
  of sites. This knows only what it did on yours.
- **No audio challenge.**

## Settings and tests

Every number above is under **Admin → Settings → Human check**; see
[CONFIGURATION.md](CONFIGURATION.md#human-check).

```bash
npm run test:captcha                          # unit tests, nothing needed
npm run test:captcha:risk                     # the risk score
npm run test:captcha:attack                   # plays the bots and prints the table above
DBURL=postgres://… npm run test:captcha:flow  # the whole chain, on a database you can throw away
```
