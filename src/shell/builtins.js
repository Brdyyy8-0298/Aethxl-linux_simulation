// Shell builtins: cd, export, alias, set, unset, source, read, test/[, jobs, fg, bg, bind, type, trap, shift, break, continue, return, exit, sh

import { normalizePath } from '../core/vfs.js';
import { recordZoxideVisit } from '../apps/pack8_batch4.js';

export function registerBuiltins(map) {
  map.set('cd', (args, ctx) => {
    let target = args[0];
    if (!target || target === '~') target = ctx.env.vars.HOME || '/root';
    else if (target === '-') {
      target = ctx.env.vars.OLDPWD || ctx.cwd;
      ctx.stdout(target + '\n');
    }
    const resolved = normalizePath(target, ctx.cwd);
    try {
      const st = ctx.sys.vfs.stat(resolved, '/', true);
      if (st.type !== 'dir') {
        ctx.stderr(`cd: ${target}: Not a directory\n`);
        return 1;
      }
      if (!ctx.sys.vfs.checkPerm(st, ctx.user, 1)) {
        ctx.stderr(`cd: ${target}: Permission denied\n`);
        return 1;
      }
      ctx.env.vars.OLDPWD = ctx.cwd;
      ctx.env.cwd = resolved;
      ctx.env.vars.PWD = resolved;
      if (ctx.tty) ctx.tty.cwd = resolved;
      recordZoxideVisit(ctx.sys, ctx.user, ctx.env.vars.HOME || '/root', resolved);
      return 0;
    } catch {
      ctx.stderr(`cd: ${target}: No such file or directory\n`);
      return 1;
    }
  });

  map.set('pwd', (args, ctx) => {
    ctx.stdout(ctx.cwd + '\n');
    return 0;
  });

  map.set('export', (args, ctx) => {
    if (args.length === 0 || (args.length === 1 && args[0] === '-p')) {
      for (const k of [...ctx.env.exported].sort()) {
        ctx.stdout(`export ${k}="${ctx.env.vars[k] ?? ''}"\n`);
      }
      return 0;
    }
    for (const a of args) {
      const eq = a.indexOf('=');
      if (eq >= 0) {
        ctx.env.setVar(a.slice(0, eq), a.slice(eq + 1), true);
      } else {
        ctx.env.exported.add(a);
      }
    }
    return 0;
  });

  map.set('unset', (args, ctx) => {
    for (const a of args) {
      if (a === '-f') continue;
      delete ctx.env.vars[a];
      delete ctx.env.arrays[a];
      delete ctx.env.functions[a];
      ctx.env.exported.delete(a);
    }
    return 0;
  });

  map.set('local', (args, ctx) => {
    for (const a of args) {
      const eq = a.indexOf('=');
      if (eq >= 0) ctx.env.setVar(a.slice(0, eq), a.slice(eq + 1));
      else ctx.env.setVar(a, '');
    }
    return 0;
  });

  map.set('alias', (args, ctx) => {
    if (args.length === 0) {
      for (const [k, v] of Object.entries(ctx.env.aliases).sort()) {
        ctx.stdout(`alias ${k}='${v}'\n`);
      }
      return 0;
    }
    for (const a of args) {
      const eq = a.indexOf('=');
      if (eq >= 0) {
        ctx.env.aliases[a.slice(0, eq)] = a.slice(eq + 1);
      } else if (ctx.env.aliases[a]) {
        ctx.stdout(`alias ${a}='${ctx.env.aliases[a]}'\n`);
      } else {
        ctx.stderr(`alias: ${a}: not found\n`);
        return 1;
      }
    }
    return 0;
  });

  map.set('unalias', (args, ctx) => {
    if (args[0] === '-a') { ctx.env.aliases = {}; return 0; }
    for (const a of args) delete ctx.env.aliases[a];
    return 0;
  });

  map.set('set', (args, ctx) => {
    if (args.length === 0) {
      for (const [k, v] of Object.entries(ctx.env.vars).sort()) {
        ctx.stdout(`${k}=${v}\n`);
      }
      return 0;
    }
    for (const a of args) {
      if (a === '-e') ctx.env.options.errexit = true;
      else if (a === '+e') ctx.env.options.errexit = false;
      else if (a === '-x') ctx.env.options.xtrace = true;
      else if (a === '+x') ctx.env.options.xtrace = false;
      else if (a === '--') {
        ctx.env.positional = args.slice(args.indexOf('--') + 1);
        break;
      }
    }
    return 0;
  });

  const sourceFn = async (args, ctx) => {
    if (!args[0]) { ctx.stderr('source: filename argument required\n'); return 1; }
    try {
      const content = ctx.sys.vfs.readFile(args[0], ctx.user, ctx.cwd);
      const prev = ctx.env.positional;
      if (args.length > 1) ctx.env.positional = args.slice(1);
      const code = await ctx.env.execute(content, {
        stdin: ctx.stdin,
        stdout: ctx.stdout,
        stderr: ctx.stderr,
        interactive: false,
      });
      ctx.env.positional = prev;
      return code;
    } catch (err) {
      ctx.stderr(`source: ${args[0]}: ${err.message}\n`);
      return 1;
    }
  };
  map.set('source', sourceFn);
  map.set('.', sourceFn);

  const shFn = async (args, ctx) => {
    if (args[0] === '-c' && args[1] !== undefined) {
      const sub = ctx.env.cloneForSubshell();
      return await sub.execute(args[1], ctx);
    }
    if (!args[0]) {
      ctx.stdout('aethsh (interactive subshell; use `exit` to leave)\n');
      return 0;
    }
    try {
      const content = ctx.sys.vfs.readFile(args[0], ctx.user, ctx.cwd);
      const sub = ctx.env.cloneForSubshell();
      sub.scriptName = args[0];
      sub.positional = args.slice(1);
      const body = content.startsWith('#!') ? content.slice(content.indexOf('\n') + 1) : content;
      return await sub.execute(body, ctx);
    } catch (err) {
      ctx.stderr(`sh: ${args[0]}: ${err.message}\n`);
      return 127;
    }
  };
  map.set('sh', shFn);
  map.set('bash', shFn);
  map.set('aethsh', shFn);

  map.set('read', async (args, ctx) => {
    let prompt = '';
    let varName = 'REPLY';
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '-p' && args[i + 1] !== undefined) { prompt = args[++i]; }
      else if (args[i] === '-r' || args[i] === '-s') { /* accepted */ }
      else if (!args[i].startsWith('-')) { varName = args[i]; break; }
    }
    if (ctx.stdin) {
      const nl = ctx.stdin.indexOf('\n');
      const line = nl >= 0 ? ctx.stdin.slice(0, nl) : ctx.stdin;
      ctx.env.setVar(varName, line.trimEnd());
      return 0;
    }
    if (ctx.interactive && ctx.sys.promptLine) {
      const res = await ctx.sys.promptLine(ctx.tty, prompt, args.includes('-s'));
      if (res.signal) return 1;
      ctx.env.setVar(varName, res.line ?? '');
      return 0;
    }
    ctx.env.setVar(varName, '');
    return 1;
  });

  const testFn = (args, ctx) => {
    let a = [...args];
    if (a[a.length - 1] === ']' && ctx._isBracket) a.pop();
    const evalExpr = (tokens) => {
      if (tokens.length === 0) return false;
      if (tokens[0] === '!') return !evalExpr(tokens.slice(1));
      const orIdx = tokens.indexOf('-o');
      if (orIdx > 0) return evalExpr(tokens.slice(0, orIdx)) || evalExpr(tokens.slice(orIdx + 1));
      const andIdx = tokens.indexOf('-a');
      if (andIdx > 0) return evalExpr(tokens.slice(0, andIdx)) && evalExpr(tokens.slice(andIdx + 1));
      if (tokens.length === 1) return Boolean(tokens[0]);
      if (tokens.length === 2) {
        const [op, val] = tokens;
        if (op === '-z') return val.length === 0;
        if (op === '-n') return val.length > 0;
        if (op === '-e') return ctx.sys.vfs.exists(val, ctx.cwd);
        if (op === '-d') return ctx.sys.vfs.isDir(val, ctx.cwd);
        if (op === '-f') {
          try { return ctx.sys.vfs.stat(val, ctx.cwd).type === 'file'; } catch { return false; }
        }
        if (op === '-L' || op === '-h') {
          try { return ctx.sys.vfs.lstat(val, ctx.cwd).type === 'symlink'; } catch { return false; }
        }
        if (op === '-r') {
          try { return ctx.sys.vfs.checkPerm(ctx.sys.vfs.stat(val, ctx.cwd), ctx.user, 4); } catch { return false; }
        }
        if (op === '-w') {
          try { return ctx.sys.vfs.checkPerm(ctx.sys.vfs.stat(val, ctx.cwd), ctx.user, 2); } catch { return false; }
        }
        if (op === '-x') {
          try { return ctx.sys.vfs.checkPerm(ctx.sys.vfs.stat(val, ctx.cwd), ctx.user, 1); } catch { return false; }
        }
        if (op === '-s') {
          try { return ctx.sys.vfs.stat(val, ctx.cwd).size > 0; } catch { return false; }
        }
      }
      if (tokens.length === 3) {
        const [l, op, r] = tokens;
        if (op === '=' || op === '==') return l === r;
        if (op === '!=') return l !== r;
        if (op === '-eq') return Number(l) === Number(r);
        if (op === '-ne') return Number(l) !== Number(r);
        if (op === '-lt') return Number(l) < Number(r);
        if (op === '-le') return Number(l) <= Number(r);
        if (op === '-gt') return Number(l) > Number(r);
        if (op === '-ge') return Number(l) >= Number(r);
      }
      return Boolean(tokens.join(''));
    };
    return evalExpr(a) ? 0 : 1;
  };
  map.set('test', testFn);
  map.set('[', (args, ctx) => testFn(args, { ...ctx, _isBracket: true }));
  map.set('[[', (args, ctx) => testFn(args.filter((x) => x !== ']]'), ctx));

  map.set('break', (args, ctx) => { ctx.env._loopBreak = Number(args[0]) || 1; return 0; });
  map.set('continue', (args, ctx) => { ctx.env._loopContinue = Number(args[0]) || 1; return 0; });
  map.set('return', (args, ctx) => { ctx.env._returnFlag = true; ctx.env._returnCode = Number(args[0]) || 0; return ctx.env._returnCode; });
  map.set('shift', (args, ctx) => {
    const n = Number(args[0]) || 1;
    ctx.env.positional.splice(0, n);
    return 0;
  });

  map.set('exit', (args, ctx) => {
    if (ctx.interactive && ctx.tty && ctx.tty._onExit) {
      ctx.tty._onExit(Number(args[0]) || 0);
    }
    return Number(args[0]) || 0;
  });
  map.set('logout', map.get('exit'));

  map.set('type', (args, ctx) => {
    let code = 0;
    for (const a of args) {
      if (ctx.env.aliases[a]) ctx.stdout(`${a} is aliased to \`${ctx.env.aliases[a]}'\n`);
      else if (ctx.env.functions[a]) ctx.stdout(`${a} is a shell function\n`);
      else if (ctx.env.commands.resolve(a)) ctx.stdout(`${a} is a command in PATH\n`);
      else { ctx.stderr(`type: ${a}: not found\n`); code = 1; }
    }
    return code;
  });

  map.set('which', (args, ctx) => {
    let code = 0;
    for (const a of args) {
      if (ctx.env.commands.resolve(a)) ctx.stdout(`/usr/bin/${a}\n`);
      else { ctx.stderr(`which: no ${a} in (${ctx.env.vars.PATH})\n`); code = 1; }
    }
    return code;
  });

  map.set('history', (args, ctx) => {
    if (args[0] === '-c') { ctx.env.history.length = 0; return 0; }
    ctx.env.history.forEach((line, i) => {
      ctx.stdout(`${String(i + 1).padStart(5)}  ${line}\n`);
    });
    return 0;
  });

  map.set('jobs', (args, ctx) => {
    for (const j of ctx.env.jobs) {
      ctx.stdout(`[${j.id}]+  ${j.status.padEnd(10)} ${j.cmd} (pid ${j.pid})\n`);
    }
    return 0;
  });

  map.set('fg', (args, ctx) => {
    const j = ctx.env.jobs.find((x) => x.status !== 'Done');
    if (!j) { ctx.stderr('fg: current: no such job\n'); return 1; }
    ctx.stdout(`${j.cmd}\n`);
    return 0;
  });

  map.set('bg', (args, ctx) => {
    const j = ctx.env.jobs.find((x) => x.status === 'Stopped');
    if (!j) { ctx.stderr('bg: current: no such job\n'); return 1; }
    j.status = 'Running';
    ctx.stdout(`[${j.id}]+ ${j.cmd} &\n`);
    return 0;
  });

  map.set('trap', (args, ctx) => {
    if (args.length === 0) {
      for (const [sig, cmd] of Object.entries(ctx.env.traps)) ctx.stdout(`trap -- '${cmd}' ${sig}\n`);
      return 0;
    }
    if (args.length >= 2) ctx.env.traps[args[1]] = args[0];
    return 0;
  });

  map.set('bind', (args, ctx) => {
    if (args.length === 0 || args[0] === '-p' || args[0] === '-l') {
      ctx.stdout(ctx.sys.keybinds.formatList() + '\n');
      return 0;
    }
    if (args[0] === '-r' && args[1]) {
      ctx.sys.keybinds.remove(args[1]);
      return 0;
    }
    if (args.length === 2) {
      ctx.sys.keybinds.set(args[0], args[1]);
      ctx.stdout(`bound "${args[0]}" -> ${args[1]}\n`);
      return 0;
    }
    const joined = args.join(' ');
    if (ctx.sys.keybinds.parseLine(`bind ${joined}`)) return 0;
    ctx.stderr('usage: bind [-p|-r key] [key action]\n');
    return 1;
  });

  map.set('help', (args, ctx) => {
    ctx.stdout([
      'Aethxl Linux Shell (aethsh) — Built-in Help',
      '  Files:    ls cp mv rm mkdir rmdir touch cat head tail find grep sed awk',
      '  System:   ps free df du mount lsblk ip ping ss dmesg lspci lsusb lsmod',
      '  Users:    id whoami useradd passwd doas su',
      '  Services: rc-status rc-service rc-update reboot poweroff',
      '  Packages: eth sync | eth search | eth pull <pkg> | eth remove <pkg> | eth kernel',
      '  Install:  aethxl-install',
      '  TTYs:     Alt+F1..Alt+F4 (or: chvt 1..4)',
      '  Keys:     bind | ~/.keybinds  (Ctrl+W -> Alt+W, Ctrl+T -> Alt+T, Ctrl+N -> Alt+N)',
      '  Manuals:  man aethxl | man eth | man doas | man vim | man aethsh',
      '',
    ].join('\n'));
    return 0;
  });

  map.set(':', () => 0);
  map.set('true', () => 0);
  map.set('false', () => 1);
  map.set('hash', () => 0);
  map.set('ulimit', (args, ctx) => { ctx.stdout('unlimited\n'); return 0; });
  map.set('wait', () => 0);
}
