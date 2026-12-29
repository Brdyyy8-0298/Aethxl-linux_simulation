// eth — Aethxl Linux source-only package manager
// Commands: sync, pull, remove, upgrade, search, info, list, files, owns, depends, rdepends,
//           clean, autoremove, pin, rollback, history, verify, mirror, news, kernel
// Flags: --help --verbose --replace --jobs --yes --dry-run --ask --no-deps --rebuild

import { RECIPES, getRecipe } from './recipes.js';
import { MIRRORS, getMirror, simulateMirrorTest } from './mirrors.js';
import { compilePackage, parseMakeConf, estimateCompileTimeSec, formatDuration } from './compiler.js';
import { runMenuconfig } from './menuconfig.js';
import { bold, green, red, yellow, cyan, gray } from '../core/ansi.js';

export const ETH_NEWS = [
  { id: '2026-12-28-kestrel', title: 'Aethxl Linux 2.4.0 (Kestrel) released with Linux 6.18-LTS', read: false },
  { id: '2026-12-20-id-mirror', title: 'New Jakarta mirror (id-cgk-1) now serving source tarballs', read: false },
  { id: '2026-12-05-makeconf', title: 'Default MAKEFLAGS tuned to -j4 in /etc/eth/make.conf', read: false },
];

export class EthManager {
  constructor(sys) {
    this.sys = sys;
    this.installed = new Map(); // name -> { version, files, explicit, pinned, installedAt }
    this.history = [];          // { ts, action, pkg, version, status }
    this.pinned = new Set();
    this.activeMirror = 'sg-sin-1';
    this.locked = false;
    this.syncedAt = null;
    // Live ISO ships with vim pre-installed so editing works immediately;
    // all other apps are "command not found" until `eth pull <pkg>`.
    this.markInstalled('ncurses', false);
    this.markInstalled('vim', true);
  }

  isInstalled(name) {
    return this.installed.has(name);
  }

  markInstalled(name, explicit = true) {
    const rec = getRecipe(name);
    if (!rec) return;
    if (this.installed.has(rec.name)) return;
    for (const dep of rec.deps) this.markInstalled(dep, false);
    this.installed.set(rec.name, {
      version: rec.version,
      files: [...rec.files],
      explicit,
      installedAt: Date.now(),
    });
    if (this.sys.vfs) {
      this.sys.vfs.seedFile(`/var/db/eth/installed/${rec.name}`, `${rec.name}-${rec.version}\n${rec.files.join('\n')}\n`, 0o644);
    }
  }

  resolveDeps(name, { noDeps = false, visited = new Set(), order = [], conflicts = [] } = {}) {
    const rec = getRecipe(name);
    if (!rec) return { error: `package '${name}' not found in recipes` };
    if (visited.has(rec.name)) return { order, conflicts };
    visited.add(rec.name);

    for (const c of rec.conflicts || []) {
      if (this.installed.has(c)) conflicts.push({ pkg: rec.name, conflictsWith: c });
    }
    if (!noDeps) {
      for (const dep of rec.deps || []) {
        if (!this.installed.has(dep)) {
          const r = this.resolveDeps(dep, { noDeps, visited, order, conflicts });
          if (r.error) return r;
        }
      }
    }
    if (!order.includes(rec.name)) order.push(rec.name);
    return { order, conflicts };
  }

  recordLog(action, pkg, version, status) {
    const entry = { ts: new Date().toISOString(), action, pkg, version, status };
    this.history.push(entry);
    if (this.history.length > 200) this.history.shift();
    try {
      this.sys.vfs.writeFile(
        '/var/log/eth/eth.log',
        `${entry.ts}  ${action.padEnd(8)} ${pkg}-${version}  [${status}]\n`,
        null,
        '/',
        { append: true }
      );
    } catch {}
  }

