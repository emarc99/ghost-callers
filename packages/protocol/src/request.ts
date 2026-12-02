// Request_Codec: reads and writes the Africa's Talking USSD callback request.
// The gateway POSTs five form fields on every step of a session. decodeRequest
// turns that body into a checked UssdRequest, and encodeRequest builds the body
// the simulated phone sends.
//
// decodeRequest returns a Result and never throws, whatever string it gets. A
// broken request becomes an error value the simulator can record, and the run
// keeps going. Error messages name only the failing field and the failed check.
// They never repeat a value from the body, because a body can come from a
// service under test and error values end up in logs and committed run JSON.
//
// This is the only module that uses the URLSearchParams global. Node and
// browsers both provide it, so the module stays browser-safe.

import type { ErrorValue, Result } from "./result.js";
import { err, errorValue, ok } from "./result.js";

/** The five callback fields, named exactly as the Africa's Talking gateway sends them. */
export interface UssdRequest {
  /** Same value on every step of one session. A redial gets a new one. */
  readonly sessionId: string;
  /** The dialled code, for example `*919#`. */
  readonly serviceCode: string;
  /** Caller MSISDN in E.164 form. */
  readonly phoneNumber: string;
  /** Operator code. */
  readonly networkCode: string;
  /** Every input so far joined with `*`. Empty on the first request of a session. */
  readonly text: string;
}

/** Why a form body failed to decode into a UssdRequest. */
export type RequestDecodeErrorCode =
  | "missing_field"
  | "duplicate_field"
  | "empty_field"
  | "invalid_service_code"
  | "invalid_phone_number";

// The five callback fields in the order decodeRequest checks them (the first
// failing field is the one reported) and encodeRequest writes them. Keeping
// the order in one tuple means the two functions cannot drift apart.
const REQUEST_FIELDS = ["sessionId", "serviceCode", "phoneNumber", "networkCode", "text"] as const;

type RequestField = (typeof REQUEST_FIELDS)[number];

// Service_Code: "*", one or more groups of ASCII digits separated by "*", then
// "#". Examples: *919# and *384*1234#. In a JavaScript regular expression \d
// matches only 0-9, and $ without the m flag matches only at the very end of
// the string, so a trailing newline fails the match.
const SERVICE_CODE_PATTERN = /^\*\d+(?:\*\d+)*#$/;

// E164_Number: "+", a first digit from 1 to 9, then 7 to 14 more digits, which
// is 8 to 15 digits in all. This checks the shape of a number only. Whether a
// number is in the synthetic test range is a separate rule that lives
// elsewhere, because this package validates the protocol, not the data policy.
const E164_PATTERN = /^\+[1-9]\d{7,14}$/;

// Value rules for a field that is known to appear exactly once. Returns the
// error for the broken rule, or undefined when the value passes. `text` has no
// rule: any string, the empty string included, is valid.
function checkValue(
  field: RequestField,
  value: string,
): ErrorValue<RequestDecodeErrorCode> | undefined {
  switch (field) {
    case "sessionId":
    case "networkCode":
      return value === ""
        ? errorValue("empty_field", `The ${field} field is empty.`, { field })
        : undefined;
    case "serviceCode":
      return SERVICE_CODE_PATTERN.test(value)
        ? undefined
        : errorValue("invalid_service_code", "The serviceCode field is not a service code such as *919#.", {
            field,
          });
    case "phoneNumber":
      return E164_PATTERN.test(value)
        ? undefined
        : errorValue(
            "invalid_phone_number",
            "The phoneNumber field is not an E.164 number (a + sign, then 8 to 15 digits, the first not 0).",
            { field },
          );
    case "text":
      return undefined;
  }
}

/**
 * Decodes a form body into a UssdRequest. Names and values follow the
 * application/x-www-form-urlencoded rules: "+" is a space and percent-encoded
 * UTF-8 bytes become characters. Fields other than the five request fields are
 * ignored.
 *
 * Fields are checked one at a time in the order sessionId, serviceCode,
 * phoneNumber, networkCode, text, and the first field that fails is the one
 * reported. For each field the presence check comes first (missing_field,
 * duplicate_field), then the value check (empty_field, invalid_service_code,
 * invalid_phone_number). An empty `text` is valid.
 *
 * Never throws. URLSearchParams turns a lone surrogate in the body into U+FFFD
 * and keeps a malformed percent escape as written.
 */
export function decodeRequest(
  body: string,
): Result<UssdRequest, ErrorValue<RequestDecodeErrorCode>> {
  // The URLSearchParams constructor drops one leading "?" from a string. That
  // suits location.search but not a form body, where the form parser keeps the
  // "?" as part of the first field name. Prefixing one "?" makes the
  // constructor drop that one and leaves the body exactly as received.
  const params = new URLSearchParams(`?${body}`);

  // Filled in field by field. The loop assigns all five before it can finish,
  // so these empty strings are never returned.
  const decoded: Record<RequestField, string> = {
    sessionId: "",
    serviceCode: "",
    phoneNumber: "",
    networkCode: "",
    text: "",
  };

  for (const field of REQUEST_FIELDS) {
    // getAll lists every occurrence of the name. No entry means the field is
    // absent, and a second entry means it is repeated.
    const [value, second] = params.getAll(field);
    if (value === undefined) {
      return err(
        errorValue("missing_field", `The ${field} field is missing from the request body.`, { field }),
      );
    }
    if (second !== undefined) {
      return err(
        errorValue("duplicate_field", `The ${field} field appears more than once in the request body.`, {
          field,
        }),
      );
    }
    const invalid = checkValue(field, value);
    if (invalid !== undefined) {
      return err(invalid);
    }
    decoded[field] = value;
  }

  return ok(decoded);
}

/**
 * Encodes a UssdRequest as a form body with each of the five fields exactly
 * once, in the order sessionId, serviceCode, phoneNumber, networkCode, text.
 * Values follow the application/x-www-form-urlencoded rules, so "&", "=", "+",
 * "%", spaces and non-ASCII characters survive a decode. A UTF-8 body cannot
 * carry a lone surrogate, so URLSearchParams turns each one into U+FFFD first,
 * and it is written as %EF%BF%BD.
 */
export function encodeRequest(request: UssdRequest): string {
  const params = new URLSearchParams();
  for (const field of REQUEST_FIELDS) {
    params.append(field, request[field]);
  }
  return params.toString();
}
