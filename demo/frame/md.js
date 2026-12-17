// A deliberately small markdown renderer: headings, paragraphs, lists, tables, code, inline code, bold, links.
// Input is escaped first, so no HTML from a file reaches the page. Links are kept only when relative.
import { esc } from './util.js';

function inline(text) {
  let s = esc(text);
  const codes = [];
  s = s.replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) =>
    /^(https?:|mailto:|\/\/|javascript:)/i.test(href) ? `${label} (${href})` : `<a href="${href}">${label}</a>`);
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
  return s;
}

/** @param {string} src markdown  @param {number} headingOffset added to heading levels, so a file's h1 sits under the panel's h2 */
export function renderMarkdown(src, headingOffset = 2) {
  const lines = String(src || '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const isTableSep = (l) => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(l);
  const cells = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      const buf = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      out.push(`<pre class="code"><code>${esc(buf.join('\n'))}</code></pre>`);
      continue;
    }
    const hm = /^(#{1,6})\s+(.*)$/.exec(line);
    if (hm) {
      const level = Math.min(6, hm[1].length + headingOffset);
      out.push(`<h${level}>${inline(hm[2])}</h${level}>`);
      i++;
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(cells(lines[i++]));
      out.push(`<div class="table-wrap"><table><thead><tr>${head.map((c) => `<th scope="col">${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    const lm = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(line);
    if (lm) {
      const ordered = /\d+\./.test(lm[2]);
      const items = [];
      while (i < lines.length) {
        const m = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(lines[i]);
        if (m && /\d+\./.test(m[2]) === ordered) { items.push(m[3]); i++; continue; }
        // continuation lines (indented) join the previous item; nested code blocks are kept as code
        if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) {
          if (/^\s*```/.test(lines[i])) {
            const buf = [];
            i++;
            while (i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i++].replace(/^\s{0,6}/, ''));
            i++;
            items[items.length - 1] += `\u0001${buf.join('\n')}\u0001`;
            continue;
          }
          items[items.length - 1] += ' ' + lines[i].trim();
          i++;
          continue;
        }
        break;
      }
      const tag = ordered ? 'ol' : 'ul';
      const li = items.map((it) => {
        const parts = it.split('\u0001');
        return `<li>${parts.map((p, k) => (k % 2 ? `<pre class="code"><code>${esc(p)}</code></pre>` : inline(p))).join('')}</li>`;
      });
      out.push(`<${tag}>${li.join('')}</${tag}>`);
      continue;
    }
    if (!line.trim()) { i++; continue; }
    const buf = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|\s*([-*]|\d+\.)\s)/.test(lines[i]) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1]))) buf.push(lines[i++]);
    out.push(`<p>${inline(buf.join(' '))}</p>`);
  }
  return out.join('\n');
}
