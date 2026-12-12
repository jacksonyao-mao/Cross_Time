import PostalMime from "postal-mime";
import { Problem } from "./workspaces.js";

export function text(value, limit, label) {
  if (value == null) return "";
  if (typeof value !== "string" || value.length > limit || value.includes("\0")) {
    throw new Problem("Check " + label + " (maximum " + limit + " characters).");
  }
  return value.trim();
}

export function address(value) {
  const email = text(value, 254, "the email address");
  if (!/^[^\s<>@,;?&#%:]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email)) {
    throw new Problem("Enter a single valid email address.");
  }
  return email.toLowerCase();
}

export function saveMessage(state, contact, message) {
  const body = text(message.body, 32000, "the email body");
  const subject = text(message.subject, 998, "the subject");
  if (!body) throw new Problem("Enter an email body to save.");
  const direction = message.direction;
  if (!["incoming","sent","draft"].includes(direction)) throw new Problem("Choose an email direction.");
  const previous = state.history.find(row => row.contact_id === contact.id && row.body === body &&
    row.subject === subject && (row.direction === "incoming") === (direction === "incoming"));
  if (previous) {
    if (direction === "sent") previous.direction = "sent";
    return previous.id;
  }
  if (state.history.length >= 150) throw new Problem("This workspace holds 150 emails. Remove a contact or reset the workspace.");
  const id = state.nextMessage++;
  state.history.unshift({id, contact_id: contact.id, direction, body, subject, created_at: new Date().toISOString()});
  return id;
}

async function parseEmail(source) {
  try {
    return await PostalMime.parse(source, {maxNestingDepth: 12, maxHeadersSize: 65536, rfc822Attachments: true});
  } catch {
    throw new Problem("Could not read the email. Try pasting its plain text.");
  }
}

export async function checkIncoming(contact, body) {
  const headers = body.split(/\r?\n\r?\n/, 1)[0];
  if (!/^From:/im.test(headers) || !/^[A-Za-z-]+:/.test(headers)) return;
  const message = await parseEmail(body);
  if (message.headers.filter(h => h.key === "from").length !== 1 || !contact.email ||
      message.from?.address?.toLowerCase() !== contact.email) {
    throw new Problem("Check the From address and select the correct contact before filing this email.");
  }
}

export async function readImport(contact, item) {
  let raw = text(item.content, 2800000, "the email file");
  const eml = item.format === "eml";
  if (eml) {
    try {
      raw = Uint8Array.from(atob(raw), c => c.charCodeAt(0));
    } catch {
      throw new Problem("Choose a valid .eml file.");
    }
    if (raw.length > 2*1024*1024) throw new Problem("Choose an email file under 2 MB.");
  }
  let direction = item.direction || "auto";
  const plain = !eml && !/^(from|to|subject|content-type|date|cc):/im.test(raw.split(/\r?\n\r?\n/, 1)[0]);
  if (plain) return {direction: direction === "auto" ? "incoming" : direction, subject: item.subject, body: raw};
  const message = await parseEmail(raw);
  if (!message.headers.length) throw new Problem("Choose a valid email file or paste plain text.");
  const sender = message.from?.address?.toLowerCase();
  const recipients = [...(message.to || []), ...(message.cc || [])].map(person => person.address?.toLowerCase());
  if (message.headers.some(h => ["from","to","cc"].includes(h.key))) {
    if (!contact.email) throw new Problem("Set this contact’s email address before importing messages with address headers.");
    if (direction === "auto") direction = sender === contact.email ? "incoming" : "sent";
    if (direction === "incoming" ? sender !== contact.email : !recipients.includes(contact.email)) {
      throw new Problem("The email headers do not match this contact and direction.");
    }
  }
  return {direction: direction === "auto" ? "incoming" : direction, subject: item.subject || message.subject || "", body: message.text || ""};
}

export function prepareMail(contact, state, input) {
  const to = address(input.recipient);
  if (contact.email ? to !== contact.email : state.contacts.some(c => c.email === to && c.id !== contact.id)) {
    throw new Problem("Check the recipient address against your selected contact.");
  }
  const subject = text(input.subject, 998, "the subject");
  const body = text(input.body, 32000, "the email body");
  if (!body || /[\r\n]/.test(subject)) throw new Problem("Enter a one-line subject and a message.");
  if (/\[your name\]/i.test(body)) throw new Problem("Replace the name placeholder before opening your email app.");
  return {
    url: "mailto:" + to + "?subject=" + encodeURIComponent(subject) + "&body=" + encodeURIComponent(body),
    message: "Your draft is ready to open in your email app."
  };
}
