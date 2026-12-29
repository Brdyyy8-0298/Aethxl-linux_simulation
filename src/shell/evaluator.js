// Shell AST evaluator: variables, arrays, arithmetic, globs, redirects, pipes, control flow, functions, scripts, jobs

import { parse } from './parser.js';
import { wordLiteral } from './tokenizer.js';
import { normalizePath } from '../core/vfs.js';

// Safe recursive-descent arithmetic evaluator for $(( ... )) (no eval!)
export function evalArithmetic(expr, getVar) {
  const s = String(expr).trim();
  if (!s) return 0;
  let pos = 0;

  const skip = () => { while (pos < s.length && /\s/.test(s[pos])) pos++; };

  function parseOr() {
    let v = parseAnd();
    skip();
    while (s.slice(pos, pos + 2) === '||') { pos += 2; const r = parseAnd(); v = (v || r) ? 1 : 0; skip(); }
    return v;
  }
  function parseAnd() {
    let v = parseEq();
    skip();
    while (s.slice(pos, pos + 2) === '&&') { pos += 2; const r = parseEq(); v = (v && r) ? 1 : 0; skip(); }
    return v;
  }
  function parseEq() {
    let v = parseCmp();
    skip();
    while (s.slice(pos, pos + 2) === '==' || s.slice(pos, pos + 2) === '!=') {
      const op = s.slice(pos, pos + 2); pos += 2;
      const r = parseCmp();
      v = op === '==' ? (v === r ? 1 : 0) : (v !== r ? 1 : 0);
      skip();
    }
    return v;
  }
  function parseCmp() {
    let v = parseAdd();
    skip();
    while (true) {
      if (s.slice(pos, pos + 2) === '<=') { pos += 2; v = v <= parseAdd() ? 1 : 0; }
      else if (s.slice(pos, pos + 2) === '>=') { pos += 2; v = v >= parseAdd() ? 1 : 0; }
      else if (s[pos] === '<') { pos++; v = v < parseAdd() ? 1 : 0; }
      else if (s[pos] === '>') { pos++; v = v > parseAdd() ? 1 : 0; }
      else break;
      skip();
    }
    return v;
  }
  function parseAdd() {
    let v = parseMul();
    skip();
    while (s[pos] === '+' || s[pos] === '-') {
      const op = s[pos++];
      const r = parseMul();
      v = op === '+' ? v + r : v - r;
      skip();
    }
    return v;
  }
  function parseMul() {
    let v = parsePow();
    skip();
    while (s[pos] === '*' || s[pos] === '/' || s[pos] === '%') {
      if (s.slice(pos, pos + 2) === '**') break;
      const op = s[pos++];
      const r = parsePow();
      if (op === '*') v *= r;
      else if (op === '/') v = r === 0 ? 0 : Math.trunc(v / r);
      else v = r === 0 ? 0 : v % r;
      skip();
    }
    return v;
  }
  function parsePow() {
    let v = parseUnary();
    skip();
    if (s.slice(pos, pos + 2) === '**') {
      pos += 2;
      v = Math.trunc(Math.pow(v, parsePow()));
    }
    return v;
  }
  function parseUnary() {
    skip();
    if (s[pos] === '+') { pos++; return parseUnary(); }
    if (s[pos] === '-') { pos++; return -parseUnary(); }
    if (s[pos] === '!') { pos++; return parseUnary() ? 0 : 1; }
    if (s[pos] === '~') { pos++; return ~parseUnary(); }
    return parsePrimary();
  }
  function parsePrimary() {
    skip();
    if (s[pos] === '(') {
      pos++;
      const v = parseOr();
      skip();
      if (s[pos] === ')') pos++;
      return v;
    }
    if (s[pos] === '$') pos++;
    const numMatch = s.slice(pos).match(/^(0x[0-9a-fA-F]+|\d+)/);
    if (numMatch) {
      pos += numMatch[0].length;
      return numMatch[0].startsWith('0x') ? parseInt(numMatch[0], 16) : parseInt(numMatch[0], 10);
    }
    const idMatch = s.slice(pos).match(/^[A-Za-z_][A-Za-z0-9_]*/);
    if (idMatch) {
      pos += idMatch[0].length;
      const val = getVar(idMatch[0]);
      const n = parseInt(String(val || '0'), 10);
      return Number.isNaN(n) ? 0 : n;
    }
    return 0;
  }

  return parseOr();
}

