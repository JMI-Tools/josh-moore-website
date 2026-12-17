const form = document.querySelector("#access"),
  notice = document.querySelector("#notice"),
  submit = form.querySelector("button");
const query = new URLSearchParams(location.search);
for (const key of [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "via",
  "channel",
]) {
  const field = document.createElement("input");
  field.type = "hidden";
  field.name = key;
  field.value = query.get(key) || "";
  form.append(field);
}
form.onsubmit = async e => {
  e.preventDefault();
  if (submit.disabled) return;
  const initial = submit.innerHTML;
  submit.disabled = true;
  submit.textContent = "Getting your toolkit…";
  notice.textContent = "";
  try {
    const result = await fetch(form.action, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    });
    if (result.ok && (await result.json()).ok) {
      location.assign("/photo/thank-you");
      return;
    }
    notice.textContent =
      result.status === 400
        ? "Check your first name and email."
        : result.status === 429
          ? "Please wait a few minutes and try again."
          : "We couldn’t finish your signup. Please try again.";
  } catch {
    notice.textContent = "Check your connection and try again.";
  }
  submit.disabled = false;
  submit.innerHTML = initial;
};
window.addEventListener("pageshow", e => {
  if (e.persisted) {
    submit.disabled = false;
    submit.textContent = "Get my free photography assistant →";
  }
});
