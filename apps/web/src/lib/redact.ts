// Personal data and secrets replaced by labels before a trace is stored
// (Day 30): email addresses, card numbers that pass the Luhn checksum, US
// social security numbers, phone numbers, and recognized keys and tokens.
// A trace keeps no prompt or reply, so its error is the one field that
// could quote what WorkBot sent a provider. The patterns cover common
// formats, not every kind of personal data.

const SECRETS =
  /\b(?:sk-ant-[A-Za-z0-9_-]{16,}|sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|wb_[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g;
const BEARER = /\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const CARD = /\b\d(?:[ -]?\d){12,18}\b/g;
const SSN = /\b\d{3}-\d{2}-\d{4}\b/g;
// A phone: international, a plus and its groups of digits, or North
// America's 3, 3 and 4.
const PHONE =
  /\+\d{1,3}(?:[\s.-]?\(?\d{1,4}\)?){2,5}|(?:\(\d{3}\)\s?|\b\d{3}[\s.-])\d{3}[\s.-]\d{4}\b/g;

// The Luhn checksum, so an order or an invoice number of a card's length
// survives.
function luhn(digits: string): boolean {
  let sum = 0;
  for (let index = 0; index < digits.length; index += 1) {
    let digit = Number(digits[digits.length - 1 - index]);
    if (index % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

export function redact(text: string): string {
  return text
    .replace(SECRETS, "[secret]")
    .replace(BEARER, "$1 [secret]")
    .replace(EMAIL, "[email]")
    .replace(CARD, (match) =>
      luhn(match.replace(/\D/g, "")) ? "[card]" : match,
    )
    .replace(SSN, "[ssn]")
    .replace(PHONE, "[phone]");
}
