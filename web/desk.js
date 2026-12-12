"use strict";

const $ = id => document.getElementById(id);
const value = id => $(id).value.trim();
const viewNames = {compose: "Writing desk", contacts: "Contacts", profile: "My profile"};
let workspace, contactId, kind = "email", snapshot = null, revision = 0, busy = false;
let previewCheck = null, checkTimer = 0;
let sender = {};
let activeDemo = "", beforeDemoContact = null, demoSenderSchedule = null;
const requestedDemo = new URLSearchParams(location.search).get("demo");
const senderStorageKey = "crosstime.writingdesk.sender";
function displaySenderName() { return activeDemo ? "Sihan Yao" : sender.name; }
function loadSender(profileId) {
  try {
    const saved = JSON.parse(localStorage.getItem(senderStorageKey) || "null");
    if (profileId && saved?.profile === profileId) return saved.sender || {};
    if (saved) localStorage.removeItem(senderStorageKey);
  } catch {}
  return {};
}
const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai";
const atlas = new Image();
atlas.src = "./assets/atlas.png";
atlas.onload = () => { if (workspace) paintMap(); };

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function button(label, action, className = "text-btn") {
  const node = element("button", label, className);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}
function options(node, list) {
  node.replaceChildren(...list.map(([val, label]) => new Option(label, val)));
}
function currentContact() { return workspace?.contacts.find(c => c.id === contactId); }
function status(text) { $("result-status").textContent = text; }
async function api(path, body, method = body === undefined ? "GET" : "POST") {
  const headers = body === undefined ? {} : {"Content-Type": "application/json"};
  if (workspace?.profile_id) headers["X-CrossTime-Workspace"] = workspace.profile_id;
  const response = await fetch("/api/" + path, {
    method, headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store"
  });
  const result = await response.json().catch(() => null);
  if (response.status === 204) return {};
  if (!result) throw new Error("The Writing desk is temporarily unavailable. Please try again.");
  if (!response.ok) {
    const message = Array.isArray(result.detail) ? result.detail.map(x => x.msg).join(" ") : result.detail;
    const error = new Error(message || "Could not complete the request (" + response.status + ").");
    error.status = response.status;
    throw error;
  }
  return result;
}
function dialog(title, ...children) {
  $("dialog-title").textContent = title;
  $("dialog-body").replaceChildren(...children);
  if (!$("dialog").open) $("dialog").showModal();
}
function go(view) {
  if (!Object.hasOwn(viewNames, view)) view = "compose";
  for (const key of Object.keys(viewNames)) {
    $("view-" + key).hidden = key !== view;
    $("nav-" + key).classList.toggle("active", key === view);
  }
  $("crumb").textContent = viewNames[view];
  document.body.classList.remove("nav-open");
  $("scrim").hidden = true;
  if (location.hash !== "#" + view) history.replaceState(null, "", "#" + view);
}
function updateActions() {
  const available = Boolean(currentContact());
  const gate = snapshot?.preflight || previewCheck;
  const greetingBlocked = available && (gate?.greeting_blocked ??
    (!currentContact().salutation_confirmed || !currentContact().preferred_salutation.trim()));
  $("review").disabled = busy || !available;
  const needsEdit = ["out_of_scope", "needs_clarification"].includes(snapshot?.result.status);
  $("generate").disabled = busy || !available || !workspace?.deepseek_configured || greetingBlocked || needsEdit;
  let action = "Draft with DeepSeek";
  if (busy) action = "Working…";
  else if (!workspace?.deepseek_configured) action = "Drafting unavailable";
  else if (greetingBlocked) action = "Confirm the greeting first";
  else if (needsEdit) action = "Update your brief first";
  else if (gate?.requires_acknowledgement) {
    const hasHoliday = gate.alerts.some(a => a.code.includes("holiday"));
    const hasGreeting = gate.alerts.some(a => a.code.includes("greeting"));
    if (!snapshot) action = "Review before drafting";
    else if (hasHoliday && hasGreeting) action = "Accept date and greeting, then draft";
    else if (hasGreeting) action = "Use saved greeting and draft";
    else if (hasHoliday && snapshot.result.status === "needs_confirmation") action = "Confirm date and time, then draft";
    else if (hasHoliday) action = "Keep this date and draft";
    else action = "Accept timing and draft";
  } else if (snapshot?.result.status === "needs_confirmation") action = "Confirm time and draft";
  $("generate-label").textContent = action;
  $("save-draft").disabled = busy || !snapshot?.result.draft;
  $("mail-app").disabled = busy || !snapshot?.result.draft;
  $("apply-alternative").disabled = busy;
}
function clearMailLink() {
  $("mail-link").hidden = true;
  $("mail-link").removeAttribute("href");
}
function invalidate() {
  revision++;
  snapshot = null;
  previewCheck = null;
  $("brief-pane").hidden = false;
  $("draft-pane").hidden = $("review-results").hidden = $("meeting-intervals").hidden = true;
  $("draft-body").value = $("draft-subject").value = "";
  $("editor-title").textContent = kind === "reply" ? "Reply brief" : "Message brief";
  clearMailLink();
  status("");
  updateActions();
  queuePreflight();
}
function synchronous() {
  return kind === "meeting" || (kind === "reply" && $("reply-meeting").checked);
}
function timingControls() {
  const sync = synchronous();
  $("delivery-planning").hidden = sync;
  $("schedule").hidden = !sync && value("delivery-timing") !== "planned";
  $("schedule-purpose").textContent = sync ? "Proposed meeting" : "Planned email delivery";
  $("duration-field").hidden = !sync;
  $("delivery-help").hidden = sync;
}
function setKind(nextKind) {
  kind = nextKind;
  invalidate();
  for (const key of ["email", "reply", "meeting"]) $("kind-" + key).setAttribute("aria-pressed", String(key === kind));
  $("reply-inputs").hidden = kind !== "reply";
  timingControls();
  $("request-label").textContent = kind === "reply" ? "What would you like to add? (optional)" : "What would you like to say?";
  $("request").placeholder = kind === "reply" ? "Tell DeepSeek how you want to respond…" : "Ask for feedback, follow up on a paper, or suggest a meeting time…";
}
function countWords() {
  const n = value("request").split(/\s+/u).filter(Boolean).length;
  $("word-count").textContent = n + (n === 1 ? " word" : " words");
}
function resetBrief() {
  if (activeDemo) {
    activeDemo = "";
    $("demo-guide").hidden = true;
    const url = new URL(location.href);
    url.searchParams.delete("demo");
    history.replaceState(null, "", url);
  }
  for (const id of ["subject", "request", "incoming-email", "day", "time"]) $(id).value = "";
  $("reply-meeting").checked = false;
  $("delivery-timing").value = "now";
  $("duration").value = "30";
  $("output-language").value = "Match input";
  $("scenario").value = "auto";
  $("style").value = "balanced";
  $("dst-fold").value = "auto";
  $("sender-zone").value = sender.zone || localZone;
  setKind("email");
  countWords();
}
function contactInitials(contact) {
  return contact?.alias.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join("").toUpperCase() || "…";
}
function contactButton(contact, style, callback) {
  const node = button("", callback, style);
  node.append(element("span", contactInitials(contact), "avatar"));
  const label = element("span");
  label.append(element("b", contact.alias));
  if (style !== "person" && contact.relationship) label.append(element("small", contact.relationship));
  node.append(label);
  return node;
}
function selectContact(id) {
  if ($("dialog").open) $("dialog").close();
  if (contactId !== id) {contactId = id; resetBrief();}
  renderContacts();
  go("compose");
}
function renderContacts() {
  const contact = currentContact();
  $("people").replaceChildren(...workspace.contacts.slice(0, 6).map(c => contactButton(c, "person", () => selectContact(c.id))));
  $("to-name").textContent = contact?.alias || "Choose a contact";
  $("mini-avatar").textContent = contactInitials(contact);
  $("to-role").textContent = contact?.relationship || "";
  $("final-to").value = contact?.email || "";
  $("from-profile").textContent = displaySenderName() || "My profile";
  const grid = element("div", null, "dir-grid");
  for (const c of workspace.contacts) {
    const card = element("article", null, "panel dir-card");
    const actions = element("div", null, "dir-actions");
    actions.append(button("Write email", () => selectContact(c.id)), button("Email history", () => showHistory(c)),
      button("Edit", () => editContact(c)));
    card.append(element("span", contactInitials(c), "avatar"), element("h3", c.alias), element("p", [c.relationship, c.timezone].filter(Boolean).join(" · ")), actions);
    grid.append(card);
  }
  $("directory").replaceChildren(grid);
  const notes = [
    ["user-edit", "Preferred greeting", contact?.salutation_confirmed ? contact.preferred_salutation : "Needs confirmation"],
    ["clock", "Working hours", contact?.working_hours_start ? contact.working_hours_start + "–" + contact.working_hours_end : "Ask about availability"],
    ["calendar-event", "Holiday calendar", workspace.calendars[contact?.holiday_calendar] || "None selected"]
  ];
  $("notes-content").replaceChildren(...notes.map(([icon, k, v]) => {
    const row = element("div", null, "note-item"), label = element("div");
    label.append(element("small", k), element("b", v));
    row.append(element("i", null, "i i-" + icon), label);
    return row;
  }));
  $("history-button").disabled = !contact;
  updateClocks();
  updateActions();
}
function paintMap() {
  const canvas = $("route"), ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  if (atlas.naturalWidth) ctx.drawImage(atlas, 0, 0, w, h);
  const points = [value("sender-zone"), currentContact()?.timezone].map(zone => {
    const p = workspace.zone_coordinates?.[zone];
    return p && [(p[0] + 180) / 360 * w, (78 - p[1]) / 135 * h];
  });
  const [a,b] = points;
  if (a && b) {
    ctx.beginPath(); ctx.moveTo(...a);
    ctx.quadraticCurveTo((a[0] + b[0]) / 2, Math.max(4, Math.min(a[1], b[1]) - 82), ...b);
    ctx.strokeStyle = "#52755d"; ctx.lineWidth = 2; ctx.setLineDash([7, 6]); ctx.stroke(); ctx.setLineDash([]);
  }
  points.forEach((p, i) => {
    if (!p) return;
    ctx.beginPath(); ctx.arc(...p, 7, 0, 2 * Math.PI); ctx.fillStyle = i ? "#aa643d" : "#2b6245";
    ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = "#f4f6e7"; ctx.stroke();
  });
}
function updateClocks() {
  const now = new Date();
  const offsets = [];
  for (const [key, zone] of [["s", value("sender-zone")], ["r", currentContact()?.timezone]]) {
    let clock = "—", offset;
    if (zone) try {
      const parts = new Intl.DateTimeFormat("en-GB", {timeZone:zone, hour:"2-digit",minute:"2-digit",hourCycle:"h23",timeZoneName:"longOffset"}).formatToParts(now);
      const part = t => parts.find(p => p.type === t)?.value;
      clock = part("hour") + ":" + part("minute");
      const match = /^GMT([+-])(\d+):(\d+)$/.exec(part("timeZoneName"));
      offset = match ? (Number(match[2]) + Number(match[3])/60) * (match[1] === "-" ? -1 : 1) : 0;
    } catch {}
    offsets.push(offset);
    $("clock-" + key).textContent = clock;
    $("city-" + key).textContent = zone?.split("/").at(-1).replaceAll("_"," ") || "Choose a zone";
  }
  const difference = offsets[1] - offsets[0];
  $("difference").textContent = !Number.isFinite(difference) ? "" : difference === 0 ? "Same time" : Math.abs(difference) + "h " + (difference > 0 ? "ahead" : "behind");
  const displayZone = workspace.timezones.includes(value("sender-zone")) ? value("sender-zone") : localZone;
  $("time-date").textContent = now.toLocaleDateString(undefined, {weekday:"short",month:"short",day:"numeric",timeZone:displayZone});
  paintMap();
}
function readReview() {
  const scheduled = !$("schedule").hidden;
  return {original_draft:value("request"), subject:value("subject"), task:kind === "reply" ? "reply" : "compose",
    incoming_email:kind === "reply" ? value("incoming-email") : "", scenario:value("scenario"), output_language:value("output-language"),
    style:value("style"), intent:"auto", mode:synchronous() ? "synchronous" : "asynchronous", sender_timezone:value("sender-zone"),
    meeting_date:scheduled ? value("day") : "", meeting_time:scheduled ? value("time") : "",
    duration_minutes:Number(value("duration")) || 30, dst_fold:value("dst-fold")};
}
function briefPayload() {
  return {contact_id:contactId, review:readReview(),
    sender_schedule:snapshot?.sender_schedule ?? (activeDemo && demoSenderSchedule ? demoSenderSchedule : senderScheduleForRequest(sender, localZone))};
}
function alertMessage(alert) {
  const message = element("p", alert.message);
  if (alert.source?.startsWith("https://")) {
    const link = element("a", "View holiday calendar");
    link.href = alert.source;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    message.append(" ", link);
  }
  return message;
}
function presentWarning(check) {
  const box = $("warning"), contact = currentContact();
  box.replaceChildren();
  if (!contact) return;
  const missing = check?.greeting_blocked ?? (!contact.salutation_confirmed || !contact.preferred_salutation.trim());
  const alerts = check?.alerts || [];
  if (!missing && !alerts.length) return;
  const notice = element("section", null, "warn");
  const timing = alerts.some(a => !a.code.includes("greeting") && !a.code.includes("salutation"));
  const heading = missing ? "Confirm the recipient’s greeting" :
    (alerts.some(a => a.code.includes("holiday")) ? "Holiday advisory" :
    (alerts.some(a => a.code.includes("greeting")) ? "Check the professor’s greeting" : "Check the proposed time"));
  notice.append(element("h3",heading));
  notice.append(...alerts.map(alertMessage));
  if (missing && !alerts.some(a => a.code.includes("greeting") || a.code.includes("salutation"))) {
    notice.append(element("p","Confirm how " + contact.alias + " prefers to be addressed before drafting."));
  } else if (!missing && check?.confirmed_greeting) {
    notice.append(element("p","Saved greeting: " + check.confirmed_greeting));
  }
  const controls = element("div",null,"preflight-controls");
  if (missing) {
    const fix = button("Set preferred greeting", () => editContact(contact, true));
    fix.id = "fix-greeting";
    controls.append(fix);
  } else if (alerts.some(a => a.code.includes("greeting"))) {
    controls.append(button("Edit the greeting in my brief", () => $("request").focus()));
  }
  if (timing) controls.append(button(synchronous() ? "Change meeting time" : "Change planned delivery", () => {
    if (!synchronous()) {
      $("delivery-timing").value = "planned";
      timingControls();
      invalidate();
    }
    $("day").focus();
  }));
  notice.append(controls); box.append(notice);
}
function queuePreflight() {
  clearTimeout(checkTimer);
  presentWarning(null);
  const edit = revision;
  checkTimer = setTimeout(async () => {
    if (!currentContact() || snapshot || busy || edit !== revision) return;
    try {
      const response = await api("preflight",briefPayload());
      if (edit === revision && !busy && !snapshot) {
        previewCheck = response.preflight;
        presentWarning(previewCheck);
        updateActions();
      }
    } catch {
      // A full review validates incomplete fields and reports connection errors on demand.
    }
  }, 250);
}
function showSources(context, result) {
  const emails = context.email_history || [];
  const guides = context.writing_guidance || [];
  const count = emails.length + guides.length;
  const generated = result.draft && result.draft_source !== "presentation_sample";
  $("show-sources").hidden = !count;
  $("show-sources").textContent = count === 1 ? "View 1 source" : "View " + count + " sources";
  $("sources-heading").textContent = generated ? "Sources shared with DeepSeek" : "Sources selected for DeepSeek";
  const history = $("retrieved-history");
  history.replaceChildren();
  for (const email of emails) {
    const source = element("article", null, "source-entry");
    const direction = {incoming:"Received", draft:"Draft", sent:"Sent"}[email.direction] || "Email";
    source.append(element("strong", [direction, email.subject || "(no subject)"].join(" · ")),
      element("p", email.excerpt));
    history.append(source);
  }
  if (!emails.length) history.append(element("p", "No previous email matched this brief."));
  const list = $("writing-guides");
  list.hidden = !guides.length;
  list.replaceChildren();
  for (const guide of guides) {
    const entry = element("details");
    entry.append(element("summary", "Writing guide · " + (guide.title || guide.id)));
    entry.append(element("p", guide.guidance), element("small", "CrossTime · " + guide.id));
    list.append(entry);
  }
}
function showReview(response) {
  snapshot = response;
  clearTimeout(checkTimer);
  clearMailLink();
  presentWarning(response.preflight);
  const r = response.result, c = r.context || {};
  $("review-results").hidden = false;
  $("review-status").textContent = [r.status.replaceAll("_"," "), r.generated_scenario || c.scenario, c.output_language].filter(Boolean).join(" · ");
  $("alerts").replaceChildren(...(r.clarification_questions || []).map(question => element("p", question)),
    ...(r.alerts || []).map(alertMessage));
  showSources(c, r);
  $("payload-preview").textContent = r.payload_preview || "Resolve the requested information to prepare a request.";
  const alternatives = r.scheduling?.alternatives || [];
  options($("alternative-select"), alternatives.map(a => [a.sender_local,a.label]));
  if (activeDemo === "followup") {
    const monday = alternatives.find(a => a.recipient_local.startsWith("2026-12-28T09:00"));
    if (monday) $("alternative-select").value = monday.sender_local;
  }
  $("alternative-row").hidden = !alternatives.length;
  const schedule = r.scheduling || {};
  $("meeting-intervals").textContent = schedule.sender_local ? "You: " + schedule.sender_local + " · Recipient: " + schedule.recipient_local : "";
  $("meeting-intervals").hidden = !schedule.sender_local;
  if (r.draft) {
    const sample = r.draft_source === "presentation_sample";
    $("draft-origin").textContent = (sample ? "Presentation sample" : workspace.model || "DeepSeek") + " · " + (r.generated_scenario || c.scenario || "Email");
    $("draft-subject").value = r.generated_subject || response.review.subject;
    let body = r.draft;
    const signature = displaySenderName();
    if (signature) body = body.includes("[Your name]") ? body.replaceAll("[Your name]", () => signature) : body.trimEnd() + "\n" + signature;
    $("draft-body").value = body;
    $("final-to").value = currentContact()?.email || "";
    const planned = response.review.mode === "asynchronous" && response.review.meeting_date && response.review.meeting_time;
    $("planned-delivery-note").hidden = !planned;
    $("planned-delivery-note").textContent = planned
      ? `Schedule delivery in your email app for ${response.review.meeting_date} at ${response.review.meeting_time} (${response.review.sender_timezone}).` : "";
    $("brief-pane").hidden = true;
    $("draft-pane").hidden = false;
    $("editor-title").textContent = kind === "reply" ? "Your reply" : "Your draft";
    status("Your draft is ready to edit.");
  } else {
    $("brief-pane").hidden = false; $("draft-pane").hidden = true;
    status(r.status === "needs_confirmation" ? "Check the proposed meeting time below, then confirm to draft."
      : r.status === "needs_clarification" ? "Review the missing information below."
      : r.status === "out_of_scope" ? "CrossTime can help write email. Review the guidance below."
      : r.status === "generation_failed" ? (r.alerts?.at(-1)?.message || "DeepSeek could not generate this draft.") : "Context reviewed.");
  }
  updateActions();
}
async function run(action) {
  if (busy) return;
  if (action !== "alternative") {
    const input = kind === "reply" ? "incoming-email" : "request";
    if (!value(input)) {
      status(kind === "reply" ? "Paste the incoming email first." : "Describe what you'd like to say first.");
      $(input).focus();
      return;
    }
  }
  if (action !== "alternative" && !synchronous() && value("delivery-timing") === "planned" && (!value("day") || !value("time"))) {
    status("Choose the planned delivery date and time, or select If sent now.");
    $(!value("day") ? "day" : "time").focus();
    return;
  }
  const rev = revision;
  const body = briefPayload();
  if (snapshot) {
    body.review_id = snapshot.review_id;
    body.confirm_mismatch = action === "generate" && snapshot.result.status === "needs_confirmation";
    body.acknowledge_preflight = action === "generate" && Boolean(snapshot.preflight?.requires_acknowledgement);
  }
  busy = true; updateActions();
  status("Checking this email…");
  try {
    // Review and generation are separate calls. Display any gate before asking
    // the student to acknowledge it with the newly labeled generation button.
    if (action === "generate" && !snapshot) {
      const reviewed = await api("review",body);
      if (rev !== revision) return;
      showReview(reviewed);
      if (reviewed.preflight?.requires_acknowledgement || reviewed.preflight?.greeting_blocked ||
          ["needs_confirmation","needs_clarification","out_of_scope"].includes(reviewed.result.status)) {
        if (reviewed.preflight?.requires_acknowledgement) status("Review the warning above before drafting.");
        return;
      }
      body.review_id = reviewed.review_id;
    }
    if (action === "generate") status("Preparing your DeepSeek draft…");
    const data = action === "alternative" ? {review_id:snapshot.review_id, sender_local:value("alternative-select")} : body;
    const result = await api(action, data);
    if (rev !== revision) return;
    if (action === "alternative") {
      $("day").value = result.review.meeting_date; $("time").value = result.review.meeting_time; $("dst-fold").value = result.review.dst_fold;
    }
    showReview(result);
  } catch (err) {
    if (rev !== revision) return;
    if (err.status === 409) invalidate();
    status(err.message);
  }
  finally {
    busy = false;
    updateActions();
    if (rev !== revision && !snapshot) queuePreflight();
  }
}

