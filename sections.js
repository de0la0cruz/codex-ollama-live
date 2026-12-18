"use strict";
(() => {
  // Reserve both quotes around JSON.stringify(excerpts). The other fields
  // have separate budgets. Measure exactly without encoding a large file.
  const BUDGET = 12000 - 2;
  const OVERLAP = 120;
  function encodedBytes(cp) {
    if (cp < 32) return [8, 9, 10, 12, 13].includes(cp) ? 2 : 6;
    if (cp === 34 || cp === 92) return 2;
    if (cp < 128) return 1;
    if (cp < 2048) return 2;
    if (cp >= 0xd800 && cp <= 0xdfff) return 6; // Lone surrogate escaped by JSON.
    return cp < 65536 ? 3 : 4;
  }

  // Fit whole code points, preferring paragraph, line and word boundaries
  // within the last eighth of the available space. Never trim file text.
  function fit(text, start, room) {
    let end = start, bytes = 0, rank = 0, boundary;
    while (end < text.length) {
      const cp = text.codePointAt(end);
      const size = encodedBytes(cp);
      if (bytes + size > room) return boundary || {end, bytes};
      bytes += size;
      end += cp > 65535 ? 2 : 1;
      if (bytes < room * 0.875) continue;
      let priority = 0;
      if (cp === 10) {
        const previous = text[end - 2] === "\r" ? end - 3 : end - 2;
        priority = text[previous] === "\n" ? 3 : 2;
      } else if (cp === 32 || cp === 9) priority = 1;
      if (priority && priority >= rank) {
        rank = priority;
        boundary = {end, bytes};
      }
    }
    return {end, bytes};
  }

  window.folderSections = function folderSections(files) {
    const sections = [];
    let parts = [], used = 0, characters = 0;
    function flush() {
      if (parts.length) sections.push({excerpts: parts.join("\n\n"), characters});
      parts = [];
      used = characters = 0;
    }
    for (const {id, name, text} of files) {
      const label = "[" + id + "] " + name + "\n";
      const header = fit(label, 0, BUDGET);
      if (header.end !== label.length) throw new RangeError("Source name is too long.");
      let offset = 0;
      while (true) {
        // Only the first file in a section can have a continuation. Count
        // overlapping text once so progress exactly matches the input files.
        let start = Math.max(0, offset - OVERLAP);
        if (start && text.charCodeAt(start) >= 0xdc00 && text.charCodeAt(start) <= 0xdfff) start++;
        const overhead = header.bytes + (parts.length ? 4 : 0); // Two escaped newlines.
        const room = BUDGET - used - overhead;
        const {end, bytes} = fit(text, start, room);
        if (parts.length && (room < 0 || (room < 1024 && end < text.length))) {
          flush();
          continue;
        }
        if (end <= offset && offset < text.length) throw new RangeError("No room for source text.");
        parts.push(label + text.slice(start, end));
        used += overhead + bytes;
        characters += end - offset;
        offset = end;
        if (offset === text.length) break;
        flush();
      }
    }
    flush();
    return sections;
  };
})();
