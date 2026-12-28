# Webhooks

Shortlink can call an address of yours when something happens to a link. Add one in the app under
**API keys → Webhooks**. A Discord webhook address works as is and gets a readable message; anything
else gets JSON.

## Events

| Event | When |
| --- | --- |
| `link.created`, `link.updated`, `link.deleted` | A link changed, from the app, the API or MCP |
| `link.clicked` | Every human visit. Bots are left out |
| `link.limit_reached` | The last click of a link's click limit was used |
| `link.dead` | The destination failed two checks in a row (needs the admin's *Dead-link check*) |
| `link.recovered` | A dead destination answers again |
| `summary.weekly` | Every Monday: last week's clicks, the week before, and the five busiest links |

```json
{
  "type": "link.clicked",
  "timestamp": "2026-12-28T03:00:00.000Z",
  "data": {
    "linkId": "0b6c…",
    "shortUrl": "https://go.yoursite.com/shortlink",
    "destination": "https://github.com/botnick/shortlink",
    "country": "TH",
    "device": "mobile",
    "referrer": "l.instagram.com",
    "source": "qr",
    "variant": null
  }
}
```

`source` is `qr` or `link`. `variant` is the A/B destination the visitor got: `main`, the id of one of
the link's variants, or `null` when nothing was split.

A weekly summary covers Monday to Sunday in UTC and goes out during Monday, from 01:00 UTC:

```json
{
  "type": "summary.weekly",
  "timestamp": "2027-01-04T01:00:02.000Z",
  "data": {
    "from": "2026-12-28T00:00:00.000Z",
    "to": "2027-01-04T00:00:00.000Z",
    "clicks": 1240,
    "previousClicks": 980,
    "linksClicked": 37,
    "topLinks": [{ "shortUrl": "https://go.yoursite.com/shortlink", "clicks": 410 }]
  }
}
```

## Check the signature

Requests follow the [Standard Webhooks](https://www.standardwebhooks.com/) format, so its libraries
can verify them with the `whsec_…` secret shown when you add the webhook. By hand, in Node:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

function isFromShortlink(headers, rawBody, secret) {
  const id = headers["webhook-id"];
  const time = headers["webhook-timestamp"];
  if (Math.abs(Date.now() / 1000 - Number(time)) > 300) return false; // too old
  const key = Buffer.from(secret.replace("whsec_", ""), "base64");
  const expected = createHmac("sha256", key).update(`${id}.${time}.${rawBody}`).digest();
  const given = Buffer.from(headers["webhook-signature"].split(",")[1], "base64");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
```

Use the raw request body, before any JSON parsing. `webhook-id` stays the same when an event is sent
again, so you can use it to ignore repeats.

## Delivery

- Answer with any 2xx status within 5 seconds. Redirects count as failures.
- Failed events are tried again after about 1, 2, 4, 8, 16 and 24 hours. `link.clicked` is not
  retried.
- An address is switched off after 20 failures in a row, or at once if it answers `410 Gone`. Turn it
  back on in the app.
- Changing many links at once from the dashboard sends no events, because the free plan allows 50
  outgoing requests per run.
- Only public `https://` addresses are accepted.
