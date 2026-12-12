const professor = /\b(?:prof(?:essor)?|faculty|lecturer|instructor|research supervisor|thesis advis[eo]r|professeure?|profesora?)\b|教授|导师|導師|讲师|講師|老师|老師|교수/i;
const subjectLine = /^(?:subject|主题|主旨)\s*[:：][^\n]*\n\s*/i;
const western = /^(?:dear|hi|hello|hey|bonjour|cher|chère|hola|estimad[oa]|hallo|sehr geehrte[rn]?)\b(?:[ \t]+(\p{L}[\p{L}\p{M}.'’-]*(?:[ \t]+\p{L}[\p{L}\p{M}.'’-]*){0,5}))?[ \t]*(?:[,!：:，！]|(?=\r?\n|$))/iu;
const chinese = /^(?:(?:尊敬的|亲爱的|親愛的)([\p{L}·]{1,25}?)|([\p{L}·]{1,25}?(?:教授|老师|老師|博士|先生|女士))|([\p{L}·]{1,25}?)(?=[，,]?(?:您好|你好))|(?=您好|你好))(?:[，,]?[ \t]*(?:您好|你好))?[ \t]*[：:，,！!。]/u;

function greeting(text) {
  const opening = text.trimStart().replace(subjectLine, "");
  const match = opening.match(western) || opening.match(chinese);
  if (!match) return null;
  const typed = match[0];
  const name = match.slice(1).find(Boolean) || "";
  return { name, typed, index: text.length - opening.length };
}

export function stripGreeting(text = "") {
  const found = greeting(text);
  if (!found) return text;
  return (text.slice(0, found.index) + text.slice(found.index + found.typed.length)).trim();
}