async function finishDraft(action) {
  if (busy || !snapshot?.result.draft) return;
  const rev = revision, id = snapshot.review_id;
  const final = {review_id:id, recipient:value("final-to"), subject:value("draft-subject"), body:$("draft-body").value};
  busy = true;
  updateActions();
  clearMailLink();
  status(action === "save" ? "Saving draft…" : "Preparing email…");
  try {
    const result = await api(action, final);
    if (revision !== rev) return;
    const changed = final.recipient !== value("final-to") || final.subject !== value("draft-subject") || final.body !== $("draft-body").value;
    if (action === "mailto" && result.url?.startsWith("mailto:") && !changed) {
      $("mail-link").href = result.url;
      $("mail-link").hidden = false;
    }
    status(changed ? (action === "mailto" ? "Draft edited. Prepare the updated version." : result.message + " Edits since that action are separate.") : result.message);
  } catch (err) { if (revision === rev) status(err.message); }
  finally { busy = false; updateActions(); }
}
function reportDialogError(text) {
  const error = $("dialog-body").querySelector(".dialog-error") || element("p", "", "dialog-error");
  error.setAttribute("role","alert");
  error.textContent = text;
  $("dialog-body").append(error);
}
function contactPicker() {
  const list = element("div");
  for (const c of workspace.contacts) list.append(contactButton(c, "contact-choice", () => selectContact(c.id)));
  list.append(button("Add contact", () => editContact()));
  dialog("Choose a recipient", list);
}
function editContact(contact, focusGreeting = false) {
  const form = element("form");
  const grid = element("div", null, "profile-grid");
  const fields = {};
  function field(key, label, type = "text", choices = null) {
    const wrapper = element("label", label, "field");
    const control = element(choices ? "select" : "input");
    if (choices) options(control, choices);
    else control.type = type;
    control.name = key;
    if (type === "checkbox") control.checked = Boolean(contact?.[key]);
    else control.value = contact?.[key] || "";
    wrapper.append(control);
    grid.append(wrapper);
    fields[key] = control;
    return control;
  }
  field("alias","Contact name").required = true;
  field("email","Email address","email");
  field("relationship","Relationship");
  const greeting = field("preferred_salutation","Preferred greeting");
  const confirmed = field("salutation_confirmed","Greeting confirmed","checkbox");
  greeting.addEventListener("input", () => { confirmed.checked = false; });
  const zone = field("timezone","Time zone");
  zone.setAttribute("list","zones");
  field("working_hours_start","Workday starts","time");
  field("working_hours_end","Workday ends","time");
  const calendars = Object.entries(workspace.calendars).filter(([key]) => key);
  const calendar = field("holiday_calendar","Holiday calendar","text",[["","No calendar"],...calendars]);
  let autoCalendar = !contact || (Boolean(zone.value) && calendar.value === (workspace.calendar_defaults?.[zone.value] || ""));
  calendar.addEventListener("change", () => { autoCalendar = false; });
  zone.addEventListener("change", () => { if (autoCalendar) calendar.value = workspace.calendar_defaults?.[zone.value] || ""; });
  field("preference_evidence","Source of preference (optional)");
  const actions = element("div", null, "actions");
  const save = element("button","Save contact","button primary"); save.type = "submit";
  if (contact) actions.append(button("Delete contact", async () => {
    if (!window.confirm("Delete " + contact.alias + " and their saved email history?")) return;
    try {
      await api("contacts/" + contact.id, undefined, "DELETE");
      await refreshWorkspace(contact.id === contactId ? null : contactId);
      $("dialog").close();
    } catch (err) { reportDialogError(err.message); }
  }));
  actions.append(save); form.append(grid,actions);
  form.addEventListener("submit", async e => {
    e.preventDefault();
    if (confirmed.checked && !greeting.value.trim()) {
      reportDialogError("Enter the greeting to confirm.");
      greeting.focus();
      return;
    }
    const record = {...contact};
    for (const [key,input] of Object.entries(fields)) record[key] = input.type === "checkbox" ? input.checked : input.value.trim();
    save.disabled = true;
    try {
      const saved = await api("contacts",record);
      await refreshWorkspace(contact ? contactId : saved.id);
      $("dialog").close();
    } catch (err) { reportDialogError(err.message); }
    finally { save.disabled = false; }
  });
  dialog(contact ? "Edit " + contact.alias : "Add a contact",form);
  if (focusGreeting) greeting.focus();
}
async function showHistory(c = currentContact()) {
  if (!c) return;
  const title = c.alias + " · Saved email history";
  const body = element("div");
  dialog(title,body);
  body.textContent = "Loading emails…";
  try {
    await renderContactHistory(c, body);
  } catch (err) { body.textContent = err.message; }
}
function returnToBlankWorkspace() {
  history.replaceState(null, "", location.pathname + "#compose");
  location.reload();
}
function settings() {
  const reset = button("Reset guest workspace", async () => {
    if (!window.confirm("Delete your contacts, email history, drafts and sender profile across tabs in this browser? This cannot be undone.")) return;
    reset.disabled = true;
    try {
      await api("reset", {});
      try {
        localStorage.removeItem(senderStorageKey);
        localStorage.setItem("crosstime.reset", String(Date.now()));
      } catch {}
      returnToBlankWorkspace();
    } catch (err) {
      reportDialogError(err.message);
      reset.disabled = false;
    }
  }, "button quiet reset-guest");
  reset.disabled = busy;
  const modelStatus = workspace.deepseek_configured ? workspace.model || "DeepSeek" : "DeepSeek temporarily unavailable";
  dialog("Settings", element("h3", "Guest workspace"),
    element("p", "A guest workspace opens automatically. Returning in the same browser restores your profile, contacts and saved emails for seven days after your last visit. A new browser or a reset gives you a fresh workspace. Reset before leaving a shared device."),
    element("h3", modelStatus),
    element("p", "Use fictional or anonymized text. Select Review context to see the text and matching excerpts that DeepSeek will receive when you generate a draft. You control delivery in your email app."),
    element("p", "Each guest can request up to 15 drafts a day, subject to the shared demo limit."), reset);
}
const demoGuide = {
  greeting: ["Professor’s preferred greeting", "Set Professor Chen’s preferred greeting and confirm it. Your brief stays in the editor while you update the contact."],
  "email-holiday": ["Holiday email delivery", "Check the recipient’s holiday before drafting. Choose a different planned delivery time or acknowledge the holiday to continue."],
  reply: ["Rivergate live demo · English reply", "The incoming message has been filed for Professor Avery (demo). Check “Dear Avery,”, the December 18 deadline and the 250-word limit. Generate the English reply or continue to the Chinese follow-up."],
  followup: ["Rivergate live demo · Chinese follow-up", "Review the saved abstract requirements and the proposed December 26 meeting. In New York it falls on Christmas Day at 20:00. Under Context review choose December 28 at 09:00 New York, apply it, then confirm and draft in Chinese. That alternative is 22:00 in Shanghai."],
  meeting: ["Professor Tian · Research progress meeting", "This editable reference email uses Sihan Yao’s signature and the saved greeting. Both people are in Shanghai on December 16 at 09:00. Choose Edit brief to generate a new version with DeepSeek."],
  holiday: ["Holiday conflict · Christmas Day", "The proposed check-in falls at 10:00 on Christmas Day in New York, during Avery’s usual office hours. Review the U.S. holiday advisory and choose an alternative if needed."],
  "after-hours": ["Outside working hours · Midweek evening", "The Thursday 09:00 Shanghai meeting falls on Wednesday, December 16 at 20:00 in New York. Avery’s office closes at 17:00 on this ordinary workday."]
};
function exitDemo() {
  if (activeDemo && workspace.contacts.some(c => c.id === beforeDemoContact)) contactId = beforeDemoContact;
  resetBrief(); renderContacts(); go("compose");
}
async function loadExample(requested) {
  const key = requested === "live" ? "reply" : requested;
  if (!Object.hasOwn(demoGuide,key) || busy) return;
  if ($("example-gallery").open) $("example-gallery").close();
  const rev = ++revision;
  busy = true; updateActions();
  try {
    const response = await api("examples/" + key, {});
    if (rev !== revision) return;
    if (!activeDemo) beforeDemoContact = contactId;
    resetBrief();
    activeDemo = key;
    demoSenderSchedule = response.sender_schedule;
    const c = response.contact, brief = response.review;
    workspace.contacts = [...workspace.contacts.filter(item => item.id !== c.id), c];
    contactId = c.id;
    const isMeeting = brief.mode === "synchronous";
    $("reply-meeting").checked = brief.task === "reply" && isMeeting;
    $("delivery-timing").value = !isMeeting && brief.meeting_date ? "planned" : "now";
    setKind(brief.task === "reply" ? "reply" : (isMeeting ? "meeting" : "email"));
    for (const [id, fill] of Object.entries({
      subject:brief.subject, request:brief.original_draft, "incoming-email":brief.incoming_email,
      "sender-zone":brief.sender_timezone, day:brief.meeting_date, time:brief.meeting_time,
      duration:brief.duration_minutes, "output-language":brief.output_language, scenario:brief.scenario,
      style:brief.style, "dst-fold":brief.dst_fold || "auto"
    })) $(id).value = fill ?? "";
    countWords(); renderContacts(); showReview(response); go("compose");
    $("demo-title").textContent = demoGuide[key][0];
    $("demo-instructions").textContent = demoGuide[key][1];
    $("demo-guide").hidden = false;
    $("demo-steps").hidden = !["reply","followup"].includes(key);
    for (const b of $("demo-steps").querySelectorAll("button")) b.setAttribute("aria-pressed",String(b.dataset.example === key));
    const url = new URL(location.href);
    url.searchParams.set("demo",requested);
    history.replaceState(null,"",url);
    if ($("demo-guide").getBoundingClientRect().bottom < 0) $("demo-guide").scrollIntoView({block:"start"});
  } catch (err) { status(err.message); }
  finally { busy = false; updateActions(); }
}
async function refreshWorkspace(preferred, initial = false) {
  const data = await api("workspace");
  if (workspace && data.profile_id !== workspace.profile_id) {
    returnToBlankWorkspace();
    return;
  }
  if (initial) sender = loadSender(data.profile_id);
  const previous = contactId;
  workspace = data;
  contactId = data.contacts.find(c => c.id === preferred)?.id ?? data.default_contact_id ?? data.contacts[0]?.id ?? null;
  if (initial || previous !== contactId) resetBrief(); else invalidate();
  options($("zones"), data.timezones.map(z => [z,z]));
  $("mode-label").textContent = data.deepseek_configured ? "DeepSeek ready" : "Review only";
  $("my-name").value = sender.name || ""; $("my-zone").value = sender.zone || localZone;
  fillSenderSchedule(sender, localZone, data);
  renderContacts();
}
function bind() {
  window.addEventListener("storage", event => {
    if (event.key === "crosstime.reset" || (event.key === senderStorageKey && !event.newValue)) returnToBlankWorkspace();
  });
  for (const key of Object.keys(viewNames)) $("nav-" + key).onclick = () => go(key);
  window.addEventListener("hashchange",() => go(location.hash.slice(1)));
  $("hamburger").onclick = () => {document.body.classList.add("nav-open"); $("scrim").hidden = false;};
  $("scrim").onclick = () => {document.body.classList.remove("nav-open"); $("scrim").hidden = true;};
  $("close-dialog").onclick = () => $("dialog").close();
  $("close-examples").onclick = () => $("example-gallery").close();
  $("open-live-demo").onclick = () => loadExample("live");
  $("exit-demo").onclick = exitDemo;
  for (const id of ["open-examples","all-examples"]) $(id).onclick = () => $("example-gallery").showModal();
  document.querySelectorAll("[data-example]").forEach(b => b.onclick = () => loadExample(b.dataset.example));
  for (const key of ["email","reply","meeting"]) $("kind-" + key).onclick = () => setKind(key);
  $("reply-meeting").onchange = () => setKind("reply");
  $("delivery-timing").onchange = () => { timingControls(); invalidate(); };
  for (const id of ["request","subject","incoming-email","scenario","output-language","style","day","time","duration","sender-zone","dst-fold"]) {
    $(id).addEventListener("input", () => { invalidate(); countWords(); if (id === "sender-zone") updateClocks(); });
  }
  for (const id of ["draft-subject","draft-body","final-to"]) $(id).oninput = () => { clearMailLink(); status(""); };
  $("new-message").onclick = () => { exitDemo(); $("request").focus(); };
  $("choose-person").onclick = contactPicker;
  $("edit-person").onclick = () => editContact(currentContact());
  $("new-contact").onclick = () => editContact();
  $("from-profile").onclick = $("edit-zone").onclick = () => go("profile");
  $("settings").onclick = $("status-pill").onclick = $("privacy-settings").onclick = settings;
  $("show-sources").onclick = () => {
    $("sources").focus({preventScroll:true});
    $("sources").scrollIntoView({block:"center"});
  };
  $("history-button").onclick = () => showHistory();
  $("review").onclick = () => run("review");
  $("generate").onclick = () => run("generate");
  $("apply-alternative").onclick = () => run("alternative");
  $("back-to-brief").onclick = () => {
    $("draft-pane").hidden = true; $("brief-pane").hidden = false;
    $("editor-title").textContent = kind === "reply" ? "Reply brief" : "Message brief";
    status(""); $("request").focus();
  };
  $("save-draft").onclick = () => finishDraft("save");
  $("mail-app").onclick = () => finishDraft("mailto");
  $("sender-form").onsubmit = e => {
    e.preventDefault();
    if (!workspace.timezones.includes(value("my-zone"))) { $("sender-status").textContent = "Select a time zone from the list."; return; }
    const updated = {name:value("my-name"), ...readSenderSchedule()};
    if (updated.opens >= updated.closes) { $("sender-status").textContent = "Choose an end time later than the start time."; return; }
    try { localStorage.setItem(senderStorageKey,JSON.stringify({profile: workspace.profile_id, sender: updated})); }
    catch { $("sender-status").textContent = "Browser storage is unavailable. Your profile could not be saved."; return; }
    sender = updated;
    if (activeDemo) {
      contactId = beforeDemoContact;
      resetBrief();
    }
    $("sender-zone").value = sender.zone; invalidate(); renderContacts();
    $("sender-status").textContent = "Profile saved in this browser.";
  };
}
async function start() {
  try {
    await refreshWorkspace(null,true);
    bind(); go(location.hash.slice(1)); setInterval(updateClocks,30000);
    if (requestedDemo) await loadExample(requestedDemo);
  } catch (err) { status("Unable to open the Writing desk. " + err.message); console.error(err); }
}
start();
