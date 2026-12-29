// Realistic source compilation simulator for eth
// Every package has a `work` value. Estimated & actual duration scale with:
//   - recipe.work
//   - CPU cores & threads
//   - CPU clock speed (boostMhz / baseMhz)
//   - System RAM (swap penalty when jobs * 600MB > RAM)
//   - Disk transport (nvme faster than sata)
//   - --jobs (clamped to effective threads with diminishing returns)
// Logs stream continuously with no long silences, live compiler workers show in htop/btop/iotop/ps,
// and Ctrl+C cleanly rolls back.

import { green, yellow, red, cyan, bold, gray, renderBar } from '../core/ansi.js';
import { computeCompileEstimate, formatCompileDuration, simSleep } from '../vm/presets.js';

function sleep(ms, sys = null) {
  return simSleep(sys, ms);
}

export function formatDuration(sec) {
  return formatCompileDuration(sec);
}

export function parseMakeConf(vfs) {
  const conf = { CFLAGS: '-O2 -pipe -march=x86-64', MAKEFLAGS: '-j4', USE: 'unicode ssl ncurses threads', ETH_JOBS: 4, ETH_MIRROR: 'sg-sin-1' };
  try {
    const raw = vfs.readFile('/etc/eth/make.conf', null, '/');
    for (const line of raw.split('\n')) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const m = t.match(/^([A-Z0-9_]+)=(?:"([^"]*)"|'([^']*)'|(\S+))$/);
      if (m) conf[m[1]] = m[2] ?? m[3] ?? m[4] ?? '';
    }
    const jm = String(conf.MAKEFLAGS).match(/-j(\d+)/);
    if (jm) conf.ETH_JOBS = Math.max(1, Number(jm[1]));
    conf.ETH_JOBS = Math.max(1, Number(conf.ETH_JOBS) || 4);
  } catch {}
  return conf;
}

// Pure compile-time estimator delegating to shared Amdahl's law model
export function estimateCompileTimeSec(recipe, hardware = null, jobs = null, diskObjOrTransport = null) {
  return computeCompileEstimate(recipe, hardware, jobs, diskObjOrTransport);
}

const SUBDIRS = {
  c: ['src', 'lib', 'core', 'util', 'common', 'io', 'net', 'parse', 'ui', 'platform'],
  cpp: ['src', 'src/core', 'src/ui', 'src/engine', 'src/util', 'src/io', 'lib/IR', 'lib/CodeGen', 'lib/Analysis'],
  rs: ['crates/core/src', 'crates/cli/src', 'crates/parser/src', 'crates/searcher/src', 'crates/util/src'],
  py: ['core', 'utils', 'ui', 'cli', 'handlers', 'models'],
  kernel: ['kernel', 'kernel/sched', 'mm', 'fs/ext4', 'fs/btrfs', 'drivers/nvme/host', 'drivers/net', 'net/ipv4', 'net/core', 'arch/x86/kernel'],
};

const MODULES = [
  'main', 'init', 'config', 'options', 'parser', 'lexer', 'buffer', 'memory', 'alloc',
  'hash', 'table', 'list', 'tree', 'graph', 'string', 'utf8', 'regex', 'match', 'search',
  'format', 'print', 'render', 'screen', 'window', 'panel', 'input', 'event', 'signal',
  'process', 'thread', 'lock', 'sync', 'queue', 'pool', 'cache', 'store', 'index',
  'file', 'path', 'dir', 'stat', 'stream', 'socket', 'conn', 'proto', 'packet',
  'crypto', 'digest', 'cipher', 'verify', 'auth', 'session', 'error', 'log', 'debug',
  'version', 'compat', 'platform', 'posix', 'sys', 'time', 'math', 'sort', 'filter',
];

