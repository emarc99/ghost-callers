// Response_Validator: one check for a whole HTTP reply from a USSD service
// under test. A reply is valid only when all three parts are right: an integer
// 2xx status, a text/plain media type, and a body that parseReply accepts (it
// starts with `CON ` or `END `). Anything else becomes an error value the
// simulator can record, and the run keeps going.
//
// The checks run in a fixed order: status, then content type, then body. Only
// the first failing check is reported, so a server error hides a bad content
// type and a bad body, and a missing content type hides a bad body. The body
// check is parseReply itself and its error is returned unchanged, so the two
// functions always agree on why a body is bad.
//
// The function is pure and total, whatever the reply holds: a fractional or
// NaN status, a content type of any text, a body with lone surrogates. Every
// error message is fixed text that names only the failing check. It never
// repeats the status, the content type or any part of the body, because they
// come from a service under test and error values end up in logs and committed
// run JSON.
//
// This module imports only ./reply.js and ./result.js.

import { parseReply } from "./reply.js";
import type { ReplyParseErrorCode, UssdReply } from "./reply.js";
import { err, errorValue } from "./result.js";
import type { ErrorValue, Result } from "./result.js";

/**
 * A plain description of an HTTP response. It holds no network object, so the
 * simulator and the tests can build one by hand.
 */
export interface HttpReply {
  /**
   * The HTTP status code. It is typed `number` and not narrowed to an integer,
   * so the validator can be tested against fractions, infinities and NaN, all
   * of which it reports as `unexpected_status`.
   */
  readonly status: number;
  /** The Content-Type header value, or null when the response has no such header. */
  readonly contentType: string | null;
  /** The response body. */
  readonly body: string;
}

/**
 * The failures `validateResponse` can report: its own three, then the three
 * that `parseReply` reports for a bad body.
 */
export type ResponseValidationErrorCode =
  | "server_error"
  | "unexpected_status"
  | "wrong_content_type"
  | ReplyParseErrorCode;

// The one media type a USSD reply may have.
const PLAIN_TEXT_MEDIA_TYPE = "text/plain";

// True when `value` is an integer from `min` to `max`, both included.
// Number.isInteger is false for NaN, the infinities and fractions such as
// 200.5, so those values are in no range.
const isIntegerInRange = (value: number, min: number, max: number): boolean =>
  Number.isInteger(value) && value >= min && value <= max;

// Removes U+0020 spaces from both ends and nothing else. String.prototype.trim
// is not used because it also removes tabs, line breaks, no-break spaces and
// the byte-order mark, and a media type with one of those around it is not
// text/plain.
function trimSpaces(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text[start] === " ") {
    start += 1;
  }
  while (end > start && text[end - 1] === " ") {
    end -= 1;
  }
  return text.slice(start, end);
}

// Lowercases the ASCII letters A-Z and leaves every other character as it is.
// The media type rule is ASCII case-insensitive. toLowerCase on the whole
// string would also map some non-ASCII characters to ASCII letters (the Kelvin
// sign U+212A becomes k). Each match here is one ASCII letter, so toLowerCase
// on it is a plain ASCII mapping. The regex literal sits inside the function
// so that every call gets its own global regex object.
const asciiLowercase = (text: string): string =>
  text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

// The media type of a Content-Type value: the text before the first ";" (the
// whole value when there is none), without surrounding spaces, with ASCII
// letters lowercased. Parameters such as charset are dropped.
function mediaTypeOf(contentType: string): string {
  const semicolon = contentType.indexOf(";");
  const withoutParameters = semicolon === -1 ? contentType : contentType.slice(0, semicolon);
  return asciiLowercase(trimSpaces(withoutParameters));
}

/**
 * Checks a whole HTTP reply and returns the parsed UssdReply, or the first
 * failing check as an error. The checks run in this order and the first
 * failure wins:
 *
 * 1. Status. An integer from 500 to 599 is `server_error`. Any other status
 *    that is not an integer from 200 to 299 is `unexpected_status`: a 1xx, 3xx
 *    or 4xx code, an integer outside 100 to 599, a fraction, NaN or an
 *    infinity.
 * 2. Content type. `null`, or a media type other than `text/plain`, is
 *    `wrong_content_type`. The media type is the text before the first `;`,
 *    with surrounding U+0020 spaces removed and the ASCII letters lowercased,
 *    so `text/plain; charset=utf-8` and `Text/Plain` pass while `text/html`
 *    and `text/plainx` fail.
 * 3. Body. `parseReply` decides, and its error (`empty_body`, `missing_space`
 *    or `invalid_prefix`) is returned as it is.
 *
 * Never throws. Error messages name only the failing check, never the status,
 * the content type or the body.
 */
export function validateResponse(
  reply: HttpReply,
): Result<UssdReply, ErrorValue<ResponseValidationErrorCode>> {
  if (isIntegerInRange(reply.status, 500, 599)) {
    return err(errorValue("server_error", "The HTTP status is a server error (5xx)."));
  }
  if (!isIntegerInRange(reply.status, 200, 299)) {
    return err(errorValue("unexpected_status", "The HTTP status is not a 2xx success status."));
  }
  if (reply.contentType === null || mediaTypeOf(reply.contentType) !== PLAIN_TEXT_MEDIA_TYPE) {
    return err(errorValue("wrong_content_type", "The Content-Type is missing or is not text/plain."));
  }
  return parseReply(reply.body);
}
