// Textutils: grep, egrep, sed, awk (documented subset), sort, uniq, cut, tr, wc, paste, nl, rev, base64, sha256sum, xargs

import { red } from '../../core/ansi.js';

function getInputText(files, ctx) {
  if (!files.length) return [{ name: '', text: ctx.stdin || '' }];
  const out = [];
  for (const f of files) {
    if (f === '-') out.push({ name: '-', text: ctx.stdin || '' });
    else out.push({ name: f, text: ctx.sys.vfs.readFile(f, ctx.user, ctx.cwd) });
  }
  return out;
}

export function runAwk(program, inputText) {
  // Documented subset: BEGIN { ... }, /pattern/ { ... }, { ... }, END { ... }
  // Supports print, printf, $0..$N, NR, NF, FS, basic arithmetic & string concat, variable assignment
  let fs = /\s+/;
  const vars = {};
  const rules = [];
  const src = program.trim();

  // Parse blocks
  let i = 0;
  while (i < src.length) {
    while (i < src.length && /\s/.test(src[i])) i++;
    if (i >= src.length) break;
    let cond = null;
    if (src.startsWith('BEGIN', i) && !/[A-Za-z0-9_]/.test(src[i + 5] || '')) {
      cond = { type: 'BEGIN' }; i += 5;
    } else if (src.startsWith('END', i) && !/[A-Za-z0-9_]/.test(src[i + 3] || '')) {
      cond = { type: 'END' }; i += 3;
    } else if (src[i] === '/') {
      const end = src.indexOf('/', i + 1);
      cond = { type: 'RE', re: new RegExp(src.slice(i + 1, end)) };
      i = end + 1;
    } else if (src[i] !== '{') {
      const br = src.indexOf('{', i);
      const expr = (br >= 0 ? src.slice(i, br) : src.slice(i)).trim();
      cond = { type: 'EXPR', expr };
      i = br >= 0 ? br : src.length;
    }
    while (i < src.length && /\s/.test(src[i])) i++;
    let body = 'print $0';
    if (src[i] === '{') {
      let d = 1; i++; const start = i;
      while (i < src.length && d > 0) { if (src[i] === '{') d++; else if (src[i] === '}') d--; i++; }
      body = src.slice(start, i - 1).trim();
    }
    rules.push({ cond, body });
  }

  const output = [];
  const evalVal = (expr, fields, nr) => {
    const e = expr.trim();
    if (!e) return '';
    if ((e.startsWith('"') && e.endsWith('"')) || (e.startsWith("'") && e.endsWith("'"))) {
      return e.slice(1, -1).replace(/\\t/g, '\t').replace(/\\n/g, '\n');
    }
    if (e === '$0') return fields[0] ?? '';
    if (/^\$\d+$/.test(e)) return fields[Number(e.slice(1))] ?? '';
    if (e === 'NR') return String(nr);
    if (e === 'NF') return String(Math.max(0, fields.length - 1));
    if (e === 'FS') return String(fs);
    if (e === '$NF') return fields[fields.length - 1] ?? '';
    if (/^-?\d+(\.\d+)?$/.test(e)) return e;
    const math = e.match(/^(.+?)\s*([+\-*/])\s*(.+)$/);
    if (math) {
      const a = Number(evalVal(math[1], fields, nr)) || 0;
      const b = Number(evalVal(math[3], fields, nr)) || 0;
      if (math[2] === '+') return String(a + b);
      if (math[2] === '-') return String(a - b);
      if (math[2] === '*') return String(a * b);
      if (math[2] === '/') return String(b ? a / b : 0);
    }
    return vars[e] !== undefined ? String(vars[e]) : '';
  };

  const execBody = (body, fields, nr) => {
    const stmts = body.split(';').map((s) => s.trim()).filter(Boolean);
    for (const st of stmts) {
      const pe = st.match(/^([A-Za-z_]\w*)\s*\+=\s*(.+)$/);
      if (pe) {
        vars[pe[1]] = (Number(vars[pe[1]]) || 0) + (Number(evalVal(pe[2], fields, nr)) || 0);
        continue;
      }
      const inc = st.match(/^([A-Za-z_]\w*)\+\+$/);
      if (inc) { vars[inc[1]] = (Number(vars[inc[1]]) || 0) + 1; continue; }
      const asgn = st.match(/^([A-Za-z_]\w*)\s*=\s*(.+)$/);
      if (asgn) {
        const val = evalVal(asgn[2], fields, nr);
        if (asgn[1] === 'FS') fs = val;
        else vars[asgn[1]] = val;
        continue;
      }
      if (st === 'print') { output.push(fields[0] ?? ''); continue; }
      if (st.startsWith('print ')) {
        const argStr = st.slice(6).trim();
        const parts = argStr.split(',').map((p) => evalVal(p, fields, nr));
        output.push(parts.join(' '));
        continue;
      }
    }
  };

  // BEGIN
  for (const r of rules) if (r.cond?.type === 'BEGIN') execBody(r.body, [''], 0);
  // Lines
  const lines = inputText.replace(/\n$/, '').split('\n');
  lines.forEach((line, idx) => {
    const nr = idx + 1;
    const cols = typeof fs === 'string' ? line.split(fs) : line.trim().split(fs);
    const fields = [line, ...cols];
    for (const r of rules) {
      if (r.cond?.type === 'BEGIN' || r.cond?.type === 'END') continue;
      let match = true;
      if (r.cond?.type === 'RE') match = r.cond.re.test(line);
      else if (r.cond?.type === 'EXPR') {
        const m = r.cond.expr.match(/^(\S+)\s*(==|!=|>|<|>=|<=)\s*(\S+)$/);
        if (m) {
          const a = evalVal(m[1], fields, nr), b = evalVal(m[3], fields, nr);
          const na = Number(a), nb = Number(b);
          if (m[2] === '==') match = a === b;
          else if (m[2] === '!=') match = a !== b;
          else if (m[2] === '>') match = na > nb;
          else if (m[2] === '<') match = na < nb;
          else if (m[2] === '>=') match = na >= nb;
          else if (m[2] === '<=') match = na <= nb;
        }
      }
      if (match) execBody(r.body, fields, nr);
    }
  });
  // END
  for (const r of rules) if (r.cond?.type === 'END') execBody(r.body, [''], lines.length);
  return output.join('\n') + (output.length ? '\n' : '');
}

