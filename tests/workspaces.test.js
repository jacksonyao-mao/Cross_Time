import test from "node:test";
import assert from "node:assert/strict";
import {handleApi} from "../server/api.js";
import {localDatabase} from "../scripts/local-db.js";

function browser(db, transport) {
  let cookie;
  return async function call(path, body, status = 200, method = body ? "POST" : "GET") {
    const headers = {"Content-Type":"application/json"};
    if (cookie) headers.Cookie = cookie;
    const request = new Request("https://example.test/api/" + path, {method, headers, body: JSON.stringify(body)});
    const response = await handleApi(request, {DB:db, DEEPSEEK_API_KEY:"fixture"}, transport);
    if (response.headers.has("Set-Cookie")) cookie = response.headers.get("Set-Cookie").split(";")[0];
    const result = await response.json();
    assert.equal(response.status, status, path + ": " + result.detail);
    return result;
  };
}

function brief(response) {
  const {review, sender_schedule, contact_id, review_id} = response;
  return {review, sender_schedule, contact_id, review_id};
}

test("guest profiles follow the browser cookie and expire seven days after the latest visit", async t => {
  const db = localDatabase();
  const a = browser(db);
  t.mock.timers.enable({apis:["Date"], now: Date.parse("2026-12-12T10:00:00Z")});
  const first = await a("workspace");
  assert.match(first.profile_id, /^[0-9a-f]{32}$/);
  assert.notEqual((await browser(db)("workspace")).profile_id, first.profile_id);
  await a("contacts", {alias:"Private guest", timezone:"Asia/Shanghai"});
  const week = 7 * 86400_000;
  t.mock.timers.tick(300_000);
  assert.equal((await a("workspace")).profile_id, first.profile_id);
  t.mock.timers.tick(week - 1);
  const returning = await a("workspace");
  assert.equal(returning.profile_id, first.profile_id);
  assert.equal(returning.contacts.length, 4);
  t.mock.timers.tick(week + 1);
  const expired = await a("workspace");
  assert.notEqual(expired.profile_id, first.profile_id);
  assert.equal(expired.contacts.length, 3);
  await a("reset", {});
  assert.notEqual((await a("workspace")).profile_id, expired.profile_id);
});

test("a tab from an earlier guest cannot edit a replacement workspace", async () => {
  const db = localDatabase();
  const original = await browser(db)("workspace");
  const start = await handleApi(new Request("https://example.test/api/workspace"), {DB: db});
  const cookie = start.headers.get("set-cookie").split(";")[0];
  const reset = await handleApi(new Request("https://example.test/api/reset", {
    method:"POST", headers:{Cookie:cookie, "Content-Type":"application/json", "X-CrossTime-Workspace":original.profile_id}, body:"{}"
  }), {DB:db});
  assert.equal(reset.status, 409);
});

test("separate browsers cannot share contacts, imports, drafts or review IDs", async () => {
  const db = localDatabase();
  const a = browser(db);
  const b = browser(db);
  await a("workspace");
  await b("workspace");
  const contact = await a("contacts", {alias:"Casey", email:"casey@example.org", timezone:"Asia/Shanghai",
    preferred_salutation:"Dear Casey,", salutation_confirmed:true});
  const path = "contacts/" + contact.id;
  await a(path + "/history/import", {format:"eml", content:btoa("From: casey@example.org\r\nSubject: Orchid\r\n\r\nCheck specimen 154.")});
  const saved = await a("review", {contact_id:contact.id, review:{subject:"Orchid",original_draft:"Ask about the specimen."}});
  assert.match(saved.result.context.email_history[0].excerpt, /154/);
  assert.equal((await b("workspace")).contacts.length, 3);
  await b(path + "/history", undefined, 404);
  await b("generate", brief(saved), 409);
  await b("save", {review_id:saved.review_id,body:"Unauthorised"}, 409);
  await b(path, undefined, 404, "DELETE");
  assert.equal((await a(path + "/history")).messages.length, 1);
  await a("reset", {});
  assert.equal((await a("workspace")).contacts.length, 3);
  await a("generate", brief(saved), 409);
});

test("greeting, holiday and context gate DeepSeek and preserve contact-specific history", async () => {
  let calls = 0;
  const a = browser(localDatabase(), async (url, request) => {
    calls++;
    const output = {body:"Thank you. I will send the revised abstract by December 18 and keep it under 250 words.", subject:"Rivergate seminar", language:"English", scenario:"academic"};
    assert.equal(url, "https://api.deepseek.com/chat/completions");
    assert.match(request.body, /Rivergate/);
    return Response.json({choices:[{finish_reason:"stop",message:{content:JSON.stringify(output)}}]});
  });
  await a("workspace");
  for (const name of ["greeting","holiday","after-hours","email-holiday"]) {
    const item = await a("examples/" + name, {});
    assert.ok(item.preflight.greeting_blocked || item.preflight.requires_acknowledgement);
    await a("generate",brief(item));
  }
  assert.equal(calls,0);
  const reply = await a("examples/reply",{});
  const generated = await a("generate", brief(reply));
  assert.equal(calls, 1);
  assert.match(generated.result.draft, /^Dear Avery,/);
  await a("save",{review_id:generated.review_id,body:generated.result.draft,subject:"Rivergate"});
  const follow = await a("examples/followup",{});
  assert.ok(follow.result.context.email_history.some(email => email.direction === "incoming" && email.excerpt.includes("250")));
  const alternatives = follow.result.scheduling.alternatives;
  const slot = alternatives.find(s => s.recipient_local.startsWith("2026-12-28T09:00"));
  const changed = await a("alternative", {review_id: follow.review_id, sender_local:slot.sender_local});
  assert.equal(changed.review.meeting_time,"22:00");
  await a("generate", {...brief(reply),review: {...reply.review, subject:"Changed"}},409);
  assert.equal(calls,1);
});

test("a second workspace has an independent guest allowance within the global budget", async () => {
  const db = localDatabase();
  const mock = async () => new Response("", {status:429});
  const guest = browser(db,mock);
  await guest("workspace");
  const request = brief(await guest("examples/reply",{}));
  for (let n=0;n<15;n++) await guest("generate",request,422);
  await guest("generate", request,429);
  const other = browser(db,mock);
  await other("workspace");
  await other("generate",brief(await other("examples/reply",{})),422);
});
