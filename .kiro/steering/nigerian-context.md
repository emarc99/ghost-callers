---
inclusion: auto
name: nigerian-ussd-context
description: Nigerian languages (Pidgin, Hausa, Igbo, Yoruba), naira currency formatting, generic 2G/3G networks, and USSD banking terminology
---

# Nigerian USSD context

## Networks: generic labels only

Never name a real mobile operator in code, data, UI or docs. Use these labels:

| Label | Models | Character |
|---|---|---|
| `2G-Weak` | Busy urban market on 2G | High latency, occasional drops |
| `2G-Rural` | Edge of coverage, on the road | Highest latency and drop rate |
| `3G-Urban` | Decent city coverage | Low latency, rare drops |

Latency, drop rate and screen limit for each label live in config and are assumptions. Say so wherever they're shown.

## Naira

- Symbol `₦`, ISO code `NGN`; 100 kobo = 1 naira. Show `₦5,000` in the UI and thoughts, and send `NGN 5,000` on the wire.
- Everyday amounts: airtime ₦100 to ₦1,000; personal transfers a few thousand naira. The demo transfer is ₦5,000.
- Bank account numbers are 10 digits (NUBAN). Fixtures use obviously synthetic ones such as `0000000001`.

## USSD banking terms

| Term on screen | What it means to a caller |
|---|---|
| Send money / Transfer | Move money to another account |
| Beneficiary | The recipient. Often confusing; plain menus say "recipient" or show the name |
| Airtime: Self / Others | Top up your own line or someone else's |
| PIN | Transaction PIN, usually 4 digits. Must never be echoed back |
| Confirm / Proceed | Last step before the PIN; should show amount and recipient |
| Pending | Status unclear. This is what drives a redial and a double debit |
| Insufficient funds | Balance too low |

## Phrasing examples

Use these as tone references; don't paste them verbatim into every run.

Igbo and Yoruba diacritics (`ọ`, `ụ`, `ẹ`, `ṣ`, tone marks) are welcome in caller thoughts and the UI, never on the USSD wire: they trigger UCS-2, which truncates replies at about 80 characters on GSM gateways.

Nigerian Pidgin:
- "Abeg, wetin be this one?" (Please, what is this?)
- "E too long, I no fit read am finish." (It's too long, I can't finish reading it.)
- "Network don cut again." (The network dropped again.)
- "Where the back option dey?" (Where is the back option?)
- "Make I try am again." (Let me try again.)
- "Dem don collect my money two times!" (They've taken my money twice!)

Hausa (have a native speaker review these before they appear in the demo or video):
- "Ban gane ba." (I don't understand.)
- "Kai, network ya katse." (Ah, the network cut off.)
- "Bari in sake gwadawa." (Let me try again.)
- "An cire min kudi sau biyu!" (They deducted my money twice!)
- "To, na gode." (Okay, thank you.)

Igbo (have a native speaker review these before they appear in the demo or video):
- "Biko, gịnị bụ nke a?" (Please, what is this?)
- "Ọ dị ogologo nke ukwuu, agaghị m agụcha ya." (It's too long, I can't finish reading it.)
- "Netwọk akwụsịla ọzọ." (The network cut off again.)
- "Ebee ka a ga-esi laghachi azụ?" (Where is the option to go back?)
- "Ha wepụrụ ego m ugboro abụọ!" (They deducted my money twice!)
- "Ọ dị mma, daalụ." (Okay, thank you.)

Yoruba (have a native speaker review these before they appear in the demo or video):
- "Ẹ jọ̀ọ́, kí ni èyí?" (Please, what is this?)
- "Ó gùn jù, mi ò lè kà á tán." (It's too long, I can't finish reading it.)
- "Nẹ́tíwọ́ọ̀kì ti lọ lẹ́ẹ̀kan sí i." (The network dropped again.)
- "Níbo ni mo ti lè padà sẹ́yìn?" (Where can I go back?)
- "Wọ́n ti yọ owó mi lẹ́ẹ̀mejì!" (They deducted my money twice!)
- "Ó dára, ẹ ṣé." (Okay, thank you.)
