// Reply_Codec: parses and formats the reply body of the Africa's Talking USSD
// callback format. A reply body is CON (the session stays open and waits for
// input) or END (the session closes), one space, then the screen text:
// `CON Menu`, `END Bye`.
//
// The parser is strict on purpose. The prefix is the contract with the gateway,
// so a body that is almost right (`con Menu`, ` CON Menu`, a byte-order mark
// before `CON`, `CON\nMenu`) is reported as an error, never repaired. Screen
// length is not a format rule here. An empty screen text is a valid reply, and
// the screen meter measures length separately.
//
// Both functions are pure and total. An error message is fixed text that names
// only the failing check, never any part of the body, so content from a service
// under test can't reach logs or committed run JSON through an error value.
//
// This module imports only ./result.js.

import { err, errorValue, ok } from "./result.js";
import type { ErrorValue, Result } from "./result.js";

/** CON keeps the session open and waits for input. END closes the session. */
export type ReplyKind = "CON" | "END";

/**
 * A parsed reply. `screenText` is everything after the 4-character prefix,
 * kept byte for byte, so it may be empty, may start or end with `\n`, and may
 * hold lone surrogates.
 */
export interface UssdReply {
  readonly kind: ReplyKind;
  readonly screenText: string;
}

/** The failures `parseReply` can report. */
export type ReplyParseErrorCode = "empty_body" | "missing_space" | "invalid_prefix";

// The prefix of each reply kind on the wire: the uppercase keyword and one
// U+0020 space. The screen text starts directly after it.
const CON_PREFIX = "CON ";
const END_PREFIX = "END ";

/**
 * Parses a reply body. Returns an ok result exactly when `body` begins with
 * `CON ` or `END ` (uppercase keyword, one U+0020 space). `screenText` is the
 * rest of the body unchanged: an empty remainder, a leading or trailing `\n`
 * and lone surrogates all pass through as they are.
 *
 * Otherwise returns one of three errors, tested in this order:
 * - `empty_body`: the body is the empty string.
 * - `missing_space`: the body begins with `CON` or `END` but the fourth
 *   character is absent or is not U+0020 (`CON`, `CONMenu`, `END\nBye`).
 * - `invalid_prefix`: any other body (`con Menu`, ` CON Menu`, `Menu`).
 *
 * Never throws. Error messages name only the check, never the body.
 */
export function parseReply(body: string): Result<UssdReply, ErrorValue<ReplyParseErrorCode>> {
  if (body === "") {
    return err(errorValue("empty_body", "The reply body is empty."));
  }
  if (body.startsWith(CON_PREFIX)) {
    return ok({ kind: "CON", screenText: body.slice(CON_PREFIX.length) });
  }
  if (body.startsWith(END_PREFIX)) {
    return ok({ kind: "END", screenText: body.slice(END_PREFIX.length) });
  }
  // The two prefix checks above failed, so a body that still begins with the
  // keyword has an absent or non-space fourth character.
  if (body.startsWith("CON") || body.startsWith("END")) {
    return err(errorValue("missing_space", "The reply body starts with CON or END but no space follows it."));
  }
  return err(errorValue("invalid_prefix", "The reply body does not start with uppercase CON or END."));
}

/**
 * Formats a reply as a body: the kind, one U+0020 space, then the screen text.
 * It is the inverse of `parseReply` in both directions: parsing the result
 * returns the original reply, and formatting a parsed body returns that body.
 */
export function formatReply(reply: UssdReply): string {
  return `${reply.kind} ${reply.screenText}`;
}