function addressKey(name) {
  return name.normalize("NFKC").toLowerCase()
    .replace(/\bprof(?:essor)?\b\.?/g, "professor")
    .replace(/\b(?:dr|doctor)\b\.?/g, "doctor")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

export function greetingWarning(text, contact) {
  const saved = contact.preferred_salutation;
  if (!professor.test([contact.alias, contact.relationship, saved].join(" "))) return "";
  const outgoing = greeting(text || "");
  if (!outgoing || addressKey(outgoing.name) === addressKey(greeting(saved)?.name ?? saved)) return "";
  return "Your draft opens with “" + outgoing.typed.trim() + "”. The confirmed greeting is “" +
    saved + "”. Use the saved greeting or update it in Contacts.";
}

const cityZones = {
  shanghai: "Asia/Shanghai", beijing: "Asia/Shanghai", "new york": "America/New_York",
  "los angeles": "America/Los_Angeles", london: "Europe/London", singapore: "Asia/Singapore",
  "hong kong": "Asia/Hong_Kong", tokyo: "Asia/Tokyo", sydney: "Australia/Sydney"
};
const abbreviations = {
  UTC: "UTC", GMT: "UTC", EST: "Etc/GMT+5", EDT: "Etc/GMT+4",
  PST: "Etc/GMT+8", PDT: "Etc/GMT+7"
};
const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const month = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const calendarDay = "\\b(?:(?:" + month + "\\s+\\d{1,2}|\\d{1,2}\\s+" + month + ")(?:,?\\s+\\d{4})?|\\d{4}-\\d{2}-\\d{2})\\b";
const time = "\\b(?:(?:0?[1-9]|1[0-2])(?::[0-5]\\d)?\\s*[ap]\\.?m|(?:[01]?\\d|2[0-3]):[0-5]\\d)\\b";
const zone = "(?:" + Object.keys(cityZones).join("|") + ") time|[A-Za-z_]+/[A-Za-z_0-9+-]+(?:/[A-Za-z_0-9+-]+)?|(?:EST|EDT|PST|PDT|GMT|UTC|CST|CDT|BST|IST)\\b";
const suffix = "(?:\\.?[ \\t]+\\(?(?:" + zone + ")\\)?)?";
const weekdays = "Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday";
const day = "(?:\\b(?:" + weekdays + "),?\\s+)?" + calendarDay;
const expressions = new RegExp(day + "(?:,?\\s+(?:at\\s+)?" + time + suffix + ")?|" +
  time + suffix + "(?:,?\\s+(?:on\\s+)?" + day + suffix + ")?|" +
  "\\b(?:(?:(?:next|this|last)\\s+)?(?:" + weekdays + ")|tomorrow|yesterday|today)\\b", "gi");
const meeting = /\b(?:meet(?:ing)?|call|appointment|reschedul(?:e|ing)|please schedule|(?:could|would) you be available|are you available)\b/gi;
const datePattern = new RegExp(calendarDay, "i");
const timePattern = new RegExp(time, "i");
const zonePattern = new RegExp(zone, "i");

// Only meeting expressions are masked. Earlier deadlines must remain in the email.
function meetingTimes(text) {
  const found = [];
  for (const match of text.matchAll(expressions)) {
    const before = text.slice(Math.max(0, match.index - 150), match.index)
      .split(/[!?;\r\n]|(?<!\b[Pp]rof)(?<!\b[Dd]r)\.\s+(?=[A-Z])/).at(-1);
    const cue = [...before.matchAll(meeting)].at(-1);
    const between = cue && before.slice(cue.index + cue[0].length).trim();
    const next = found.length && /^\s*,?\s*(?:or|and)\s+(?:(?:on|at|for)\s+)?$/i.test(text.slice(found.at(-1).index + found.at(-1)[0].length, match.index));
    const leading = /^\s*(?:(?:on|at)\s+)?$/i.test(before) && /^(?:\s*[.?!]?\s*$|\s*,?\s*(?:could|can|would|may)\b.{0,80}\bmeet\b)/i.test(text.slice(match.index + match[0].length));
    if (next || leading || (cue && (!between || (/\b(?:on|at|for|around)$/i.test(between) && !/\b(?:deadline|due|submit|send|sent|by)\b/i.test(between))))) {
      found.push(match);
      if (found.length === 2) break;
    }
  }
  return found;
}

export function maskMeetingTime(text = "") {
  const times = meetingTimes(text);
  if (times.length !== 1) return text;
  const [term] = times;
  return text.slice(0, term.index) + "[MEETING_TIME]" + text.slice(term.index + term[0].length);
}

function asDay(raw, year) {
  if (raw.includes("-")) return raw;
  const [first, second, explicitYear] = raw.toLowerCase().replace(/[.,]/g, "").split(/\s+/);
  const [name, number] = /^\d+$/.test(first) ? [second, first] : [first, second];
  const monthNumber = months.indexOf(name.slice(0, 3)) + 1;
  return [explicitYear || year, String(monthNumber).padStart(2, "0"), number.padStart(2, "0")].join("-");
}

function asClock(raw) {
  const [, hours, minutes = "00", period] = raw.toLowerCase().match(/^(\d+)(?::(\d+))?\s*([ap])?/);
  const hour = period ? Number(hours) % 12 + (period === "p" ? 12 : 0) : Number(hours);
  return String(hour).padStart(2, "0") + ":" + minutes;
}

export function compareDraft(text, sender, forZone) {
  const times = meetingTimes(text || "");
  const result = {
    draft_time_detected: times.length > 0, draft_timezone_explicit: false,
    draft_timezone_interpretation: "sender_settings_default", structured_settings_priority: true,
    draft_schedule_mismatch: false
  };
  if (!times.length) return result;
  const phrase = times[0][0];
  const date = phrase.match(datePattern)?.[0];
  const clock = phrase.match(timePattern)?.[0];
  const namedZone = phrase.match(zonePattern)?.[0];
  if (times.length > 1 || (!date && !clock)) return { ...result, ambiguous: true };
  let reference = sender;
  if (namedZone) {
    result.draft_timezone_explicit = true;
    result.draft_timezone_interpretation = "explicit_draft_timezone";
    const zone = cityZones[namedZone.toLowerCase().replace(/ time$/, "")] || abbreviations[namedZone.toUpperCase()] || namedZone;
    if (/^(?:CST|CDT|BST|IST)$/i.test(zone)) return { ...result, ambiguous: true };
    reference = forZone(zone);
    if (!reference) return { ...result, ambiguous: true };
    result.draft_timezone = namedZone;
  }
  if (date) result.draft_date = asDay(date, reference.day.slice(0, 4));
  if (clock) result.draft_time = asClock(clock);
  result.draft_schedule_mismatch = Boolean((date && result.draft_date !== reference.day) ||
    (clock && result.draft_time !== reference.time));
  return result;
}
