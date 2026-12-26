// Passes cover questions from the page script to the extension's background part, and answers back.
document.addEventListener("ml-cover-ask", e => {
  let q; try { q = JSON.parse(e.detail); } catch (err) { return; }
  const answer = r => document.dispatchEvent(new CustomEvent("ml-cover-answer", { detail: JSON.stringify({ id: q.id, r: r || null }) }));
  try { chrome.runtime.sendMessage({ type: q.feedback ? "ml-feedback" : q.date ? "ml-date" : q.motion ? "ml-motion" : "ml-cover", v: q.v, first: !!q.first }).then(answer, () => answer(null)); }
  catch (err) { answer(null); }          // the extension was updated under an open tab
});
