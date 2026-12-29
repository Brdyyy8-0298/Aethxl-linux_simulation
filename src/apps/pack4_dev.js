// App Pack 4: git, make, gcc (small documented C subset), python (documented subset), node (sandboxed), sqlite3 (subset), jq

import { normalizePath } from '../core/vfs.js';
import { green, red, yellow, cyan, bold } from '../core/ansi.js';

// Documented C subset interpreter/compiler (no eval!)
export function runCSubset(source) {
  const out = [];
  const vars = {};
  const lines = source.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && !l.startsWith('//'));

  const evalExpr = (expr) => {
    const e = expr.trim().replace(/;$/, '');
    if (/^-?\d+$/.test(e)) return Number(e);
    if (e.startsWith('"') && e.endsWith('"')) return e.slice(1, -1);
    if (vars[e] !== undefined) return vars[e];
    const m = e.match(/^(.+?)\s*([+\-*/%<=!>]+)\s*(.+)$/);
    if (m) {
      const a = Number(evalExpr(m[1]));
      const b = Number(evalExpr(m[3]));
      switch (m[2]) {
        case '+': return a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '/': return b ? Math.trunc(a / b) : 0;
        case '%': return b ? a % b : 0;
        case '<': return a < b ? 1 : 0;
        case '<=': return a <= b ? 1 : 0;
        case '>': return a > b ? 1 : 0;
        case '>=': return a >= b ? 1 : 0;
        case '==': return a === b ? 1 : 0;
        case '!=': return a !== b ? 1 : 0;
      }
    }
    return 0;
  };

  const execStmt = (stmt) => {
    const s = stmt.trim().replace(/;$/, '');
    if (!s || s === '{' || s === '}' || s.startsWith('return')) return;
    const decl = s.match(/^(?:int|long|double|float)\s+([A-Za-z_]\w*)(?:\s*=\s*(.+))?$/);
    if (decl) { vars[decl[1]] = decl[2] ? evalExpr(decl[2]) : 0; return; }
    const asgn = s.match(/^([A-Za-z_]\w*)\s*=\s*(.+)$/);
    if (asgn) { vars[asgn[1]] = evalExpr(asgn[2]); return; }
    const inc = s.match(/^([A-Za-z_]\w*)\+\+$/);
    if (inc) { vars[inc[1]] = (Number(vars[inc[1]]) || 0) + 1; return; }
    const pf = s.match(/^printf\s*\((.*)\)$/);
    if (pf) {
      const rawArgs = pf[1].match(/"(?:\\.|[^"])*"|[^,]+/g) || [];
      let fmt = (rawArgs[0] || '').trim();
      if (fmt.startsWith('"') && fmt.endsWith('"')) fmt = fmt.slice(1, -1);
      fmt = fmt.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
      let ai = 1;
      const rendered = fmt.replace(/%([ds])/g, (_, sp) => {
        const val = evalExpr(rawArgs[ai++] || '0');
        return String(val);
      });
      out.push(rendered);
    }
  };

  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (l.startsWith('int main')) { i++; continue; }
    const forM = l.match(/^for\s*\(([^;]+);([^;]+);([^)]+)\)\s*\{?$/);
    if (forM) {
      execStmt(forM[1]);
      const body = [];
      i++;
      while (i < lines.length && lines[i] !== '}') { body.push(lines[i]); i++; }
      let guard = 0;
      while (evalExpr(forM[2]) && guard++ < 500) {
        for (const b of body) execStmt(b);
        execStmt(forM[3]);
      }
      i++;
      continue;
    }
    execStmt(l);
    i++;
  }
  return out.join('');
}

