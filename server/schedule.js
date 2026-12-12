import holidays from "../data/holidays_2026.json" with { type: "json" };
import zones from "../data/zones.json" with { type: "json" };
import { compareDraft, greetingWarning } from "./draft-time.js";

export { maskMeetingTime, stripGreeting } from "./draft-time.js";
export const calendarDefaults = zones.calendar_defaults;
const minute = 60_000;
const dayMs = 1_440 * minute;
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const formats = new Map();

function formatter(zone) {
  if (formats.has(zone)) return formats.get(zone);
  if (!zone || typeof zone !== "string" || zone.length > 80) return null;
  try {
    const format = new Intl.DateTimeFormat("en-US", {
      timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
      weekday: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "short"
    });
    if (formats.size >= 48) formats.delete(formats.keys().next().value);
    formats.set(zone, format);
    return format;
  } catch {
    return null;
  }
}

function local(instant, zone) {
  const fmt = formatter(zone);
  if (!fmt) return null;
  const fields = Object.fromEntries(fmt.formatToParts(instant).map(p => [p.type, p.value]));
  const day = [fields.year, fields.month, fields.day].join("-");
  const time = fields.hour + ":" + fields.minute;
  const stamp = day + "T" + time;
  const offset = Date.parse(stamp + "Z") - Math.floor(instant / minute) * minute;
  const sign = offset < 0 ? "-" : "+";
  const iso = stamp + sign + new Date(Math.abs(offset)).toISOString().slice(11, 16);
  const date = fields.weekday + ", " + monthNames[Number(fields.month) - 1] + " " + fields.day + ", " + fields.year;
  const label = date + " at " + time + " " + fields.timeZoneName + " (" + zone + ")";
  return { day, time, offset, iso, weekday: weekdays.indexOf(fields.weekday), label };
}

// A wall clock can map to zero, one or two instants. Round-trip both offsets
// across a daylight-saving change before accepting a local clock reading.
function instants(day, time, zone) {
  const wall = Date.parse(day + "T" + time + "Z");
  const offsets = new Set([wall - dayMs, wall, wall + dayMs].map(t => local(t, zone).offset));
  return [...offsets].map(offset => wall - offset)
    .filter(instant => local(instant, zone).offset === wall - instant)
    .sort((a, b) => a - b);
}

function validDay(day) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(day + "T00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(day);
}

function windowFor(day, zone, opens, closes) {
  if (!clock.test(opens) || !clock.test(closes) || opens >= closes) return null;
  const start = instants(day, opens, zone)[0];
  const end = instants(day, closes, zone).at(-1);
  return start < end ? { start, end } : null;
}

function calendarFor(zone, selected) {
  return selected === "auto" ? calendarDefaults[zone] || "" : selected || "";
}

function checkCalendar(day, calendarId, zone, owner) {
  if (!calendarId) return null;
  const calendar = holidays.calendars[calendarId];
  if (!calendar?.years?.includes(Number(day.slice(0, 4)))) {
    return {
      severity: "info", code: owner === "sender" ? "sender_calendar_coverage" : "holiday_coverage",
      message: "Holiday data covers 2026. Verify " + day + " with the local or campus calendar in " + zone + "."
    };
  }
  const holiday = calendar.holidays.find(entry => entry.date === day);
  if (!holiday) return null;
  const message = day + " is " + holiday.name + " on " +
    (owner === "sender" ? "your" : "the recipient’s") + " selected calendar (" + zone + "). ";
  return {
    code: owner === "sender" ? "sender_holiday" : "holiday_conflict", severity: "warning", source: holiday.source,
    message: message + (owner === "delivery" ? "Choose another delivery time in your email app or keep this date." :
      "Check availability before settling on a meeting time.")
  };
}

function coveredDays(start, end, zone) {
  const first = local(start, zone);
  const last = local(end - 1, zone);
  return first.day === last.day ? [first] : [first, last];
}

function senderIssues(start, end, profile) {
  if (!profile) return [];
  const zone = profile.zone;
  const opens = profile.opens || "09:00";
  const closes = profile.closes || "17:00";
  const calendar = calendarFor(zone, profile.holiday_calendar ?? "auto");
  const days = coveredDays(start, end, zone);
  const issues = [];
  for (const date of days) {
    if (!(profile.working_days ?? [0, 1, 2, 3, 4]).includes(date.weekday)) {
      issues.push({ code: "sender_nonworking_day", severity: "warning",
        message: date.day + " is outside your working days in " + zone + "." });
    }
    const holiday = checkCalendar(date.day, calendar, zone, "sender");
    if (holiday) issues.push(holiday);
  }
  const hours = windowFor(days[0].day, zone, opens, closes);
  if (!hours || start < hours.start || end > hours.end) {
    issues.push({ code: "sender_working_hours", severity: "warning",
      message: "The meeting runs " + days[0].time + "–" + local(end, zone).time + " in " + zone +
        ", outside your " + opens + "–" + closes + " working hours." });
  }
  return issues;
}

