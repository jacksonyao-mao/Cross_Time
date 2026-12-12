import guides from "../data/email_scenarios.json" with { type: "json" };

const stopWords = new Set("a an and are as at be by can could dear do email for from hello hi i in is it me my of on or our please reply so than thank thanks that the their them this to us we with would you your".split(" "));
const eastAsian = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]+/gu;
const topics = {
  deadline: /\b(deadlines?|due date|échéance|fecha límite|frist|prazo)\b|截止|締切|마감/,
  recommendation: /\b(recommendations?|reference letter|recomendaci[oó]n|recommandation|empfehlungsschreiben)\b|推荐信|推薦信|추천서/,
  feedback: /\b(feedback|comments?|sugerencias|commentaires|rückmeldung)\b|反馈|反饋|意见|意見|피드백/,
  meeting: /\b(meeting|meet|appointment|call|réunion|reuni[oó]n|termin|reunião)\b|会议|會議|会面|會面|面談|미팅|회의/,
  outline: /\b(outline|esquema|gliederung|esboço)\b|提纲|提綱|大纲|大綱|개요/,
  abstract: /\b(abstract|resumen|résumé|resumo|zusammenfassung)\b|摘要|要旨|초록/,
  invoice: /\b(invoice|factura|facture|rechnung|fatura)\b|发票|發票|請求書|송장/,
};
const followUp = /\b(as discussed|last (message|email)|previous(ly)?|earlier|follow[ -]?up|what we discussed)\b|上次|之前|先前|上一封|前回|지난번/i;

function normalize(text) {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

function thread(subject) {
  return normalize(subject).replace(/^(?:(?:re|fw|fwd|回复|回复邮件|回覆|答复|转发|轉寄|aw|wg) *: *)+/, "");
}

function terms(text) {
  const normalized = normalize(text);
  const tokens = normalized.replace(eastAsian, " ").match(/[\p{L}\p{N}]+/gu) || [];
  const result = new Set(tokens.filter(word => !stopWords.has(word)));
  for (const [topic, pattern] of Object.entries(topics)) {
    if (pattern.test(normalized)) result.add("topic:" + topic);
  }
  for (const run of normalized.match(eastAsian) || []) {
    for (let offset = 0; offset < Math.max(1, run.length - 1); offset++) {
      result.add(run.slice(offset, offset + 2));
    }
  }
  return result;
}

function excerpt(body, query, size = 950) {
  if (body.length <= size) return body;
  let best = 0;
  let high = -1;
  for (let i = 0; i < body.length; i += size / 2) {
    const start = Math.min(i, body.length - size);
    const words = terms(body.slice(start, start + size));
    const overlap = [...words].filter(word => query.has(word)).length;
    if (overlap > high) {
      high = overlap;
      best = start;
    }
    if (start + size >= body.length) break;
  }
  return (best ? "…" : "") + body.slice(best, best + size) + (best + size < body.length ? "…" : "");
}

// The caller supplies only the active contact's earlier messages, newest first.
export function retrieveHistory(history, subject, text) {
  const title = thread(subject);
  const query = terms(title + "\n" + text);
  const matches = value => [...terms(value)].filter(word => query.has(word));
  const frequency = new Map();
  const documents = history.map(row => {
    const headings = matches(row.subject);
    const words = matches(row.body);
    for (const word of new Set([...headings, ...words])) {
      frequency.set(word, (frequency.get(word) || 0) + 1);
    }
    return {row, headings, words, sameThread: Boolean(title && thread(row.subject) === title)};
  });
  const weight = words => words.reduce((score, word) =>
    score + Math.log1p((history.length + 1) / frequency.get(word)), 0);
  const ranked = documents.filter(item => item.sameThread || item.headings.length || item.words.length);
  for (const item of ranked) item.score = 3 * weight(item.headings) + weight(item.words);
  ranked.sort((a, b) => b.sameThread - a.sameThread || b.score - a.score);
  if (!ranked.length && documents.length && followUp.test(text)) ranked.push(documents[0]);
  return ranked.slice(0, 3).map(({row}) => ({
    id: row.id, direction: row.direction, subject: row.subject, excerpt: excerpt(row.body, query),
  }));
}

function phrase(text) {
  return " " + normalize(text).replace(/[^\p{L}\p{N}]+/gu, " ").trim() + " ";
}

export function retrieveGuides(text, intent, mode, style) {
  const query = phrase(text);
  const inPerson = / (in person|face to face|your office|on campus) /.test(query);
  const online = / (online|virtually|video call|zoom|microsoft teams|google meet) /.test(query);
  const format = inPerson === online ? null : inPerson ? "in_person" : "online";
  const ranked = [];
  for (const guide of guides) {
    if (guide.mode !== mode || (guide.meeting_format && guide.meeting_format !== format)) continue;
    const hits = guide.keywords.map(phrase).filter(keyword => query.includes(keyword));
    if (!hits.length) continue;
    const sameIntent = guide.intent === intent;
    if (!sameIntent && (![guide.intent, intent].includes("general_academic") ||
        !hits.some(hit => hit.trim().includes(" ")))) continue;
    const distinct = hits.filter(hit => !hits.some(other => other !== hit && other.includes(hit)));
    const specificity = distinct.reduce((sum, hit) => sum + Math.min(4, hit.trim().split(" ").length), 0);
    const score = 3 * specificity + 2 * sameIntent + 2 * Boolean(guide.meeting_format) + guide.styles.includes(style);
    ranked.push({guide, score});
  }
  ranked.sort((a, b) => b.score - a.score || a.guide.id.localeCompare(b.guide.id));
  return ranked.slice(0, 3).filter(item => item.score >= ranked[0].score - 3)
    .map(({guide: {id, title, guidance, example, source}}) => ({id, title, guidance, example, source}));
}
