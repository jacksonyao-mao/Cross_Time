"use strict";

function historyMessageRow(message) {
  const row = element("details", null, "history-message");
  const direction = {incoming:"Received", sent:"Sent", draft:"Draft"}[message.direction];
  row.append(element("summary", direction + " · " + (message.subject || "(no subject)")), element("pre", message.body));
  return row;
}

async function readHistoryFile(file) {
  if (file.size > 2 * 1024 * 1024) throw new Error("Maximum file size is 2 MB.");
  if (/\.txt$/i.test(file.name)) {
    try {
      return {format:"text", content:new TextDecoder("utf-8", {fatal:true}).decode(await file.arrayBuffer())};
    } catch {
      throw new Error("Use UTF-8 encoding for .txt files.");
    }
  }
  if (!/\.eml$/i.test(file.name)) throw new Error("Choose an .eml or .txt file.");
  const content = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = () => reject(new Error("Could not read this file."));
    reader.readAsDataURL(file);
  });
  return {format:"eml", content};
}

async function renderContactHistory(contact, host) {
  const route = "contacts/" + contact.id + "/history";
  const data = await api(route);
  host.className = "contact-history";
  const info = element("p", "", "history-feedback");
  info.setAttribute("role", "status");
  const list = element("section");
  const renderList = messages => {
    list.replaceChildren(element("h3", "Recent emails"));
    if (messages.length) list.append(...messages.map(historyMessageRow));
    else list.append(element("p", "No messages saved yet."));
  };
  renderList(data.messages);

  const form = element("form", null, "history-import-form");
  form.append(element("p", "Use fictional or anonymized emails up to 32,000 characters each. DeepSeek receives matching excerpts when you draft."));
  function field(label, input) {
    const wrapper = element("label", label, "field");
    wrapper.append(input);
    form.append(wrapper);
  }
  const direction = element("select");
  options(direction, [["auto","Detect from email headers"], ["incoming","Received"], ["sent","Sent"], ["draft","Draft"]]);
  field("Direction", direction);
  const files = element("input");
  files.type = "file";
  files.multiple = true;
  files.accept = ".eml,.txt";
  field("Email files (.eml or .txt)", files);
  const download = element("a", "Download an example .txt");
  download.href = "/examples/sample-email.txt";
  download.download = "sample-email.txt";
  form.append(download);
  const subject = element("input");
  subject.maxLength = 998;
  field("Subject for pasted email (optional)", subject);
  const paste = element("textarea");
  paste.rows = 4;
  paste.maxLength = 32000;
  paste.placeholder = "Paste one email here, or choose files above.";
  field("Paste email", paste);
  const submit = element("button", "Import into history", "button primary");
  submit.type = "submit";
  form.append(submit);
  const importPanel = element("details", null, "history-section");
  importPanel.append(element("summary", "Import emails"), form);
  const samplePanel = element("section", null, "history-sample");
  const preview = element("details");
  preview.append(element("summary", "Preview sample correspondence"), ...data.samples.map(historyMessageRow));
  const use = button("Add sample thread to history", async () => {
    use.disabled = true;
    try {
      await api(route + "/samples", {});
      await refreshHistory();
      info.textContent = "Fictional sample thread saved for " + contact.alias + ".";
    } catch (err) { info.textContent = err.message; } finally { use.disabled = false; }
  }, "button quiet");
  samplePanel.append(element("h3", "Fictional sample thread"),
    element("p", "Two practice emails for " + contact.alias + ". Add them to use their details in a draft."), preview, use);
  host.replaceChildren(importPanel, info, list, samplePanel);
  async function refreshHistory() {
    const updated = await api(route);
    renderList(updated.messages);
    if (currentContact()?.id === contact.id && snapshot && !snapshot.result.draft) invalidate();
  }
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const selection = Array.from(files.files);
    const pasted = paste.value.trim();
    if (!selection.length && !pasted) { info.textContent = "Paste an email or choose one or more files."; return; }
    submit.disabled = true;
    const selectedDirection = direction.value;
    const errors = [];
    let filed = 0;
    info.textContent = "Importing…";
    try {
      if (pasted) {
        try {
          await api(route + "/import", {direction:selectedDirection, format:"text", content:pasted, subject:subject.value});
          filed++;
          paste.value = subject.value = "";
        } catch (err) { errors.push("Pasted email: " + err.message); }
      }
      for (const file of selection) {
        try {
          const item = await readHistoryFile(file);
          await api(route + "/import", {...item, direction:selectedDirection});
          filed++;
        } catch (err) { errors.push(file.name + ": " + err.message); }
      }
      if (filed) await refreshHistory();
      if (!errors.length) files.value = "";
      info.textContent = [filed ? filed + (filed === 1 ? " email filed" : " emails filed") + " under " + contact.alias + "." : "", ...errors].filter(Boolean).join("\n");
    } catch (err) { info.textContent = err.message; } finally { submit.disabled = false; }
  });
}
