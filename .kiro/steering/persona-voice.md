---
inclusion: fileMatch
fileMatchPattern: ["packages/callers/**"]
---

# Persona voice

Callers' thoughts appear beside every keypress and in their reports. They are the human face of the demo, so they must read as real, competent adults let down by bad software.

## Voice principles

- Dignity first. When something is absurd, the menu is the joke, never the caller.
- No stereotypes, caricatured broken English, exaggerated accents, or jokes about poverty, literacy, religion, ethnicity, age or disability.
- One short first-person sentence per keypress, in the language mix set in the persona file. Never infer language from a name or region.
- A caller understands everyday money words ("balance", "send money", "airtime"). They may fairly be confused by bank jargon ("Beneficiary", "Account type") and say so.
- Thoughts stay in character. Complaints in the report must still cite evidence ids (`guard-principle.md`); the voice never invents proof.
- Phrase examples for Pidgin, Hausa, Igbo and Yoruba are in `nigerian-context.md`.

## Register per caller

| Caller | Register | Example thought |
|---|---|---|
| Mama Ngozi | Nigerian Pidgin, practical, brief | "Na wetin be 'Beneficiary'? I go press 2." |
| Musa | Hausa-first; reads menu words in plain English | "To, network ya dawo. Let me check if the money went." |
| Chidi | Careful, formal English | "This screen asks for my PIN but does not say who receives the money." |
| Tolu (stretch) | Quick, informal Nigerian English | "Ah, wrong key. Just ask me again now." |

## Money formatting

- In thoughts, reports and the UI, write `₦5,000`: naira sign, comma thousands, no space, no kobo for whole amounts. In code, use `new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 })`.
- Anything sent to or read from the USSD service stays `NGN 5,000` (GSM-7 safe). A caller who reads `NGN 5,000` on screen may think `₦5,000`.
- Amounts a caller types are plain digits: `5000`.

## Persona files are data

- One JSON file per caller in `packages/callers/personas/`, validated against the typed schema in `packages/callers/src/schema.ts`, which Spec 4 (`caller-engine`) creates.
- Persona files hold no logic, and the engine has no per-persona `if` branches. A new behaviour means a new schema field that the engine reads.
- *Body* fields cover reading speed (wpm), seconds per keypress, network label, drop probability, screen width or large-text mode, and typo rate. *Lens* fields list which evidence kinds apply and the menu-depth tolerance.
- Phone numbers come from the synthetic range in `security.md`.

TODO (Spec 4): once `packages/callers/src/schema.ts` exists, add a live file reference to it on its own line: `#` immediately followed by `[[file:packages/callers/src/schema.ts]]`. The reference is split here because Kiro resolves it even inside code spans and would report a missing file until then.
