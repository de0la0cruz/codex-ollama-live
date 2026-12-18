"use strict";
// The transcript lives only in this page. All network calls go through app.js.
window.sharedChat=(()=>{
  const el=id=>document.getElementById(id);
  const log=el("chat-log"), prompt=el("chat-prompt"), empty=el("chat-empty");
  const send=el("chat-run"), clear=el("chat-clear"), include=el("chat-include");
  const actors={local:"Llama 3.3 70B",gpt:"GPT-OSS 20B"};
  const labels={waiting:"Waiting",submitted:"Reading",writing:"Writing",done:"Complete",partial:"Partial",error:"Failed"};
  let current=null, blocked=false, mounted=false, recent=[], edit=()=>{};

  function add(parent,tag,text,cls="") {
    const node=document.createElement(tag);
    node.className=cls;
    node.textContent=text;
    parent.append(node);
    return node;
  }
  function buttons(value=blocked) {
    blocked=!!value;
    const size=prompt.value.length;
    el("chat-count").textContent=size+" / 1200";
    send.disabled=blocked || !!current || !prompt.value.trim() || size>1200;
    clear.disabled=!!current || (!empty.hidden && !size);
    include.disabled=!!current;
    prompt.readOnly=!!current;
  }
  function mount(onSubmit,onEdit) {
    if (mounted) return api;
    mounted=true;
    edit=onEdit;
    send.onclick=()=>{if (!send.disabled) return onSubmit();};
    prompt.addEventListener("input",()=>{buttons();edit(prompt.value);});
    prompt.addEventListener("focus",()=>edit(prompt.value));
    prompt.addEventListener("keydown",e=>{
      if (e.key==="Enter" && (e.ctrlKey || e.metaKey) && !e.repeat && !e.isComposing) {
        e.preventDefault();
        if (!send.disabled) onSubmit();
      }
    });
    clear.onclick=()=>{
      if (current) return;
      recent=[];
      log.replaceChildren(empty);
      empty.hidden=false;
      prompt.value="";
      prompt.placeholder="Ask both models…";
      if (!el("chat-pane").hidden) {
        for (const id of ["submitted","coverage","elapsed"]) el(id).textContent="";
        el("submitted").hidden=el("coverage").hidden=true;
        el("progress").textContent="Ready for a question";
      }
      edit("");
      buttons();
    };
    buttons();
    return api;
  }
  function begin(question,stats,direct=false) {
    empty.hidden=true;
    const article=add(log,"article","","chat-turn");
    const ask=add(article,"div","","chat-question");
    const who=add(ask,"h3","You");
    if (stats?.files) add(who,"span",stats.files+(stats.files===1?" file":" files")+" · "+
      stats.characters.toLocaleString()+" characters","muted");
    add(ask,"p",question);
    current={question,direct,parts:{}};
    for (const side of Object.keys(actors)) {
      const box=add(article,"div","","chat-answer "+(side==="local"?"local":"review"));
      const title=add(box,"h3",actors[side]);
      const status=add(title,"span","","muted");
      const body=add(box,"p","");
      current.parts[side]={box,status,body};
      reply(side,"","waiting");
    }
    prompt.value="";
    buttons();
    log.scrollTop=log.scrollHeight;
  }
  function reply(side,text,state) {
    if (!current || !Object.hasOwn(actors,side)) return;
    const {box,status,body}=current.parts[side];
    const follow=log.scrollHeight-log.scrollTop-log.clientHeight<48;
    box.dataset.state=state;
    status.textContent=labels[state] || "Waiting";
    status.dataset.status=state==="done"?"ready":state==="error"?"offline":"busy";
    const value=text || (state==="error"?"No answer received.":"");
    if (body.textContent!==value) body.textContent=value;
    if (follow) log.scrollTop=log.scrollHeight;
  }

  // Leave room for each speaker, even when the last answer alone exceeds the budget.
  function compact(parts) {
    let room=1000-parts.reduce((n,[speaker])=>n+speaker.length+3,0);
    const lines=[];
    for (let i=0;i<parts.length;i++) {
      const [name,text]=parts[i];
      const max=Math.floor(room/(parts.length-i));
      const shortened=text.length>max ? text.slice(0,max-1).replace(/[\uD800-\uDBFF]$/,"")+"…" : text;
      lines.push(name+": "+shortened);
      room-=shortened.length;
    }
    return lines.join("\n");
  }
  function context(direct=false) {
    if (!include.checked) return "";
    let value="";
    for (const entry of recent) {
      if (entry.direct!==direct) continue;
      const turn=entry.text;
      const next=value ? turn+"\n\n"+value : turn;
      if (next.length>1000) break;
      value=next;
    }
    return value;
  }
  function finish() {
    if (!current) return;
    const parts=[["User",current.question]];
    for (const side of Object.keys(actors)) {
      const {box,body}=current.parts[side];
      const state=box.dataset.state;
      if (state==="done" && body.textContent.trim()) parts.push([actors[side],body.textContent]);
      else if (!["error","partial"].includes(state)) reply(side,body.textContent || "No answer received.","error");
    }
    if (parts.length>1) {
      recent.unshift({direct:current.direct,text:compact(parts)});
      recent=recent.slice(0,8);
      prompt.placeholder="Ask a follow-up…";
    } else {
      prompt.value=current.question;
    }
    current=null;
    buttons();
  }
  const api={mount,active:show=>{el("chat-pane").hidden=!show;},buttons,value:()=>prompt.value,
             begin,reply,finish,context};
  return api;
})();
