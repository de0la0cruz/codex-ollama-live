"use strict";
const frame = document.querySelector("iframe");
const live = document.getElementById("live");
const note = document.getElementById("pair-notice");
document.getElementById("refresh").addEventListener("click", () => location.reload());
let timer = setTimeout(() => {
  live.textContent = "Mac unavailable";
  note.textContent = "This private view requires the host Mac. The public pair works on other devices.";
  frame.hidden = true;
}, 9000);
window.addEventListener("message", event => {
  if (event.origin !== "http://127.0.0.1:18770" || event.source !== frame.contentWindow ||
      event.data !== "paired-console-ready") return;
  clearTimeout(timer);
  live.textContent = "Mac connected";
  live.dataset.status = "ready";
  note.hidden = true;
  frame.hidden = false;
});