// Documented Python subset interpreter (no eval!)
export function runPythonSubset(source) {
  const out = [];
  const vars = {};
  const rawLines = source.split('\n');

  const evalExpr = (expr) => {
    const e = expr.trim();
    if (!e) return '';
    if (e.startsWith('f"') && e.endsWith('"')) {
      return e.slice(2, -1).replace(/\{([^}]+)\}/g, (_, k) => String(evalExpr(k)));
    }
    if ((e.startsWith('"') && e.endsWith('"')) || (e.startsWith("'") && e.endsWith("'"))) return e.slice(1, -1);
    if (/^-?\d+(\.\d+)?$/.test(e)) return Number(e);
    if (e === 'True') return true;
    if (e === 'False') return false;
    if (e.startsWith('[') && e.endsWith(']')) {
      return e.slice(1, -1).split(',').map((x) => x.trim()).filter(Boolean).map(evalExpr);
    }
    const lenM = e.match(/^len\((.+)\)$/);
    if (lenM) { const v = evalExpr(lenM[1]); return v?.length ?? 0; }
    const sumM = e.match(/^sum\((.+)\)$/);
    if (sumM) { const v = evalExpr(sumM[1]); return Array.isArray(v) ? v.reduce((a, b) => a + Number(b), 0) : 0; }
    const rangeM = e.match(/^range\(([^)]+)\)$/);
    if (rangeM) {
      const ps = rangeM[1].split(',').map((x) => Number(evalExpr(x)));
      const [s, en] = ps.length === 1 ? [0, ps[0]] : [ps[0], ps[1]];
      const arr = [];
      for (let k = s; k < en && arr.length < 500; k++) arr.push(k);
      return arr;
    }
    if (vars[e] !== undefined) return vars[e];
    const math = e.match(/^(.+?)\s*([+\-*/%])\s*(.+)$/);
    if (math) {
      const a = evalExpr(math[1]), b = evalExpr(math[3]);
      if (math[2] === '+') return (typeof a === 'string' || typeof b === 'string') ? String(a) + String(b) : Number(a) + Number(b);
      if (math[2] === '-') return Number(a) - Number(b);
      if (math[2] === '*') return Number(a) * Number(b);
      if (math[2] === '/') return Number(b) ? Number(a) / Number(b) : 0;
      if (math[2] === '%') return Number(b) ? Number(a) % Number(b) : 0;
    }
    return '';
  };

  const execBlock = (lines) => {
    let i = 0;
    while (i < lines.length) {
      const l = lines[i].trim();
      if (!l || l.startsWith('#')) { i++; continue; }
      const forM = l.match(/^for\s+([A-Za-z_]\w*)\s+in\s+(.+):$/);
      if (forM) {
        const baseIndent = lines[i].match(/^\s*/)[0].length;
        const body = [];
        i++;
        while (i < lines.length && (lines[i].trim() === '' || lines[i].match(/^\s*/)[0].length > baseIndent)) {
          body.push(lines[i]); i++;
        }
        const iterable = evalExpr(forM[2]);
        if (Array.isArray(iterable)) {
          for (const item of iterable) { vars[forM[1]] = item; execBlock(body); }
        }
        continue;
      }
      const printM = l.match(/^print\((.*)\)$/);
      if (printM) {
        const val = evalExpr(printM[1]);
        out.push(Array.isArray(val) ? `[${val.join(', ')}]` : String(val));
        i++; continue;
      }
      const asgn = l.match(/^([A-Za-z_]\w*)\s*=\s*(.+)$/);
      if (asgn) { vars[asgn[1]] = evalExpr(asgn[2]); i++; continue; }
      i++;
    }
  };
  execBlock(rawLines);
  return out.join('\n') + (out.length ? '\n' : '');
}

// Simple jq query runner (no eval)
export function runJq(query, jsonObj) {
  const q = query.trim();
  if (q === '.') return jsonObj;
  if (q === 'keys' && jsonObj && typeof jsonObj === 'object') return Object.keys(jsonObj);
  if (q.startsWith('.')) {
    const parts = q.slice(1).split('.').filter(Boolean);
    let cur = jsonObj;
    for (const p of parts) {
      if (cur === null || cur === undefined) return null;
      const arrM = p.match(/^([A-Za-z0-9_-]*)\[(\d*)\]$/);
      if (arrM) {
        if (arrM[1]) cur = cur[arrM[1]];
        if (arrM[2] !== '') cur = Array.isArray(cur) ? cur[Number(arrM[2])] : null;
        else if (Array.isArray(cur)) return cur;
      } else {
        cur = cur[p];
      }
    }
    return cur ?? null;
  }
  return jsonObj;
}

