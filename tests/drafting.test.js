import test from "node:test";
import assert from "node:assert/strict";
import {buildContext, previewPayload, generateDraft} from "../server/drafting.js";

const contact = {
  alias: "Contact alias", relationship: "Research supervisor", timezone: "America/New_York",
  preferred_salutation: "Dear Avery,", salutation_confirmed: true,
};
const draft = {mode: "asynchronous", task: "compose", subject: "", original_draft: "Ask about the outline."};
const abstract = {
  id: 1, direction: "incoming", subject: "Rivergate seminar abstract",
  body: "Send your revised abstract to example@example.org by December 18. Keep it under 250 words.",
};
const meeting = {
  mode: "synchronous", task: "compose", output_language: "Simplified Chinese",
  subject: "Re: Rivergate seminar abstract",
  original_draft: "Use the earlier abstract requirements. Ask to meet on December 26 at 9 AM Beijing time.",
};
const checked = {
  verified_scheduling: {
    recipient_display: "December 28 at 09:00",
    recipient_meeting_time: "2026-12-28T09:00:00-05:00",
    availability_question_required: true,
  },
};

function completion(fields) {
  return Response.json({choices: [{finish_reason: "stop", message: {content: JSON.stringify(fields)}}]});
}

test("retrieve relevant correspondence without unrelated emails, private addresses or old meeting times", async () => {
  const dinner = {id: 2, subject: "Dinner", body: "Shall we order pizza?", direction: "draft"};
  const context = buildContext(meeting, contact, [dinner, abstract], checked);
  assert.equal(context.scenario, "academic");
  assert.deepEqual(context.email_history.map(m => m.id), [1]);
  const approved = previewPayload(context, "deepseek-flash");
  assert.doesNotMatch(approved, /example@example|Contact alias|Avery|December 26|December 28|Beijing time|pizza/);
  let requests = 0;
  const transport = async (url, request) => {
    requests++;
    assert.equal(request.body, approved);
    assert.equal(url, "https://api.deepseek.com/chat/completions");
    const data = JSON.parse(JSON.parse(request.body).messages[1].content);
    assert.match(data.email_history[0].excerpt, /December 18.*250/);
    return completion({subject: "研讨会摘要", body: "上封邮件提到摘要截止日期是12月18日，篇幅需少于250词。您方便在[MEETING_TIME]见面吗？"});
  };
  const result = await generateDraft(context, contact, approved, "test", transport);
  assert.equal(requests, 1);
  assert.match(result.draft, /^Avery，您好！/);
  assert.match(result.draft, /2026-12-28 09:00 \(America\/New_York, UTC-05:00\)/);
  assert.doesNotMatch(result.draft, /MEETING_TIME/);
});

test("a meeting request cannot turn a prior deadline into an unrequested commitment", async () => {
  const context = buildContext(meeting, contact, [abstract], checked);
  assert.equal(context.drafting_policy.earlier_deadline_is_background, true);
  for (const phrase of ["在修改之前，想请您给予指导。", "我会在12月18日前提交。", "Before submitting, I need feedback."]) {
    const transport = async () => completion({subject: "Rivergate", body: phrase + "您方便在[MEETING_TIME]讨论吗？"});
    await assert.rejects(generateDraft(context, contact, previewPayload(context, "deepseek-flash"), "test", transport),
      /submission timeline/);
  }
  const explicit = {...meeting, original_draft: "Ask for a meeting before I submit my abstract."};
  assert.equal(buildContext(explicit, contact, [abstract], checked).drafting_policy.earlier_deadline_is_background, false);
});

test("distinguish replies from previous email and insert the confirmed greeting locally", async () => {
  const context = buildContext({...draft, task: "reply", incoming_email: "Could you send the abstract?"}, contact, [abstract], {});
  const approved = previewPayload(context, "deepseek-flash");
  assert.match(context.incoming_email, /Could you send/);
  assert.equal(context.email_history[0].id, 1);
  const result = await generateDraft(context, contact, approved, "test",
    async () => completion({subject: "Re: Rivergate", body: "I will send the abstract by December 18."}));
  assert.match(result.draft, /^Dear Avery,\n\nI will send/);
  assert.match(result.draft, /Best regards,\n\[Your name\]$/);
});

test("support cross-language retrieval and select relevant guidance only", () => {
  const outline = {id: 2, subject: "Outline", body: "Focus on methods.", direction: "incoming"};
  const request = {...draft, original_draft: "请回复论文提纲的反馈。"};
  assert.deepEqual(buildContext(request, contact, [abstract, outline], {}).email_history.map(m => m.id), [2]);
  const inPerson = {...meeting, subject: "", original_draft: "Could we meet in person to discuss research progress?"};
  const {writing_guidance} = buildContext(inPerson, contact, [], checked);
  assert.ok(writing_guidance.some(item => item.id === "research_meeting_in_person" && item.source));
  assert.ok(writing_guidance.every(item => item.id !== "research_meeting_online"));
  const social = buildContext({...draft, original_draft: "Invite my friend to dinner."}, contact, [abstract], {});
  assert.equal(social.scenario, "personal");
  assert.deepEqual(social.writing_guidance, []);
  assert.deepEqual(social.email_history, []);
});

test("refuse stale previews, missing meeting placeholders and unsafe provider output", async () => {
  const context = buildContext(meeting, contact, [abstract], checked);
  const approved = previewPayload(context, "deepseek-flash");
  const generate = transport => generateDraft(context, contact, approved, "test", transport);
  await assert.rejects(generateDraft(context, contact, "{}", "test", assert.fail), /Review/);
  await assert.rejects(generate(async () => completion({subject: "Invitation", body: "Can we meet at 10?"})), /confirmed meeting/);
  await assert.rejects(generate(async () => completion({subject: "摘要", body: "12月19日前提交。您能在[MEETING_TIME]见面吗？"})), /unverified date/);
  await assert.rejects(generate(async () => completion({subject: "摘要", body: "请在[MEETING_TIME]见面，提交300词的摘要吗？"})), /word count/);
  await assert.rejects(generate(async () => completion({issue: "human_review"})), /instructor/);
  await assert.rejects(generate(async () => new Response("private detail", {status: 402})), /DeepSeek is unavailable/);
});
