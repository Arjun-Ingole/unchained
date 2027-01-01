import type { ColumnInfo, TableInfo } from "../db/inspect.ts";
import { words } from "./names.ts";

/*
 * Guesses what a column holds from its name. A wrong guess must fail on the careful side: a
 * column that is hidden by mistake is easy to add, one that is shown by mistake isn't taken back.
 *
 * Each list has two halves. `words` must be whole words, because they are short or part of others:
 * "pin" is in "shipping". `inside` may be anywhere in the name without its spaces, because many
 * databases drop the capitals of passwordHash and leave "passwordhash".
 *
 * test/cli/column-names.ts has names to try a change on.
 */
interface Names {
  words: RegExp;
  inside: RegExp;
}
const whole = (...parts: string[]) => new RegExp(`(^| )(${parts.join("|")})( |$)`);
const inside = (...parts: string[]) => new RegExp(parts.join("|"));

/** Passwords, keys and tokens. Nobody needs to see these, so they never reach the app. */
const SECRET: Names = {
  words: whole(
    "pass|pwd|pw|hash|hashed|digest|salt|tokens?|jwt|otp|totp|mfa|2fa|tfa|psk|creds?|track ?2|pin|cvv2?|cvc2?|csc|dsn",
    "cookies?|nonce|bearer|ciphertext|authorization|basic auth|auth tag|oauth data|webauthn",
    "(magic|reset|invite|invitation) (link|url)|login link|webhook url|(pre ?)?signed url",
    "(database|db|redis|mongo|mongodb|postgres|mysql|amqp|smtp|connection) (url|uri|string|dsn)",
    "(recovery|backup|verification|confirmation|activation|reset|login|auth|authorization) codes?",
    "(access|security|invite|invitation|mfa|two factor|sms|unlock|door|gate) codes?|encryption iv|auth data|code verifier",
    "(session|sess) (id|data|payload)|sessid",
    "security (question|answer|stamp)|(wallet|otp) seed|two factor backup",
  ),
  inside: inside(
    "password|passwd|passphrase|passcode|passkey|credential|crypted|secret(?!ar)|mnemonic",
    "(seed|recovery)phrase|connectionstring|(database|redis)ur[li]|magiclink|reset(link|url)$",
    "token(?!iz)|^bearer|cvv|cardcvc|pincode|(user|card|login)pin$|^pw(hash|d)|^jwt|jwt$",
    "(pass|key|token|pin)?(?<!re)hash$|^(t?otp)(code|seed|backup|key)|(email|sms)otp$",
    "sess(ion)?(id|data|payload)$|(auth|session)cookie|^authorization|basicauth|oauthdata",
    "(recovery|backup|verification|confirmation|activation|login|auth|access|security|invite|mfa)codes?$",
    "^(refresh|recovery)$|resetcode|twofactor(code|backup|recovery)|codeverifier|(login|invite)link$|inviteurl$|webhookurl$",
    "(?<!as)signedurl$|connectionur[li]$|mongour[li]$|walletseed",
    "security(question|answer|stamp)|(form|user|pass|password)salt$",
    "(user|admin|db|ftp|smtp)pass$|(remember|activation|reset|password)digest",
    "webauthn|authtag$|authdata$|encryptioniv|ticketgranting|track2|^psk|psk$|pinblock|kdfsalt",
    "(private|secret|api|access|master|ssh|encryption)key|(tfa|2fa|sms|unlock)code$",
    "passwort|kennwort|contrasena|^senha|senha$|motdepasse|wachtwoord|adgangskode|losenord",
  ),
};
/** These give access by themselves, whatever they are used for in the table. */
const SECRET_KEY =
  /(api|access|private|secret|ssh|master|service|signing|encryption|auth|license|session|activation|recovery|root|admin|otp) ?keys?( |$)/;
/** Any other "… key" is most likely one too, unless it is what connects tables. */
const SOME_KEY = /[a-z0-9]{2} ?key$/;
const NOT_A_KEY =
  /(^| )(public|sort|primary|foreign|partition) ?key$|(^| )(mon|don|tur|hoc|joc|whis|lac|hot)key$/;