export function globToRegex(pattern) {
  let re = '^';
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i++];
    if (ch === '*') re += '[^/]*';
    else if (ch === '?') re += '[^/]';
    else if (ch === '[') {
      let cls = '';
      if (pattern[i] === '!' || pattern[i] === '^') { cls += '^'; i++; }
      while (i < pattern.length && pattern[i] !== ']') cls += pattern[i++];
      if (pattern[i] === ']') i++;
      re += `[${cls}]`;
    } else {
      re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
  }
  re += '$';
  return new RegExp(re);
}

export class ShellEnv {
  constructor({ sys, tty, user, cwd, commands, history = [] }) {
    this.sys = sys;
    this.tty = tty;
    this.user = user;
    this.cwd = cwd || user?.home || '/root';
    this.commands = commands;
    this.history = history;
    this.vars = {
      USER: user?.name || 'root',
      LOGNAME: user?.name || 'root',
      HOME: user?.home || '/root',
      SHELL: user?.shell || '/bin/sh',
      PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
      TERM: 'xterm-256color',
      LANG: 'en_US.UTF-8',
      EDITOR: 'vim',
      PAGER: 'less',
      HOSTNAME: sys?.hostname || 'aethxl',
      PWD: this.cwd,
      OLDPWD: this.cwd,
      UID: String(user?.uid ?? 0),
    };
    this.exported = new Set(Object.keys(this.vars));
    this.arrays = {};
    this.aliases = {
      ll: 'ls -la',
      la: 'ls -A',
      l: 'ls -CF',
    };
    this.functions = {};
    this.positional = [];
    this.lastStatus = 0;
    this.traps = {};
    this.jobs = [];
    this.nextJobId = 1;
    this.options = { errexit: false, xtrace: false, nounset: false };
    this._loopBreak = 0;
    this._loopContinue = 0;
    this._returnFlag = false;
    this._returnCode = 0;
    this.aborted = false;
  }

  getVar(name) {
    if (name === '?') return String(this.lastStatus);
    if (name === '$') return '410';
    if (name === '#') return String(this.positional.length);
    if (name === '0') return this.scriptName || 'aethsh';
    if (name === '@' || name === '*') return this.positional.join(' ');
    if (/^\d+$/.test(name)) {
      const idx = Number(name) - 1;
      return idx >= 0 && idx < this.positional.length ? this.positional[idx] : '';
    }
    if (name === 'PWD') return this.cwd;
    if (name === 'RANDOM') return String(Math.floor(Math.random() * 32768));
    if (this.arrays[name]) return this.arrays[name][0] ?? '';
    return this.vars[name] ?? '';
  }

  setVar(name, val, exp = false) {
    if (name === 'PWD') this.cwd = val;
    this.vars[name] = String(val);
    if (exp) this.exported.add(name);
  }

  cloneForSubshell() {
    const sub = new ShellEnv({
      sys: this.sys,
      tty: this.tty,
      user: this.user,
      cwd: this.cwd,
      commands: this.commands,
      history: this.history,
    });
    sub.vars = { ...this.vars };
    sub.exported = new Set(this.exported);
    sub.arrays = Object.fromEntries(Object.entries(this.arrays).map(([k, v]) => [k, [...v]]));
    sub.aliases = { ...this.aliases };
    sub.functions = { ...this.functions };
    sub.positional = [...this.positional];
    sub.lastStatus = this.lastStatus;
    return sub;
  }

