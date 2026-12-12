import { initialState } from "./examples.js";

export class Problem extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const day = 86_400_000;
const lifetime = 7 * day;
const encoder = new TextEncoder();

async function digest(value) {
  const bytes = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}

export async function openWorkspace(request, db, create) {
  const now = Date.now();
  const secure = new URL(request.url).protocol === "https:";
  const name = secure ? "__Host-crosstime" : "crosstime_local";
  const cookies = request.headers.get("Cookie") || "";
  let token = cookies.split(/;\s*/).find(s => s.startsWith(name + "="))?.slice(name.length + 1);
  let id, row;
  if (/^[a-f0-9-]{36}$/.test(token || "")) {
    id = await digest(token);
    row = await db.prepare("SELECT state,version,expires FROM guests WHERE id=? AND expires>?")
      .bind(id, now).first();
  }
  if (!row && !create) throw new Problem("Your workspace expired. Refresh to start a new session.", 401);
  const expires = now + lifetime;
  if (!row) {
    token = crypto.randomUUID();
    id = await digest(token);
    row = {state: JSON.stringify(initialState()), version: 0};
    await db.prepare("INSERT INTO guests (id,state,expires) VALUES(?,?,?)").bind(id, row.state, expires).run();
  } else if (row.expires < expires) {
    await db.prepare("UPDATE guests SET expires=MAX(expires,?) WHERE id=?").bind(expires, id).run();
  }
  if (create) {
    await db.batch(["guests","reviews","usage"].map(table =>
      db.prepare("DELETE FROM " + table + " WHERE expires<=?").bind(now)));
  }
  const cookie = name + "=" + token + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800" + (secure ? "; Secure" : "");
  const profile = (await digest("profile:" + id)).slice(0, 32);
  const expected = request.headers.get("X-CrossTime-Workspace");
  if (expected && expected !== profile && !create) {
    throw new Problem("Your guest workspace changed. Refresh before editing.", 409);
  }
  return new Workspace(db, id, row, cookie, profile);
}

class Workspace {
  constructor(db, id, row, cookie, profile) {
    this.profile = profile;
    this.db = db;
    this.id = id;
    this.state = JSON.parse(row.state);
    this.version = row.version;
    this.cookie = cookie;
  }

  contact(id) {
    const contact = this.state.contacts.find(item => item.id === id);
    if (!contact) throw new Problem("Choose a contact from your workspace.", 404);
    return contact;
  }

  messages(id) {
    this.contact(id);
    return this.state.history.filter(item => item.contact_id === id);
  }

  async save() {
    const state = JSON.stringify(this.state);
    if (encoder.encode(state).length > 750_000) throw new Problem("Workspace full. Remove unused contacts or reset your workspace.");
    const update = await this.db.prepare("UPDATE guests SET state=?,version=version+1 WHERE id=? AND version=?")
      .bind(state, this.id, this.version).run();
    if (!update.meta.changes) throw new Problem("Your workspace changed in another tab. Refresh before retrying.", 409);
    this.version++;
  }

  async reset() {
    await this.db.prepare("DELETE FROM guests WHERE id=?").bind(this.id).run();
    this.cookie = this.cookie.replace("Max-Age=604800", "Max-Age=0");
  }

  async saveReview(response, contact) {
    const key = crypto.randomUUID();
    const content = JSON.stringify({contact, response});
    await this.db.batch([
      this.db.prepare("INSERT INTO reviews (id,guest,content,expires) VALUES(?,?,?,?)")
        .bind(key, this.id, content, Date.now() + 3_600_000),
      this.db.prepare("DELETE FROM reviews WHERE guest=? AND id IN (SELECT id FROM reviews WHERE guest=? ORDER BY expires DESC, rowid DESC LIMIT -1 OFFSET 12)")
        .bind(this.id, this.id)
    ]);
    return {...response, review_id: key};
  }

  async getReview(key) {
    if (typeof key !== "string") throw new Problem("Review this email first.");
    const row = await this.db.prepare("SELECT content FROM reviews WHERE guest=? AND id=? AND expires>?")
      .bind(this.id, key, Date.now()).first();
    if (!row) throw new Problem("This review expired. Review your email again.", 409);
    const saved = JSON.parse(row.content);
    const contact = this.contact(saved.contact.id);
    if (contact.updated_at !== saved.contact.updated_at) throw new Problem("Contact details changed. Review your email again.", 409);
    return saved.response;
  }

  async reserveDraft() {
    const today = Math.floor(Date.now() / day);
    for (const [scope, limit] of [[this.id, 15], ["site", 150]]) {
      const usage = await this.db.prepare(
        "INSERT INTO usage (bucket,calls,expires) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET calls=calls+1 WHERE calls<? RETURNING calls"
      ).bind(scope + ":" + today, (today+1)*day, limit).first();
      if (!usage) throw new Problem("The daily DeepSeek limit has been reached. Context review is still available.", 429);
    }
  }
}
