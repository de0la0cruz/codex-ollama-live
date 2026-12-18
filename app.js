"use strict";
const byId=id=>document.getElementById(id);
const sides=["local","gpt"], names={local:"Ollama",gpt:"GPT-OSS"};
const input=side=>byId(side+"-prompt");
const answers={local:"",gpt:""};
const sources=window.localSources.mount(byId("sources"),buttons);
const chat=window.sharedChat.mount(()=>run("chat"),value=>{sources.focus(value);buttons();});
const production=window.production,loopback="http://127.0.0.1:18769";
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let solo=false, inChat=false, working=false, connection=null, checking=null, last=null;
class ResponseError extends Error {}

function buttons() {
  chat.buttons(working || !sources.ready());
  for (const s of sides) {
    const q=input(s).value;
    byId(s+"-run").disabled=working || !q.trim() || !sources.ready() || q.length>1200;
    byId(s+"-count").textContent=q.length+" / 1200";
    byId(s+"-save").disabled=working || !answers[s];
  }
  byId("example").disabled=working || !!input("local").value.trim();
}
function state(s,label,tone="busy") {
  const el=byId(s==="host"?"live":s+"-status");
  el.dataset.status=tone;
  el.textContent=label;
}
function output(s,message,tone="empty") {
  const el=byId(s+"-answer");
  if (el.textContent!==message) el.textContent=message;
  el.dataset.state=tone;
}
function alertUser(message="") {
  byId("alert").textContent=message;
  byId("alert").hidden=!message;
}
async function request(url,options={},timeout=12000) {
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),timeout);
  try {
    const response=await fetch(url,{cache:"no-store",credentials:"omit",redirect:"error",
      referrerPolicy:"no-referrer",...options,signal:controller.signal});
    return {status:response.status,data:await response.json()};
  } finally {clearTimeout(timer);}
}
function showConnection() {
  const c=connection;
  if (!c) return;
  const busy=c.ollama==="busy",llama=c.ollama!=="offline";
  const pair=llama && c.installed;
  state("host",busy?"70B busy":solo && llama?"70B online":pair?"Both online":"Limited",
    busy?"busy":(solo?llama:pair)?"ready":"offline");
  if (!working && !last) {
    state("local",busy?"Busy":llama?"Ready":"Offline",busy?"busy":llama?"ready":"offline");
    state("gpt",c.installed?"Ready":"Offline",c.installed?"ready":"offline");
  }
  alertUser(!llama?"Llama 70B is offline. Checking automatically.":!solo && !c.installed?
    "GPT-OSS is unavailable. The 70B worker can still answer.":"");
}
async function probe(url) {
  const {status,data}=await request(url+"/api/pair/status",{},8500);
  if (status!==200 || !Number.isFinite(data?.at) || data.gpt!=="gpt-oss:20b" ||
      typeof data.installed!=="boolean" || !["ready","busy","idle","offline"].includes(data.ollama)) throw Error();
  return {url,ollama:data.ollama,installed:data.installed,sections:data.sections===1,production:data.production===1};
}
async function verifiedRoute(route) {
  const address=route.data?.url;
  if (route.status!==200 || typeof address!=="string" ||
    !/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.app\.lhr\.life\/?$/.test(address)) throw Error();
  return probe(new URL(address).origin);
}
const sourceRoute="https://api.github.com/repos/de0la0cruz/codex-ollama-live/contents/endpoint.json?ref=main";
let nextLookup=0,recentRelay=null;
async function publicConnection(){
  try {
    return await verifiedRoute(await request("./endpoint.json?t="+Date.now(),{},7000));
  } catch {
    // Pages may still be rebuilding after the relay rotated. Only query its public
    // address document. Never forward a prompt, attachment or ticket to GitHub.
    if (production.direct()) throw Error();
    if (Date.now()<nextLookup) {
      if (recentRelay) return probe(recentRelay);
      throw Error();
    }
    recentRelay=null;
    nextLookup=Date.now()+12000;
    const route=await request(sourceRoute+"&t="+Date.now(),{headers:{Accept:"application/vnd.github.raw+json"}},7000);
    const found=await verifiedRoute(route);
    recentRelay=found.url;
    return found;
  }
}
async function refresh() {
  if (checking) return checking;
  byId("refresh").disabled=true;
  checking=(async()=>{
    try {
      const direct=production.direct();
      const target=await (direct?probe(loopback):publicConnection());
      if (production.direct()!==direct) return null;
      connection=target;
      showConnection();
    } catch {
      connection=null;
      state("host","Disconnected","offline");
      if (!working && !last) for (const s of sides) state(s,"Unavailable","offline");
      alertUser(production.direct()?"Direct connection unavailable. Allow local network access on the host Mac or turn off Direct to this Mac for public material.":"Can’t reach the shared Mac. Checking again automatically.");
    } finally {byId("refresh").disabled=false;}
    return connection;
  })();
  try {return await checking;} finally {checking=null;}
}
async function beforeSend(job) {
  let c=await refresh();
  if (!c || (c.url===loopback)!==job.direct) c=await refresh();
  const cancel=byId("cancel-wait");
  const reconnectUntil=Date.now()+95000;
  let wake;
  try {
    while ((c?.ollama==="busy" || ((!c || (job.multi && (!c.installed && !job.solo || c.ollama==="offline"))) && Date.now()<reconnectUntil)) && !job.cancelled) {
      cancel.textContent=job.index?"Stop reading":"Cancel wait";
      cancel.hidden=false;
      cancel.onclick=()=>{job.cancelled=true;wake?.();};
      byId("progress").textContent=c?.ollama==="busy"?"The 70B worker is busy. Keep this tab open to send automatically when ready.":
        "Waiting for a new connection. Your request will be sent once the Mac responds.";
      await new Promise(resolve=>{
        const timer=setTimeout(resolve,8000);
        wake=()=>{clearTimeout(timer);resolve();};
      });
      if (!job.cancelled) c=await refresh();
    }
    if (job.cancelled) return null;
    if (!c || (c.ollama==="offline" && (job.multi || job.solo || !c.installed)) || (job.multi && !job.solo && !c.installed)) {
      throw new ResponseError("The host is offline. This section was not submitted. Your sources are still attached.");
    }
    if ((job.multi || job.packet.history) && !c.sections) throw new ResponseError("The server needs the full-file update. No data was sent.");
    if ((c.url===loopback)!==job.direct) throw new ResponseError("Connection changed. No additional data was sent.");
    if (job.packet.production && !c.production) throw new ResponseError("This connection does not support production yet.");
    return c.url;
  } finally {cancel.hidden=true;cancel.onclick=null;}
}
function renderPair(job,data) {
  if (job.multi && data.section!==undefined &&
      (data.section!==job.index+1 || data.sections!==job.total)) throw new ResponseError("The host returned the wrong section. Reading stopped.");
  for (const side of sides) {
    const part=data[side];
    if (!part) continue;
    if (side==="gpt" && part.model!=="gpt-oss:20b" ||
        side==="local" && !["llama3.3:70b","llama3.3:70b-32k"].includes(part.model)) {
      throw new ResponseError("Unexpected model identity. No request was repeated.");
    }
    const text=typeof part.answer==="string"?part.answer:"";
    const error=part.state==="error";
    const done=part.state==="done" && !!text.trim();
    const partial=part.state==="partial";
    const writing=part.state==="writing";
    const review=side==="gpt" && data.reviewed;
    if (text.trim()) answers[side]=text;
    if (error || done || partial) job.finished[side]=done?"done":partial?"partial":"error";
    const detail=job.interim?"Reading section "+(job.index+1)+" of "+job.total+"…":side==="local"?"Waiting for the first text from Llama 70B…":
      part.state==="waiting"?"Waiting up to 14 seconds for the first pass…":
      review?"Checking the first pass and the original sources…":"Answering from the original question and sources…";
    state(side,error?"Failed":partial?"Partial":job.interim?"Reading":done?review?"Reviewed":"Complete":writing?"Writing":
      review?"Reviewing":"Waiting",done?"ready":error?"offline":"busy");
    const shown=text || (error?part.error || "No reply received.":detail);
    if (job.chat) chat.reply(side,job.interim && !error?detail:shown,job.interim && !error && !partial?"submitted":part.state);
    output(side,shown,
      error?"error":text?"done":"waiting");
    if (error || partial) byId(side+"-info").textContent=partial?"Response limit reached. The text below is partial.":
      part.error || "This model could not finish.";
    else if (done && side==="gpt" && !job.interim) byId("gpt-info").textContent=review?
      "Checked the 70B answer against the question and supporting evidence.":
      "Answered independently using the same question and files.";
  }
  if (job.interim) return;
  const completed=sides.filter(s=>job.finished[s]==="done");
  if (completed.length===2) byId("progress").textContent=data.reviewed?
    "Both replied. GPT-OSS reviewed the 70B answer.":"Both replied independently.";
  else if (sides.every(s=>job.finished[s])) byId("progress").textContent=completed.length?
    names[completed[0]]+" replied. The other answer is incomplete.":"Check both model messages.";
  else if (completed.length) byId("progress").textContent=names[completed[0]]+" replied. Waiting for the other model…";
}
async function send(job,url) {
  // One accepted POST per section. Reconnect only by polling the same opaque ticket.
  const path=job.solo?"/api/ask":"/api/pair";
  let {status,data}=await request(url+path,{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify(job.packet)},30000);
  if (status===429 && (job.multi || job.chat) && data?.retry===60) return false;
  if (status===202) {
    const ticket=data?.ticket;
    if (typeof ticket!=="string" || !/^[0-9a-f]{32}$/.test(ticket)) throw Error();
    let deadline=Date.now()+460000;
    if (job.packet.production){
      const stop=byId("cancel-wait");
      stop.hidden=false;stop.textContent="Stop production";
      stop.onclick=async()=>{
        if(job.stopping)return;
        job.stopping=true;
        try{
          const host=job.direct?loopback:(connection?.url || url);
          const result=await request(host+"/api/stop",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({ticket})});
          if (!result.data.stopped) throw Error();
          stop.hidden=true;byId("progress").textContent="Stop requested…";
        }catch{job.stopping=false;byId("progress").textContent="Stop could not be confirmed. Try again.";}
      };
    }
    while (status===202 && Date.now()<deadline) {
      if (job.packet.production && data.stage==="production") {
        byId("progress").textContent=job.stopping?"Stop requested…":data.message;
        if (data.context) production.status(data.context);
      }
      if (!job.solo) renderPair(job,data);
      else {
        const writing=data.stage==="generating";
        state("local",writing?"Writing":"Waiting");
        output("local",writing?"Generating a response…":data.stage==="submitted"?
          "The Mac has your request. Waiting for the 70B worker’s first text…":"Waiting for the shared model…","waiting");
      }
      await wait(1700);
      try {
        const result=await request((job.direct?loopback:connection?.url || url)+"/api/result/"+ticket);
        if (job.packet.production && result.status===202) deadline=Date.now()+460000;
        if ([502,503,504].includes(result.status) && !result.data?.error) throw Error();
        ({status,data}=result);
      } catch {
        byId("progress").textContent="Reconnecting to your request without sending it again…";
        await refresh();
      }
    }
  }
  if (status!==200) throw new ResponseError(typeof data?.error==="string"?data.error.slice(0,300):
      "The host could not confirm completion. Your request was not repeated.");
  if (job.solo) {
    if (!data?.answer?.trim()) throw Error();
    answers.local=data.answer;
    job.finished.local="done";
    output("local",answers.local,"done"); state("local","Complete","ready");
    if (!job.interim) byId("progress").textContent="Ollama replied.";
  } else {
    if (job.multi && (data.section!==job.index+1 || data.sections!==job.total))
      throw new ResponseError("The server did not confirm the section. The request was not repeated.");
    renderPair(job,data);
    if (!sides.every(s=>job.finished[s])) throw Error();
    if(job.packet.production){
      if(!data.routing)throw new ResponseError("The research cycle could not be verified.");
      production.display(data,job.packet.prompt);
      byId("progress").textContent=data.documentError || (data.document?
        "Complete · "+data.document.words.toLocaleString()+" words verified. See the TL;DR below.":
        data.routing.cloud?"Both replied with cloud context.":"Both replied using local models.");
    }
  }
  return true;
}
function descriptions() {
  byId("local-info").textContent="Reads every selected text file and drafts an answer with citations.";
  byId("gpt-info").textContent="Reads the same files and checks the 70B answer if it arrives within 14 seconds.";
}
function coverage(job) {
  const el=byId("coverage");
  el.hidden=!job.stats.files;
  el.textContent=el.hidden?"":job.stats.files+(job.stats.files===1?" file":" files")+" · "+
    (job.solo?"70B":"Both models")+" completed "+job.complete+" / "+job.total+" sections · "+
    job.read.toLocaleString()+" / "+job.stats.characters.toLocaleString()+" characters"+
    (job.multi && job.complete<job.total && working?" · Keep this tab open":"");
}
function stopButton(job) {
  const stop=byId("cancel-wait");
  stop.hidden=!job.interim;
  stop.textContent="Stop after section";
  stop.onclick=()=>{
    job.cancelled=true;stop.hidden=true;
    byId("progress").textContent="Stopping after this section…";
  };
}
async function waitForCapacity(job) {
  // A 429 from this server is an explicit refusal before admission.
  const stop=byId("cancel-wait");
  stop.hidden=false;stop.textContent="Stop reading";
  byId("progress").textContent="The shared queue is full. This section will be sent in one minute.";
  await new Promise(resolve=>{
    const timer=setTimeout(resolve,60000);
    stop.onclick=()=>{clearTimeout(timer);job.cancelled=true;resolve();};
  });
  stop.hidden=true;stop.onclick=null;
}
async function run(side) {
  if (working || (solo && side!=="local") || (side==="chat")!==inChat) return;
  const question=(inChat?chat.value():input(side).value).trim();
  if (!question || question.length>1200 || !sources.ready()) return;
  const options=inChat?production.selection():null;
  if (inChat && !options) return;
  const stats=sources.stats();
  const parts=window.folderSections(sources.included());
  if (parts.reduce((sum,p)=>sum+p.characters,0)!==stats.characters) {
    alertUser("The selection changed. Review the files before sending.");return;
  }
  if (!parts.length) parts.push({characters:0});
  const history=inChat?chat.context(production.direct()):"";
  const job={solo,chat:inChat,direct:production.direct(),stats,total:parts.length,multi:parts.length>1,finished:{},
    cancelled:false,complete:0,read:0,index:0};
  working=true;last=true;
  production.lock(true);
  if (inChat) chat.begin(question,stats,job.direct);
  descriptions();
  const active=solo?["local"]:sides;
  for (const s of active) {
    answers[s]="";state(s,"Waiting");output(s,"Checking model availability…","waiting");
  }
  sources.lock(true);buttons();coverage(job);
  const start=Date.now();
  function tick() {
    const n=Math.floor((Date.now()-start)/1000);
    byId("elapsed").textContent=Math.floor(n/60)+":"+String(n%60).padStart(2,"0");
  }
  tick();
  const timer=setInterval(tick,1000);
  const line=byId("progress"),submitted=byId("submitted"),stop=byId("cancel-wait");
  line.textContent="Checking the Mac before sending…";
  submitted.hidden=job.chat;
  submitted.textContent=job.chat?"":"From "+names[side]+(stats.files?" · full text attached":"")+"  /  "+question;
  try {
    const notes={};
    for (const [index,part] of parts.entries()) {
      job.index=index;
      job.interim=index+1<parts.length;
      job.finished={};
      job.packet={prompt:question,...notes};
      if (options && !job.interim) job.packet.production=options;
      if (history) job.packet.history=history;
      if (part.excerpts) job.packet.excerpts=part.excerpts;
      if (job.multi) Object.assign(job.packet,{section:index+1,sections:parts.length});
      for (const s of active) {
        state(s,"Waiting");answers[s]="";
        if (job.multi) output(s,"Waiting for section "+(index+1)+"…","waiting");
      }
      let admitted=false;
      while (!admitted && !job.cancelled) {
        const url=await beforeSend(job);
        if (!url) break;
        stopButton(job);
        line.textContent=job.multi?"Reading section "+(index+1)+" of "+parts.length+"…":
          solo?"Running Ollama…":"One request submitted for both models…";
        admitted=await send(job,url);
        if (!admitted && !job.cancelled) await waitForCapacity(job);
      }
      if (!admitted) break;
      if (!active.every(s=>job.finished[s]==="done")) {
        if (job.multi) throw new ResponseError("Reading stopped at section "+(index+1)+". The selection was only partly processed.");
        return;
      }
      job.complete++;
      job.read+=part.characters;
      coverage(job);
      if (job.cancelled) break;
      if (job.interim) {
        for (const s of active) {
          // Only the corresponding model receives its own running notes.
          const note=answers[s];
          if (new Blob([JSON.stringify(note)]).size>6000) throw new ResponseError("The running notes exceeded the model budget. Narrow the question to continue.");
          notes[s+"Notes"]=note;
        }
      }
    }
    if (job.cancelled) {
      line.textContent=job.complete?"Stopped after section "+job.complete+". The text shown is incomplete.":"Wait cancelled. Nothing sent.";
      for (const s of active) {
        const detail=job.complete?answers[s]:"Cancelled before sending. Your sources are still attached.";
        state(s,job.complete?"Partial":"Cancelled","idle");output(s,detail);
        if (job.chat) chat.reply(s,detail,job.complete?"partial":"error");
      }
    }
  } catch(e) {
    const msg=e instanceof ResponseError?e.message:"Delivery could not be confirmed. The request was not repeated.";
    line.textContent=msg;
    for (const s of active) if (!job.finished[s] || job.interim) {
      state(s,"Incomplete","offline");
      if (!answers[s]) output(s,msg,"error");
      if (job.chat) chat.reply(s,answers[s] || msg,answers[s]?"partial":"error");
    }
  } finally {
    stop.hidden=true;stop.onclick=null;stop.textContent="Cancel wait";
    clearInterval(timer);tick();working=false;coverage(job);
    if (job.chat) chat.finish();
    production.lock(false);
    sources.lock(false);buttons();updateMode();refresh();
  }
}
function updateMode() {
  if (working) return;
  const prev=solo,wasChat=inChat;
  solo=location.hash==="#ollama-only";
  inChat=location.hash==="#chat";
  if (last && (prev!==solo || wasChat!==inChat)) {
    last=null;descriptions();
    for (const s of sides) {answers[s]="";output(s,"Waiting for a prompt");state(s,"Idle","idle");}
    byId("submitted").hidden=true;
    byId("submitted").textContent="";
    byId("coverage").hidden=true;
    byId("progress").textContent="Ready for a question";byId("elapsed").textContent="";
  }
  for (const [id,on] of [["paired-link",!solo && !inChat],["solo-link",solo],["chat-link",inChat]]) {
    if(on) byId(id).setAttribute("aria-current","page");
    else byId(id).removeAttribute("aria-current");
  }
  byId("panels").hidden=inChat;
  chat.active(inChat);
  byId("panels").classList.toggle("solo",solo);
  byId("gpt-pane").hidden=solo;
  byId("intro").textContent=solo?"Ask Llama 3.3 70B.":inChat?"One conversation, two replies.":"Start in either pane to run both models.";
  byId("policy").textContent=inChat?"No visitor login or key. Choose local or hybrid research.":solo?"No sign-in or key required.":"No sign-in or key. Both models run on the shared Mac.";
  byId("local-run").textContent=solo?"Run on Ollama":"Run both";
  byId("local-run").setAttribute("aria-label",solo?"Run on Ollama":"Run both from Ollama");
  byId("privacy").textContent=(production.direct()?"Direct mode sends checked files only to the model service on this Mac. ":"Use public material only. Your question, checked filenames and full text travel to the shared Mac through localhost.run. ")+
    (solo?"":"Both models read files in sections and carry forward their own notes. GPT-OSS runs locally, separate from hosted ChatGPT. ")+
    "This service has no access to your private Codex chats or unselected files.";
  sources.to(solo?"Llama 70B":"Llama 70B and GPT-OSS",solo,production.direct());
  byId("route-help").textContent=production.direct()?
    "On this Mac, allow local network access. Turning Direct off detaches files and keeps direct history private.":
    "For the host Mac only. Visitors can leave this off.";
  showConnection();buttons();
}
for (const s of sides) {
  const field=input(s);
  byId(s+"-run").onclick=()=>run(s);
  field.addEventListener("focus",()=>sources.focus(field.value));
  field.addEventListener("input",()=>{sources.focus(field.value);buttons();});
  field.addEventListener("keydown",e=>{
    if (e.key==="Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing && !e.repeat) {e.preventDefault();run(s);}
  });
  byId(s+"-save").onclick=()=>{
    if (!answers[s]) return;
    const a=document.createElement("a");
    const url=URL.createObjectURL(new Blob([answers[s]+"\n"],{type:"text/plain;charset=utf-8"}));
    a.href=url;a.download=names[s]+"-"+Date.now()+".txt";a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
  };
}
byId("refresh").onclick=refresh;
byId("this-mac").onchange=async()=>{
  const toggle=byId("this-mac");
  if (!toggle.checked && !sources.leaveDirect()) {
    toggle.checked=true;
    byId("route-help").textContent="Finish loading files before turning off Direct.";
    return;
  }
  connection=null;
  state("host","Checking…");
  updateMode();
  if(checking) await checking;
  await refresh();
};
byId("example").onclick=()=>{
  input("local").value=sources.stats().files?"Summarize each selected source in one sentence. Cite its number.":
    "How would you explain a tide to someone who has never seen the ocean?";
  input("local").focus();sources.focus(input("local").value);buttons();
};
window.addEventListener("hashchange",updateMode);
window.addEventListener("online",refresh);
document.addEventListener("visibilitychange",()=>{if(!document.hidden)refresh();});
setInterval(()=>{if(!document.hidden)refresh();},20000);
updateMode();refresh();