function alternatives(start, duration, review, contact, profile, calendar) {
  const firstDay = local(start, contact.timezone).day;
  const options = [];
  for (let offset = 0; offset < 7 && options.length < 3; offset++) {
    const day = new Date(Date.parse(firstDay) + offset * dayMs).toISOString().slice(0, 10);
    if (checkCalendar(day, calendar, contact.timezone, "recipient")) continue;
    const hours = windowFor(day, contact.timezone, contact.working_hours_start, contact.working_hours_end);
    if (!hours) continue;
    const candidate = Math.max(hours.start, start + minute);
    if (candidate + duration > hours.end) continue;
    const to = local(candidate, contact.timezone);
    const from = local(candidate, review.sender_timezone);
    const conflicts = senderIssues(candidate, candidate + duration, profile).some(issue => issue.severity === "warning");
    options.push({
      sender_local: from.iso, recipient_local: to.iso, recipient_label: to.label,
      label: to.label + " / " + from.label + (conflicts ? " · Check your availability" : "")
    });
  }
  return options;
}

export function applyAlternative(review, scheduling, senderLocal) {
  const choice = scheduling.alternatives.find(slot => slot.sender_local === senderLocal);
  if (!choice) throw new Error("Select a suggested time from the current review.");
  const day = choice.sender_local.slice(0, 10);
  const time = choice.sender_local.slice(11, 16);
  const times = instants(day, time, review.sender_timezone);
  let fold = "auto";
  if (times.length === 2) fold = times[0] === Date.parse(choice.sender_local) ? "earlier" : "later";
  return { ...review, meeting_date: day, meeting_time: time, dst_fold: fold };
}

function checkMeeting(start, duration, review, contact, profile, calendar, result) {
  const { alerts, scheduling, verified_scheduling: verified } = result;
  const end = start + duration;
  const recipient = local(start, contact.timezone);
  const finish = local(end, contact.timezone);
  scheduling.recipient_end_local = finish.label;
  verified.recipient_meeting_end = finish.iso;
  verified.recipient_end_display = finish.label;
  const draft = compareDraft(review.original_draft, local(start, review.sender_timezone), zone => local(start, zone));
  verified.draft_time_check = draft;
  if (draft.ambiguous || draft.draft_schedule_mismatch) {
    alerts.push({
      code: draft.ambiguous ? "draft_schedule_ambiguous" : "draft_schedule_mismatch",
      severity: "warning", message: (draft.ambiguous ? "Your draft leaves the meeting time ambiguous." :
        "The meeting time in your draft differs from the selected time.") +
        " Confirm the proposed time of " + verified.sender_display + " before drafting."
    });
  }
  const opens = contact.working_hours_start;
  const closes = contact.working_hours_end;
  const hours = windowFor(recipient.day, contact.timezone, opens, closes);
  verified.recipient_working_hours = hours ? opens + "-" + closes : null;
  verified.availability_question_required = !hours;
  if (!hours) {
    alerts.push({ code: "working_hours_unknown", severity: "info",
      message: "The recipient’s working hours are unknown for this date. Ask whether the proposed time works." });
  } else if (start < hours.start || end > hours.end) {
    scheduling.working_hours_conflict = true;
    alerts.push({ code: "working_hours_conflict", severity: "warning",
      message: "The meeting runs " + recipient.time + "–" + finish.time +
        (recipient.day === finish.day ? "" : " the next day") + " in " + contact.timezone +
        ", outside the recipient’s " + opens + "–" + closes + " working hours." });
  }
  for (const date of coveredDays(start, end, contact.timezone)) {
    const holiday = checkCalendar(date.day, calendar, contact.timezone, "recipient");
    if (holiday) alerts.push(holiday);
    if (holiday?.code === "holiday_conflict") scheduling.holiday_conflict = true;
  }
  alerts.push(...senderIssues(start, end, profile));
  if (hours && (scheduling.working_hours_conflict || scheduling.holiday_conflict)) {
    scheduling.alternatives = alternatives(start, duration, review, contact, profile, calendar);
    if (!scheduling.alternatives.length) {
      alerts.push({ code: "no_potential_slot", severity: "info",
        message: "No alternative could be verified within seven days. Ask the recipient to suggest a time." });
    }
  }
  verified.potential_slots = scheduling.alternatives.map(slot => slot.recipient_label);
  verified.slots_are_confirmed_availability = false;
}

