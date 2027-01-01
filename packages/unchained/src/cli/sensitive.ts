import type { ColumnInfo, TableInfo } from "../db/inspect.ts";
import { words } from "./names.ts";

/*
 * Guesses what a column holds from its name. A wrong guess must fail on the careful side: a
 * column that is hidden by mistake is easy to add, one that is shown by mistake isn't taken back.
 */

/** Passwords, keys and tokens. Nobody needs to see these, so they never reach the app. */
const SECRET =
  /(^| )(password|passwd|passphrase|passwort|kennwort|contrasena|senha|pwd|pass|hash|hashed|digest|salt|secret|secrets|token|tokens|jwt|otp|totp|mfa|2fa|pin|cvv|cvc|csc|credential|credentials|cookie|nonce|encrypted|ciphertext)( |$)|(^| )(api|access|private|secret|encryption|signing|auth|license|session) ?(key|keys|hash)( |$)|(^| )(recovery|backup|verification|reset|login|auth|security) codes?( |$)|(^| )(session|sess) (id|data)( |$)|security (question|answer)|mot de passe/;

/** Data about a person's life, body or money. Only admins see it. */
const PERSONAL =
  /(^| )(dob|ssn|nino|iban|bic|pan|salary|wage|wages|payroll|income|compensation|passport|religion|ethnicity|race|nationality|disability|gender|sex|sexuality|pregnant|diagnosis|diagnoses|medication|medications|prescription|allergy|allergies|symptoms|illness|medical|clinical|health|insurance|geburtsdatum|geburtstag|gehalt|cpf|aadhaar|curp|biometric|fingerprint)( |$)|birth ?(date|day)|date ?of ?birth|(^| )(born|birth)( |$)|blood ?(type|group)|social ?security|(national|identity|tax|nhs|medicare|health|personal|citizen) ?(id|number|no|num|nr|card)( |$)|driv(er|ing)s? ?licen[cs]e|(credit|debit|payment|bank) ?card|(^| )card( |$)|(^| )cc ?(number|no|num|nr)( |$)|bank|account ?(number|no|num|nr)( |$)|sort ?code|routing ?(number|no)|ip ?address|(^| )ip( |$)|emergency contact|next of kin/;

/** When something happened, whether it did or how often says little about the secret itself. */
const HARMLESS: ColumnInfo["kind"][] = ["boolean", "date", "datetime"];

export type Sensitivity = "secret" | "personal" | null;

export function sensitivity(c: Pick<ColumnInfo, "name" | "kind">): Sensitivity {
  const name = words(c.name).join(" ");
  const secret = SECRET.test(name);
  if (secret && !HARMLESS.includes(c.kind) && !/ (count|length|version|attempts)$/.test(name)) {
    return "secret";
  }
  return !secret && PERSONAL.test(name) ? "personal" : null;
}

/** Like sensitivity(), but a column that only holds another table's key is judged by that key. */
export function sensitivityIn(table: TableInfo, c: ColumnInfo): Sensitivity {
  const key = table.foreignKeys.find((f) => f.columns.length === 1 && f.columns[0] === c.name);
  const [references] = key?.references ?? [];
  return sensitivity(references ? { ...c, name: references } : c);
}

/** A table that exists to hold secrets, such as sessions or API keys. */
export const holdsSecrets = (table: string): boolean => {
  const name = words(table).join(" ");
  return SECRET.test(name) || /(^| )(sessions?|(api|ssh|access|signing) keys?)$/.test(name);
};