export function runSed(script, inputText) {
  const cmds = script.split(';').map((s) => s.trim()).filter(Boolean);
  let lines = inputText.replace(/\n$/, '').split('\n');
  const out = [];
  for (const line of lines) {
    let cur = line;
    let deleted = false;
    for (const cmd of cmds) {
      const sub = cmd.match(/^s(.)(.*?)\1(.*?)\1([gi]*)$/);
      if (sub) {
        const [, , pat, rep, flags] = sub;
        const re = new RegExp(pat, flags);
        cur = cur.replace(re, rep);
        continue;
      }
      const del = cmd.match(/^\/(.+)\/d$/);
      if (del && new RegExp(del[1]).test(cur)) { deleted = true; break; }
    }
    if (!deleted) out.push(cur);
  }
  return out.join('\n') + (out.length ? '\n' : '');
}

export function registerTextutils(map) {
  const grepFn = (args, ctx, extended = false) => {
    let ignoreCase = false, invert = false, lineNum = false, count = false, recursive = false, onlyMatching = false, filesOnly = false, color = false;
    let pattern = null;
    const files = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '--color=auto' || a === '--color=always') color = ctx.interactive;
      else if (a === '-e' && args[i + 1] !== undefined) pattern = args[++i];
      else if (a.startsWith('-') && a.length > 1) {
        for (const ch of a.slice(1)) {
          if (ch === 'i') ignoreCase = true;
          else if (ch === 'v') invert = true;
          else if (ch === 'n') lineNum = true;
          else if (ch === 'c') count = true;
          else if (ch === 'r' || ch === 'R') recursive = true;
          else if (ch === 'o') onlyMatching = true;
          else if (ch === 'l') filesOnly = true;
          else if (ch === 'E') extended = true;
        }
      } else if (pattern === null) pattern = a;
      else files.push(a);
    }
    if (pattern === null) { ctx.stderr('grep: missing pattern\n'); return 2; }
    let re;
    try { re = new RegExp(pattern, (ignoreCase ? 'i' : '') + (onlyMatching || color ? 'g' : '')); }
    catch (err) { ctx.stderr(`grep: invalid regex: ${err.message}\n`); return 2; }

    let targets = [];
    if (recursive) {
      const roots = files.length ? files : [ctx.cwd];
      for (const r of roots) {
        ctx.sys.vfs.walk(r, (p, n) => { if (n.type === 'file' && !n.dynamic) targets.push(p); });
      }
    } else if (files.length) {
      targets = files;
    }

    let matchedAny = false;
    const multi = targets.length > 1 || recursive;

    const searchOne = (name, text) => {
      const lines = text.split('\n');
      if (lines[lines.length - 1] === '') lines.pop();
      let hits = 0;
      for (let i = 0; i < lines.length; i++) {
        re.lastIndex = 0;
        const m = re.test(lines[i]);
        if (m !== invert) {
          hits++;
          matchedAny = true;
          if (filesOnly) { ctx.stdout(name + '\n'); return; }
          if (count) continue;
          let outLine = lines[i];
          if (onlyMatching) {
            re.lastIndex = 0;
            const ms = lines[i].match(re) || [];
            for (const mm of ms) ctx.stdout((multi ? `${name}:` : '') + (lineNum ? `${i + 1}:` : '') + mm + '\n');
            continue;
          }
          if (color && !invert) {
            re.lastIndex = 0;
            outLine = outLine.replace(re, (s) => red(s));
          }
          ctx.stdout((multi ? `${name}:` : '') + (lineNum ? `${i + 1}:` : '') + outLine + '\n');
        }
      }
      if (count) ctx.stdout((multi ? `${name}:` : '') + `${hits}\n`);
    };

    if (targets.length === 0) {
      searchOne('', ctx.stdin || '');
    } else {
      for (const t of targets) {
        try { searchOne(t, ctx.sys.vfs.readFile(t, ctx.user, ctx.cwd)); }
        catch (err) { ctx.stderr(`grep: ${t}: ${err.message}\n`); }
      }
    }
    return matchedAny ? 0 : 1;
  };
  map.set('grep', (a, c) => grepFn(a, c, false));
  map.set('egrep', (a, c) => grepFn(a, c, true));
  map.set('fgrep', (a, c) => grepFn(a, c, false));

  map.set('sed', (args, ctx) => {
    let inPlace = false, script = null;
    const files = [];
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '-i') inPlace = true;
      else if (args[i] === '-e' && args[i + 1]) script = args[++i];
      else if (args[i] === '-E' || args[i] === '-r' || args[i] === '-n') { /* accepted */ }
      else if (script === null) script = args[i];
      else files.push(args[i]);
    }
    if (!script) { ctx.stderr('sed: missing script\n'); return 1; }
    try {
      const inputs = getInputText(files, ctx);
      for (const inp of inputs) {
        const res = runSed(script, inp.text);
        if (inPlace && inp.name && inp.name !== '-') ctx.sys.vfs.writeFile(inp.name, res, ctx.user, ctx.cwd);
        else ctx.stdout(res);
      }
      return 0;
    } catch (err) { ctx.stderr(`sed: ${err.message}\n`); return 1; }
  });

  map.set('awk', (args, ctx) => {
    let fsOverride = null, prog = null;
    const files = [];
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '-F' && args[i + 1]) fsOverride = args[++i];
      else if (args[i].startsWith('-F')) fsOverride = args[i].slice(2);
      else if (prog === null) prog = args[i];
      else files.push(args[i]);
    }
    if (!prog) { ctx.stderr('awk: missing program\n'); return 1; }
    const fullProg = fsOverride ? `BEGIN { FS="${fsOverride}" } ${prog}` : prog;
    try {
      const text = getInputText(files, ctx).map((x) => x.text).join('');
      ctx.stdout(runAwk(fullProg, text));
      return 0;
    } catch (err) { ctx.stderr(`awk: ${err.message}\n`); return 1; }
  });

  map.set('sort', (args, ctx) => {
    let numeric = false, reverse = false, unique = false;
    const files = [];
    for (const a of args) {
      if (a.startsWith('-') && a.length > 1) {
        if (a.includes('n')) numeric = true;
        if (a.includes('r')) reverse = true;
        if (a.includes('u')) unique = true;
      } else files.push(a);
    }
    try {
      let lines = getInputText(files, ctx).map((x) => x.text).join('').replace(/\n$/, '').split('\n');
      lines.sort((a, b) => numeric ? (parseFloat(a) || 0) - (parseFloat(b) || 0) : a.localeCompare(b));
      if (reverse) lines.reverse();
      if (unique) lines = [...new Set(lines)];
      ctx.stdout(lines.join('\n') + '\n');
      return 0;
    } catch (err) { ctx.stderr(`sort: ${err.message}\n`); return 1; }
  });

  map.set('uniq', (args, ctx) => {
    let count = false, dupOnly = false;
    const files = [];
    for (const a of args) {
      if (a === '-c') count = true;
      else if (a === '-d') dupOnly = true;
      else files.push(a);
    }
    try {
      const lines = getInputText(files, ctx).map((x) => x.text).join('').replace(/\n$/, '').split('\n');
      const groups = [];
      for (const l of lines) {
        if (groups.length && groups[groups.length - 1].line === l) groups[groups.length - 1].n++;
        else groups.push({ line: l, n: 1 });
      }
      const out = groups
        .filter((g) => !dupOnly || g.n > 1)
        .map((g) => (count ? `${String(g.n).padStart(7)} ${g.line}` : g.line));
      ctx.stdout(out.join('\n') + '\n');
      return 0;
    } catch (err) { ctx.stderr(`uniq: ${err.message}\n`); return 1; }
  });

  map.set('cut', (args, ctx) => {
    let delim = '\t', fields = null, chars = null;
    const files = [];
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '-d' && args[i + 1] !== undefined) delim = args[++i];
      else if (args[i].startsWith('-d')) delim = args[i].slice(2);
      else if (args[i] === '-f' && args[i + 1] !== undefined) fields = args[++i];
      else if (args[i].startsWith('-f')) fields = args[i].slice(2);
      else if (args[i] === '-c' && args[i + 1] !== undefined) chars = args[++i];
      else files.push(args[i]);
    }
    const parseRange = (spec, len) => {
      const idxs = [];
      for (const part of spec.split(',')) {
        const m = part.match(/^(\d*)-(\d*)$/);
        if (m) {
          const s = m[1] ? Number(m[1]) : 1;
          const e = m[2] ? Number(m[2]) : len;
          for (let k = s; k <= e && k <= len; k++) idxs.push(k - 1);
        } else idxs.push(Number(part) - 1);
      }
      return idxs;
    };
    const lines = getInputText(files, ctx).map((x) => x.text).join('').replace(/\n$/, '').split('\n');
    const out = lines.map((l) => {
      if (chars) return parseRange(chars, l.length).map((i) => l[i] || '').join('');
      if (fields) {
        const parts = l.split(delim);
        return parseRange(fields, parts.length).map((i) => parts[i] ?? '').join(delim);
      }
      return l;
    });
    ctx.stdout(out.join('\n') + '\n');
    return 0;
  });

  map.set('tr', (args, ctx) => {
    let del = false;
    const sets = [];
    for (const a of args) {
      if (a === '-d') del = true;
      else if (a === '-s') { /* accepted */ }
      else sets.push(a);
    }
    const expand = (s) => s.replace(/(.)-(.)/g, (_, a, b) => {
      let r = '';
      for (let c = a.charCodeAt(0); c <= b.charCodeAt(0); c++) r += String.fromCharCode(c);
      return r;
    }).replace(/\\n/g, '\n').replace(/\\t/g, '\t');
    const s1 = expand(sets[0] || '');
    const s2 = expand(sets[1] || '');
    let out = '';
    for (const ch of (ctx.stdin || '')) {
      const idx = s1.indexOf(ch);
      if (del) { if (idx === -1) out += ch; }
      else if (idx >= 0) out += s2[Math.min(idx, s2.length - 1)] ?? '';
      else out += ch;
    }
    ctx.stdout(out);
    return 0;
  });

  map.set('wc', (args, ctx) => {
    let wantL = false, wantW = false, wantC = false;
    const files = [];
    for (const a of args) {
      if (a.startsWith('-') && a.length > 1) {
        if (a.includes('l')) wantL = true;
        if (a.includes('w')) wantW = true;
        if (a.includes('c') || a.includes('m')) wantC = true;
      } else files.push(a);
    }
    if (!wantL && !wantW && !wantC) wantL = wantW = wantC = true;
    const inputs = getInputText(files, ctx);
    for (const inp of inputs) {
      const l = (inp.text.match(/\n/g) || []).length;
      const w = inp.text.trim() ? inp.text.trim().split(/\s+/).length : 0;
      const c = inp.text.length;
      const parts = [];
      if (wantL) parts.push(String(l).padStart(7));
      if (wantW) parts.push(String(w).padStart(7));
      if (wantC) parts.push(String(c).padStart(7));
      if (inp.name) parts.push(' ' + inp.name);
      ctx.stdout(parts.join('') + '\n');
    }
    return 0;
  });

  map.set('rev', (args, ctx) => {
    const text = getInputText(args, ctx).map((x) => x.text).join('');
    ctx.stdout(text.split('\n').map((l) => [...l].reverse().join('')).join('\n'));
    return 0;
  });

  map.set('nl', (args, ctx) => {
    const text = getInputText(args, ctx).map((x) => x.text).join('');
    const lines = text.replace(/\n$/, '').split('\n');
    ctx.stdout(lines.map((l, i) => `${String(i + 1).padStart(6)}\t${l}`).join('\n') + '\n');
    return 0;
  });

  map.set('base64', (args, ctx) => {
    const decode = args.includes('-d');
    const files = args.filter((a) => !a.startsWith('-'));
    const text = getInputText(files, ctx).map((x) => x.text).join('').trim();
    try {
      ctx.stdout((decode ? atob(text) : btoa(text)) + '\n');
      return 0;
    } catch { ctx.stderr('base64: invalid input\n'); return 1; }
  });

  map.set('sha256sum', (args, ctx) => {
    const files = args.filter((a) => !a.startsWith('-'));
    const hashStr = (s) => {
      let h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
      for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        h[i % 8] = Math.imul(h[i % 8] ^ c, 2654435761) >>> 0;
        h[(i + 3) % 8] = (h[(i + 3) % 8] + h[i % 8]) >>> 0;
      }
      return h.map((x) => x.toString(16).padStart(8, '0')).join('');
    };
    for (const inp of getInputText(files, ctx)) {
      ctx.stdout(`${hashStr(inp.text)}  ${inp.name || '-'}\n`);
    }
    return 0;
  });

  map.set('xargs', async (args, ctx) => {
    const cmd = args.length ? args : ['echo'];
    const items = (ctx.stdin || '').trim().split(/\s+/).filter(Boolean);
    if (!items.length) return 0;
    const escaped = [...cmd, ...items].map((a) => (a.includes(' ') ? `"${a}"` : a)).join(' ');
    return await ctx.env.execute(escaped, { stdin: '', stdout: ctx.stdout, stderr: ctx.stderr, interactive: false });
  });
}