function resolveTime(review, contact, profile, missing) {
  const { meeting_date: date, meeting_time: time, sender_timezone: zone } = review;
  const minutes = review.duration_minutes ?? 30;
  let valid = true;
  function request(field, question) {
    valid = false;
    missing(field, question);
  }
  if (!validDay(date)) request(date ? "valid_meeting_date" : "meeting_date", "Choose a valid date.");
  if (!clock.test(time)) request(time ? "valid_meeting_time" : "meeting_time", "Select the exact start time.");
  if (!formatter(zone)) request(zone ? "valid_sender_timezone" : "sender_timezone", "Which time zone does the entered time refer to?");
  if (!formatter(contact.timezone)) request(contact.timezone ? "valid_recipient_timezone" : "recipient_timezone", "Set the recipient’s time zone in Contacts.");
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 480) request("duration_minutes", "Choose a duration between 5 and 480 minutes.");
  if (profile && (!formatter(profile.zone) || !Array.isArray(profile.working_days ?? []))) {
    request("sender_schedule", "Check your home time zone and working days in My profile.");
  }
  if (!valid) return null;
  const times = instants(date, time, zone);
  if (!times.length) {
    missing("nonexistent_local_time", "The clocks skip this local time. Choose another time.");
    return null;
  }
  if (times.length > 1 && !["earlier", "later"].includes(review.dst_fold)) {
    missing("daylight_saving_ambiguity", "The clocks repeat this local time. Choose the earlier or later occurrence in Advanced time options.");
    return null;
  }
  return review.dst_fold === "later" ? times.at(-1) : times[0];
}

export function checkSchedule(review, contact, senderSchedule, now = new Date()) {
  const meeting = review.mode === "synchronous";
  const timed = meeting || Boolean(review.meeting_date || review.meeting_time);
  const scheduling = {
    applicable: timed, sender_local: "", recipient_local: "", recipient_end_local: "",
    working_hours_conflict: false, holiday_conflict: false, alternatives: []
  };
  const verified = { communication_type: review.mode };
  const result = { scheduling, verified_scheduling: verified, alerts: [], missing_fields: [], clarification_questions: [] };
  function missing(field, question) {
    result.missing_fields.push(field);
    result.clarification_questions.push(question);
  }
  const saved = String(contact.preferred_salutation || "").trim();
  const blocked = !contact.salutation_confirmed || !saved || /[\r\n]/.test(saved);
  if (blocked) missing("recipient_salutation", "Confirm the recipient’s preferred greeting in Contacts before drafting.");
  else {
    const message = greetingWarning(review.original_draft, contact);
    if (message) result.alerts.push({ code: "professor_greeting_mismatch", severity: "warning", message });
  }
  const calendar = calendarFor(contact.timezone, contact.holiday_calendar);
  const start = timed ? resolveTime(review, contact, senderSchedule, missing) : now.getTime();
  if (timed && start !== null) {
    const from = local(start, review.sender_timezone);
    const to = local(start, contact.timezone);
    scheduling.sender_local = from.label;
    scheduling.recipient_local = to.label;
    Object.assign(verified, {
      sender_timezone: review.sender_timezone, recipient_timezone: contact.timezone,
      sender_meeting_time: from.iso, recipient_meeting_time: to.iso, recipient_meeting_end: "",
      sender_display: from.label, recipient_display: to.label, recipient_end_display: "",
      duration_minutes: review.duration_minutes ?? 30, availability_question_required: false
    });
    if (meeting) checkMeeting(start, verified.duration_minutes * minute, review, contact, senderSchedule, calendar, result);
  }
  if (!meeting && start !== null && calendar) {
    const date = local(start, contact.timezone);
    if (date) {
      const holiday = checkCalendar(date.day, calendar, contact.timezone, "delivery");
      if (holiday) result.alerts.push(holiday);
      scheduling.holiday_conflict = holiday?.code === "holiday_conflict";
    } else {
      result.alerts.push({ code: "holiday_zone_unknown", severity: "info",
        message: "Set the recipient’s time zone in Contacts to check their local delivery date." });
    }
  }
  if (contact.timezone && !calendarDefaults[contact.timezone]) {
    result.alerts.push({ code: "holiday_calendar_region_limited", severity: "info",
      message: "Holiday coverage includes mainland China and US federal holidays for 2026. Check the recipient’s local calendar." });
  }
  verified.holiday_conflict = scheduling.holiday_conflict;
  verified.working_hours_conflict = scheduling.working_hours_conflict;
  const warnings = result.alerts.filter(item => item.severity === "warning");
  result.preflight = {
    requires_acknowledgement: warnings.length > 0, alerts: warnings, greeting_blocked: blocked,
    confirmed_greeting: blocked ? "" : saved
  };
  result.status = result.alerts.length ? "ready_with_alerts" : "ready";
  if (warnings.some(issue => issue.code.startsWith("draft_schedule_"))) result.status = "needs_confirmation";
  if (result.missing_fields.length) result.status = "needs_clarification";
  return result;
}
