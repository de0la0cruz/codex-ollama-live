"use strict";
// Local text retrieval. The private console can additionally supply its loopback folder reader.
(() => {
  const MAX_FILE = 2 * 1024 * 1024, MAX_TOTAL = 48 * 1024 * 1024;
  const types = /\.(?:txt|md|mdx|markdown|csv|tsv|json|jsonl|log|srt|vtt|js|jsx|ts|tsx|py|rs|go|java|rb|css|html?|xml|toml|yaml|yml|sql|swift|sh|c|h|cpp|hpp|m|tex|rst|org|text|vue|mjs|cjs)$/i;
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
        const win=file.index ? file.index.slice(start,start+800) : fold(file.text.slice(start,start+800));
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
      if (value && !sensitive.test(value) && (best>0 || !explicit)) results.push({name:file.name,text:value,score:best,file});
    }
    results.sort((a,b)=>b.score-a.score || a.name.localeCompare(b.name));
    const matches=results.filter(x=>x.score>0);
    return (matches.length ? matches : results).slice(0,limit);
  }
  const MAX_GROUPS=8, MAX_FILES=1600, CAP=5400;
  const count=(n,unit)=>n+" "+unit+(n===1?"":"s");
  const clean=value=>value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g," ").replace(/[\ud800-\udfff]/gu,"�");
  function node(tag,value,cls="") {
    const n=document.createElement(tag);
    n.textContent=value;
    n.className=cls;
    return n;
  }
  function action(label,fn,cls) {
    const b=node("button",label,cls);
    b.type="button"; b.onclick=fn;
    return b;
  }
  function mount(target,changed,privateView=false,readMac=null) {
    target.className="sources";
    target.innerHTML=
      '<div class="src-head"><div class="src-brand"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7V5a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/><path d="M3 10h18"/></svg><strong>Shared sources</strong><span id="src-route"></span></div>'+
      '<span id="src-summary" role="status"></span><button id="src-clear" hidden>Clear all</button></div>'+
      '<div id="src-drop"><div class="src-add"><button type="button" id="src-folder">+ Add folder</button><button type="button" id="src-files">Add files</button>'+
      (readMac?'<button id="src-desktop" title="Browse Desktop here or in Finder">Desktop</button><button id="src-icloud" title="Browse iCloud Drive here or in Finder">iCloud Drive</button>':'')+
      '</div><span id="src-tip">Drop several folders here or add them one at a time.</span></div>'+
      '<input type="file" id="src-dir" multiple webkitdirectory hidden><input type="file" id="src-pick" multiple hidden>'+
      '<div id="src-browser" hidden></div><div id="src-alert" role="alert"></div>'+
      '<div id="src-groups"></div><div id="src-tools" hidden><div class="src-filters">'+
      '<label>Search in sources<input id="src-query" type="search" maxlength="160" placeholder="Matches your prompt automatically"></label>'+
      '<label>Passages<select id="src-limit"><option>2</option><option>4</option><option selected>6</option><option>8</option></select></label>'+
      '<details id="src-details"><summary id="src-preview">Preview passages</summary><div id="src-note"></div><div id="src-matches"></div></details></div></div>'+
      '<div id="src-sharing" role="status"></div>';
    const el=id=>target.querySelector("#src-"+id);
    const groups=[], shortcuts=[];
    let rows=[],prompt="",loading=false,locked=false,timer,pending=false,solo=false,serial=0;
    let recipients=privateView?"local Ollama and signed-in Codex":"Llama 70B and GPT-OSS";
    const dirSupported="webkitdirectory" in el("dir");
    const canLink=window.isSecureContext && window.top===window && typeof window.showDirectoryPicker==="function";
    const attachLabel=dirSupported || canLink?"Folder":"Files";
    const files=()=>groups.flatMap(g=>g.docs);
    const selectedRows=()=>rows.filter(r=>r.box.checked);
    const packet=()=>selectedRows().map(r=>r.passage).join("\n\n");
    const issue=msg=>{el("alert").textContent=msg;};
    function disable() {
      for (const item of [...target.querySelectorAll("input,button,select"), ...shortcuts]) item.disabled=locked || loading;
    }
    function ready() {
      return !loading && !pending && (!groups.length || (groups.every(g=>g.docs.length) && !!selectedRows().length));
    }
    function report() {
      const selected=selectedRows();
      const used=new Set(selected.map(r=>r.group));
      const summary=count(selected.length,"passage")+" · "+packet().length.toLocaleString()+" / 5,400 characters";
      el("route").textContent=solo?"Ollama 70B":privateView?"Ollama 70B + Codex":"Ollama 70B + GPT-OSS";
      el("preview").textContent="Review "+summary;
      for (const g of groups) {
        const n=selected.filter(r=>r.group===g).length;
        g.badge.textContent=n?count(n,"passage"):"No passages";
        g.badge.className=n?"src-yes":"src-no";
      }
      for (const b of shortcuts) b.textContent="+ "+attachLabel+(groups.length?"  ·  "+count(selected.length,"passage"):"");
      const sharing=el("sharing");
      sharing.className=groups.length && !ready()?"src-no":"";
      if (!groups.length) sharing.textContent=(privateView?"":"Use public material only. ")+"Text, Markdown, CSV, JSON, code and subtitles · Up to 8 folders. Running sends selected excerpts and filenames to "+recipients+".";
      else if (groups.some(g=>!g.docs.length)) sharing.textContent="Remove unreadable sources to run. Choose downloaded text files up to 2 MB each.";
      else if (!selected.length) sharing.textContent="No passages attached. Clear the search, check a passage or remove the sources to run.";
      else sharing.textContent=(used.size<groups.length?used.size+" of "+groups.length+" sources included. ":"")+
        (privateView?"":"Public material only. ")+"Run sends checked filenames and passages to "+recipients+".";
    }
    function render() {
      clearTimeout(timer); pending=false;
      rows=[];
      const docs=files(), skipped=groups.reduce((n,g)=>n+g.skipped+g.offline,0);
      el("summary").textContent=groups.length?count(groups.length,"source")+" · "+count(docs.length,"text file")+" · "+skipped+" skipped":"";
      el("tools").hidden=!docs.length;
      el("clear").hidden=!groups.length;
      el("folder").textContent=groups.length?"+ Add another folder":"+ Add folder";
      el("groups").replaceChildren();
      el("matches").replaceChildren();
      const query=el("query").value.trim();
      const limit=el("limit");
      for (const opt of limit.options) opt.disabled=+opt.value<groups.length;
      if (+limit.value<groups.length) limit.value=groups.length<=4?"4":groups.length<=6?"6":"8";
      const first=[],extra=[];
      for (const group of groups) {
        const line=node("div","","src-group");
        const title=node("strong",group.label);
        const info=node("span",count(group.docs.length,"file")+
          (group.skipped?" · "+group.skipped+" skipped":"")+(group.offline?" · "+group.offline+" need download":"")+
          (group.limited?" · Limit reached, choose a smaller folder":""));
        const remove=action("×",()=>{
          groups.splice(groups.indexOf(group),1);
          if (!groups.length) el("query").value="";
          issue("");render();
        });
        remove.setAttribute("aria-label","Remove "+group.label);
        group.badge=node("span","");
        line.append(title,info,group.badge);
        if (group.handle) {
          const refresh=action("Refresh",()=>link(group),"src-refresh");
          refresh.setAttribute("aria-label","Refresh "+group.label);
          line.append(refresh);
        }
        line.append(remove);
        el("groups").append(line);
        const hits=find(group.docs,query || prompt,+limit.value,!!query).map(item=>({item,group}));
        if (hits.length) first.push(hits.shift());
        extra.push(...hits);
      }
      const hits=first.concat(extra.sort((a,b)=>b.item.score-a.item.score)).slice(0,+limit.value);
      const per=Math.min(800,Math.floor(CAP/Math.max(1,hits.length))-96);
      for (const {item,group} of hits) {
        const box=document.createElement("input");
        box.type="checkbox";
        box.checked=!item.file.excluded;
        box.onchange=()=>{item.file.excluded=!box.checked;report();changed();};
        const name="["+item.file.id+"] "+item.name;
        const text=clean(item.text.slice(0,per));
        const label=node("label",""),wrap=node("span","");
        wrap.append(node("strong",group.label+"  /  "+name),node("span",text));
        label.append(box,wrap);
        rows.push({box,group,passage:name+"\n"+text});
        el("matches").append(label);
      }
      el("note").textContent="One best passage per file. "+(query?"Filtered by your search.":"Each source gets a match or a file opening.")+" Uncheck a file to exclude it. Folder names stay on this device. Up to 1,600 text files, 2 MB each and 48 MB total. Hidden, unsupported and sensitive-looking files are skipped.";
      report();disable();changed();
    }
    function schedule() {
      if (!groups.length) return;
      pending=true;changed();clearTimeout(timer);
      timer=setTimeout(render,170);
    }
    async function load(fn) {
      if (locked || loading) return;
      loading=true;clearTimeout(timer);issue("");disable();changed();
      el("summary").textContent="Reading on this device…";
      try { await fn(); }
      catch {issue("Couldn’t open this source. Check access or use Add files with downloaded text.");}
      finally { loading=false;render(); }
    }
    async function addGroup(label,entries,stats={},previous=null) {
      if (!previous && groups.length>=MAX_GROUPS) {issue("Eight sources are attached. Remove one to add another.");return;}
      const group={label,docs:[],skipped:stats.skipped || 0,offline:stats.offline || 0,limited:!!stats.limited,handle:stats.handle};
      const existing=groups.filter(g=>g!==previous).flatMap(g=>g.docs);
      const excluded=new Set(previous?.docs.filter(d=>d.excluded).map(d=>d.path));
      let bytes=existing.reduce((n,d)=>n+d.size,0),processed=0;
      for await (const entry of entries) {
        if (processed++%25===0) el("summary").textContent="Reading "+label+" · "+processed;
        if (existing.length+group.docs.length>=MAX_FILES || bytes>=MAX_TOTAL || processed>25000) {group.limited=true;break;}
        if (!entry || !types.test(entry.name) || skip.test(entry.path || entry.webkitRelativePath || entry.name)) {group.skipped++;continue;}
        try {
          const f=entry.open?await entry.open():entry;
          if (!f.size || f.size>MAX_FILE) {group.skipped++;continue;}
          if (bytes+f.size>MAX_TOTAL) {group.limited=true;group.skipped++;continue;}
          const raw=typeof f.text==="string"?f.text:await f.text();
          if (raw.includes("\u0000") || !raw.trim() || sensitive.test(raw)) {group.skipped++;continue;}
          const name=clean(f.name.replace(/[\u0000-\u001f\u007f]/g,"").slice(-80));
          const text=clean(raw);
          group.docs.push({name,id:++serial,text,size:f.size,index:fold(text),path:entry.path,excluded:excluded.has(entry.path)});
          bytes+=f.size;
        } catch {group.skipped++;}
      }
      if (previous) groups[groups.indexOf(previous)]=group;
      else groups.push(group);
    }
    async function* linkedFiles(directory,path="",depth=0) {
      const prefix=path+directory.name+"/";
      if (depth>20 || skip.test(prefix)) {yield null;return;}
      for await (const handle of directory.values()) {
        if (handle.kind==="directory") yield* linkedFiles(handle,prefix,depth+1);
        else yield {name:handle.name,path:prefix+handle.name,open:()=>handle.getFile()};
      }
    }
    // Link a read-only directory for the current page only. Refresh is explicit
    // so changes on disk cannot silently change the material shown for a run.
    function link(previous=null) {
      return load(async()=>{
        try {
          const handle=previous?.handle || await window.showDirectoryPicker({id:"console-folders",mode:"read"});
          await addGroup(handle.name,linkedFiles(handle),{handle},previous);
        } catch (e) {
          if (e?.name!=="AbortError") issue("Can’t link that folder. Use Add folder or drag folders here.");
        }
      });
    }
    if (canLink) {
      const button=action("Link folder",()=>link());
      button.title="Choose a folder you can refresh while this tab stays open";
      el("folder").after(button);
    }
    async function picked(list) {
      const byFolder=new Map();
      for (const file of list) {
        const label=file.webkitRelativePath?.split("/")[0] || "";
        if (!byFolder.has(label)) byFolder.set(label,[]);
        byFolder.get(label).push(file);
      }
      for (const [key,entries] of byFolder) await addGroup(key || (entries.length===1?entries[0].name:"Selected files"),entries);
    }
    for (const [button,pick] of [["folder","dir"],["files","pick"]]) {
      el(button).onclick=()=>el(pick).click();
      el(pick).onchange=()=>{
        const list=Array.from(el(pick).files);
        el(pick).value="";
        if (list.length) return load(()=>picked(list));
        issue("Folder is empty or unreadable. Try a downloaded folder.");
      };
    }
    if (!dirSupported) {
      el("folder").hidden=true;
      if (!canLink) el("tip").textContent="Folder picker unavailable here. Drop folders or select multiple files.";
    }
    for (const pane of document.querySelectorAll(".pane")) {
      const input=pane.querySelector("textarea");
      if (!input) continue;
      const b=action("+ "+attachLabel,()=>{
        api.focus(input.value);
        if (dirSupported) el("dir").click();
        else if (canLink) link();
        else el("pick").click();
      },"src-shortcut");
      b.setAttribute("aria-label","Attach "+attachLabel.toLowerCase()+" from "+(pane.classList.contains("local")?"Ollama":privateView?"ChatGPT":"GPT-OSS"));
      input.previousElementSibling.querySelector("label").after(b);shortcuts.push(b);
    }
    async function* walk(entry,path="",depth=0) {
      const full=path+entry.name;
      if (depth>20 || skip.test(full+(entry.isDirectory?"/":""))) {yield null;return;}
      if (entry.isFile) {
        yield {name:entry.name,path:full,open:()=>new Promise((ok,err)=>entry.file(ok,err))};
      } else if (entry.isDirectory) {
        const reader=entry.createReader();
        while (true) {
          const batch=await new Promise((ok,err)=>reader.readEntries(ok,err));
          if (!batch.length) break;
          for (const child of batch) yield* walk(child,full+"/",depth+1);
        }
      }
    }
    for (const area of [target,...document.querySelectorAll(".pane")]) {
      area.addEventListener("dragover",event=>{
        if (!Array.from(event.dataTransfer.types).includes("Files")) return;
        event.preventDefault();target.classList.add("src-over");
      });
      area.addEventListener("dragleave",()=>target.classList.remove("src-over"));
      area.addEventListener("drop",event=>{
        const transfer=event.dataTransfer;
        if (!Array.from(transfer.types).includes("Files")) return;
        event.preventDefault();target.classList.remove("src-over");
        const entries=Array.from(transfer.items || []).map(i=>i.webkitGetAsEntry?.()).filter(Boolean);
        const list=Array.from(transfer.files);
        if (area!==target) api.focus(area.querySelector("textarea").value);
        return load(async()=>{
          if (!entries.length) return picked(list);
          const loose=[];
          for (const item of entries) {
            if (item.isDirectory) await addGroup(item.name,walk(item));
            else for await (const file of walk(item)) loose.push(file);
          }
          if (loose.length) await addGroup("Dropped files",loose);
        });
      });
    }
    const browser=el("browser");
    function browse(root,parts=[]) {
      return load(async()=>{
        browser.hidden=false;browser.textContent="Looking for folders…";
        let data;
        try {data=await readMac({root,parts,action:"list"});}
        catch { browser.hidden=true;issue("Can’t browse this location. Use Add folder to select it directly in Finder.");return; }
        const title=root==="desktop"?"Desktop":"iCloud Drive";
        if (data.finder) {
          browser.replaceChildren(node("strong",title+" opened in Finder. "),
            node("span","Drag one or more downloaded folders onto either pane. Only folders you choose will be read."),
            action("Done",()=>{browser.hidden=true;browser.replaceChildren();}));
          return;
        }
        const bar=node("div","","src-path");
        bar.append(action(title,()=>browse(root)));
        parts.forEach((name,i)=>bar.append(node("span","/"),action(name,()=>browse(root,parts.slice(0,i+1)))));
        const close=action("Close",()=>{browser.hidden=true;browser.replaceChildren();});
        bar.append(close);
        const result=node("div","","src-directories");
        const filter=node("input","");
        filter.type="search";filter.placeholder="Find a subfolder";filter.setAttribute("aria-label","Find a subfolder");
        const attach=(path)=>load(async()=>{
          if (groups.length>=MAX_GROUPS) {issue("Remove a source before adding another.");return;}
          const r=await readMac({root,parts:path,action:"attach"});
          await addGroup(title+" / "+path.at(-1),r.files,r);
          browser.hidden=true;browser.replaceChildren();
        });
        function list() {
          result.replaceChildren();
          const names=data.folders.filter(name=>fold(name).includes(fold(filter.value)));
          for (const name of names) {
            const path=[...parts,name];
            const row=node("div","","src-directory");
            const add=action("+ Attach",()=>attach(path));
            add.setAttribute("aria-label","Attach "+name);
            row.append(action(name+"  ›",()=>browse(root,path)),add);
            result.append(row);
          }
          if (!names.length) result.append(node("span","No matching subfolders."));
        }
        filter.oninput=list;
        browser.replaceChildren(bar);
        if (parts.length) browser.append(action("Attach this folder",()=>attach(parts),"src-attach"));
        browser.append(filter,result,node("div",data.limited?"Showing the first 2,000 folders. Use Add folder for others.":"Only downloaded text is read when you attach a folder. Use Add files for individual documents."));
        list();
      });
    }
    if (readMac) {
      el("desktop").onclick=()=>browse("desktop");
      el("icloud").onclick=()=>browse("icloud");
    }
    el("clear").onclick=()=>{
      groups.length=0;serial=0;el("query").value="";browser.hidden=true;browser.replaceChildren();
      issue("");render();
    };
    el("query").oninput=schedule;
    el("limit").onchange=render;
    const api={
      focus(value) {
        if (locked || value.trim()===prompt) return;
        prompt=value.trim();
        if (!loading && !el("query").value.trim()) schedule();
      },
      to(value,one=false) {recipients=value;solo=one;report();},
      ready,
      lock(flag) {if (locked!==flag) {locked=flag;disable();}},
      selected(value) {
        if (value!==undefined && !loading && !locked && (pending || (!el("query").value.trim() && value.trim()!==prompt))) {
          prompt=value.trim();if (groups.length) render();
        }
        return packet();
      }
    };
    report();
    return api;
  }
  window.localSources={mount,find};
})();
