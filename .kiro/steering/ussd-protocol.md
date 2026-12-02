---
inclusion: fileMatch
fileMatchPattern: ["packages/protocol/**", "apps/haunted-bank/**", "packages/phone/**"]
---

# USSD protocol (Africa's Talking style)

Ghost Callers speaks this exact format so it can test any Africa's Talking-compatible callback URL, not just the demo bank.

## Request

The gateway sends a `POST` with an `application/x-www-form-urlencoded` body:

| Field | Meaning |
|---|---|
| `sessionId` | Same value on every step of one session; a redial gets a new one |
| `serviceCode` | The dialled code, e.g. `*919#` |
| `phoneNumber` | Caller MSISDN, E.164, synthetic range only (see `security.md`) |
| `networkCode` | Operator code. The simulator sends a configurable placeholder, never a real operator's code |
| `text` | Every input so far joined with `*`; empty string on the first request |

## Parsing `text`

- `1*2*5000` means the user pressed 1, then 2, then typed 5000.
- Special-case the empty string: `""` means no inputs (`[]`). A plain `"".split("*")` returns `[""]`, which is wrong.
- Round-trip property: for any list of non-empty inputs without `*`, parsing the joined text returns the same list. Use non-empty inputs because `[""]` and `[]` both join to `""`.
- A screen has a way back if it offers `0` or `00`. The `no_way_back` check uses exactly these inputs.

## Response

- `Content-Type: text/plain`. The body starts with `CON ` (session stays open, waits for input) or `END ` (session closes): uppercase, followed by one space. Anything else is invalid, as is any 5xx response.
- Lines are separated by `\n`.
- For any input sequence, the bank must return valid `CON`/`END` text within 2 s and never a server error. This is a property test.

## Screen limit and encoding

- Limit: **182 characters**, the GSM 7-bit packed USSD payload ceiling (GSM 03.38 / 3GPP TS 23.038, TS 23.090). It is configurable per persona network.
- Count the text the handset shows, after the `CON `/`END ` prefix. Count GSM-7 septets, not `string.length`: characters from the extension table (`{ } [ ] ~ \ | ^ €`) cost 2. Use one shared counting function so the bank, the phone and the evidence package always agree.
- Any non-GSM-7 character, such as `₦`, curly quotes, `…`, en or em dashes, or emoji, switches the whole message to UCS-2. That roughly halves capacity (160 octets at 2 bytes each is 80 characters). Measure such a reply against the UCS-2 ceiling.
- Keep replies GSM-7 safe: `NGN 5,000`, plain `'` and `-`. Watch for smart punctuation leaking in from LLM output or editors.

## Timing

- **Reply deadline: 10 s** from request to response, per the Africa's Talking documentation. A slower reply is `slow_reply` evidence. The fixed bank replies in under 1 s.
- **Session lifetime: 180 s by default**, configurable per network. This value is an assumption, not a fact; label it as one wherever it's shown.
- Elapsed session time is the simulated reading and typing time (from the persona) plus measured network and server time. When it passes the lifetime, record `session_timeout`.

## Drops and redials

- A network drop ends the session with no `END` reply. A redial is a new session: new `sessionId`, empty `text`.
- Only the bank's idempotency (one key per transfer) can prevent a second debit. `double_charge` is proven from the test ledger, never from the caller's account of events.