/** Data about a person's life, body or money. Only admins see it. */
const PERSONAL: Names = {
  words: whole(
    "dob|ssn|nino|sin number|iban|bic|pan|last ?4|wages?|income|compensation|race|ethnic|ethnicity",
    "religion|religious|gender|sex|sexual|sexuality|pronouns|pregnan(t|cy)|health|medical|clinical",
    "illness|allergy|therapy|genetic|biometric|hiv|insurance|citizenship|cpf|curp|card|bank|ip|ipv[46]|ip addr(ess)?|steuer id|born|birth",
    "(base|net|gross) pay|pay (rate|grade)|hourly rate|bonus amount|blood|criminal|chronic|weight kg|children count|visa number",
    "political|trade union|union member|(marital|immigration|veteran) status|remote addr|face id",
    "home (address|phone)|emergency contact|next of kin|signature|conviction|patient notes",
    "caste|spouse|bmi|tin|ein|garnishments?|credit score|acct (number|no)",
  ),
  inside: inside(
    "birth(date|day|year|place)|(date|place)ofbirth|dob$|^ssn|ssn$|socialsecurity",
    "(national|nationalid|nationalinsurance|identity|identitycard|tax|nhs|medicare|health|personal|citizen|insurance|policy|payroll|medicalrecord|sin)(id|number|no|num|nr)$",
    "passport|driv(er|ing)s?licen[cs]e|aadhaar|nationality|religio|ethnic|maidenname",
    "^iban|(bank|user|account|customer)iban$|^born(on|at|in)$|(credit|debit|payment|bank)card|card(number|no|num|nr|last4|lastfour)$",
    "^cc(number|no|num|nr|last4)$|bank(account|details|name)|^bank$|(account|acct)(number|no|num|nr)$",
    "sortcode|routing(number|no)$|swiftbic|creditscore|last4$",
    "salary|payroll|(annual|monthly|household)income|compensation|(hourly|daily|monthly)wages?",
    "(^|[^a])(base|net|gross)pay$|pay(rate|grade)$|hourlyrate$|bonusamount",
    "medical|diagnos[ei]s|medication|prescription|allerg(y|ies)|symptoms?$|vaccinat|disabilit|pregnan",
    "health(status|notes?|insurance|condition)|mentalhealth|therapynotes|(clinical|patient)notes",
    "blood(type|group|pressure)|hivstatus|genetic(data|info)|biometric|fingerprint|faceid",
    "genderidentity|sexualorientation|sexuality|pronouns$|^race$|citizenship|political(party|opinion)",
    "unionmember|criminal(record|history)|(marital|immigration|veteran)status|visanumber",
    "(?<!sh)ipaddr(ess)?$|^ip$|(last|login|signin|client|user|signup|remote)ip$|remoteaddr",
    "signatureimage|home(address|phone)|emergencycontact|nextofkin",
    "cardholder|payslip|sexual|datebirth|cardexpiry|geoip|^ipv[46]$|garnishment|bloodsugar|chroniccondition",
    "therapist|criminalconviction|spousename|childrencount|^weightkg$|steuerid|sozialversicherung",
    "fechanacimiento|fechadenacimiento|datenaissance|datedenaissance|geburtsdatum|geburtstag|gehalt",
  ),
};
const matches = (n: Names, name: string) =>
  n.words.test(name) || n.inside.test(name.replaceAll(" ", ""));

/** When something happened, whether it did or how often says little about the secret itself. */
const HARMLESS: ColumnInfo["kind"][] = ["boolean", "date", "datetime"];
const ABOUT = / (count|length|version|attempts|rate)$/;

export type Sensitivity = "secret" | "personal" | null;

/** `connects` is true for a column of a primary or foreign key, which may well be called a key. */
export function sensitivity(c: Pick<ColumnInfo, "name" | "kind">, connects = false): Sensitivity {
  const name = words(c.name).join(" ");
  const key = SECRET_KEY.test(name) || (!connects && SOME_KEY.test(name) && !NOT_A_KEY.test(name));
  const secret = key || matches(SECRET, name);
  if (secret && !HARMLESS.includes(c.kind) && !ABOUT.test(name)) return "secret";
  return !secret && matches(PERSONAL, name) ? "personal" : null;
}

/** What such a table calls the secret itself, where the table's name already says the rest. */
const THE_SECRET = /^(key|value|data|payload|body|code)$/;

/** Like sensitivity(), but a column that only holds another table's key is judged by that key. */
export function sensitivityIn(table: TableInfo, c: ColumnInfo): Sensitivity {
  const own = table.primaryKey.includes(c.name);
  const key = table.foreignKeys.find((f) => f.columns.length === 1 && f.columns[0] === c.name);
  if (holdsSecrets(table.name) && !key && THE_SECRET.test(words(c.name).join(" "))) return "secret";
  const [references] = key?.references ?? [];
  const connects = own || table.foreignKeys.some((f) => f.columns.includes(c.name));
  return sensitivity(references ? { ...c, name: references } : c, connects);
}

/** A table that exists to hold secrets, such as sessions or API keys. */
export const holdsSecrets = (table: string): boolean => {
  const name = words(table).join(" ");
  return (
    matches(SECRET, name) ||
    SECRET_KEY.test(name) ||
    /(^| )((user|login|auth|web)?sessions?)$/.test(name)
  );
};