const WARN_TEMPLATES = [
  (f, ln) => `${f}:${ln}:17: warning: unused variable 'tmp' [-Wunused-variable]`,
  (f, ln) => `${f}:${ln}:9: warning: comparison of integer expressions of different signedness: 'int' and 'size_t' [-Wsign-compare]`,
  (f, ln) => `${f}:${ln}:21: warning: this statement may fall through [-Wimplicit-fallthrough=]`,
  (f, ln) => `${f}:${ln}:12: warning: unused parameter 'flags' [-Wunused-parameter]`,
  (f, ln) => `${f}:${ln}:5: warning: 'strncpy' output may be truncated copying bytes [-Wstringop-truncation]`,
  (f, ln) => `${f}:${ln}:14: warning: declaration of 'len' shadows a previous local [-Wshadow]`,
];

// Deterministically expand recipe.sources into a realistic file list scaled to recipe.work / sizeKB
export function expandSourceFiles(recipe) {
  const base = Array.isArray(recipe.sources) ? [...recipe.sources] : ['src/main.c'];
  const kb = Number(recipe.sizeKB) || 1000;
  const work = Number(recipe.work) || Math.max(1, Math.round(kb / 450));
  const targetCount = work >= 300
    ? Math.max(base.length, Math.min(900, Math.round(work * 1.1)))
    : Math.max(base.length, Math.min(96, Math.max(6, Math.round(6 + Math.sqrt(kb) * 0.45))));
  if (base.length >= targetCount) return base;

  const isCargo = recipe.buildSystem === 'cargo';
  const isPy = recipe.buildSystem === 'python';
  const isKernel = recipe.name === 'linux-kernel';
  const isCpp = base.some((s) => /\.(cc|cpp|cxx)$/.test(s));
  const ext = isCargo ? '.rs' : isPy ? '.py' : isCpp ? '.cpp' : '.c';
  const dirs = isKernel ? SUBDIRS.kernel : isCargo ? SUBDIRS.rs : isPy ? SUBDIRS.py : isCpp ? SUBDIRS.cpp : SUBDIRS.c;
  const seen = new Set(base);

  let seed = 0;
  for (let i = 0; i < recipe.name.length; i++) seed = Math.imul(seed * 31 + recipe.name.charCodeAt(i), 1) >>> 0;

  let idx = 0;
  while (base.length < targetCount && idx < 4000) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const d = dirs[seed % dirs.length];
    const m = MODULES[(seed >>> 8) % MODULES.length];
    const suffix = idx >= MODULES.length ? `_${Math.floor(idx / MODULES.length)}` : '';
    const candidate = `${d}/${m}${suffix}${ext}`;
    if (!seen.has(candidate)) {
      seen.add(candidate);
      base.push(candidate);
    }
    idx++;
  }
  return base;
}

function fullCompilerCommand({ compiler, cflags, recipe, file, obj, useFlags }) {
  const std = compiler === 'g++' ? '-std=c++20' : '-std=gnu17';
  const defs = [
    '-DHAVE_CONFIG_H',
    '-D_GNU_SOURCE',
    `-DPACKAGE_VERSION=\\"${recipe.version}\\"`,
    useFlags.includes('unicode') ? '-DENABLE_UNICODE=1' : '',
    useFlags.includes('ssl') ? '-DHAVE_OPENSSL=1' : '',
    useFlags.includes('threads') ? '-pthread' : '',
    useFlags.includes('ipv6') ? '-DENABLE_IPV6=1' : '',
  ].filter(Boolean).join(' ');
  const incs = `-I. -I./include -I./src -I/usr/include`;
  const pic = recipe.category === 'sys-libs' || recipe.category === 'dev-libs' ? '-fPIC' : '';
  return `${compiler} ${std} ${incs} ${defs} ${cflags} ${pic} -Wall -Wextra -c ${file} -o ${obj}`.replace(/\s+/g, ' ');
}

