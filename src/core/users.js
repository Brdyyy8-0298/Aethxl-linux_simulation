// User, group, shadow, and doas (/etc/doas.conf) management backed by /etc/passwd, /etc/shadow, /etc/group

export function hashPassword(password, salt = 'ax1') {
  if (!password) return '';
  // Deterministic lightweight salted hash (browser + Node compatible, no external deps)
  let h1 = 0xdeadbeef ^ salt.length;
  let h2 = 0x41c6ce57 ^ password.length;
  const input = `${salt}:${password}:aethxl`;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `$ax$${salt}$${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export class UserManager {
  constructor(vfs) {
    this.vfs = vfs;
  }

  _readLines(path) {
    try {
      return this.vfs.readFile(path, null, '/').split('\n').filter(Boolean);
    } catch {
      return [];
    }
  }

  listUsers() {
    return this._readLines('/etc/passwd').map((line) => {
      const [name, pass, uid, gid, gecos, home, shell] = line.split(':');
      return { name, pass, uid: Number(uid), gid: Number(gid), gecos, home, shell };
    });
  }

  listGroups() {
    return this._readLines('/etc/group').map((line) => {
      const [name, pass, gid, members] = line.split(':');
      return {
        name,
        pass,
        gid: Number(gid),
        members: members ? members.split(',').filter(Boolean) : [],
      };
    });
  }

  _listShadow() {
    return this._readLines('/etc/shadow').map((line) => {
      const [name, hash, ...rest] = line.split(':');
      return { name, hash: hash ?? '', rest: rest.join(':') };
    });
  }

  getUser(nameOrUid) {
    const users = this.listUsers();
    if (typeof nameOrUid === 'number') return users.find((u) => u.uid === nameOrUid) || null;
    const u = users.find((x) => x.name === nameOrUid);
    if (!u) return null;
    const groups = this.listGroups()
      .filter((g) => g.gid === u.gid || g.members.includes(u.name))
      .map((g) => g.gid);
    return { ...u, groups };
  }

  getGroup(nameOrGid) {
    const groups = this.listGroups();
    if (typeof nameOrGid === 'number') return groups.find((g) => g.gid === nameOrGid) || null;
    return groups.find((g) => g.name === nameOrGid) || null;
  }

  uidToName(uid) {
    const u = this.getUser(Number(uid));
    return u ? u.name : String(uid);
  }

  gidToName(gid) {
    const g = this.getGroup(Number(gid));
    return g ? g.name : String(gid);
  }

  verifyPassword(username, password) {
    const shadow = this._listShadow().find((s) => s.name === username);
    if (!shadow) return false;
    if (shadow.hash === '' || shadow.hash === undefined) return true; // empty password allowed (Live ISO root)
    if (shadow.hash === '!' || shadow.hash === '*') return false;
    if (shadow.hash.startsWith('$ax$')) {
      const parts = shadow.hash.split('$');
      const salt = parts[2] || 'ax1';
      return hashPassword(password, salt) === shadow.hash;
    }
    return shadow.hash === password;
  }

  hasPassword(username) {
    const shadow = this._listShadow().find((s) => s.name === username);
    return Boolean(shadow && shadow.hash && shadow.hash !== '!' && shadow.hash !== '*');
  }

  setPassword(username, password) {
    const entries = this._listShadow();
    const idx = entries.findIndex((s) => s.name === username);
    const hash = password === '' ? '' : hashPassword(password, username.slice(0, 3) + '7');
    if (idx >= 0) {
      entries[idx].hash = hash;
    } else {
      entries.push({ name: username, hash, rest: '20080:0:99999:7:::' });
    }
    this.vfs.writeFile(
      '/etc/shadow',
      entries.map((e) => `${e.name}:${e.hash}:${e.rest || '20080:0:99999:7:::'}`).join('\n') + '\n',
      null,
      '/',
      { mode: 0o640 }
    );
  }

  addUser({ name, password = '', shell = '/bin/sh', home = null, gecos = '', createHome = true, groups = [] }) {
    if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(name)) {
      throw new Error(`invalid username: '${name}'`);
    }
    const users = this.listUsers();
    if (users.some((u) => u.name === name)) throw new Error(`user '${name}' already exists`);
    const usedUids = new Set(users.map((u) => u.uid));
    let uid = 1000;
    while (usedUids.has(uid)) uid++;
    const gid = uid;
    const userHome = home || `/home/${name}`;

    // Add group
    const allGroups = this.listGroups();
    if (!allGroups.some((g) => g.name === name)) {
      allGroups.push({ name, pass: 'x', gid, members: [] });
    }
    for (const gname of groups) {
      const grp = allGroups.find((g) => g.name === gname);
      if (grp && !grp.members.includes(name)) grp.members.push(name);
    }
    this._saveGroups(allGroups);

    // Add passwd entry
    users.push({ name, pass: 'x', uid, gid, gecos, home: userHome, shell });
    this._saveUsers(users);
    this.setPassword(name, password);

    if (createHome) {
      this.vfs.mkdir(userHome, null, '/', { parents: true, mode: 0o755 });
      this.vfs.chown(userHome, uid, gid, null, '/');
      if (!this.vfs.exists(`${userHome}/.profile`, '/')) {
        this.vfs.writeFile(`${userHome}/.profile`, 'source /etc/profile\n', null, '/', { mode: 0o644 });
        this.vfs.chown(`${userHome}/.profile`, uid, gid, null, '/');
      }
      if (!this.vfs.exists(`${userHome}/.vimrc`, '/')) {
        this.vfs.writeFile(`${userHome}/.vimrc`, 'set number\nsyntax on\nset tabstop=4\nset shiftwidth=4\nset expandtab\n', null, '/', { mode: 0o644 });
        this.vfs.chown(`${userHome}/.vimrc`, uid, gid, null, '/');
      }
      if (!this.vfs.exists(`${userHome}/.keybinds`, '/')) {
        this.vfs.writeFile(`${userHome}/.keybinds`, '# User keybinds\nbind "\\M-w" unix-word-rubout\n', null, '/', { mode: 0o644 });
        this.vfs.chown(`${userHome}/.keybinds`, uid, gid, null, '/');
      }
    }
    return this.getUser(name);
  }

  deleteUser(name, removeHome = false) {
    if (name === 'root') throw new Error('cannot delete root user');
    const user = this.getUser(name);
    if (!user) throw new Error(`user '${name}' does not exist`);
    this._saveUsers(this.listUsers().filter((u) => u.name !== name));
    const shadow = this._listShadow().filter((s) => s.name !== name);
    this.vfs.writeFile('/etc/shadow', shadow.map((e) => `${e.name}:${e.hash}:${e.rest}`).join('\n') + '\n', null, '/');
    const groups = this.listGroups()
      .filter((g) => g.name !== name)
      .map((g) => ({ ...g, members: g.members.filter((m) => m !== name) }));
    this._saveGroups(groups);
    if (removeHome && this.vfs.exists(user.home, '/')) {
      this.vfs.unlink(user.home, null, '/', { recursive: true });
    }
  }

  addGroup(name) {
    if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(name)) throw new Error(`invalid group name: '${name}'`);
    const groups = this.listGroups();
    if (groups.some((g) => g.name === name)) throw new Error(`group '${name}' already exists`);
    let gid = 1001;
    const used = new Set(groups.map((g) => g.gid));
    while (used.has(gid)) gid++;
    groups.push({ name, pass: 'x', gid, members: [] });
    this._saveGroups(groups);
    return gid;
  }

  addUserToGroup(username, groupname) {
    const groups = this.listGroups();
    const g = groups.find((x) => x.name === groupname);
    if (!g) throw new Error(`group '${groupname}' does not exist`);
    if (!g.members.includes(username)) g.members.push(username);
    this._saveGroups(groups);
  }

  canSudo(username) {
    if (username === 'root') return true;
    const u = this.getUser(username);
    if (!u) return false;
    if (this.vfs.exists('/etc/sudoers', '/')) {
      try {
        const raw = this.vfs.readFile('/etc/sudoers', null, '/');
        for (const line of raw.split('\n')) {
          const t = line.replace(/#.*$/, '').trim();
          if (!t) continue;
          if (t.startsWith(`${username} `)) return true;
          if (t.startsWith('%')) {
            const gname = t.slice(1).split(/\s+/)[0];
            const grp = this.getGroup(gname);
            if (grp && (grp.members.includes(username) || u.gid === grp.gid)) return true;
          }
        }
      } catch {}
    }
    const wheel = this.getGroup('wheel');
    return Boolean(wheel && (wheel.members.includes(username) || u.gid === wheel.gid));
  }

  parseDoasConf(content = null) {
    let raw = content;
    if (raw === null) {
      try { raw = this.vfs.readFile('/etc/doas.conf', null, '/'); } catch { return []; }
    }
    const rules = [];
    const lines = raw.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].replace(/#.*$/, '').trim();
      if (!line) continue;
      const tokens = line.split(/\s+/);
      const action = tokens[0];
      if (action !== 'permit' && action !== 'deny') {
        return { error: `doas: syntax error on line ${i + 1}: expected 'permit' or 'deny'` };
      }
      const rule = {
        action,
        nopass: false,
        persist: false,
        keepenv: false,
        nolog: false,
        identity: null,
        target: 'root',
        cmd: null,
        args: null,
        lineNo: i + 1,
      };
      let j = 1;
      while (j < tokens.length) {
        const t = tokens[j];
        if (t === 'nopass') { rule.nopass = true; j++; }
        else if (t === 'persist') { rule.persist = true; j++; }
        else if (t === 'keepenv') { rule.keepenv = true; j++; }
        else if (t === 'nolog') { rule.nolog = true; j++; }
        else if (t === 'setenv') { j += 2; /* skip { ... } simplified */ }
        else if (!rule.identity) { rule.identity = t; j++; }
        else if (t === 'as' && tokens[j + 1]) { rule.target = tokens[j + 1]; j += 2; }
        else if (t === 'cmd' && tokens[j + 1]) {
          rule.cmd = tokens[j + 1];
          j += 2;
          if (tokens[j] === 'args') {
            rule.args = tokens.slice(j + 1);
            j = tokens.length;
          }
        } else {
          j++;
        }
      }
      if (!rule.identity) {
        return { error: `doas: syntax error on line ${i + 1}: missing identity` };
      }
      rules.push(rule);
    }
    return rules;
  }

  checkDoas(username, targetName = 'root', cmdName = null, cmdArgs = []) {
    if (username === 'root') {
      return { allowed: true, nopass: true, persist: false, keepenv: true };
    }
    const user = this.getUser(username);
    if (!user) return { allowed: false, reason: 'unknown user' };
    const parsed = this.parseDoasConf();
    if (parsed && parsed.error) return { allowed: false, reason: parsed.error };
    const rules = Array.isArray(parsed) ? parsed : [];

    // OpenDoas: last matching rule wins
    let matched = null;
    for (const r of rules) {
      let idMatch = false;
      if (r.identity.startsWith(':')) {
        const gname = r.identity.slice(1);
        const grp = this.getGroup(gname);
        idMatch = Boolean(grp && (grp.members.includes(username) || user.gid === grp.gid));
      } else {
        idMatch = r.identity === username;
      }
      if (!idMatch) continue;
      if (r.target && r.target !== targetName && r.target !== '*') continue;
      if (r.cmd && cmdName) {
        const baseCmd = r.cmd.includes('/') ? r.cmd.slice(r.cmd.lastIndexOf('/') + 1) : r.cmd;
        const baseReq = cmdName.includes('/') ? cmdName.slice(cmdName.lastIndexOf('/') + 1) : cmdName;
        if (r.cmd !== cmdName && baseCmd !== baseReq) continue;
      } else if (r.cmd && !cmdName) {
        continue;
      }
      if (r.args && r.args.length > 0) {
        const same = r.args.length === cmdArgs.length && r.args.every((a, idx) => a === cmdArgs[idx]);
        if (!same) continue;
      }
      matched = r;
    }

    if (!matched || matched.action !== 'permit') {
      return { allowed: false, reason: 'Permission denied' };
    }
    return {
      allowed: true,
      nopass: matched.nopass,
      persist: matched.persist,
      keepenv: matched.keepenv,
    };
  }

  hasDoasPersist(username, ttyName = 'tty1') {
    if (!this._doasPersist) this._doasPersist = new Map();
    const key = `${username}@${ttyName}`;
    const exp = this._doasPersist.get(key) || 0;
    return Date.now() < exp;
  }

  setDoasPersist(username, ttyName = 'tty1', ttlMs = 5 * 60 * 1000) {
    if (!this._doasPersist) this._doasPersist = new Map();
    this._doasPersist.set(`${username}@${ttyName}`, Date.now() + ttlMs);
  }

  clearDoasPersist(username, ttyName = 'tty1') {
    if (this._doasPersist) this._doasPersist.delete(`${username}@${ttyName}`);
  }

  migrateSudoersToDoas() {
    const hasDoas = this.vfs.exists('/etc/doas.conf', '/');
    const hasSudoers = this.vfs.exists('/etc/sudoers', '/');
    if (hasDoas) return false;
    const lines = [
      '# /etc/doas.conf - Aethxl OpenDoas configuration',
      '# Syntax: permit|deny [nopass] [persist] [keepenv] <user|:group> [as <target>] [cmd <command>]',
      'permit persist :wheel',
    ];
    if (hasSudoers) {
      try {
        const old = this.vfs.readFile('/etc/sudoers', null, '/');
        for (const raw of old.split('\n')) {
          const l = raw.trim();
          if (!l || l.startsWith('#') || l.startsWith('root ') || l.startsWith('%wheel ')) continue;
          if (l.startsWith('%')) {
            const g = l.slice(1).split(/\s+/)[0];
            lines.push(`permit persist :${g}`);
          } else {
            const u = l.split(/\s+/)[0];
            if (/^[a-z_][a-z0-9_-]*$/.test(u)) lines.push(`permit persist ${u}`);
          }
        }
        this.vfs.unlink('/etc/sudoers', null, '/');
      } catch {}
    }
    try {
      if (this.vfs.exists('/etc/sudoers.d', '/')) {
        this.vfs.unlink('/etc/sudoers.d', null, '/', { recursive: true });
      }
    } catch {}
    this.vfs.seedFile('/etc/doas.conf', lines.join('\n') + '\n', 0o600);
    return true;
  }

  _saveUsers(users) {
    this.vfs.writeFile(
      '/etc/passwd',
      users.map((u) => `${u.name}:${u.pass}:${u.uid}:${u.gid}:${u.gecos || ''}:${u.home}:${u.shell}`).join('\n') + '\n',
      null,
      '/',
      { mode: 0o644 }
    );
  }

  _saveGroups(groups) {
    this.vfs.writeFile(
      '/etc/group',
      groups.map((g) => `${g.name}:${g.pass}:${g.gid}:${g.members.join(',')}`).join('\n') + '\n',
      null,
      '/',
      { mode: 0o644 }
    );
  }
}
