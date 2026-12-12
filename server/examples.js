const rivergate = "Rivergate seminar abstract";
const incoming = "For the Rivergate seminar, please send the revised abstract by December 18. Keep it under 250 words.";

const avery = {
  alias: "Professor Avery", relationship: "Research supervisor", email: "",
  preferred_salutation: "Dear Avery,", salutation_confirmed: true,
  timezone: "America/New_York", working_hours_start: "09:00", working_hours_end: "17:00",
  holiday_calendar: "US_FEDERAL_2026", preference_evidence: "Please just call me Avery.",
  communication_preferences: "Prefers concise messages with a clear request."
};
const lin = {
  ...avery, alias: "Dr. Lin", relationship: "Professor", preferred_salutation: "Dear Dr. Lin,",
  timezone: "Asia/Shanghai", holiday_calendar: "CHINA_PUBLIC_2026",
  preference_evidence: "Signed previous correspondence as Dr. Lin.", communication_preferences: ""
};
const admissions = {
  ...avery, alias: "Graduate Admissions Office", relationship: "Program office",
  preferred_salutation: "Dear Graduate Admissions Office,", preference_evidence: "Use the office name.",
  communication_preferences: ""
};

export function sampleThread(contact) {
  const description = contact.alias + " " + contact.relationship;
  let topic, question, answer;
  if (/avery/i.test(description)) {
    topic = "Rivergate seminar preparation";
    question = "For the Rivergate seminar, could you identify the audience for the abstract and describe the project in plain language?";
    answer = "I’ll aim the abstract at first-year seminar students and explain the project in plain language.";
  } else if (/admission|program office/i.test(description)) {
    topic = "Application writing sample";
    question = "Please send one PDF writing sample and include your program name on the first page.";
    answer = "I’ll combine the sample into one PDF and add the program name to its first page.";
  } else if (/prof|research|supervisor|faculty|dr\./i.test(description)) {
    topic = "Revised research outline";
    question = "Could you send the revised research outline before we meet? Please include one paragraph explaining the interview method.";
    answer = "I’ll revise the outline and add a paragraph about the interview method before our meeting.";
  } else {
    topic = "Workshop planning";
    question = "For the workshop, please bring two questions for the discussion and a short introduction.";
    answer = "I’ll prepare two discussion questions and a brief introduction for the workshop.";
  }
  const subject = "Fictional example · " + topic;
  return [{subject, direction: "incoming", body: question}, {subject: "Re: " + subject, direction: "sent", body: answer}];
}

export function initialState() {
  const contacts = [avery, lin, admissions].map((profile, i) => ({
    ...profile, id: i+1, updated_at: new Date().toISOString()
  }));
  return {contacts, history: [], nextContact: 4, nextMessage: 1, demos: {}};
}

const personas = {
  avery: {...avery, alias: "Professor Avery (demo)"},
  tian: {...lin, alias: "Professor Tian (demo)", preferred_salutation: "Dear Prof Tian,",
    working_hours_start: "08:30", relationship: "Research supervisor", preference_evidence: "Fictional example"},
  chen: {...lin, alias: "Professor Chen (greeting demo)", preferred_salutation: "", salutation_confirmed: false, preference_evidence: ""}
};
const cases = {
  reply: {task: "reply", subject: rivergate, original_draft: "Thank Avery and confirm the deadline and word limit.", incoming_email: incoming},
  followup: {subject: rivergate, output_language: "Simplified Chinese", original_draft: "Use the earlier abstract requirements. Ask to meet on December 26 at 9 AM Beijing time.", meeting_date: "2026-12-26", meeting_time: "09:00", mode: "synchronous"},
  greeting: {subject: "Feedback on my outline", original_draft: "Ask for feedback on the revised outline."},
  "email-holiday": {subject: "Rivergate reading list", original_draft: "Thank Avery for sharing the reading list.", meeting_date: "2026-12-26", meeting_time: "09:00"},
  holiday: {subject: "Project check-in", original_draft: "Could we meet to review the project?", mode: "synchronous", sender_timezone: "America/New_York", meeting_date: "2026-12-25", meeting_time: "10:00"},
  "after-hours": {subject: "Midweek project check-in", original_draft: "Could we meet to discuss our progress?", mode: "synchronous", meeting_date: "2026-12-17", meeting_time: "09:00"},
  meeting: {subject: "Research progress meeting", original_draft: "Could we meet online to discuss the revised research outline? Ask for feedback and confirm availability.", mode: "synchronous", meeting_date: "2026-12-16", meeting_time: "09:00"}
};

export function loadExample(state, key) {
  if (!Object.hasOwn(cases, key)) return null;
  const name = key === "greeting" ? "chen" : key === "meeting" ? "tian" : "avery";
  const persona = personas[name];
  let contact = state.contacts.find(item => item.id === state.demos[name]);
  if (!contact || (name !== "chen" && Object.keys(persona).some(field => contact[field] !== persona[field]))) {
    contact = {...persona, id: state.nextContact++, updated_at: new Date().toISOString()};
    state.demos[name] = contact.id;
    state.contacts.push(contact);
  }
  const review = {
    task: "compose", scenario: "academic", intent: "auto", style: "balanced", mode: "asynchronous",
    output_language: "English", incoming_email: "", sender_timezone: "Asia/Shanghai", duration_minutes: 30,
    meeting_date: "", meeting_time: "", dst_fold: "auto", ...cases[key]
  };
  const sender_schedule = {zone: review.sender_timezone, working_days: [0,1,2,3,4], opens: "09:00", closes: "17:00", holiday_calendar: "auto"};
  const history = sampleThread(contact);
  if (key === "followup") history.push({direction: "incoming", subject: rivergate, body: incoming});
  return {review, contact, sender_schedule, history};
}

export function tianSample(review, result, contact) {
  return {
    draft_source: "presentation_sample", generated_subject: review.subject, generated_scenario: "academic",
    draft: contact.preferred_salutation + "\n\nCould we meet online on " + result.verified_scheduling.recipient_display +
      " to discuss the revised research outline? I would appreciate your feedback on it, and please let me know whether that time works for you.\n\nBest regards,\n[Your name]"
  };
}
