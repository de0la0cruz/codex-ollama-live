"use strict";

const byId = id => document.getElementById(id);
const question = byId("prompt");
const states = {ready:"Ready", idle:"Idle", busy:"Busy", offline:"Offline"};
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let host = "", working = false, checking = false;
let lastTimestamp, lastChange;

function notice(id, message = "") {
  const el = byId(id);
  el.hidden = !message;
  el.textContent = message;
}

function buttons() {
  const length = question.value.length;
  byId("count").textContent = length + " / 1200";
  byId("run").disabled = !host || working || !question.value.trim() || length > 1200;
  byId("example").disabled = working || !!question.value.trim();
  byId("run").firstChild.textContent = working ? "Working… " : "Run on Ollama ";
}

function setStatus(el, value, label) {
  const status = Object.hasOwn(states, value) ? value : "offline";
  el.dataset.status = status;
  el.textContent = label || states[status];
}

function element(tag, className, text = "") {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function lane(isLocal, model, state) {
  const node = element("div", isLocal ? "lane local" : "lane review");
  const status = element("span", "status");
  setStatus(status, state, state === "ready" ? "Open" : undefined);
  const name = typeof model === "string" && /^[\w.: -]{1,42}$/.test(model) ? model : "";
  node.append(element("strong", "", isLocal ? "Ollama" : "GPT"), element("span", "model", name), status);
  return node;
}

function displaySessions(data) {
  const rows = byId("rows");
  const entries = [];
  for (const session of data.sessions.slice(0, 32)) {
    if (!session || !Number.isInteger(session.slot) || session.slot < 0 || session.slot > 999) continue;
    const row = element("div", "pair");
    const label = "Session " + String(session.slot).padStart(2, "0");
    const divider = element("span", "link", "↔");
    divider.setAttribute("aria-hidden", "true");
    row.append(element("span", "slot", label), lane(true, "Llama 3.3 70B", session.local), divider,
      lane(false, session.model, session.gpt));
    entries.push(row);
  }
  rows.replaceChildren(...(entries.length ? entries : [element("p", "no-data", "No paired terminals are active.")]));
  byId("updated").textContent = "Updated " + new Date(data.at * 1000).toLocaleTimeString();
}

async function request(url, options = {}, timeout = 11000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, {
      cache:"no-store", credentials:"omit", redirect:"error", referrerPolicy:"no-referrer",
      ...options, signal:controller.signal
    });
    const data = await response.json();
    return {status: response.status, data};
  } finally {
    clearTimeout(timer);
  }
}

async function refresh() {
  if (checking) return;
  checking = byId("refresh").disabled = true;
  try {
    const location = await request("./endpoint.json?t=" + Date.now());
    const address = location.data?.url;
    if (location.status !== 200 || typeof address !== "string" ||
      !/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.app\.lhr\.life\/?$/.test(address)) throw Error();
    const url = new URL(address).origin;
    const {status, data} = await request(url + "/api/status");
    if (status !== 200 || !Number.isFinite(data?.at) || !Array.isArray(data.sessions) ||
        !Object.hasOwn(states, data.ollama)) throw Error();
    if (lastTimestamp !== data.at) {
      lastTimestamp = data.at;
      lastChange = Date.now();
    } else if (Date.now() - lastChange > 120000) throw Error();
    host = data.ollama === "offline" ? "" : url;
    if (!isPaired()) setStatus(byId("live"), host ? "ready" : "busy", host ? "Live" : "Limited");
    setStatus(byId("worker"), data.ollama);
    notice("alert", host ? "" : "Ollama is offline. The connection will retry automatically.");
    displaySessions(data);
  } catch {
    host = "";
    if (!isPaired()) setStatus(byId("live"), "offline");
    setStatus(byId("worker"), "offline", "Unavailable");
    notice("alert", "Can’t reach the host. Retrying automatically.");
    byId("rows").replaceChildren();
    byId("updated").textContent = "Status unavailable";
  } finally {
    checking = byId("refresh").disabled = false;
    buttons();
  }
}

function output(message, state) {
  const area = byId("answer");
  area.dataset.state = state;
  area.textContent = message;
  area.scrollTop = 0;
}

class ResponseError extends Error {}

