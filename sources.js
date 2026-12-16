"use strict";
// Local text retrieval. No network access, path traversal, persistence or model calls.
(() => {
  const MAX_FILE = 2 * 1024 * 1024, MAX_TOTAL = 24 * 1024 * 1024;
  const types = /\.(?:txt|md|mdx|markdown|csv|tsv|json|jsonl|log|srt|vtt|js|jsx|ts|tsx|py|rs|go|java|rb|css|html|xml|toml|yaml|yml|sql)$/i;
  const skip = /(?:^|\/)(?:\.|node_modules\/|vendor\/|__pycache__\/|dist\/|build\/)|(?:secret|credentials?|password|id_rsa|access[_-]?token|private[_-]?key|api[_-]?key|auth\.json)/i;
  const sensitive = /-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:api[_ -]?key|password|access[_ -]?token|client[_ -]?secret)\s*["']?\s*[:=]\s*\S+|(?:sk-(?:proj-)?|ghp_|github_pat_)[\w-]{16,}/i;
  const stop = new Set("a an and are as at be by can do does file files folder folders for from how i in is it me my of on or please show tell the this to use what when where which who why with would you".split(" "));
  const fold = s => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu,"");
  const terms = s => [...new Set(fold(s).match(/[\p{L}\p{N}]+/gu) || [])].filter(w=>!stop.has(w)).slice(0,16);
  function find(docs,query,limit,explicit) {
    const words=terms(query), results=[];
    const phrase=fold(query.trim());
    for (const file of docs) {
      const fileName=fold(file.name);
      let best=-1, at=0;
      // Score overlapping windows and keep one best passage per source.
      for (let start=0;start<file.text.length;start+=580) {
        const win=fold(file.text.slice(start,start+800));
        let score=0;
        if (phrase && win.includes(phrase)) score+=12;
        for (const word of words) {
          if (fileName.includes(word)) score+=2;
          if (win.includes(word)) score+=4;
        }
        if (score>best) {best=score;at=start;}
        if (start+800>=file.text.length) break;
      }
      const value=file.text.slice(at,at+800).trim();
      if (value && !sensitive.test(value) && (best>0 || !explicit)) results.push({name:file.name,text:value,score:best});
    }
    results.sort((a,b)=>b.score-a.score || a.name.localeCompare(b.name));
    const matches=results.filter(x=>x.score>0);
    return (matches.length ? matches : results).slice(0,limit);
  }
  function mount(target, changed, privateView=false) {
    target.className="sources";
    target.innerHTML='<div class="src-head"><button type="button" id="src-folder">+ Add folder</button><button type="button" id="src-files">Add files</button><span id="src-summary" role="status">Optional · Search text on this device</span><button type="button" id="src-clear" hidden>Clear</button></div>'+
      '<input type="file" id="src-dir" multiple webkitdirectory hidden><input type="file" id="src-pick" multiple hidden>'+
      '<div id="src-tools" hidden><div class="src-filters"><label>Search in sources<input id="src-query" type="search" maxlength="160" placeholder="Use the current prompt"></label><label>Passages<select id="src-limit"><option>2</option><option selected>4</option><option>6</option></select></label></div>'+
      '<p id="src-note"></p><div id="src-matches"></div><p id="src-sharing" role="status"></p></div>';
    const el=id=>target.querySelector("#src-"+id);
    const docs=[];
    const names=new Set();
    let rows=[], prompt="", total=0, skipped=0, loading=false, timer, pending=false, locked=false;
    let recipients=privateView?"Ollama and your signed-in Codex chat":"the shared Ollama host and Puter/OpenAI";
    function report() {
      const n=rows.filter(r=>r.box.checked).length;
      el("sharing").textContent=n ? n+" selected. Running sends these file names and passages to "+recipients+". Uncheck them to resume automatic search." : "Check passages to include them. With no selection, only the prompt is sent.";
      changed();
    }
    function render() {
      clearTimeout(timer);
      pending=false;
      rows=[];
      const container=el("matches");
      container.replaceChildren();
      if (!docs.length) {changed();return;}
      const override=el("query").value.trim();
      const hits=find(docs,override || prompt,+el("limit").value,!!override);
      el("note").textContent=!hits.length?"No matching passages. Change the search terms.":hits[0].score?"Best passages by keyword. Select only what you want to send.":"Showing file openings. No specific keyword matches yet.";
      for (const item of hits) {
        const label=document.createElement("label");
        const box=document.createElement("input");
        box.type="checkbox";
        box.checked=false;
        box.addEventListener("change",()=>{
          report();
          if (!rows.some(r=>r.box.checked) && !override) schedule();
        });
        const wrap=document.createElement("span");
        const name=document.createElement("strong");
        name.textContent=item.name;
        const excerpt=document.createElement("span");
        excerpt.textContent=item.text;
        wrap.append(name,excerpt);
        label.append(box,wrap);
        rows.push({item,box});
        container.append(label);
      }
      report();
    }
    function schedule() {
      if (!docs.length) return;
      pending=true;
      changed();
      clearTimeout(timer);
      timer=setTimeout(render,220);
    }
    function disable() {
      target.querySelectorAll("input,button,select").forEach(node=>{node.disabled=loading || locked;});
    }
    async function add(input) {
      if (locked || loading || !input.files.length) return;
      loading=true; disable(); changed();
      el("summary").textContent="Reading text locally…";
      try {
        for (const f of input.files) {
          const path=f.webkitRelativePath || f.name;
          const key=path+"@"+f.size+"-"+f.lastModified;
          if (!types.test(f.name) || skip.test(path) || names.has(key) || docs.length>=400 ||
              !f.size || f.size>MAX_FILE || total+f.size>MAX_TOTAL) {skipped++;continue;}
          try {
            const raw=await f.text();
            if (raw.includes("\u0000") || !raw.trim() || sensitive.test(raw)) {skipped++;continue;}
            const safeName=f.name.replace(/[\u0000-\u001f\u007f]/g,"").slice(-80);
            docs.push({name:"["+String(docs.length+1)+"] "+safeName,text:raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g," ")});
            names.add(key);
            total+=f.size;
          } catch {skipped++;}
        }
      } finally {
        input.value="";
        el("summary").textContent=docs.length+" text files · "+skipped+" skipped · 2 MB/file, 24 MB total";
        el("tools").hidden=!docs.length;
        el("clear").hidden=false;
        loading=false;
        render(); disable();
      }
    }
    for (const [button,pick] of [["folder","dir"],["files","pick"]]) {
      el(button).onclick=()=>el(pick).click();
      el(pick).onchange=()=>add(el(pick));
    }
    if (!("webkitdirectory" in el("dir"))) el("folder").hidden=true;
    el("clear").onclick=()=>{
      docs.length=0; names.clear(); skipped=total=0; el("query").value="";
      el("summary").textContent="Optional · Search text on this device";
      el("tools").hidden=el("clear").hidden=true;
      render();
    };
    el("query").oninput=schedule;
    el("limit").onchange=render;
    return {
      focus(value) {
        if (locked || value===prompt) return;
        prompt=value;
        if (!el("query").value.trim() && !rows.some(r=>r.box.checked)) schedule();
      },
      to(value) {recipients=value;if(docs.length) report();},
      ready() {return !loading && !pending;},
      lock(flag) {locked=flag;disable();},
      selected() {return rows.filter(r=>r.box.checked).map(r=>r.item.name+"\n"+r.item.text).join("\n\n");}
    };
  }
  window.localSources={mount,find};
})();
