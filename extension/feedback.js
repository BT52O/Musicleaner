// Sends what is written on the Feedback page to Musicleaner's Google Form, without the sender's Google account.
// The form needs a multiple choice question with exactly the choices in KINDS, and a paragraph question. If the
// form is replaced, its id and the two entry numbers change (they are in the form's pre-filled link).
const FORM = { id: "1FAIpQLSdtk4szKrocL7p8bbDZrob0Nrl0dED-EGtlc3OiQpzIGnHJjw", kind: "entry.1930035783", text: "entry.1651159483" };
const KINDS = ["Issue", "Suggestion", "Feedback", "Other"];

export async function sendFeedback(v) {
  const kind = KINDS.includes(v?.kind) ? v.kind : "Other", text = String(v?.text || "").trim().slice(0, 4000);
  if (!text) return false;
  const r = await fetch(`https://docs.google.com/forms/d/e/${FORM.id}/formResponse`, {
    method: "POST", credentials: "omit",
    headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
    body: new URLSearchParams({ [FORM.kind]: kind, [FORM.text]: text }).toString(),
  });
  // a closed form, or one that wants a sign-in, answers with another page
  return r.ok && !/closedform|accounts\.google\.com/.test(r.url || "");
}