async function ask(url, prompt) {
  let {status, data} = await request(url + "/api/ask", {
    method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({prompt})
  }, 90000);
  if (status === 202) {
    const ticket = data?.ticket;
    if (typeof ticket !== "string" || !/^[0-9a-f]{32}$/.test(ticket)) throw Error();
    const deadline = Date.now() + 300000;
    while (status === 202 && Date.now() < deadline) {
      const message = data.stage === "generating" ? "Generating a response…" : "Waiting for the shared model…";
      if (byId("answer").textContent !== message) output(message, "waiting");
      await wait(3000);
      try {
        ({status, data} = await request((host || url) + "/api/result/" + ticket));
      } catch {
        output("Reconnecting to your request…", "waiting");
        refresh();
        await wait(3000);
      }
    }
    if (status === 202) throw new ResponseError("The wait limit was reached. Your prompt hasn’t been sent again.");
  }
  if (status === 200 && typeof data?.answer === "string" && data.answer.trim()) return data.answer;
  if (typeof data?.error === "string") throw new ResponseError(data.error.slice(0, 340));
  throw Error();
}

async function run() {
  if (byId("run").disabled) return;
  const text = question.value.trim();
  working = true;
  buttons();
  const started = Date.now();
  const elapsed = byId("elapsed") || element("span", "muted");
  function tick() {
    const s = Math.floor((Date.now() - started) / 1000);
    elapsed.textContent = " · " + Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  }
  elapsed.hidden = false;
  tick();
  const clock = setInterval(tick, 1000);
  output("Sending to Ollama…", "waiting");
  try {
    const answer = await ask(host, text);
    output(answer, "done");
  } catch (error) {
    output(error instanceof ResponseError ? error.message : "The host didn’t return an answer. Check the connection before trying again.", "error");
  } finally {
    clearInterval(clock);
    tick();
    working = false;
    buttons();
    refresh();
  }
}

// An isolated loopback frame handles all personal commands and responses.
// This page can receive a fixed readiness signal only.
const localOrigin = "http://127.0.0.1:18770";
let frame, pairingTimer, pairedReady = false;
function isPaired(){return window.location.hash === "#paired";}
function updateMode(){
  const personal = isPaired();
  byId("paired").hidden = byId("direct").hidden = !personal;
  byId("guest").hidden = personal;
  byId("mode").textContent = personal ? "Personal console" : "Public console";
  for (const [name,current] of [["paired-link",personal],["public-link",!personal]]){
    if(current) byId(name).setAttribute("aria-current","page");
    else byId(name).removeAttribute("aria-current");
  }
  if (personal && !frame) {
    frame = document.createElement("iframe");
    frame.title = "Private ChatGPT and Ollama terminals";
    frame.referrerPolicy = "no-referrer";
    frame.allow = "loopback-network "+localOrigin+"; local-network-access "+localOrigin;
    frame.loading = "eager";
    frame.src = localOrigin + "/pair/";
    byId("frame-box").append(frame);
    pairingTimer = setTimeout(()=>{
      if (!pairedReady){
        notice("pair-notice","This browser hasn’t connected to the embedded console. On the paired Mac, open both terminals directly. Other devices can use Guest · Ollama.");
        if (isPaired()) setStatus(byId("live"),"busy","Direct link available");
        byId("direct").classList.add("direct-button");
        byId("frame-box").hidden = true;
      }
    },5200);
  }
  if (personal) {
    setStatus(byId("live"),pairedReady ? "ready" : "busy",pairedReady ? "Mac connected" : "Checking Mac");
    byId("frame-box").hidden = false;
  } else if (!checking) refresh();
}
window.addEventListener("message", event=>{
  if (event.origin !== localOrigin || !frame || event.source !== frame.contentWindow || event.data !== "paired-console-ready") return;
  pairedReady = true;
  byId("direct").classList.remove("direct-button");
  clearTimeout(pairingTimer);
  notice("pair-notice");
  if (isPaired()) updateMode();
});
window.addEventListener("hashchange",updateMode);
byId("refresh").addEventListener("click", ()=>{
  if(isPaired() && !pairedReady){
    if(frame) frame.remove();
    frame = null;
    clearTimeout(pairingTimer);
    notice("pair-notice","Checking the Mac’s local console…");
    updateMode();
  }
  refresh();
});
byId("run").addEventListener("click", run);
byId("example").addEventListener("click", () => {
  question.value = "Why does the Moon always show us the same side? Explain it with a simple demonstration I can try.";
  question.focus();
  buttons();
});
question.addEventListener("input", buttons);
question.addEventListener("keydown", event => {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {event.preventDefault(); run();}
});
document.addEventListener("visibilitychange", () => {if (!document.hidden) refresh();});
window.addEventListener("online", refresh);
setInterval(() => {if (!document.hidden) refresh();}, 20000);
buttons();
updateMode();
if (isPaired()) refresh();