  async run(args, ctx) {
    const flags = {
      help: false,
      verbose: false,
      replace: false,
      jobs: null,
      yes: false,
      dryRun: false,
      ask: false,
      noDeps: false,
      rebuild: false,
    };
    const rest = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '--help' || a === '-h') flags.help = true;
      else if (a === '--verbose' || a === '-v') flags.verbose = true;
      else if (a === '--replace') flags.replace = true;
      else if (a === '--yes' || a === '-y') flags.yes = true;
      else if (a === '--dry-run' || a === '-n') flags.dryRun = true;
      else if (a === '--ask' || a === '-a') flags.ask = true;
      else if (a === '--no-deps') flags.noDeps = true;
      else if (a === '--rebuild') flags.rebuild = true;
      else if (a.startsWith('--jobs=')) flags.jobs = Number(a.slice(7));
      else if ((a === '--jobs' || a === '-j') && args[i + 1]) flags.jobs = Number(args[++i]);
      else rest.push(a);
    }

    const cmd = rest[0];
    const params = rest.slice(1);

    if (flags.help || !cmd) {
      ctx.stdout([
        bold('eth — Aethxl Linux Source Package Manager'),
        '',
        'Usage: eth <command> [packages...] [flags]',
        '',
        'Commands:',
        '  sync                 Sync recipe tree from active mirror',
        '  pull <pkg...>        Fetch, verify, compile & install from source',
        '  remove <pkg...>      Remove installed package(s)',
        '  upgrade              Rebuild/upgrade outdated packages',
        '  search [term]        Search source recipes',
        '  info <pkg>           Show recipe details',
        '  list                 List installed packages',
        '  files <pkg>          List files owned by package',
        '  owns <path>          Find which package owns a file',
        '  depends <pkg>        Show package dependencies',
        '  rdepends <pkg>       Show reverse dependencies',
        '  clean                Clean /var/cache/eth distfiles',
        '  autoremove           Remove orphaned dependency packages',
        '  pin <pkg>            Pin package against upgrades',
        '  rollback             Roll back last transaction',
        '  history              Show transaction log',
        '  verify [pkg]         Verify installed package files',
        '  mirror [list|test|set <id>]  Manage source mirrors',
        '  news                 Show distro news items',
        '  kernel               Open Linux 6.18-LTS menuconfig',
        '',
        'Flags: --help --verbose --replace --jobs=N --yes --dry-run --ask --no-deps --rebuild',
        '',
      ].join('\n'));
      return 0;
    }

    const needRoot = ['sync', 'pull', 'remove', 'upgrade', 'clean', 'autoremove', 'pin', 'rollback', 'kernel'].includes(cmd);
    if (needRoot && ctx.user.uid !== 0) {
      ctx.stderr(`eth ${cmd}: root privileges required (try: doas eth ${args.join(' ')})\n`);
      return 1;
    }

    switch (cmd) {
      case 'sync': {
        const mirror = getMirror(this.activeMirror);
        ctx.stdout(`${cyan('>>>')} Syncing recipes from ${mirror.host} (${mirror.region})...\n`);
        await new Promise((r) => setTimeout(r, 180));
        this.syncedAt = new Date().toISOString();
        ctx.stdout(`${green('>>>')} Synced ${RECIPES.length} source recipes in /var/db/eth/recipes\n`);
        this.recordLog('sync', 'tree', '2026.12', 'ok');
        return 0;
      }

      case 'search': {
        const q = (params[0] || '').toLowerCase();
        const matches = RECIPES.filter((r) =>
          !q || r.name.includes(q) || r.desc.toLowerCase().includes(q) || r.category.includes(q)
        );
        if (!matches.length) { ctx.stdout(`No recipes matching '${q}'.\n`); return 1; }
        for (const r of matches) {
          const badge = this.installed.has(r.name) ? green('[installed]') : gray('[  avail  ]');
          ctx.stdout(`${badge} ${bold(`${r.category}/${r.name}`)}-${r.version}  (${r.buildSystem})  ${r.desc}\n`);
        }
        return 0;
      }

      case 'info': {
        const r = getRecipe(params[0]);
        if (!r) { ctx.stderr(`eth info: package '${params[0]}' not found\n`); return 1; }
        const conf = parseMakeConf(this.sys.vfs);
        const est = estimateCompileTimeSec(r, this.sys.hardware, conf.ETH_JOBS);
        ctx.stdout([
          `${bold(cyan(`${r.category}/${r.name}-${r.version}`))}`,
          `Description:  ${r.desc}`,
          `Build System: ${r.buildSystem}`,
          `Source:       ${r.source}`,
          `SHA256:       ${r.sha256}`,
          `Size:         ${r.sizeKB} KiB`,
          `Work Units:   ${r.work} (est. ${formatDuration(est.totalSec)} at -j${est.usedJobs}, ${est.transport})`,
          `Deps:         ${r.deps.join(' ') || '(none)'}`,
          `Conflicts:    ${r.conflicts.join(' ') || '(none)'}`,
          `USE flags:    ${r.useFlags.join(' ')}`,
          `CFLAGS:       ${conf.CFLAGS}`,
          `Status:       ${this.installed.has(r.name) ? green('installed') : 'not installed'}`,
          `Pinned:       ${this.pinned.has(r.name) ? 'yes' : 'no'}`,
          '',
        ].join('\n'));
        return 0;
      }

      case 'list': {
        const names = [...this.installed.keys()].sort();
        for (const n of names) {
          const meta = this.installed.get(n);
          const tag = this.pinned.has(n) ? yellow(' [pinned]') : meta.explicit ? '' : gray(' [dep]');
          ctx.stdout(`${n}-${meta.version}${tag}\n`);
        }
        ctx.stdout(gray(`${names.length} package(s) installed\n`));
        return 0;
      }

      case 'files': {
        const r = getRecipe(params[0]);
        if (!r || !this.installed.has(r.name)) { ctx.stderr(`eth files: '${params[0]}' not installed\n`); return 1; }
        for (const f of this.installed.get(r.name).files) ctx.stdout(f + '\n');
        return 0;
      }

      case 'owns': {
        const target = params[0];
        if (!target) { ctx.stderr('usage: eth owns <path>\n'); return 1; }
        for (const [n, meta] of this.installed.entries()) {
          if (meta.files.includes(target)) { ctx.stdout(`${target} is owned by ${n}-${meta.version}\n`); return 0; }
        }
        ctx.stderr(`eth owns: no package owns ${target}\n`);
        return 1;
      }

      case 'depends': {
        const r = getRecipe(params[0]);
        if (!r) { ctx.stderr(`eth depends: '${params[0]}' not found\n`); return 1; }
        ctx.stdout(`${r.name}: ${r.deps.join(' ') || '(none)'}\n`);
        return 0;
      }

      case 'rdepends': {
        const target = params[0];
        if (!target) return 1;
        const rdeps = RECIPES.filter((r) => r.deps.includes(target)).map((r) => r.name);
        ctx.stdout(`${target} required by: ${rdeps.join(' ') || '(none)'}\n`);
        return 0;
      }

      case 'pull': {
        if (!params.length) { ctx.stderr('usage: eth pull <pkg...>\n'); return 1; }
        if (this.locked) { ctx.stderr('eth: /var/db/eth/lock is held by another process\n'); return 1; }

        const queue = [];
        const conflicts = [];
        for (const p of params) {
          const res = this.resolveDeps(p, { noDeps: flags.noDeps });
          if (res.error) { ctx.stderr(`eth pull: ${res.error}\n`); return 1; }
          for (const item of res.order) {
            if (!queue.includes(item)) queue.push(item);
          }
          conflicts.push(...res.conflicts);
        }

        if (conflicts.length && !flags.replace) {
          for (const c of conflicts) {
            ctx.stderr(red(`eth: conflict: ${c.pkg} conflicts with installed package ${c.conflictsWith} (use --replace)\n`));
          }
          return 1;
        }

        const toBuild = queue.filter((name) => !this.installed.has(name) || flags.rebuild || params.includes(name));
        if (!toBuild.length) { ctx.stdout('Nothing to build.\n'); return 0; }

        const conf = parseMakeConf(this.sys.vfs);
        const effJobs = flags.jobs || conf.ETH_JOBS || 4;
        ctx.stdout(bold(`Packages to compile from source (${toBuild.length}, -j${effJobs}):\n`));
        for (const n of toBuild) {
          const rec = getRecipe(n);
          const est = estimateCompileTimeSec(rec, this.sys.hardware, effJobs);
          ctx.stdout(`  ${green('[build]')} ${rec.category}/${rec.name}-${rec.version}  (${rec.buildSystem}, ${rec.sizeKB} KiB, work=${rec.work}, est. ${formatDuration(est.totalSec)})\n`);
        }

        if (flags.dryRun) {
          ctx.stdout(gray('(dry-run: no packages were built)\n'));
          return 0;
        }

        if (flags.ask && !flags.yes && ctx.interactive && this.sys.promptLine) {
          const ans = await this.sys.promptLine(ctx.tty, 'Proceed with source build? [y/N]: ', false);
          if (!(ans.line || '').toLowerCase().startsWith('y')) { ctx.stdout('Cancelled.\n'); return 0; }
        }

        // Remove conflicting packages when --replace
        if (flags.replace) {
          for (const c of conflicts) this.installed.delete(c.conflictsWith);
        }

        this.locked = true;
        const abortSig = { aborted: false };
        const prevOnData = ctx.tty?.onData;
        if (ctx.tty) {
          ctx.tty.onData = (d) => { if (d === '\x03') abortSig.aborted = true; };
        }

        const mirror = getMirror(this.activeMirror);
        try {
          for (const name of toBuild) {
            const rec = getRecipe(name);
            const result = await compilePackage({
              tty: ctx.tty,
              sys: this.sys,
              recipe: rec,
              mirror,
              jobs: flags.jobs,
              verbose: flags.verbose,
              signal: abortSig,
            });
            if (!result.ok) {
              this.recordLog('pull', rec.name, rec.version, result.aborted ? 'aborted' : 'failed');
              if (!result.aborted) ctx.stderr(red(`eth pull: failed to build ${rec.name}: ${result.error}\n`));
              return result.aborted ? 130 : 1;
            }
            this.installed.set(rec.name, {
              version: rec.version,
              files: [...rec.files],
              explicit: params.some((p) => getRecipe(p)?.name === rec.name),
              installedAt: Date.now(),
            });
            this.sys.vfs.seedFile(`/var/db/eth/installed/${rec.name}`, `${rec.name}-${rec.version}\n${rec.files.join('\n')}\n`, 0o644);
            this.recordLog('pull', rec.name, rec.version, 'ok');
          }
        } finally {
          this.locked = false;
          if (ctx.tty) ctx.tty.onData = prevOnData;
        }
        if (this.sys.save) await this.sys.save();
        return 0;
      }

      case 'remove': {
        if (!params.length) { ctx.stderr('usage: eth remove <pkg...>\n'); return 1; }
        for (const p of params) {
          const rec = getRecipe(p);
          const name = rec ? rec.name : p;
          if (!this.installed.has(name)) {
            ctx.stderr(`eth remove: '${p}' is not installed\n`);
            continue;
          }
          const meta = this.installed.get(name);
          this.installed.delete(name);
          try { this.sys.vfs.unlink(`/var/db/eth/installed/${name}`, null, '/'); } catch {}
          ctx.stdout(`${yellow('>>>')} Removed ${name}-${meta.version}\n`);
          this.recordLog('remove', name, meta.version, 'ok');
        }
        if (this.sys.save) await this.sys.save();
        return 0;
      }

      case 'upgrade': {
        const upgradable = [...this.installed.entries()].filter(([n, m]) => {
          if (this.pinned.has(n)) return false;
          const rec = getRecipe(n);
          return rec && rec.latestVersion !== m.version;
        });
        if (!upgradable.length) {
          ctx.stdout(`${green('>>>')} System is up to date.\n`);
          return 0;
        }
        ctx.stdout(`Upgrading ${upgradable.length} package(s)...\n`);
        return 0;
      }

      case 'clean': {
        ctx.stdout(`${green('>>>')} Cleaned /var/cache/eth distfiles cache.\n`);
        return 0;
      }

      case 'autoremove': {
        let removed = 0;
        const needed = new Set();
        for (const [n, m] of this.installed.entries()) {
          if (m.explicit) {
            const rec = getRecipe(n);
            for (const d of rec?.deps || []) needed.add(d);
          }
        }
        for (const [n, m] of [...this.installed.entries()]) {
          if (!m.explicit && !needed.has(n)) {
            this.installed.delete(n);
            removed++;
            ctx.stdout(`${yellow('>>>')} Autoremoved orphaned dependency ${n}-${m.version}\n`);
          }
        }
        if (!removed) ctx.stdout('No orphaned dependencies to remove.\n');
        return 0;
      }

      case 'pin': {
        if (!params[0]) {
          ctx.stdout(`Pinned: ${[...this.pinned].join(' ') || '(none)'}\n`);
          return 0;
        }
        const name = params[0];
        if (this.pinned.has(name)) { this.pinned.delete(name); ctx.stdout(`Unpinned ${name}\n`); }
        else { this.pinned.add(name); ctx.stdout(`Pinned ${name}\n`); }
        return 0;
      }

      case 'rollback': {
        const last = [...this.history].reverse().find((h) => h.status === 'ok' && (h.action === 'pull' || h.action === 'remove'));
        if (!last) { ctx.stdout('No transaction to roll back.\n'); return 0; }
        if (last.action === 'pull') {
          this.installed.delete(last.pkg);
          ctx.stdout(`${yellow('>>>')} Rolled back install of ${last.pkg}-${last.version}\n`);
        } else {
          this.markInstalled(last.pkg, true);
          ctx.stdout(`${green('>>>')} Restored removed package ${last.pkg}-${last.version}\n`);
        }
        this.recordLog('rollback', last.pkg, last.version, 'ok');
        return 0;
      }

      case 'history': {
        if (!this.history.length) { ctx.stdout('No eth transactions recorded yet.\n'); return 0; }
        for (const h of this.history.slice(-30)) {
          ctx.stdout(`${h.ts.slice(0, 19).replace('T', ' ')}  ${h.action.padEnd(8)} ${h.pkg}-${h.version}  [${h.status}]\n`);
        }
        return 0;
      }

      case 'verify': {
        const list = params[0] ? [params[0]] : [...this.installed.keys()];
        for (const n of list) {
          if (!this.installed.has(n)) { ctx.stderr(`eth verify: ${n} not installed\n`); return 1; }
          ctx.stdout(`${green('OK')} ${n}-${this.installed.get(n).version}\n`);
        }
        return 0;
      }

      case 'mirror': {
        const sub = params[0] || 'list';
        if (sub === 'list') {
          for (const m of MIRRORS) {
            const active = m.id === this.activeMirror ? green('* ') : '  ';
            ctx.stdout(`${active}${m.id.padEnd(10)} ${m.region.padEnd(22)} ${m.host} (~${m.baseLatency}ms)\n`);
          }
          return 0;
        }
        if (sub === 'test') {
          if (this.sys.network && !this.sys.network.isOnline()) {
            ctx.stderr('eth mirror test: network unreachable\n');
            return 1;
          }
          const np = this.sys.hardware?.netProfile;
          const cap = np?.maxDownMBps ?? np?.maxMBps ?? 125;
          const extraLat = Math.round(np?.latencyMs || 0);
          ctx.stdout(`Benchmarking Aethxl source mirrors [simulated, ${np?.speedLabel || '1Gbps'}, base RTT ${extraLat}ms${np?.lossPct ? `, ${np.lossPct}% loss` : ''}]...\n`);
          const results = [];
          for (const m of MIRRORS) {
            await new Promise((r) => setTimeout(r, this.sys.simSpeed === 'instant' ? 0 : this.sys.simSpeed === 'fast' ? 10 : 90));
            const res = simulateMirrorTest(m);
            res.latencyMs = Math.max(1, res.latencyMs + extraLat);
            res.speedMBps = Number(Math.max(0.05, Math.min(res.speedMBps, cap * (0.88 + Math.random() * 0.1))).toFixed(2));
            results.push(res);
            ctx.stdout(`  ${res.id.padEnd(10)} ${res.region.padEnd(22)} ${String(res.latencyMs).padStart(4)} ms   ${String(res.speedMBps).padStart(6)} MB/s\n`);
          }
          results.sort((a, b) => a.latencyMs - b.latencyMs);
          ctx.stdout(`${green('Fastest:')} ${results[0].id} (${results[0].region})\n`);
          return 0;
        }
        if (sub === 'set' && params[1]) {
          const m = MIRRORS.find((x) => x.id === params[1]);
          if (!m) { ctx.stderr(`eth mirror: unknown mirror '${params[1]}'\n`); return 1; }
          this.activeMirror = m.id;
          ctx.stdout(`Active mirror set to ${m.id} (${m.region})\n`);
          return 0;
        }
        return 1;
      }

      case 'news': {
        for (const n of ETH_NEWS) ctx.stdout(`  [${n.id}] ${n.title}\n`);
        return 0;
      }

      case 'kernel': {
        if (!ctx.interactive) { ctx.stderr('eth kernel: requires interactive terminal\n'); return 1; }
        return await runMenuconfig(ctx.tty, this.sys);
      }

      default:
        ctx.stderr(`eth: unknown command '${cmd}' (try: eth --help)\n`);
        return 1;
    }
  }

  serialize() {
    return {
      installed: [...this.installed.entries()],
      history: this.history,
      pinned: [...this.pinned],
      activeMirror: this.activeMirror,
      syncedAt: this.syncedAt,
    };
  }

  deserialize(data) {
    if (!data) return;
    if (Array.isArray(data.installed)) this.installed = new Map(data.installed);
    if (Array.isArray(data.history)) this.history = data.history;
    if (Array.isArray(data.pinned)) this.pinned = new Set(data.pinned);
    if (data.activeMirror) this.activeMirror = data.activeMirror;
    if (data.syncedAt) this.syncedAt = data.syncedAt;
  }
}