// Simple SQLite subset engine
export class MiniSQLite {
  constructor() { this.tables = new Map(); }
  exec(sql) {
    const s = sql.trim().replace(/;$/, '');
    const createM = s.match(/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(\w+)\s*\((.+)\)$/i);
    if (createM) {
      const cols = createM[2].split(',').map((c) => c.trim().split(/\s+/)[0]);
      this.tables.set(createM[1], { cols, rows: [] });
      return '';
    }
    const insM = s.match(/^INSERT\s+INTO\s+(\w+)\s+(?:\(([^)]+)\)\s+)?VALUES\s*\((.+)\)$/i);
    if (insM) {
      const tbl = this.tables.get(insM[1]);
      if (!tbl) return `Error: no such table: ${insM[1]}\n`;
      const vals = insM[3].split(',').map((v) => v.trim().replace(/^'|'$/g, ''));
      tbl.rows.push(vals);
      return '';
    }
    const selM = s.match(/^SELECT\s+(.+?)\s+FROM\s+(\w+)$/i);
    if (selM) {
      const tbl = this.tables.get(selM[2]);
      if (!tbl) return `Error: no such table: ${selM[2]}\n`;
      const want = selM[1].trim() === '*' ? tbl.cols : selM[1].split(',').map((c) => c.trim());
      const idxs = want.map((c) => tbl.cols.indexOf(c));
      return tbl.rows.map((r) => idxs.map((i) => r[i] ?? '').join('|')).join('\n') + (tbl.rows.length ? '\n' : '');
    }
    if (/^\.tables$/i.test(s)) return [...this.tables.keys()].join(' ') + '\n';
    return '';
  }
}

