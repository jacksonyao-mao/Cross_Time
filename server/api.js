import zones from "../data/zones.json" with {type:"json"};
import { openWorkspace, Problem } from "./workspaces.js";
import { checkIncoming, readImport, saveMessage, prepareMail } from "./mail.js";
import { reviewInput, senderSchedule, saveContact, calendars, languages } from "./inputs.js";
import { sampleThread, loadExample, tianSample } from "./examples.js";
import { checkSchedule, applyAlternative } from "./schedule.js";
import { buildContext, previewPayload, generateDraft } from "./drafting.js";

function workspace(guest, env) {
  const contacts = guest.state.contacts;
  return {
    ...zones, contacts, calendars, languages, profile_id: guest.profile, default_contact_id: contacts[0]?.id ?? null,
    model: env.DEEPSEEK_MODEL || "deepseek-flash", deepseek_configured: Boolean(env.DEEPSEEK_API_KEY)
  };
}

async function prepare(guest, contact, review, schedule, model, example) {
  let current;
  if (review.task === "reply") {
    await checkIncoming(contact, review.incoming_email);
    current = saveMessage(guest.state, contact, {
      direction: "incoming", subject: review.subject, body: review.incoming_email
    });
  }
  if (example || current) await guest.save();
  const history = guest.messages(contact.id).filter(message => message.id !== current);
  const {preflight, ...result} = checkSchedule(review, contact, schedule);
  result.context = buildContext(review, contact, history, result);
  result.payload_preview = result.missing_fields.length ? "" : previewPayload(result.context, model);
  if (example === "meeting") Object.assign(result, tianSample(review, result, contact));
  const response = {review, contact_id: contact.id, sender_schedule: schedule, preflight, result};
  return guest.saveReview(response, contact);
}

async function generate(guest, data, env, transport) {
  const saved = await guest.getReview(data.review_id);
  const contact = guest.contact(saved.contact_id);
  const review = reviewInput(data.review);
  const schedule = senderSchedule(data.sender_schedule);
  if (data.contact_id !== contact.id || JSON.stringify(review) !== JSON.stringify(reviewInput(saved.review)) ||
      JSON.stringify(schedule) !== JSON.stringify(senderSchedule(saved.sender_schedule))) {
    throw new Problem("Your brief or schedule changed. Review the latest version.", 409);
  }
  const {result, preflight} = saved;
  const current = checkSchedule(review, contact, schedule);
  if (JSON.stringify(current.preflight) !== JSON.stringify(preflight)) {
    return prepare(guest, contact, review, schedule, env.DEEPSEEK_MODEL || "deepseek-flash");
  }
  if (result.missing_fields.length || !result.payload_preview ||
      (preflight.requires_acknowledgement && data.acknowledge_preflight !== true) ||
      (result.status === "needs_confirmation" && data.confirm_mismatch !== true)) {
    return {...saved, review_id: data.review_id};
  }
  if (!env.DEEPSEEK_API_KEY) throw new Problem("DeepSeek is unavailable. You can still review the email.", 503);
  await guest.reserveDraft();
  let draft;
  try {
    draft = await generateDraft(result.context, contact, result.payload_preview, env.DEEPSEEK_API_KEY, transport);
  } catch (error) {
    throw new Problem(error.message, 422);
  }
  return guest.saveReview({...saved, result: {...result, ...draft}}, contact);
}

async function contacts(guest, method, match, data) {
  const contact = guest.contact(Number(match[1]));
  const action = match[2];
  if (!action && method === "DELETE") {
    guest.state.contacts = guest.state.contacts.filter(c => c.id !== contact.id);
    guest.state.history = guest.state.history.filter(item => item.contact_id !== contact.id);
    await guest.save();
    return {message: "Contact and history deleted."};
  }
  if (method === "GET" && action === "/history") {
    return {messages: guest.messages(contact.id), samples: sampleThread(contact)};
  }
  if (method === "POST" && ["/history/import", "/history/samples"].includes(action)) {
    const messages = action === "/history/import" ? [await readImport(contact, data)] : sampleThread(contact);
    const ids = messages.map(item => saveMessage(guest.state, contact, item));
    await guest.save();
    return {ids};
  }
  throw new Problem("Unknown contact operation.", 404);
}

