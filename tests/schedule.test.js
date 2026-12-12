import test from "node:test";
import assert from "node:assert/strict";
import { checkSchedule, applyAlternative } from "../server/schedule.js";
import { maskMeetingTime, stripGreeting } from "../server/draft-time.js";

const newYork = "America/New_York";
const shanghai = "Asia/Shanghai";
const avery = {
  alias: "Professor Avery", preferred_salutation: "Dear Avery,", salutation_confirmed: true,
  timezone: newYork, working_hours_start: "09:00", working_hours_end: "17:00",
  holiday_calendar: "US_FEDERAL_2026"
};
const meeting = {
  mode: "synchronous", original_draft: "Ask to meet on December 26 at 9 AM Beijing time.",
  meeting_date: "2026-12-26", meeting_time: "09:00", duration_minutes: 30, sender_timezone: shanghai
};
const ordinary = { mode: "asynchronous", original_draft: "Ask for feedback." };

test("Rivergate checks Christmas before generation and confirms the changed date", () => {
  const profile = { zone: shanghai };
  const review = checkSchedule(meeting, avery, profile);
  assert.equal(review.status, "ready_with_alerts");
  assert.equal(review.preflight.requires_acknowledgement, true);
  const calendar = review.preflight.alerts.find(a => a.code === "holiday_conflict");
  assert.match(calendar.message, /Christmas Day/);
  assert.match(calendar.source, /^https:\/\/www\.opm\.gov/);
  assert.equal(review.scheduling.working_hours_conflict, true);
  assert.equal(review.verified_scheduling.recipient_meeting_time, "2026-12-25T20:00-05:00");
  const monday = review.scheduling.alternatives.find(slot => slot.recipient_local === "2026-12-28T09:00-05:00");
  assert.equal(monday.sender_local, "2026-12-28T22:00+08:00");
  assert.throws(() => applyAlternative(meeting, review.scheduling, "2026-12-28T19:00+08:00"));
  const changed = applyAlternative(meeting, review.scheduling, monday.sender_local);
  const updated = checkSchedule(changed, avery, profile);
  assert.equal(updated.scheduling.holiday_conflict, false);
  assert.equal(updated.status, "needs_confirmation");
  assert.ok(updated.alerts.some(a => a.code === "sender_working_hours"));
});

test("ordinary email follows local delivery date without meeting warnings", () => {
  const before = checkSchedule(ordinary, avery, null, new Date("2026-12-25T04:59:00Z"));
  assert.equal(before.preflight.requires_acknowledgement, false);
  const after = checkSchedule(ordinary, avery, null, new Date("2026-12-25T05:01:00Z"));
  assert.deepEqual(after.preflight.alerts.map(a => a.code), ["holiday_conflict"]);
  const plan = { ...meeting, mode: "asynchronous" };
  assert.deepEqual(checkSchedule(plan, avery, { zone: shanghai }).alerts.map(a => a.code), ["holiday_conflict"]);
  assert.equal(checkSchedule(plan, { ...avery, holiday_calendar: "" }).scheduling.holiday_conflict, false);
  assert.ok(checkSchedule({ ...plan, meeting_time: "" }, avery).missing_fields.includes("meeting_time"));
});

test("only the outgoing professor greeting is compared, including localized forms", () => {
  const contact = { ...avery, preferred_salutation: "Dear Prof Tian,", holiday_calendar: "" };
  const review = text => checkSchedule({ ...ordinary, original_draft: text }, contact);
  assert.ok(review("Hi Tian, please review.").preflight.alerts.some(a => a.code === "professor_greeting_mismatch"));
  assert.equal(review("Dear Professor Tian:\nThank you.").preflight.requires_acknowledgement, false);
  const reply = { ...ordinary, task: "reply", original_draft: "", incoming_email: "Dear Sihan,\nHello!" };
  assert.equal(checkSchedule(reply, contact).preflight.greeting_blocked, false);
  assert.equal(checkSchedule(reply, { ...contact, salutation_confirmed: false }).preflight.greeting_blocked, true);
  assert.equal(stripGreeting("尊敬的林先生，您好！\n请您审阅提纲。"), "请您审阅提纲。");
});

test("elapsed duration survives both New York clock changes", () => {
  const spring = { ...meeting, meeting_date: "2026-03-08", sender_timezone: newYork, meeting_time: "02:30" };
  assert.ok(checkSchedule(spring, avery).missing_fields.includes("nonexistent_local_time"));
  assert.equal(checkSchedule({ ...spring, meeting_time: "01:45" }, avery).verified_scheduling.recipient_meeting_end,
    "2026-03-08T03:15-04:00");
  const autumn = { ...spring, meeting_date: "2026-11-01", meeting_time: "01:30", duration_minutes: 60 };
  assert.ok(checkSchedule(autumn, avery).missing_fields.includes("daylight_saving_ambiguity"));
  for (const [fold, expected] of [["earlier", "01:30"], ["later", "02:30"]]) {
    const verified = checkSchedule({ ...autumn, dst_fold: fold }, avery).verified_scheduling;
    assert.equal(verified.recipient_meeting_end, "2026-11-01T" + expected + "-05:00");
  }
});

test("closing time and midnight are exclusive meeting boundaries", () => {
  const late = { ...meeting, sender_timezone: newYork, meeting_date: "2026-11-25", meeting_time: "23:55" };
  for (const [extra, conflict] of [[0, false], [1, true]]) {
    assert.equal(checkSchedule({ ...late, duration_minutes: 5 + extra }, avery).scheduling.holiday_conflict, conflict);
    const nearClose = { ...late, meeting_time: "16:30", duration_minutes: 30 + extra };
    const checked = checkSchedule(nearClose, avery, { zone: newYork });
    assert.equal(checked.scheduling.working_hours_conflict, conflict);
    assert.equal(checked.alerts.some(a => a.code === "sender_working_hours"), conflict);
  }
});

test("sender hours, workdays and holiday defaults follow the home zone", () => {
  const automatic = checkSchedule(meeting, avery, { zone: newYork });
  assert.match(automatic.alerts.find(a => a.code === "sender_working_hours").message, /20:00–20:30/);
  assert.ok(automatic.alerts.some(a => a.code === "sender_holiday"));
  const manual = checkSchedule(meeting, avery, {
    zone: newYork, working_days: [], holiday_calendar: "CHINA_PUBLIC_2026"
  });
  assert.ok(manual.alerts.some(a => a.code === "sender_nonworking_day"));
  assert.ok(!manual.alerts.some(a => a.code === "sender_holiday"));
  const future = checkSchedule({ ...meeting, meeting_date: "2027-09-01" }, avery);
  assert.ok(future.alerts.some(a => a.code === "holiday_coverage"));
});

test("draft time checks distinguish meetings from deadlines and ask about ambiguous times", () => {
  const draft = "My application deadline is November 3. Could we meet at 9 AM Beijing time on November 6?";
  assert.equal(maskMeetingTime(draft), "My application deadline is November 3. Could we meet at [MEETING_TIME]?");
  const compare = text => checkSchedule({ ...meeting, meeting_date: "2026-11-06", original_draft: text }, avery);
  assert.equal(compare(draft).verified_scheduling.draft_time_check.draft_schedule_mismatch, false);
  assert.equal(compare("Could we meet with Prof. Tian on 6 Nov at 09:30?").status, "needs_confirmation");
  assert.equal(compare("Could we meet on November 6 at 9 AM CST?").status, "needs_confirmation");
  assert.equal(compare("Could we meet on November 6 at 9 AM or November 7 at 10 AM?").status, "needs_confirmation");
});
