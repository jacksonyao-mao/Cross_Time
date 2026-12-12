"use strict";

function senderScheduleForRequest(profile, defaultZone) {
  return {
    zone: profile.zone || defaultZone,
    working_days: Array.isArray(profile.working_days) ? profile.working_days : [0, 1, 2, 3, 4],
    opens: profile.opens || "09:00",
    closes: profile.closes || "17:00",
    holiday_calendar: profile.holiday_calendar ?? "auto"
  };
}

function fillSenderSchedule(profile, defaultZone, workspace) {
  const settings = senderScheduleForRequest(profile, defaultZone);
  const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  document.getElementById("my-working-days").replaceChildren(...weekdays.map((day, index) => {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.value = String(index);
    box.checked = settings.working_days.includes(index);
    const label = document.createElement("label");
    label.append(box, day);
    return label;
  }));
  document.getElementById("my-opens").value = settings.opens;
  document.getElementById("my-closes").value = settings.closes;
  const calendar = document.getElementById("my-calendar");
  const automatic = new Option("", "auto");
  calendar.replaceChildren(automatic, ...Object.entries(workspace.calendars).map(([code, label]) => new Option(label, code)));
  calendar.value = settings.holiday_calendar;
  const zone = document.getElementById("my-zone");
  function describeCalendar() {
    const recommended = workspace.calendar_defaults[zone.value];
    automatic.textContent = "Follow home time zone · " + (workspace.calendars[recommended] || "No supported calendar");
  }
  zone.oninput = describeCalendar;
  describeCalendar();
}

function readSenderSchedule() {
  return {
    zone: document.getElementById("my-zone").value.trim(),
    working_days: Array.from(document.querySelectorAll("#my-working-days input:checked"), field => Number(field.value)),
    opens: document.getElementById("my-opens").value,
    closes: document.getElementById("my-closes").value,
    holiday_calendar: document.getElementById("my-calendar").value
  };
}