export async function compilePackage({ tty, sys, recipe, mirror, jobs = null, verbose = false, signal = { aborted: false } }) {
  const conf = parseMakeConf(sys.vfs);
  const numJobs = Math.max(1, Math.min(512, jobs || conf.ETH_JOBS || sys.hardware?.cpu?.threads || 4));
  const cflags = conf.CFLAGS || '-O2 -pipe';
  const useFlags = (conf.USE || '').split(/\s+/).filter(Boolean);
  const sources = expandSourceFiles(recipe);
  const rootDisk = sys.hardware?.disks?.[0] || null;
  const est = estimateCompileTimeSec(recipe, sys.hardware, numJobs, rootDisk);

  const logLines = [];
  const log = (s) => { logLines.push(s); if (tty) tty.writeln(s); };
  const logV = (s) => { logLines.push(s); if (verbose && tty) tty.writeln(s); };

  const spawnedPids = [];
  const cleanupProcs = () => {
    for (const pid of spawnedPids) sys.procs.remove(pid);
    spawnedPids.length = 0;
  };

  // Distribute total estimated time evenly across streaming compile steps (max ~600ms between lines so logs never go silent!)
  const totalFiles = sources.length;
  const overheadMs = 850;
  const buildBudgetMs = Math.max(600, est.totalSec * 1000 - overheadMs);
  const perFileMs = Math.max(40, Math.min(600, Math.round(buildBudgetMs / Math.max(1, totalFiles))));
  const netProf = sys.hardware?.netProfile;
  const maxMBps = netProf?.online === false ? 0 : (netProf?.maxDownMBps ?? netProf?.maxMBps ?? mirror.baseMBps ?? 64);
  const effMBps = Math.max(0.05, Math.min(mirror.baseMBps || 64, maxMBps));
  const latOverhead = Math.min(4000, Math.round((netProf?.latencyMs || 14) * 3));
  const fetchTotalMs = Math.max(200, Math.min(20000, Math.round(((recipe.sizeKB / 1024) / effMBps) * 1000) + latOverhead));
  const fetchStepMs = Math.max(20, Math.round(fetchTotalMs / 12));
  const checkAbort = () => { if (signal.aborted) throw new Error('SIGINT'); };
  const buildStart = Date.now();

  try {
    // Enforce VM network connectivity
    if (sys.network && !sys.network.isOnline()) {
      log(red(`eth: failed to fetch ${recipe.name}-${recipe.version}: network unreachable (${netProf?.label || 'offline'})`));
      return { ok: false, error: 'network unreachable' };
    }

    // Stage 1: fetch with progress bar capped by VM link speed
    const netDesc = netProf ? `${netProf.speedLabel}, ${netProf.latencyMs}ms${netProf.lossPct > 0 ? `, ${netProf.lossPct}% loss` : ''}` : '1Gb/s';
    log(`${bold(cyan('>>>'))} Fetching ${recipe.name}-${recipe.version} from ${mirror.host} (${mirror.region}, ${netDesc})...`);
    log(gray(`    Estimated build time: ${formatDuration(est.totalSec)}  (work=${recipe.work}, -j${est.usedJobs}, ${sys.hardware.cpu.cores}C/${sys.hardware.cpu.threads}T @ ${(sys.hardware.cpu.baseMhz / 1000).toFixed(1)}GHz, ${sys.hardware.memory.totalMB >= 1024 ? Math.round(sys.hardware.memory.totalMB / 1024 * 10) / 10 + 'G' : sys.hardware.memory.totalMB + 'M'} RAM, ${est.transport}, diskFactor=${est.diskFactor}x, cache=${sys.hardware?.ioOptions?.cache || 'writeback'})`));
    if (sys.hardware.memory.totalMB <= 1024 && recipe.work >= 20) {
      log(yellow(`    ! Low RAM (${sys.hardware.memory.totalMB} MB): heavy swapping expected during compilation (OOM possible without swap).`));
    }
    const totalSteps = 12;
    for (let s = 1; s <= totalSteps; s++) {
      checkAbort();
      const pct = Math.round((s / totalSteps) * 100);
      const bar = renderBar(s / totalSteps, 28, '#', '-', '\x1b[32m');
      const curKB = Math.round((recipe.sizeKB * s) / totalSteps);
      const speedMBs = (effMBps * (0.85 + Math.random() * 0.22)).toFixed(1);
      if (tty) tty.write(`\r\x1b[2K  ${recipe.name}-${recipe.version}.tar.xz [${bar}] ${String(pct).padStart(3)}%  ${curKB}/${recipe.sizeKB} KiB  ${speedMBs} MB/s`);
      await sleep(fetchStepMs, sys);
    }
    if (tty) tty.writeln('');
    logLines.push(`  fetched ${recipe.sizeKB} KiB from ${mirror.host}`);

    // Stage 2: checksum
    checkAbort();
    log(`${bold(cyan('>>>'))} Verifying SHA256 checksum...`);
    await sleep(60, sys);
    logV(`  sha256sum -c: ${recipe.sha256}  ${recipe.name}-${recipe.version}.tar.xz`);
    log(`  ${green('OK')} ${recipe.name}-${recipe.version}.tar.xz`);

    // Stage 3: unpack
    checkAbort();
    log(`${bold(cyan('>>>'))} Unpacking ${recipe.name}-${recipe.version}.tar.xz into /var/tmp/eth/${recipe.name}-${recipe.version}`);
    for (const f of sources.slice(0, verbose ? Math.min(sources.length, 40) : 0)) {
      logV(`  x ${recipe.name}-${recipe.version}/${f}`);
    }
    await sleep(80, sys);

    // Stage 4: patch
    checkAbort();
    log(`${bold(cyan('>>>'))} Applying Aethxl source patches (USE="${useFlags.join(' ')}")...`);
    await sleep(60, sys);

    // Spawn compiler worker processes visible in htop/btop/iotop/ps/top
    const isCpp = sources.some((s) => /\.(cc|cpp|cxx)$/.test(s));
    const compilerName = recipe.buildSystem === 'cargo' ? 'rustc' : recipe.buildSystem === 'python' ? 'python3' : isCpp ? 'g++' : 'cc1';
    for (let j = 0; j < Math.min(numJobs, 8); j++) {
      const p = sys.procs.spawn({
        ppid: 410,
        user: 'root',
        cmd: `${compilerName} ${cflags} -o ${sources[j % sources.length]}.o`,
        state: 'R',
        cpu: 45 + Math.random() * 35,
        targetCpu: 72,
        memKB: 84000 + Math.round((recipe.work || 10) * 900) + Math.round(Math.random() * 24000),
        readKBs: 240 + Math.round(Math.random() * 260),
        writeKBs: 140 + Math.round(Math.random() * 200),
        tty: tty?.name || 'tty1',
      });
      spawnedPids.push(p.pid);
    }

    // Stage 5: configure
    checkAbort();
    log(`${bold(cyan('>>>'))} Configuring (${recipe.buildSystem}, -j${numJobs})...`);
    if (recipe.buildSystem === 'autotools') {
      log(`  checking build system type... x86_64-aethxl-linux-gnu`);
      log(`  checking for gcc... gcc`);
      log(`  checking whether the C compiler works... yes`);
      log(`  checking for C compiler flags... ${cflags}`);
      logV(`  checking for pkg-config... /usr/bin/pkg-config`);
      logV(`  checking for ncursesw... ${useFlags.includes('ncurses') ? 'yes' : 'no'}`);
      logV(`  checking for openssl... ${useFlags.includes('ssl') ? 'yes' : 'no'}`);
      log(`  configure: creating ./config.status`);
      log(`  config.status: creating Makefile`);
    } else if (recipe.buildSystem === 'cmake') {
      log(`  -- The C/CXX compiler identification is GNU 14.2.0`);
      log(`  -- Detecting C/CXX compile features - done`);
      log(`  -- Build type: Release (flags: ${cflags})`);
      log(`  -- Configuring done (0.8s)`);
      log(`  -- Generating done (0.3s)`);
    } else if (recipe.buildSystem === 'meson') {
      log(`  The Meson build system`);
      log(`  Project name: ${recipe.name}  Project version: ${recipe.version}`);
      log(`  C compiler for the host machine: cc (gcc 14.2.0)`);
      log(`  Build targets in project: ${Math.max(2, Math.round(totalFiles / 6))}`);
    } else if (recipe.buildSystem === 'cargo') {
      log(`  Locking dependencies for ${recipe.name} v${recipe.version}`);
      log(`   Downloaded ${totalFiles} crate units (cached)`);
    } else if (recipe.buildSystem === 'python') {
      log(`  Building wheel for ${recipe.name} (pyproject.toml)`);
    } else {
      log(`  Using Makefile with CFLAGS="${cflags}" MAKEFLAGS="-j${numJobs}"`);
    }
    await sleep(110, sys);

    // Stage 6: build — streams continuously with NO long silences
    checkAbort();
    log(`${bold(cyan('>>>'))} Compiling ${recipe.name}-${recipe.version} (${totalFiles} translation units, Ctrl+C to abort)...`);

    // Low-RAM OOM killer simulation: if RAM < 768 MB with no swap and heavy build, kill compiler worker
    const totalMemMB = Number(sys.hardware?.memory?.totalMB) || 16384;
    const swapMB = Number(sys.swapMB) || 0;
    if (totalMemMB < 768 && swapMB < 512 && recipe.work >= 50) {
      await sleep(180, sys);
      const victimPid = spawnedPids[0] || 420;
      const oomMsg = `Out of memory: Killed process ${victimPid} (${compilerName}) total-vm:${Math.round(totalMemMB * 1.4)}MB, anon-rss:${Math.round(totalMemMB * 0.85)}MB`;
      if (sys.kernel?.log) sys.kernel.log((Date.now() - sys.bootTime) / 1000, oomMsg);
      log(red(`  ${compilerName}: fatal error: Killed signal terminated program cc1plus`));
      log(red(`  [kernel] ${oomMsg}`));
      log(yellow(`  Hint: increase VM RAM or add swap space, or retry with --jobs=1.`));
      cleanupProcs();
      return { ok: false, error: 'OOM killed compiler process (low RAM)' };
    }

    if (recipe.name === 'broken-demo') {
      await sleep(180);
      log(`  CC      src/fail.c`);
      const errLine = `src/fail.c:14:5: error: 'undefined_symbol' undeclared (first use in this function)`;
      log(red(errLine));
      log(red(`make: *** [Makefile:22: src/fail.o] Error 1`));
      const logPath = `/var/log/eth/${recipe.name}-${Date.now()}.log`;
      sys.vfs.writeFile(logPath, logLines.join('\n') + '\n', null, '/');
      cleanupProcs();
      return { ok: false, error: `build failed (see ${logPath})`, logPath };
    }

    let warningCount = 0;
    for (let i = 0; i < totalFiles; i++) {
      checkAbort();
      const file = sources[i];
      const obj = file.replace(/\.(c|cc|cpp|cxx|rs|go|py|pl)$/, '.o');
      const pct = Math.round(((i + 1) / totalFiles) * 100);
      const cc = /\.(cc|cpp|cxx)$/.test(file) ? 'g++' : 'gcc';
      const elapsedSec = (Date.now() - buildStart) / 1000;
      const etaSec = Math.max(0, Math.round(((totalFiles - (i + 1)) * perFileMs) / 1000));

      const workerPid = spawnedPids[i % Math.max(1, spawnedPids.length)];
      if (workerPid) {
        sys.procs.update(workerPid, {
          cmd: `${cc} ${cflags} -c ${file} -o ${obj}`,
          cpu: 55 + Math.random() * 38,
        });
      }

      if (verbose && recipe.buildSystem !== 'cargo' && recipe.buildSystem !== 'python') {
        log(`  ${fullCompilerCommand({ compiler: cc, cflags, recipe, file, obj, useFlags })}`);
      } else if (recipe.buildSystem === 'cmake') {
        log(`  [${String(pct).padStart(3)}%] Building ${cc === 'g++' ? 'CXX' : 'C'} object CMakeFiles/${recipe.name}.dir/${obj}`);
      } else if (recipe.buildSystem === 'meson') {
        log(`  [${i + 1}/${totalFiles}] Compiling ${cc === 'g++' ? 'C++' : 'C'} object ${recipe.name}.p/${file}.o`);
      } else if (recipe.buildSystem === 'cargo') {
        const mod = file.split('/')[1] || recipe.name;
        log(`   ${green('Compiling')} ${mod} v${recipe.version} (/var/tmp/eth/${recipe.name}/${file})`);
      } else if (recipe.buildSystem === 'python') {
        log(`  copying ${file} -> build/lib/${recipe.name}/${file}`);
      } else {
        log(`  ${cc === 'g++' ? 'CXX' : 'CC '} [${String(pct).padStart(3)}%] ${cflags.split(' ')[0]} ${file} -o ${obj}`);
      }

      if (recipe.warning && i === Math.floor(totalFiles * 0.55)) {
        log(`  ${yellow(recipe.warning)}`);
        warningCount++;
      } else if (totalFiles >= 14 && (i === Math.floor(totalFiles * 0.33) || (totalFiles >= 30 && i % 47 === 19))) {
        const tmpl = WARN_TEMPLATES[(i + recipe.name.length) % WARN_TEMPLATES.length];
        log(`  ${yellow(tmpl(file, 48 + ((i * 37) % 412)))}`);
        warningCount++;
      }

      // Periodic ETA heartbeat for longer builds
      if (totalFiles >= 60 && i > 0 && i % 25 === 0) {
        log(gray(`  --- progress: ${i + 1}/${totalFiles} (${pct}%) elapsed ${formatDuration(elapsedSec)} ETA ${formatDuration(etaSec)} ---`));
      }

      await sleep(perFileMs, sys);
    }

    if (recipe.buildSystem === 'cargo') {
      log(`    ${green('Finished')} \`release\` profile [optimized] target(s)`);
    } else if (recipe.buildSystem === 'python') {
      log(`  Successfully built ${recipe.name}-${recipe.version}-py3-none-any.whl`);
    } else if (verbose) {
      log(`  gcc ${cflags} -o ${recipe.name} ${sources.slice(0, 6).map((s) => s.replace(/\.(c|cc|cpp|cxx|rs|go|py|pl)$/, '.o')).join(' ')} ${totalFiles > 6 ? '...' : ''} -Wl,-O1 -Wl,--as-needed`);
    } else if (recipe.buildSystem === 'cmake') {
      log(`  [100%] Linking ${isCpp ? 'CXX' : 'C'} executable ${recipe.name}`);
    } else if (recipe.buildSystem === 'meson') {
      log(`  [${totalFiles}/${totalFiles}] Linking target ${recipe.name}`);
    } else {
      log(`  LD      ${recipe.name}${warningCount ? gray(` (${warningCount} warning${warningCount > 1 ? 's' : ''})`) : ''}`);
    }

    // Stage 7: test
    checkAbort();
    log(`${bold(cyan('>>>'))} Running test suite...`);
    await sleep(Math.max(80, Math.min(400, Math.round(est.totalSec * 20))), sys);
    log(`  ${green('PASS')} all ${Math.max(4, Math.round(totalFiles * 0.7))} checks passed`);

    // Stage 8: install & strip
    checkAbort();
    log(`${bold(cyan('>>>'))} Installing ${recipe.name}-${recipe.version} to /`);
    for (const f of recipe.files) logV(`  install -m755 -D ${f} ${f}`);
    await sleep(70, sys);
    log(`${bold(cyan('>>>'))} Stripping debug symbols from ELF binaries...`);
    await sleep(60, sys);
    const totalElapsed = (Date.now() - buildStart) / 1000;
    log(`${bold(green('>>>'))} Completed ${recipe.name}-${recipe.version} in ${formatDuration(totalElapsed)} (${totalFiles} files, work=${recipe.work}, -j${numJobs})`);

    cleanupProcs();
    return { ok: true, logPath: null, logLines, fileCount: totalFiles, warningCount, estimatedSec: est.totalSec, elapsedSec: totalElapsed };
  } catch (err) {
    cleanupProcs();
    if (err.message === 'SIGINT') {
      log(yellow(`\n>>> Interrupted by SIGINT! Rolling back ${recipe.name}-${recipe.version}...`));
      log(gray(`  * Removed temporary build dir /var/tmp/eth/${recipe.name}-${recipe.version}`));
      log(gray(`  * Released /var/db/eth/lock`));
      return { ok: false, aborted: true, error: 'interrupted by user' };
    }
    const logPath = `/var/log/eth/${recipe.name}-${Date.now()}.log`;
    sys.vfs.writeFile(logPath, logLines.join('\n') + `\nERROR: ${err.message}\n`, null, '/');
    return { ok: false, error: err.message, logPath };
  }
}