async function route(guest, path, method, data, env, transport) {
  if (method === "GET" && path === "workspace") return workspace(guest, env);
  const contactPath = /^contacts\/(\d+)(\/history(?:\/import|\/samples)?)?$/.exec(path);
  if (contactPath) return contacts(guest, method, contactPath, data);
  if (method !== "POST") throw new Problem("Unknown operation.", 404);
  const model = env.DEEPSEEK_MODEL || "deepseek-flash";
  if (path === "reset") {
    await guest.reset();
    return {message: "Workspace cleared."};
  }
  if (path === "contacts") {
    const contact = saveContact(guest, data);
    await guest.save();
    return contact;
  }
  if (path.startsWith("examples/")) {
    const key = path.slice("examples/".length);
    const example = loadExample(guest.state, key);
    if (!example) throw new Problem("Select a listed example.", 404);
    const {contact, review, sender_schedule, history} = example;
    for (const item of history) saveMessage(guest.state, contact, item);
    const response = await prepare(guest, contact, review, sender_schedule, model, key);
    return {...response, contact};
  }
  if (path === "preflight" || path === "review") {
    if (!data.review) throw new Problem("Enter your message brief.");
    const contact = guest.contact(data.contact_id);
    const review = reviewInput(data.review, path === "preflight");
    const schedule = senderSchedule(data.sender_schedule);
    if (path === "preflight") return {preflight: checkSchedule(review, contact, schedule).preflight};
    return prepare(guest, contact, review, schedule, model);
  }
  if (path === "generate") return generate(guest, data, env, transport);
  if (path === "alternative") {
    const previous = await guest.getReview(data.review_id);
    if (!previous.result.scheduling.alternatives.some(item => item.sender_local === data.sender_local)) {
      throw new Problem("Select one of the suggested meeting times.");
    }
    const review = applyAlternative(previous.review, previous.result.scheduling, data.sender_local);
    return prepare(guest, guest.contact(previous.contact_id), review, previous.sender_schedule, model);
  }
  if (path === "save" || path === "mailto") {
    const previous = await guest.getReview(data.review_id);
    if (!previous.result.draft) throw new Problem("Generate your draft first.");
    const contact = guest.contact(previous.contact_id);
    if (path === "mailto") return prepareMail(contact, guest.state, data);
    saveMessage(guest.state, contact, {direction: "draft", subject: data.subject, body: data.body});
    await guest.save();
    return {message: "Draft saved to this contact’s history."};
  }
  throw new Problem("Unknown operation.", 404);
}

async function readBody(request, limit) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new Problem("Send a JSON request.", 415);
  }
  if (Number(request.headers.get("content-length")) > limit) throw new Problem("Message too large.", 413);
  const reader = request.body?.getReader();
  if (!reader) throw new Problem("Enter the message details.");
  const decoder = new TextDecoder();
  let raw = "", size = 0;
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) throw new Problem("Message too large.", 413);
    raw += decoder.decode(value, {stream: true});
  }
  try {
    const input = JSON.parse(raw + decoder.decode());
    if (input && typeof input === "object" && !Array.isArray(input)) return input;
  } catch {}
  throw new Problem("Check the message details.");
}

export async function handleApi(request, env, transport) {
  const url = new URL(request.url);
  const path = url.pathname.slice("/api/".length);
  const headers = new Headers({"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"});
  try {
    const origin = request.headers.get("Origin");
    if ((origin && origin !== url.origin) || request.headers.get("Sec-Fetch-Site") === "cross-site") {
      throw new Problem("Open the Writing Desk to perform this action.", 403);
    }
    const guest = await openWorkspace(request, env.DB, request.method === "GET" && path === "workspace");
    const data = request.method === "POST" ? await readBody(request, path.endsWith("/import") ? 2_810_000 : 240_000) : {};
    const result = await route(guest, path, request.method, data, env, transport);
    headers.set("Set-Cookie", guest.cookie);
    return Response.json(result, {headers});
  } catch (error) {
    if (error instanceof Problem) return Response.json({detail: error.message}, {status: error.status, headers});
    console.error("CrossTime processing error", error.name);
    return Response.json({detail: "Could not complete this request. Check the details and try again."}, {status: 500, headers});
  }
}
