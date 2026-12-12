import { Problem } from "./workspaces.js";
import { text, address } from "./mail.js";
import zones from "../data/zones.json" with {type:"json"};
import dates from "../data/holidays_2026.json" with {type:"json"};

export const languages = ["Match input", "English", "Simplified Chinese", "Traditional Chinese", "Spanish",
  "French", "German", "Japanese", "Korean", "Portuguese"];
export const calendars = {"": "No holiday calendar"};
for (const [id, data] of Object.entries(dates.calendars)) calendars[id] = data.label;

function choice(value, options, label) {
  if (!options.includes(value)) throw new Problem("Check " + label + ".");
  return value;
}

function zone(name) {
  if (!name) return "";
  choice(name, zones.timezones, "the time zone");
  try {
    new Intl.DateTimeFormat("en", {timeZone: name});
  } catch {
    throw new Problem("Choose a supported time zone.");
  }
  return name;
}

function hours(start, end) {
  if (!start && !end) return;
  const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!clock.test(start) || !clock.test(end) || start >= end) {
    throw new Problem("Choose an opening and closing time on the same day.");
  }
}

export function saveContact(guest, data) {
  const current = data.id == null ? null : guest.contact(data.id);
  if (current && data.updated_at && data.updated_at !== current.updated_at) {
    throw new Problem("This contact has changed. Refresh before editing.", 409);
  }
  if (!current && guest.state.contacts.length >= 50) throw new Problem("This workspace holds up to 50 contacts.");
  const contact = {
    id: current?.id ?? guest.state.nextContact++,
    alias: text(data.alias, 120, "the contact name"),
    email: data.email ? address(data.email) : "",
    preferred_salutation: text(data.preferred_salutation, 160, "the preferred greeting"),
    salutation_confirmed: data.salutation_confirmed === true,
    relationship: text(data.relationship, 160, "the relationship"),
    timezone: zone(data.timezone),
    working_hours_start: text(data.working_hours_start, 5, "opening time"),
    working_hours_end: text(data.working_hours_end, 5, "closing time"),
    holiday_calendar: choice(data.holiday_calendar || "", Object.keys(calendars), "the holiday calendar"),
    preference_evidence: text(data.preference_evidence, 500, "the greeting source"),
    communication_preferences: text(data.communication_preferences, 500, "communication preferences"),
    updated_at: new Date().toISOString()
  };
  if (!contact.alias) throw new Problem("Enter the contact’s name.");
  if ((contact.salutation_confirmed && !contact.preferred_salutation) || /[\r\n]/.test(contact.preferred_salutation)) {
    throw new Problem("Confirm a single-line greeting for the recipient.");
  }
  hours(contact.working_hours_start, contact.working_hours_end);
  if (current) Object.assign(current, contact);
  else guest.state.contacts.push(contact);
  return contact;
}

export function senderSchedule(data) {
  if (!data) return null;
  const days = data.working_days ?? [0,1,2,3,4];
  if (!Array.isArray(days) || !days.length || days.length > 7 || days.some(n => !Number.isInteger(n) || n < 0 || n > 6)) {
    throw new Problem("Choose working days in My profile.");
  }
  const opens = text(data.opens || "09:00", 5, "opening time");
  const closes = text(data.closes || "17:00", 5, "closing time");
  hours(opens, closes);
  return {zone: zone(data.zone), opens, closes, working_days: days,
    holiday_calendar: choice(data.holiday_calendar ?? "auto", ["auto", ...Object.keys(calendars)], "your calendar")};
}

export function reviewInput(data = {}, passive = false) {
  const review = {
    task: choice(data.task ?? "compose", ["compose","reply"], "the email task"),
    subject: text(data.subject, 300, "the subject"),
    original_draft: text(data.original_draft, 12000, "the message brief"),
    incoming_email: text(data.incoming_email, 12000, "the incoming email"),
    intent: "auto",
    scenario: choice(data.scenario ?? "auto", ["auto","academic","personal","professional","other"], "the email type"),
    style: choice(data.style ?? "balanced", ["balanced","formal","concise"], "the tone"),
    mode: choice(data.mode ?? "asynchronous", ["asynchronous","synchronous"], "the meeting mode"),
    output_language: choice(data.output_language ?? "English", languages, "the output language"),
    sender_timezone: zone(data.sender_timezone),
    meeting_date: text(data.meeting_date, 10, "the date"),
    meeting_time: text(data.meeting_time, 5, "the time"),
    duration_minutes: data.duration_minutes ?? 30,
    dst_fold: choice(data.dst_fold ?? "auto", ["auto","earlier","later"], "the local time occurrence")
  };
  if (!Number.isInteger(review.duration_minutes) || review.duration_minutes < 5 || review.duration_minutes > 480) {
    throw new Problem("Select a meeting length of 5–480 minutes.");
  }
  if (!passive && review.task === "reply" && !review.incoming_email) throw new Problem("Paste the incoming email to reply.");
  if (!passive && review.task === "compose" && !review.original_draft) throw new Problem("Describe the message you would like to send.");
  return review;
}