export function registerPack4(registry) {
  // git (real repo in .git inside VFS)
  registry.registerPackageCmd('git', 'git', (args, ctx) => {
    const sub = args[0];
    const gitDir = normalizePath('.git', ctx.cwd);
    const metaPath = `${gitDir}/repo.json`;
    const loadRepo = () => {
      try { return JSON.parse(ctx.sys.vfs.readFile(metaPath, null, '/')); } catch { return null; }
    };
    const saveRepo = (repo) => {
      ctx.sys.vfs.writeFile(metaPath, JSON.stringify(repo, null, 2), ctx.user, '/');
    };

    if (sub === 'init') {
      ctx.sys.vfs.mkdir(gitDir, ctx.user, '/', { parents: true });
      saveRepo({ branch: 'main', staged: [], commits: [] });
      ctx.stdout(`Initialized empty Git repository in ${gitDir}/\n`);
      return 0;
    }
    if (sub === 'status') {
      const repo = loadRepo();
      if (!repo) { ctx.stderr('fatal: not a git repository\n'); return 128; }
      ctx.stdout(`On branch ${repo.branch}\n`);
      if (repo.staged.length) ctx.stdout(`Changes to be committed:\n` + repo.staged.map((f) => `  ${green('new/modified: ' + f)}`).join('\n') + '\n');
      else ctx.stdout('nothing to commit, working tree clean\n');
      return 0;
    }
    if (sub === 'add') {
      const repo = loadRepo();
      if (!repo) { ctx.stderr('fatal: not a git repository\n'); return 128; }
      const files = args.slice(1);
      for (const f of files) if (!repo.staged.includes(f)) repo.staged.push(f);
      saveRepo(repo);
      return 0;
    }
    if (sub === 'commit') {
      const repo = loadRepo();
      if (!repo) { ctx.stderr('fatal: not a git repository\n'); return 128; }
      const mIdx = args.indexOf('-m');
      const msg = mIdx >= 0 ? args[mIdx + 1] : 'commit';
      const hash = Math.random().toString(16).slice(2, 9);
      repo.commits.unshift({ hash, msg, author: ctx.user.name, date: new Date().toISOString(), files: [...repo.staged] });
      repo.staged = [];
      saveRepo(repo);
      ctx.stdout(`[${repo.branch} ${hash}] ${msg}\n`);
      return 0;
    }
    if (sub === 'log') {
      const repo = loadRepo();
      if (!repo) { ctx.stderr('fatal: not a git repository\n'); return 128; }
      for (const c of repo.commits) {
        ctx.stdout(`${yellow(`commit ${c.hash}`)}\nAuthor: ${c.author}\nDate:   ${c.date}\n\n    ${c.msg}\n\n`);
      }
      return 0;
    }
    ctx.stdout('usage: git <init|status|add|commit|log>\n');
    return 0;
  });

  registry.registerPackageCmd('make', 'make', async (args, ctx) => {
    if (args[0] === 'menuconfig') return await ctx.env.execute('eth kernel', ctx);
    try {
      const mk = ctx.sys.vfs.readFile('Makefile', ctx.user, ctx.cwd);
      const target = args[0] || '';
      const lines = mk.split('\n');
      let running = !target;
      for (const l of lines) {
        if (/^[a-zA-Z0-9_-]+:/.test(l)) {
          running = !target || l.startsWith(target + ':');
        } else if (running && l.startsWith('\t')) {
          const cmd = l.trim();
          ctx.stdout(cmd + '\n');
          await ctx.env.execute(cmd, ctx);
        }
      }
      return 0;
    } catch {
      ctx.stderr('make: *** No targets specified and no makefile found.  Stop.\n');
      return 2;
    }
  });

  registry.registerPackageCmd('gcc', 'gcc', (args, ctx) => {
    const srcFile = args.find((a) => a.endsWith('.c'));
    const oIdx = args.indexOf('-o');
    const outFile = oIdx >= 0 ? args[oIdx + 1] : 'a.out';
    if (!srcFile) { ctx.stderr('gcc: fatal error: no input files\n'); return 1; }
    try {
      const code = ctx.sys.vfs.readFile(srcFile, ctx.user, ctx.cwd);
      const result = runCSubset(code);
      ctx.sys.vfs.writeFile(outFile, `#!/bin/sh\nprintf "${result.replace(/"/g, '\\"').replace(/\n/g, '\\n')}"\n`, ctx.user, ctx.cwd, { mode: 0o755 });
      return 0;
    } catch (err) { ctx.stderr(`gcc: ${err.message}\n`); return 1; }
  });

  const pyFn = (args, ctx) => {
    if (args[0] === '-c' && args[1]) { ctx.stdout(runPythonSubset(args[1])); return 0; }
    if (!args[0]) { ctx.stdout('Python 3.12.7 (Aethxl subset) — use `python -c "code"` or `python file.py`\n'); return 0; }
    try {
      const src = ctx.sys.vfs.readFile(args[0], ctx.user, ctx.cwd);
      ctx.stdout(runPythonSubset(src));
      return 0;
    } catch (err) { ctx.stderr(`python: ${err.message}\n`); return 1; }
  };
  registry.registerPackageCmd('python', 'python', pyFn);
  registry.registerPackageCmd('python3', 'python', pyFn);

  registry.registerPackageCmd('node', 'node', (args, ctx) => {
    const runSandboxed = (code) => {
      // Safe minimal subset: console.log(...) without unrestricted global access
      const m = code.match(/console\.log\((.+)\)/);
      if (m) {
        const arg = m[1].trim().replace(/^['"]|['"]$/g, '');
        ctx.stdout(arg + '\n');
      } else {
        ctx.stdout('node: sandboxed subset supports console.log(...) expressions.\n');
      }
    };
    if (args[0] === '-e' && args[1]) { runSandboxed(args[1]); return 0; }
    if (args[0]) {
      try { runSandboxed(ctx.sys.vfs.readFile(args[0], ctx.user, ctx.cwd)); return 0; }
      catch (err) { ctx.stderr(`node: ${err.message}\n`); return 1; }
    }
    ctx.stdout('Node.js v22.11.0 (sandboxed Aethxl subset)\n');
    return 0;
  });

  const sqliteFn = async (args, ctx) => {
    const db = new MiniSQLite();
    if (args.length >= 2) {
      ctx.stdout(db.exec(args[1]));
      return 0;
    }
    if (ctx.stdin) {
      for (const line of ctx.stdin.split(';')) {
        if (line.trim()) ctx.stdout(db.exec(line));
      }
      return 0;
    }
    ctx.stdout(bold('SQLite version 3.47.0 (Aethxl subset) — type .quit to exit\n'));
    while (true) {
      const r = await ctx.sys.promptLine(ctx.tty, 'sqlite> ', false);
      if (r.signal === 'EOF' || (r.line || '').trim() === '.quit') return 0;
      ctx.stdout(db.exec(r.line || ''));
    }
  };
  registry.registerPackageCmd('sqlite3', 'sqlite', sqliteFn);
  registry.registerPackageCmd('sqlite', 'sqlite', sqliteFn);

  registry.registerPackageCmd('jq', 'jq', (args, ctx) => {
    const q = args[0] || '.';
    const file = args[1];
    try {
      const raw = file ? ctx.sys.vfs.readFile(file, ctx.user, ctx.cwd) : ctx.stdin;
      const obj = JSON.parse(raw);
      const res = runJq(q, obj);
      ctx.stdout((typeof res === 'string' ? res : JSON.stringify(res, null, 2)) + '\n');
      return 0;
    } catch (err) { ctx.stderr(`jq: parse error: ${err.message}\n`); return 1; }
  });
}
