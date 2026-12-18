"use strict";
// Folder contents stay in this tab until a run. Search only changes the file review.
(() => {
  const MAX_FILE = 2 * 1024 * 1024, MAX_TOTAL = 48 * 1024 * 1024;
  const MAX_GROUPS=8, MAX_FILES=1600, PAGE=60;
  const types = /\.(?:txt|md|mdx|markdown|csv|tsv|json|jsonl|log|srt|vtt|js|jsx|ts|tsx|py|rs|go|java|rb|css|html?|xml|toml|yaml|yml|sql|swift|sh|c|h|cpp|hpp|m|tex|rst|org|text|vue|mjs|cjs)$/i;
  const skip = /(?:^|\/)(?:\.|node_modules\/|vendor\/|__pycache__\/|dist\/|build\/)|(?:secret|credentials?|password|id_rsa|access[_-]?token|private[_-]?key|api[_-]?key|auth\.json)/i;
  const sensitive = /-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:api[_ -]?key|password|access[_ -]?token|client[_ -]?secret)(?:\s*["'])?\s*[:=]\s*\S|(?:sk-(?:proj-)?|ghp_|github_pat_)[\w-]{16,}/i;
  const invalidText = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ud800-\udfff]/u;
  const fold = s => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu,"");
  function find(docs,query,limit=MAX_FILES) {
    // A literal search over the complete text. Its small previews never become model input.
    const phrase=query.trim();
    const pattern=phrase && new RegExp(phrase.replace(/[.*+?^$()|[\]\\]/g,"\\$&"),"iu");
    const results=[];
    for (const file of docs) {
      if (results.length>=limit) break;
      const at=pattern?file.text.search(pattern):0;
      if (at<0 && !pattern.test(file.name)) continue;
      const start=Math.max(0,at-80), end=start+300;
      const text=(start?"…":"")+file.text.slice(start,end)+(end<file.text.length?"…":"");
      results.push({file,name:file.name,text});
    }
    return results;
  }
  const count=(n,unit)=>n+" "+unit+(n===1?"":"s");
  const heading=file=>"["+file.id+"] "+file.name;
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
      '<label>Search in sources<input id="src-query" type="search" maxlength="160" placeholder="Find text or a filename" aria-describedby="src-note"></label>'+
      '<details id="src-details"><summary id="src-preview">Review files</summary>'+
      '<div id="src-note">Search filters this list only. Uncheck a file to exclude it from the run. Folder names stay on this device.</div>'+
      '<div id="src-found" role="status"></div><div id="src-matches"></div><button type="button" id="src-more" hidden>Show more</button></details></div></div>'+
      '<div id="src-sharing" role="status"></div>';
    const el=id=>target.querySelector("#src-"+id);
    const groups=[], shortcuts=[];
    let rows=[],shown=0,loading=false,locked=false,timer,solo=false,serial=0,direct=false;
    let recipients=privateView?"local Ollama and signed-in Codex":"Llama 70B and GPT-OSS";
    const dirSupported="webkitdirectory" in el("dir");
    const canLink=window.isSecureContext && window.top===window && typeof window.showDirectoryPicker==="function";
    const attachLabel=dirSupported || canLink?"Folder":"Files";
    const files=()=>groups.flatMap(g=>g.docs);
    const included=()=>files().filter(f=>!f.excluded).map(({id,name,text})=>({id,name,text}));
    const packet=()=>included().map(f=>heading(f)+"\n"+f.text).join("\n\n");
    // Count source text once. File labels and section overlaps are transport details.
    function stats() {
      let files=0,folders=0,characters=0;
      for (const g of groups) {
        const before=files;
        for (const f of g.docs) if (!f.excluded) {
          characters+=f.text.length;
          files++;
        }
        if (before!==files) folders++;
      }
      return {files,folders,characters};
    }
    const issue=msg=>{el("alert").textContent=msg;};
    function disable() {
      for (const item of [...target.querySelectorAll("input,button,select"), ...shortcuts]) item.disabled=locked || loading;
    }
    function ready() {
      return !loading && (!groups.length || (groups.every(g=>g.docs.length && !g.limited) &&
        groups.some(g=>g.docs.some(f=>!f.excluded))));
    }
    function report() {
      const selected=stats();
      el("route").textContent=solo?"Ollama 70B":privateView?"Ollama 70B + Codex":"Ollama 70B + GPT-OSS";
      el("preview").textContent="Review "+count(selected.files,"file")+" · "+selected.characters.toLocaleString()+" characters";
      for (const g of groups) {
        if (!g.badge) continue;
        const n=g.docs.filter(f=>!f.excluded).length;
        g.badge.textContent=n+" selected";
        g.badge.className=n?"src-yes":"src-no";
      }
      for (const b of shortcuts) b.textContent="+ "+attachLabel+(groups.length?"  ·  "+count(selected.files,"file"):"");
      const sharing=el("sharing");
      sharing.className=groups.length && !ready()?"src-no":"";
      const limits="Up to 8 folders, 1,600 text files, 2 MB each and 48 MB total.";
      if (!groups.length) sharing.textContent=(privateView?"":direct?"Direct to this Mac. ":"Use public material only. ")+limits+" Run sends the full text and name of each checked file to "+recipients+".";
      else if (groups.some(g=>g.limited)) sharing.textContent="A folder could only be read in part. Remove it and attach a smaller selection. "+limits;
      else if (groups.some(g=>!g.docs.length)) sharing.textContent="Remove unreadable sources to run. Choose downloaded text files up to 2 MB each.";
      else if (!selected.files) sharing.textContent="No files selected. Check at least one file or clear the sources to run.";
      else sharing.textContent=(selected.folders<groups.length?selected.folders+" of "+groups.length+" sources included. ":"")+
        (privateView?"":direct?"Direct to this Mac. ":"Public material only. ")+"Run sends the full text and name of every checked file to "+recipients+". Large folders take longer.";
      if (groups.some(g=>g.skipped || g.offline)) sharing.append(" Skips include hidden, unsupported, sensitive-looking, empty or unreadable files and files over 2 MB.");
    }
    function render() {
      const docs=files(), skipped=groups.reduce((n,g)=>n+g.skipped+g.offline,0);
      el("summary").textContent=groups.length?count(groups.length,"source")+" · "+count(docs.length,"text file")+" · "+skipped+" skipped":"";
      el("tools").hidden=!docs.length;
      el("clear").hidden=!groups.length;
      el("folder").textContent=groups.length?"+ Add another folder":"+ Add folder";
      el("groups").replaceChildren();
      if (!docs.length) {
        el("query").value="";
        el("details").open=false;
      }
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
      }
      review();
      report();disable();changed();
    }
    function review() {
      clearTimeout(timer);
      const query=el("query").value.trim();
      rows=groups.flatMap(group=>find(group.docs,query)
        .sort((a,b)=>a.name.localeCompare(b.name)).map(item=>({item,group})));
      shown=0;
      el("matches").replaceChildren();
      el("matches").scrollTop=0;
      showMore();
    }
    function showMore() {
      const fragment=document.createDocumentFragment();
      for (const {item,group} of rows.slice(shown,shown+PAGE)) {
        const box=document.createElement("input");
        box.type="checkbox";
        box.checked=!item.file.excluded;
        box.disabled=locked || loading;
        box.onchange=()=>{item.file.excluded=!box.checked;report();changed();};
        const label=node("label",""),wrap=node("span","");
        const name=group.label+"  /  "+heading(item.file);
        box.setAttribute("aria-label","Include "+name);
        wrap.append(node("strong",name+" · "+item.file.text.length.toLocaleString()+" characters"),node("span",item.text));
        label.append(box,wrap);
        fragment.append(label);
        shown++;
      }
      el("matches").append(fragment);
      el("found").textContent=rows.length?"Showing "+shown+" of "+count(rows.length,el("query").value.trim()?"matching file":"file")+".":"No matches. Your file selection is unchanged.";
      el("more").hidden=shown>=rows.length;
      el("more").textContent="Show "+Math.min(PAGE,rows.length-shown)+" more";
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
        if (processed>25000) {group.limited=true;break;}
        if (!entry || !types.test(entry.name) || skip.test(entry.path || entry.webkitRelativePath || entry.name)) {group.skipped++;continue;}
        try {
          const f=entry.open?await entry.open():entry;
          if (!f.size || f.size>MAX_FILE) {group.skipped++;continue;}
          if (existing.length+group.docs.length>=MAX_FILES || bytes+f.size>MAX_TOTAL) {group.limited=true;break;}
          const text=typeof f.text==="string"?f.text:
            f.arrayBuffer && typeof TextDecoder==="function"?
              new TextDecoder("utf-8",{fatal:true}).decode(await f.arrayBuffer()):await f.text();
          if (invalidText.test(text) || !text.trim() || sensitive.test(text)) {group.skipped++;continue;}
          const name=f.name.split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f\ud800-\udfff]/gu,"");
          if (!name || skip.test(name) || sensitive.test(name)) {group.skipped++;continue;}
          group.docs.push({name,id:++serial,text,size:f.size,path:entry.path,excluded:excluded.has(entry.path)});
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
    const panes=document.querySelectorAll(".pane,#chat-pane");
    for (const pane of panes) {
      const input=pane.querySelector("textarea");
      if (!input) continue;
      const b=action("+ "+attachLabel,()=>{
        api.focus(input.value);
        if (dirSupported) el("dir").click();
        else if (canLink) link();
        else el("pick").click();
      },"src-shortcut");
      const side=pane.id==="chat-pane"?"Shared chat":pane.classList.contains("local")?"Ollama":privateView?"ChatGPT":"GPT-OSS";
      b.setAttribute("aria-label","Attach "+attachLabel.toLowerCase()+" from "+side);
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
    for (const area of [target,...panes]) {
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
    el("query").oninput=()=>{
      el("details").open=true;
      clearTimeout(timer);
      timer=setTimeout(review,140);
    };
    el("more").onclick=showMore;
    const api={
      // Focusing or editing a different prompt cannot change the checked files.
      focus() {},
      to(value,one=false,onMac=false) {recipients=value;solo=one;direct=onMac;report();},
      leaveDirect() {
        if (loading || locked) return false;
        if (groups.length) {
          el("clear").onclick();
          issue("Direct files detached. Add only public material for the shared connection.");
        }
        return true;
      },
      ready,stats,included,
      lock(flag) {if (locked!==flag) {locked=flag;disable();}},
      selected:packet
    };
    report();
    return api;
  }
  window.localSources={mount,find};
})();
