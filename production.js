"use strict";
window.production=(()=>{
  const el=id=>document.getElementById(id),cloud=el("use-cloud"),direct=el("this-mac"),words=el("words");
  function node(tag,text,cls="") {
    const e=document.createElement(tag);e.textContent=text;e.className=cls;return e;
  }
  function selection(){
    if (words.validity.badInput || words.value && (!Number.isSafeInteger(+words.value) || +words.value<1)) {
      words.setCustomValidity("Enter a positive whole word count or leave it blank.");
      words.reportValidity();return null;
    }
    return {cloud:cloud.checked,words:words.value?+words.value:0};
  }
  words.oninput=()=>words.setCustomValidity("");
  cloud.onchange=()=>{el("cloud-privacy").hidden=!cloud.checked;};
  function lock(blocked){for(const input of [cloud,direct,words])input.disabled=blocked;}
  function downloads(box,fileText,filename){
    const buttons=node("div","","prod-actions"),note=node("p","","prod-note");
    const download=node("button","Save to device"),choose=node("button","Save as… / iCloud Drive");
    const blob=new Blob([fileText],{type:"text/plain;charset=utf-8"});
    download.onclick=()=>{
      const a=node("a","");a.href=URL.createObjectURL(blob);a.download=filename;a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),60000);
      note.textContent="Download requested. Check your browser’s Downloads list.";
    };
    choose.onclick=async()=>{
      try {
        if (typeof window.showSaveFilePicker==="function"){
          const handle=await window.showSaveFilePicker({suggestedName:filename,types:[{description:"Plain text",accept:{"text/plain":[".txt"]}}]});
          const stream=await handle.createWritable();
          await stream.write(blob);await stream.close();
          note.textContent="Written to "+handle.name+". Check cloud sync in your file manager.";
        }else{
          const files=[new File([blob],filename,{type:"text/plain"})];
          if (navigator.canShare?.({files})){
            await navigator.share({files});note.textContent="Shared with the destination you selected.";
          }else{
            download.click();note.textContent="Choose iCloud Drive in the save dialog, or move the download to iCloud Drive.";
          }
        }
      }catch(e){note.textContent=e.name==="AbortError"?"Save cancelled.":"The file could not be written. Try Save to device.";}
    };
    buttons.append(download,choose);box.append(buttons,note);
  }
  function display(data,question){
    const parent=el("chat-log"),turn=parent.querySelector(".chat-turn:last-child");
    if (!turn || !data.routing) return;
    const box=node("div","","prod-block"),ctx=data.context || {},route=data.routing,doc=data.document;
    const extra=route.extra_local_reads+(doc?.local_calls || 0);
    const label=route.cloud?"4 local + 1 cloud · 80/20 research":"4 local · local research only";
    box.append(node("h3",label+(extra?" · "+extra+" additional local calls":"")));
    const info=node("details",""),title=node("summary",ctx.cloud?.ok?"Cloud context · "+ctx.cloud.provider+" · "+ctx.cloud.model:"Context and tools");
    if (!ctx.cloud?.ok) box.append(node("p",ctx.cloud?.error || "Cloud context was unavailable.","prod-note"));
    info.append(title);
    if(ctx.cloud?.ok)info.append(node("p",ctx.cloud.summary));
    if(ctx.facts)info.append(node("p",ctx.facts));
    const refs=node("ol","");
    for(const row of ctx.sources || []){
      if(!/^https:\/\//i.test(row.url))continue;
      const li=node("li",""),a=node("a",row.title);
      a.href=row.url;a.rel="noopener noreferrer";a.target="_blank";li.append(a);refs.append(li);
    }
    if(refs.children.length)info.append(refs);
    if(ctx.tools?.length)box.append(node("p","Tools · "+ctx.tools.join(" · "),"prod-note"));
    box.append(info);
    const filename=(question.replace(/[^\p{L}\p{N} _-]+/gu,"").trim().slice(0,68)||"Shared answer")+".txt";
    if(doc){
      box.append(node("h3","TL;DR"),node("p",doc.tldr));
      const essay=node("details","");essay.append(node("summary","Read full essay · "+doc.words.toLocaleString()+" words"),node("div",doc.text,"prod-article"));
      box.append(essay);downloads(box,doc.text+"\n",filename);
    }else if(data.documentError){
      box.append(node("p",data.documentError,"prod-note"));
    }else downloads(box,question+"\n\nLlama 3.3 70B\n"+data.local.answer+"\n\nGPT-OSS 20B\n"+data.gpt.answer+"\n",filename);
    turn.append(box);parent.scrollTop=parent.scrollHeight;
  }
  function status(ctx){
    const turn=el("chat-log").querySelector(".chat-turn:last-child");
    if(!turn)return;
    if (!turn.querySelector(".researching")){
      const progress=node("div","","prod-note researching");
      progress.textContent=(ctx.cloud?.ok?"Cloud context received from "+ctx.cloud.provider:"Local processing")+
        (ctx.tools?.length?" · "+ctx.tools.join(" · "):"");
      turn.append(progress);
    }
  }
  return {selection,lock,display,status,direct:()=>direct.checked};
})();