  expandGlob(raw) {
    if (!/[*?]/.test(raw) && !/\[[^\]]+\]/.test(raw)) return [raw];
    const hasSlash = raw.includes('/');
    let dir = this.cwd;
    let pat = raw;
    if (hasSlash) {
      const idx = raw.lastIndexOf('/');
      dir = raw.slice(0, idx) || '/';
      pat = raw.slice(idx + 1);
    }
    try {
      const entries = this.sys.vfs.readdir(dir, this.user, this.cwd);
      const re = globToRegex(pat);
      const showHidden = pat.startsWith('.');
      const matched = entries.filter((e) => {
        if (!showHidden && e.startsWith('.')) return false;
        return re.test(e);
      });
      if (matched.length === 0) return [raw];
      return matched.map((m) => (hasSlash ? (dir === '/' ? `/${m}` : `${dir}/${m}`) : m));
    } catch {
      return [raw];
    }
  }

  async expandParam(expr) {
    // ${#var}, ${#arr[@]}, ${arr[i]}, ${arr[@]}, ${var:-def}, ${var:+alt}, ${var#pat}, ${var%pat}, ${var/a/b}
    if (expr.startsWith('#')) {
      const rest = expr.slice(1);
      const am = rest.match(/^([A-Za-z_][A-Za-z0-9_]*)\[([@*])\]$/);
      if (am) return String((this.arrays[am[1]] || []).length);
      return String(this.getVar(rest).length);
    }
    const arrMatch = expr.match(/^([A-Za-z_][A-Za-z0-9_]*)\[([^\]]+)\]$/);
    if (arrMatch) {
      const arr = this.arrays[arrMatch[1]] || [];
      if (arrMatch[2] === '@' || arrMatch[2] === '*') return arr.join(' ');
      const idx = evalArithmetic(arrMatch[2], (k) => this.getVar(k));
      return arr[idx] ?? '';
    }
    const defMatch = expr.match(/^([A-Za-z_][A-Za-z0-9_]*)(:-|:=|:\+|-|\+)(.*)$/);
    if (defMatch) {
      const [, name, op, rhs] = defMatch;
      const cur = this.getVar(name);
      if (op === ':-' || op === '-') return cur ? cur : rhs;
      if (op === ':+' || op === '+') return cur ? rhs : '';
      if (op === ':=') {
        if (!cur) this.setVar(name, rhs);
        return this.getVar(name);
      }
    }
    const repMatch = expr.match(/^([A-Za-z_][A-Za-z0-9_]*)(\/\/|\/)([^/]*)(?:\/(.*))?$/);
    if (repMatch) {
      const [, name, op, find, rep = ''] = repMatch;
      const cur = this.getVar(name);
      return op === '//' ? cur.split(find).join(rep) : cur.replace(find, rep);
    }
    const trimMatch = expr.match(/^([A-Za-z_][A-Za-z0-9_]*)(##|#|%%|%)(.*)$/);
    if (trimMatch) {
      const [, name, op, pat] = trimMatch;
      const cur = this.getVar(name);
      if (op === '#' || op === '##') {
        const re = new RegExp('^' + pat.replace(/\*/g, op === '##' ? '.*' : '.*?'));
        return cur.replace(re, '');
      }
      const re = new RegExp(pat.replace(/\*/g, op === '%%' ? '.*' : '.*?') + '$');
      return cur.replace(re, '');
    }
    return this.getVar(expr);
  }

  async expandPart(part, ctx) {
    if (part.type === 'lit' || part.type === 'sq') return part.value;
    if (part.type === 'var') return this.getVar(part.value);
    if (part.type === 'param') return await this.expandParam(part.value);
    if (part.type === 'arith') return String(evalArithmetic(part.value, (k) => this.getVar(k)));
    if (part.type === 'cmd') {
      const sub = this.cloneForSubshell();
      const out = [];
      await sub.execute(part.value, {
        stdin: '',
        stdout: (s) => out.push(s),
        stderr: ctx?.stderr || (() => {}),
        interactive: false,
      });
      this.lastStatus = sub.lastStatus;
      return out.join('').replace(/\n+$/, '');
    }
    if (part.type === 'dq') {
      let s = '';
      for (const p of part.value) s += await this.expandPart(p, ctx);
      return s;
    }
    return '';
  }

  async expandWordToString(tok, ctx) {
    let out = '';
    for (const p of tok.parts) out += await this.expandPart(p, ctx);
    // Tilde expansion for unquoted leading ~
    if (!tok.quoted && (out === '~' || out.startsWith('~/'))) {
      out = (this.vars.HOME || '/root') + out.slice(1);
    }
    return out;
  }

  async expandWord(tok, ctx, allowGlob = true) {
    const val = await this.expandWordToString(tok, ctx);
    if (allowGlob && !tok.quoted) {
      return this.expandGlob(val);
    }
    return [val];
  }

  async execute(input, io = null) {
    if (!input || !input.trim()) return 0;
    const ctx = io || {
      stdin: '',
      stdout: (s) => this.tty?.write(String(s).replace(/\r?\n/g, '\r\n')),
      stderr: (s) => this.tty?.write(String(s).replace(/\r?\n/g, '\r\n')),
      interactive: true,
    };
    const ast = parse(input);
    return await this.evalList(ast, ctx);
  }

  async evalList(node, ctx) {
    if (!node || !node.items) return this.lastStatus;
    for (const item of node.items) {
      if (this.aborted || this._loopBreak > 0 || this._loopContinue > 0 || this._returnFlag) break;
      if (item.background) {
        const jobId = this.nextJobId++;
        const proc = this.sys.procs.spawn({
          ppid: 410,
          user: this.user?.name || 'root',
          cmd: '(background job)',
          state: 'R',
          cpu: 0.5,
          memKB: 4200,
          tty: this.tty?.name || 'tty1',
        });
        const job = { id: jobId, pid: proc.pid, status: 'Running', cmd: 'bg-job' };
        this.jobs.push(job);
        ctx.stdout(`[${jobId}] ${proc.pid}\n`);
        const sub = this.cloneForSubshell();
        Promise.resolve().then(async () => {
          await sub.evalNode(item.node, { stdin: '', stdout: () => {}, stderr: () => {}, interactive: false });
          job.status = 'Done';
          this.sys.procs.remove(proc.pid);
        });
        this.lastStatus = 0;
      } else {
        this.lastStatus = await this.evalNode(item.node, ctx);
      }
      if (this.options.errexit && this.lastStatus !== 0) break;
    }
    return this.lastStatus;
  }

  async evalNode(node, ctx) {
    if (!node) return 0;
    switch (node.type) {
      case 'List': return await this.evalList(node, ctx);
      case 'AndOr': {
        const left = await this.evalNode(node.left, ctx);
        if (node.op === '&&') return left === 0 ? await this.evalNode(node.right, ctx) : left;
        return left !== 0 ? await this.evalNode(node.right, ctx) : left;
      }
      case 'Pipeline': return await this.evalPipeline(node, ctx);
      case 'Simple': return await this.evalSimple(node, ctx);
      case 'Subshell': {
        const sub = this.cloneForSubshell();
        const rctx = await this.applyRedirs(node.redirs, ctx);
        const code = await sub.evalList(node.body, rctx.ctx);
        rctx.flush();
        return code;
      }
      case 'Group': {
        const rctx = await this.applyRedirs(node.redirs, ctx);
        const code = await this.evalList(node.body, rctx.ctx);
        rctx.flush();
        return code;
      }
      case 'If': {
        const rctx = await this.applyRedirs(node.redirs, ctx);
        let code = 0;
        let matched = false;
        for (const br of node.branches) {
          const c = await this.evalList(br.cond, rctx.ctx);
          if (c === 0) {
            code = await this.evalList(br.body, rctx.ctx);
            matched = true;
            break;
          }
        }
        if (!matched && node.elseBody) code = await this.evalList(node.elseBody, rctx.ctx);
        rctx.flush();
        return code;
      }
      case 'For': {
        const rctx = await this.applyRedirs(node.redirs, ctx);
        const values = [];
        if (node.words === null) values.push(...this.positional);
        else {
          for (const w of node.words) values.push(...(await this.expandWord(w, rctx.ctx)));
        }
        let code = 0;
        for (const val of values) {
          this.setVar(node.varName, val);
          code = await this.evalList(node.body, rctx.ctx);
          if (this._loopBreak > 0) { this._loopBreak--; break; }
          if (this._loopContinue > 0) { this._loopContinue--; continue; }
          if (this._returnFlag || this.aborted) break;
        }
        rctx.flush();
        return code;
      }
      case 'While':
      case 'Until': {
        const rctx = await this.applyRedirs(node.redirs, ctx);
        let code = 0;
        let guard = 0;
        while (guard++ < 10000) {
          const c = await this.evalList(node.cond, rctx.ctx);
          const ok = node.type === 'While' ? c === 0 : c !== 0;
          if (!ok) break;
          code = await this.evalList(node.body, rctx.ctx);
          if (this._loopBreak > 0) { this._loopBreak--; break; }
          if (this._loopContinue > 0) { this._loopContinue--; continue; }
          if (this._returnFlag || this.aborted) break;
        }
        rctx.flush();
        return code;
      }
      case 'Case': {
        const rctx = await this.applyRedirs(node.redirs, ctx);
        const val = await this.expandWordToString(node.expr, rctx.ctx);
        let code = 0;
        for (const c of node.cases) {
          let hit = false;
          for (const p of c.patterns) {
            const pat = await this.expandWordToString(p, rctx.ctx);
            if (globToRegex(pat).test(val)) { hit = true; break; }
          }
          if (hit) {
            code = await this.evalList(c.body, rctx.ctx);
            break;
          }
        }
        rctx.flush();
        return code;
      }
      case 'Function': {
        this.functions[node.name] = node.body;
        return 0;
      }
      default:
        return 0;
    }
  }

  async evalPipeline(node, ctx) {
    let stdin = ctx.stdin;
    let code = 0;
    for (let i = 0; i < node.commands.length; i++) {
      const isLast = i === node.commands.length - 1;
      let buf = '';
      const stageCtx = {
        stdin,
        stdout: isLast ? ctx.stdout : (s) => { buf += s; },
        stderr: ctx.stderr,
        interactive: isLast && ctx.interactive,
      };
      code = await this.evalNode(node.commands[i], stageCtx);
      stdin = buf;
    }
    return node.negated ? (code === 0 ? 1 : 0) : code;
  }

  async applyRedirs(redirs, ctx) {
    if (!redirs || redirs.length === 0) return { ctx, flush: () => {} };
    let stdin = ctx.stdin;
    let stdout = ctx.stdout;
    let stderr = ctx.stderr;
    const pendingWrites = [];

    for (const r of redirs) {
      if (r.op === '<<' || r.op === '<<-') {
        stdin = r.heredoc;
        continue;
      }
      const target = r.target ? await this.expandWordToString(r.target, ctx) : '';
      if (r.op === '<') {
        try {
          stdin = this.sys.vfs.readFile(target, this.user, this.cwd);
        } catch (err) {
          ctx.stderr(`aethsh: ${target}: ${err.message}\n`);
          return { ctx: { ...ctx, abortedRedir: true }, flush: () => {} };
        }
      } else if (r.op === '>&') {
        if (target === '1' && r.fd === 2) stderr = stdout;
        else if (target === '2' && r.fd === 1) stdout = stderr;
      } else if (r.op === '>' || r.op === '>>' || r.op === '&>' || r.op === '&>>') {
        const append = r.op === '>>' || r.op === '&>>';
        const buf = { data: '' };
        pendingWrites.push({ path: target, append, buf });
        const writer = (s) => { buf.data += s; };
        if (r.op === '&>' || r.op === '&>>') {
          stdout = writer;
          stderr = writer;
        } else if (r.fd === 2) {
          stderr = writer;
        } else {
          stdout = writer;
        }
      }
    }

    const flush = () => {
      for (const w of pendingWrites) {
        try {
          this.sys.vfs.writeFile(w.path, w.buf.data, this.user, this.cwd, { append: w.append });
        } catch (err) {
          ctx.stderr(`aethsh: ${w.path}: ${err.message}\n`);
          this.lastStatus = 1;
        }
      }
    };

    return { ctx: { ...ctx, stdin, stdout, stderr }, flush };
  }

  async evalSimple(node, ctx) {
    const rctx = await this.applyRedirs(node.redirs, ctx);
    if (rctx.ctx.abortedRedir) return 1;

    // Assignment only
    if (node.args.length === 0) {
      for (const a of node.assigns) {
        if (a.isArray) {
          const vals = [];
          for (const el of a.elements) vals.push(...(await this.expandWord(el, rctx.ctx)));
          if (a.append && this.arrays[a.name]) this.arrays[a.name].push(...vals);
          else this.arrays[a.name] = vals;
        } else {
          const raw = await this.expandWordToString(a.word, rctx.ctx);
          const eq = raw.indexOf('=');
          const val = eq >= 0 ? raw.slice(eq + 1) : '';
          if (a.append) this.setVar(a.name, this.getVar(a.name) + val);
          else this.setVar(a.name, val);
        }
      }
      rctx.flush();
      return 0;
    }

    // Expand args
    const args = [];
    for (const w of node.args) {
      const expanded = await this.expandWord(w, rctx.ctx);
      args.push(...expanded);
    }
    if (args.length === 0) { rctx.flush(); return 0; }

    // Alias expansion (interactive or standard)
    const first = args[0];
    if (this.aliases[first] && !node.args[0].quoted) {
      const aliasTokens = this.aliases[first].split(/\s+/);
      if (aliasTokens[0] !== first) {
        const rest = args.slice(1).map((a) => (a.includes(' ') ? `"${a}"` : a)).join(' ');
        const code = await this.execute(`${this.aliases[first]} ${rest}`, rctx.ctx);
        rctx.flush();
        return code;
      }
    }

    // Temporary env overrides for command
    const savedVars = {};
    for (const a of node.assigns) {
      savedVars[a.name] = this.vars[a.name];
      const raw = await this.expandWordToString(a.word, rctx.ctx);
      const eq = raw.indexOf('=');
      this.vars[a.name] = eq >= 0 ? raw.slice(eq + 1) : '';
    }

    const restore = () => {
      for (const [k, v] of Object.entries(savedVars)) {
        if (v === undefined) delete this.vars[k];
        else this.vars[k] = v;
      }
    };

    try {
      const cmdName = args[0];
      const cmdArgs = args.slice(1);

      // Shell function?
      if (this.functions[cmdName]) {
        const prevPos = this.positional;
        this.positional = cmdArgs;
        const code = await this.evalNode(this.functions[cmdName], rctx.ctx);
        this.positional = prevPos;
        if (this._returnFlag) {
          this._returnFlag = false;
          return this._returnCode;
        }
        return code;
      }

      // Direct script execution (./script.sh or /path/to/script)
      if (cmdName.includes('/')) {
        const path = normalizePath(cmdName, this.cwd);
        try {
          const st = this.sys.vfs.stat(path, '/', true);
          if (st.type === 'dir') {
            rctx.ctx.stderr(`aethsh: ${cmdName}: Is a directory\n`);
            return 126;
          }
          if (!this.sys.vfs.checkPerm(st, this.user, 1)) {
            rctx.ctx.stderr(`aethsh: ${cmdName}: Permission denied\n`);
            return 126;
          }
          const content = this.sys.vfs.readFile(path, this.user, '/');
          const sub = this.cloneForSubshell();
          sub.scriptName = cmdName;
          sub.positional = cmdArgs;
          const body = content.startsWith('#!') ? content.slice(content.indexOf('\n') + 1) : content;
          return await sub.execute(body, rctx.ctx);
        } catch (err) {
          if (err.code === 'ENOENT') {
            rctx.ctx.stderr(`aethsh: ${cmdName}: No such file or directory\n`);
            return 127;
          }
          rctx.ctx.stderr(`aethsh: ${cmdName}: ${err.message}\n`);
          return 126;
        }
      }

      // Registered command / builtin / app
      const handler = this.commands.resolve(cmdName);
      if (!handler) {
        rctx.ctx.stderr(`aethsh: ${cmdName}: command not found\n`);
        return 127;
      }

      const code = await handler(cmdArgs, {
        env: this,
        sys: this.sys,
        tty: this.tty,
        user: this.user,
        cwd: this.cwd,
        stdin: rctx.ctx.stdin,
        stdout: rctx.ctx.stdout,
        stderr: rctx.ctx.stderr,
        interactive: rctx.ctx.interactive,
      });
      return Number.isFinite(code) ? code : 0;
    } finally {
      restore();
      rctx.flush();
    }
  }
}
