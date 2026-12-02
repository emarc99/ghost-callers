---
inclusion: always
---

# Security

Steering, fixtures, eval runs and docs are all public. Treat every file as something a stranger will read.

## Synthetic data only

- Phone numbers (MSISDNs) must come from the range `+2348000000001` to `+2348000000099`. Write them in this E.164 form everywhere: personas, fixtures, the bank's ledger, eval runs, docs and the `phoneNumber` field.
- Never write a real phone number, name, account number, BVN or PIN. Names like `ADA OKAFOR` are invented and should stay obviously synthetic.
- The planned `PreToolUse` hook (`scripts/check-no-secrets.mjs`) blocks writes with exit code 2 when they contain a non-synthetic Nigerian MSISDN or an API key. The synthetic range looks like a real Nigerian number to a pattern match, so the checker must allow exactly this range and nothing wider. If the hook blocks a write, replace the value. Never weaken or bypass the hook.

## Secrets

- API keys and LLM endpoint credentials come from environment variables only, loaded from `.env` (gitignored). If a package needs config, commit a `.env.example` with variable names and empty values.
- Never put keys in code, tests, fixtures, eval run JSON, logs, error messages or reports. Don't log request headers or full LLM client config.
- CI must run without secrets. It uses a local Ollama model.

## SSRF: the hosted demo never calls arbitrary URLs

- The hosted web app talks only to the built-in haunted bank. It never takes a target URL from a request body, query string, header or form field, and it has no "custom URL" option, not even behind an allow-list.
- Arbitrary callback URLs are allowed only in the CLI, CI and MCP server, which run on the user's own machine.
- Live mode on the hosted demo is rate-limited and reads its LLM key from an env var.

## Test-ledger production gate

- The haunted bank's ledger endpoint exists only so `double_charge` can be measured instead of guessed. It holds synthetic accounts only.
- Register the ledger route only outside production mode. In production mode the route must not exist (404), whatever other config says. Keep a test that asserts this.
