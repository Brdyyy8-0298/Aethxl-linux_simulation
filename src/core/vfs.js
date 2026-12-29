// POSIX-like Virtual Filesystem with permissions, ownership, symlinks, mounts, and dynamic /proc & /sys

export const S_IFDIR = 0o040000;
export const S_IFREG = 0o100000;
export const S_IFLNK = 0o120000;
export const S_IFCHR = 0o020000;
export const S_IFBLK = 0o060000;

export function normalizePath(p, cwd = '/') {
  if (!p) return cwd || '/';
  const raw = p.startsWith('/') ? p : `${cwd === '/' ? '' : cwd}/${p}`;
  const parts = raw.split('/');
  const stack = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length) stack.pop();
    } else {
      stack.push(part);
    }
  }
  return '/' + stack.join('/');
}

export function dirname(p) {
  const n = normalizePath(p);
  if (n === '/') return '/';
  const idx = n.lastIndexOf('/');
  return idx <= 0 ? '/' : n.slice(0, idx);
}

export function basename(p, suffix = '') {
  const n = normalizePath(p);
  if (n === '/') return '/';
  const b = n.slice(n.lastIndexOf('/') + 1);
  if (suffix && b.endsWith(suffix) && b !== suffix) return b.slice(0, -suffix.length);
  return b;
}

export function formatMode(type, mode) {
  const tc = type === 'dir' ? 'd' : type === 'symlink' ? 'l' : type === 'char' ? 'c' : type === 'block' ? 'b' : '-';
  const bits = [
    mode & 0o400 ? 'r' : '-',
    mode & 0o200 ? 'w' : '-',
    mode & 0o4000 ? (mode & 0o100 ? 's' : 'S') : (mode & 0o100 ? 'x' : '-'),
    mode & 0o040 ? 'r' : '-',
    mode & 0o020 ? 'w' : '-',
    mode & 0o2000 ? (mode & 0o010 ? 's' : 'S') : (mode & 0o010 ? 'x' : '-'),
    mode & 0o004 ? 'r' : '-',
    mode & 0o002 ? 'w' : '-',
    mode & 0o1000 ? (mode & 0o001 ? 't' : 'T') : (mode & 0o001 ? 'x' : '-'),
  ];
  return tc + bits.join('');
}

export class VFSError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export class VFS {
  constructor() {
    this.nodes = new Map();
    this.mounts = [];
    this.dynamicProviders = new Map(); // path -> () => string | string[]
    this.diskQuotaBytes = 0; // 0 = unlimited; set from root VM disk sizeBytes
    this.baseFootprintBytes = 18 * 1024 * 1024; // base OS footprint simulated on root
    this.onChange = null;
    this._dirty = false;
    this._mkdirRaw('/', 0o755, 0, 0);
  }

  setDiskQuota(bytes) {
    this.diskQuotaBytes = Math.max(0, Number(bytes) || 0);
  }

  getDiskUsage() {
    const vfsBytes = this.totalSize('/');
    const totalBytes = this.diskQuotaBytes || (16 * 1024 * 1024 * 1024);
    const base = Math.min(this.baseFootprintBytes, Math.floor(totalBytes * 0.15));
    const usedBytes = vfsBytes + base;
    const availBytes = Math.max(0, totalBytes - usedBytes);
    const usePct = totalBytes > 0 ? Math.min(100, Math.max(usedBytes > 0 ? 1 : 0, Math.round((usedBytes / totalBytes) * 100))) : 0;
    return { totalBytes, usedBytes, availBytes, usePct, vfsBytes, baseBytes: base };
  }

  _checkQuota(resolved, existingSize, newSize, path) {
    if (!this.diskQuotaBytes || this.diskQuotaBytes <= 0) return;
    if (resolved.startsWith('/proc/') || resolved.startsWith('/sys/') || resolved.startsWith('/dev/') || resolved.startsWith('/run/')) return;
    const delta = newSize - existingSize;
    if (delta <= 0) return;
    const { usedBytes, totalBytes } = this.getDiskUsage();
    if (usedBytes + delta > totalBytes) {
      throw new VFSError('ENOSPC', `${path}: No space left on device`);
    }
  }

  _now() {
    return Date.now();
  }

  _markDirty() {
    this._dirty = true;
    if (this.onChange) this.onChange();
  }

  _mkdirRaw(path, mode = 0o755, uid = 0, gid = 0) {
    const now = this._now();
    this.nodes.set(path, {
      type: 'dir',
      mode,
      uid,
      gid,
      size: 4096,
      mtime: now,
      ctime: now,
      atime: now,
      nlink: 2,
      content: '',
      target: '',
      children: new Set(),
    });
  }

  _ensureParentRaw(path, uid = 0, gid = 0) {
    const parent = dirname(path);
    if (!this.nodes.has(parent)) {
      this._ensureParentRaw(parent, uid, gid);
      this._mkdirRaw(parent, 0o755, uid, gid);
      const gp = this.nodes.get(dirname(parent));
      if (gp && gp.type === 'dir') gp.children.add(basename(parent));
    }
    return this.nodes.get(parent);
  }

  seedDir(path, mode = 0o755, uid = 0, gid = 0) {
    const n = normalizePath(path);
    if (this.nodes.has(n)) return;
    const p = this._ensureParentRaw(n, 0, 0);
    this._mkdirRaw(n, mode, uid, gid);
    if (p && p.type === 'dir') {
      p.children.add(basename(n));
      p.nlink++;
    }
  }

  seedFile(path, content = '', mode = 0o644, uid = 0, gid = 0) {
    const n = normalizePath(path);
    const p = this._ensureParentRaw(n, 0, 0);
    const now = this._now();
    const str = String(content);
    this.nodes.set(n, {
      type: 'file',
      mode,
      uid,
      gid,
      size: str.length,
      mtime: now,
      ctime: now,
      atime: now,
      nlink: 1,
      content: str,
      target: '',
      children: null,
    });
    if (p && p.type === 'dir') p.children.add(basename(n));
  }

  seedSymlink(path, target, uid = 0, gid = 0) {
    const n = normalizePath(path);
    const p = this._ensureParentRaw(n, 0, 0);
    const now = this._now();
    this.nodes.set(n, {
      type: 'symlink',
      mode: 0o777,
      uid,
      gid,
      size: target.length,
      mtime: now,
      ctime: now,
      atime: now,
      nlink: 1,
      content: '',
      target,
      children: null,
    });
    if (p && p.type === 'dir') p.children.add(basename(n));
  }

  seedDevice(path, type = 'char', mode = 0o666, rdev = '1,3', uid = 0, gid = 0) {
    const n = normalizePath(path);
    const p = this._ensureParentRaw(n, 0, 0);
    const now = this._now();
    this.nodes.set(n, {
      type,
      mode,
      uid,
      gid,
      size: 0,
      rdev,
      mtime: now,
      ctime: now,
      atime: now,
      nlink: 1,
      content: '',
      target: '',
      children: null,
    });
    if (p && p.type === 'dir') p.children.add(basename(n));
  }

  registerDynamic(path, handler) {
    const n = normalizePath(path);
    const parent = dirname(n);
    if (!this.nodes.has(parent)) this.seedDir(parent, 0o555, 0, 0);
    const p = this.nodes.get(parent);
    if (p && p.type === 'dir') p.children.add(basename(n));
    this.dynamicProviders.set(n, handler);
  }

  registerDynamicDir(path, listHandler) {
    const n = normalizePath(path);
    this.dynamicProviders.set(n, { isDir: true, list: listHandler });
    const parent = dirname(n);
    if (n !== '/' && this.nodes.has(parent)) {
      this.nodes.get(parent).children.add(basename(n));
    }
  }

  addMount(mount) {
    const idx = this.mounts.findIndex((m) => m.target === mount.target);
    if (idx >= 0) this.mounts[idx] = mount;
    else this.mounts.push(mount);
    this._markDirty();
  }

  removeMount(target) {
    const n = normalizePath(target);
    const idx = this.mounts.findIndex((m) => m.target === n);
    if (idx >= 0) {
      this.mounts.splice(idx, 1);
      this._markDirty();
      return true;
    }
    return false;
  }

  resolve(path, cwd = '/', followLast = true, depth = 0) {
    if (depth > 20) throw new VFSError('ELOOP', `Too many levels of symbolic links: ${path}`);
    const abs = normalizePath(path, cwd);
    if (abs === '/') return '/';
    const parts = abs.split('/').filter(Boolean);
    let cur = '';
    for (let i = 0; i < parts.length; i++) {
      const next = cur + '/' + parts[i];
      const node = this.nodes.get(next);
      const isLast = i === parts.length - 1;
      if (node && node.type === 'symlink' && (!isLast || followLast)) {
        const target = node.target.startsWith('/')
          ? node.target
          : normalizePath(node.target, cur || '/');
        const rest = parts.slice(i + 1).join('/');
        const combined = rest ? `${target}/${rest}` : target;
        return this.resolve(combined, '/', true, depth + 1);
      }
      cur = next;
    }
    return cur || '/';
  }

  _getNode(path, cwd = '/', followLast = true) {
    const resolved = this.resolve(path, cwd, followLast);
    const dyn = this.dynamicProviders.get(resolved);
    if (dyn) {
      if (typeof dyn === 'function') {
        const content = String(dyn() ?? '');
        return {
          path: resolved,
          node: {
            type: 'file',
            mode: 0o444,
            uid: 0,
            gid: 0,
            size: content.length,
            mtime: this._now(),
            ctime: this._now(),
            atime: this._now(),
            nlink: 1,
            content,
            target: '',
            children: null,
            dynamic: true,
          },
        };
      }
      if (dyn.isDir) {
        const items = dyn.list();
        return {
          path: resolved,
          node: {
            type: 'dir',
            mode: 0o555,
            uid: 0,
            gid: 0,
            size: 0,
            mtime: this._now(),
            ctime: this._now(),
            atime: this._now(),
            nlink: 2,
            content: '',
            target: '',
            children: new Set(items),
            dynamic: true,
          },
        };
      }
    }
    const node = this.nodes.get(resolved);
    if (!node) return null;
    return { path: resolved, node };
  }

  checkPerm(node, user, want) {
    // user = { uid, gid, groups: [] }
    if (!user || user.uid === 0) {
      if (want & 1) {
        if (node.type === 'dir') return true;
        return (node.mode & 0o111) !== 0;
      }
      return true;
    }
    let mask = 0;
    if (node.uid === user.uid) {
      mask = (node.mode >> 6) & 7;
    } else if (node.gid === user.gid || (user.groups && user.groups.includes(node.gid))) {
      mask = (node.mode >> 3) & 7;
    } else {
      mask = node.mode & 7;
    }
    return (mask & want) === want;
  }

  _checkTraverse(path, user, cwd = '/') {
    if (!user || user.uid === 0) return;
    const abs = this.resolve(path, cwd, true);
    if (abs === '/') return;
    const parts = abs.split('/').filter(Boolean);
    let cur = '';
    for (let i = 0; i < parts.length - 1; i++) {
      cur += '/' + parts[i];
      const entry = this._getNode(cur, '/', true);
      if (!entry) throw new VFSError('ENOENT', `No such file or directory: ${path}`);
      if (entry.node.type !== 'dir') throw new VFSError('ENOTDIR', `Not a directory: ${cur}`);
      if (!this.checkPerm(entry.node, user, 1)) throw new VFSError('EACCES', `Permission denied: ${path}`);
    }
  }

  exists(path, cwd = '/') {
    try {
      return this._getNode(path, cwd, true) !== null || this._getNode(path, cwd, false) !== null;
    } catch {
      return false;
    }
  }

  stat(path, cwd = '/', followLast = true) {
    const entry = this._getNode(path, cwd, followLast);
    if (!entry) throw new VFSError('ENOENT', `No such file or directory: ${path}`);
    return { path: entry.path, ...entry.node };
  }

  lstat(path, cwd = '/') {
    return this.stat(path, cwd, false);
  }

  isDir(path, cwd = '/') {
    try {
      const e = this._getNode(path, cwd, true);
      return Boolean(e && e.node.type === 'dir');
    } catch {
      return false;
    }
  }

  readFile(path, user = null, cwd = '/') {
    this._checkTraverse(path, user, cwd);
    const entry = this._getNode(path, cwd, true);
    if (!entry) throw new VFSError('ENOENT', `${path}: No such file or directory`);
    if (entry.node.type === 'dir') throw new VFSError('EISDIR', `${path}: Is a directory`);
    if (entry.path === '/dev/null') return '';
    if (entry.path === '/dev/zero') return '';
    if (entry.path === '/dev/urandom' || entry.path === '/dev/random') {
      let s = '';
      for (let i = 0; i < 64; i++) s += String.fromCharCode(33 + Math.floor(Math.random() * 93));
      return s;
    }
    if (!this.checkPerm(entry.node, user, 4)) {
      throw new VFSError('EACCES', `${path}: Permission denied`);
    }
    entry.node.atime = this._now();
    return entry.node.content;
  }

  writeFile(path, content, user = null, cwd = '/', opts = {}) {
    const resolved = this.resolve(path, cwd, true);
    if (resolved === '/dev/null') return;
    if (resolved.startsWith('/proc/') || resolved.startsWith('/sys/')) {
      const dyn = this.dynamicProviders.get(resolved);
      if (dyn) throw new VFSError('EACCES', `${path}: Permission denied (read-only virtual filesystem)`);
    }
    this._checkTraverse(resolved, user, '/');
    const existing = this.nodes.get(resolved);
    const str = String(content ?? '');
    const now = this._now();

    if (existing) {
      if (existing.type === 'dir') throw new VFSError('EISDIR', `${path}: Is a directory`);
      if (!this.checkPerm(existing, user, 2)) {
        throw new VFSError('EACCES', `${path}: Permission denied`);
      }
      const nextLen = opts.append ? (existing.content.length + str.length) : str.length;
      this._checkQuota(resolved, existing.size || 0, nextLen, path);
      if (opts.append) existing.content += str;
      else existing.content = str;
      existing.virtualSparse = false;
      existing.size = existing.content.length;
      existing.mtime = now;
      existing.ctime = now;
      this._markDirty();
      return;
    }

    const parentPath = dirname(resolved);
    const parent = this.nodes.get(parentPath);
    if (!parent) throw new VFSError('ENOENT', `${path}: No such file or directory`);
    if (parent.type !== 'dir') throw new VFSError('ENOTDIR', `${path}: Not a directory`);
    if (!this.checkPerm(parent, user, 2 | 1)) {
      throw new VFSError('EACCES', `${path}: Permission denied`);
    }
    this._checkQuota(resolved, 0, str.length, path);
    const mode = opts.mode ?? 0o644;
    const uid = user ? user.uid : 0;
    const gid = user ? user.gid : 0;
    this.nodes.set(resolved, {
      type: 'file',
      mode,
      uid,
      gid,
      size: str.length,
      mtime: now,
      ctime: now,
      atime: now,
      nlink: 1,
      content: str,
      target: '',
      children: null,
    });
    parent.children.add(basename(resolved));
    parent.mtime = now;
    this._markDirty();
  }

  mkdir(path, user = null, cwd = '/', opts = {}) {
    const abs = normalizePath(path, cwd);
    if (abs === '/') {
      if (opts.parents) return;
      throw new VFSError('EEXIST', `${path}: File exists`);
    }
    if (opts.parents) {
      const parts = abs.split('/').filter(Boolean);
      let cur = '';
      for (const part of parts) {
        cur += '/' + part;
        if (!this.nodes.has(cur)) {
          this._mkdirSingle(cur, user, opts.mode ?? 0o755);
        } else if (this.nodes.get(cur).type !== 'dir') {
          throw new VFSError('ENOTDIR', `${cur}: Not a directory`);
        }
      }
      return;
    }
    this._mkdirSingle(abs, user, opts.mode ?? 0o755);
  }

  _mkdirSingle(abs, user, mode) {
    if (this.nodes.has(abs)) throw new VFSError('EEXIST', `${abs}: File exists`);
    const parentPath = dirname(abs);
    const parent = this.nodes.get(parentPath);
    if (!parent) throw new VFSError('ENOENT', `${abs}: No such file or directory`);
    if (parent.type !== 'dir') throw new VFSError('ENOTDIR', `${parentPath}: Not a directory`);
    if (!this.checkPerm(parent, user, 2 | 1)) {
      throw new VFSError('EACCES', `${abs}: Permission denied`);
    }
    this._mkdirRaw(abs, mode, user ? user.uid : 0, user ? user.gid : 0);
    parent.children.add(basename(abs));
    parent.nlink++;
    parent.mtime = this._now();
    this._markDirty();
  }

  readdir(path, user = null, cwd = '/') {
    this._checkTraverse(path, user, cwd);
    const entry = this._getNode(path, cwd, true);
    if (!entry) throw new VFSError('ENOENT', `${path}: No such file or directory`);
    if (entry.node.type !== 'dir') throw new VFSError('ENOTDIR', `${path}: Not a directory`);
    if (!this.checkPerm(entry.node, user, 4)) {
      throw new VFSError('EACCES', `${path}: Permission denied`);
    }
    return [...entry.node.children].sort();
  }

  unlink(path, user = null, cwd = '/', opts = {}) {
    const abs = this.resolve(path, cwd, false);
    if (abs === '/') throw new VFSError('EPERM', 'cannot remove root directory');
    const node = this.nodes.get(abs);
    if (!node) throw new VFSError('ENOENT', `${path}: No such file or directory`);
    const parentPath = dirname(abs);
    const parent = this.nodes.get(parentPath);
    if (!parent || !this.checkPerm(parent, user, 2 | 1)) {
      throw new VFSError('EACCES', `${path}: Permission denied`);
    }
    // Sticky bit check
    if (user && user.uid !== 0 && (parent.mode & 0o1000) && node.uid !== user.uid && parent.uid !== user.uid) {
      throw new VFSError('EPERM', `${path}: Operation not permitted`);
    }
    if (node.type === 'dir') {
      if (!opts.recursive && !opts.rmdir) throw new VFSError('EISDIR', `${path}: Is a directory`);
      if (node.children.size > 0) {
        if (!opts.recursive) throw new VFSError('ENOTEMPTY', `${path}: Directory not empty`);
        for (const child of [...node.children]) {
          this.unlink(`${abs}/${child}`, user, '/', { recursive: true });
        }
      }
      parent.nlink = Math.max(2, parent.nlink - 1);
    }
    this.nodes.delete(abs);
    parent.children.delete(basename(abs));
    parent.mtime = this._now();
    this._markDirty();
  }

  symlink(target, linkPath, user = null, cwd = '/') {
    const abs = normalizePath(linkPath, cwd);
    const parentPath = dirname(abs);
    const parent = this.nodes.get(parentPath);
    if (!parent) throw new VFSError('ENOENT', `${linkPath}: No such file or directory`);
    if (!this.checkPerm(parent, user, 2 | 1)) throw new VFSError('EACCES', `${linkPath}: Permission denied`);
    if (this.nodes.has(abs)) throw new VFSError('EEXIST', `${linkPath}: File exists`);
    this.seedSymlink(abs, target, user ? user.uid : 0, user ? user.gid : 0);
    this._markDirty();
  }

  readlink(path, cwd = '/') {
    const abs = this.resolve(path, cwd, false);
    const node = this.nodes.get(abs);
    if (!node) throw new VFSError('ENOENT', `${path}: No such file or directory`);
    if (node.type !== 'symlink') throw new VFSError('EINVAL', `${path}: Invalid argument`);
    return node.target;
  }

  chmod(path, mode, user = null, cwd = '/') {
    const abs = this.resolve(path, cwd, true);
    const node = this.nodes.get(abs);
    if (!node) throw new VFSError('ENOENT', `${path}: No such file or directory`);
    if (user && user.uid !== 0 && node.uid !== user.uid) {
      throw new VFSError('EPERM', `${path}: Operation not permitted`);
    }
    node.mode = mode & 0o7777;
    node.ctime = this._now();
    this._markDirty();
  }

  chown(path, uid, gid, user = null, cwd = '/') {
    const abs = this.resolve(path, cwd, true);
    const node = this.nodes.get(abs);
    if (!node) throw new VFSError('ENOENT', `${path}: No such file or directory`);
    if (user && user.uid !== 0) {
      throw new VFSError('EPERM', `${path}: Operation not permitted`);
    }
    if (uid !== null && uid !== undefined) node.uid = uid;
    if (gid !== null && gid !== undefined) node.gid = gid;
    node.ctime = this._now();
    this._markDirty();
  }

  touch(path, user = null, cwd = '/') {
    const abs = this.resolve(path, cwd, true);
    const existing = this.nodes.get(abs);
    if (existing) {
      if (!this.checkPerm(existing, user, 2) && user && user.uid !== 0 && existing.uid !== user.uid) {
        throw new VFSError('EACCES', `${path}: Permission denied`);
      }
      existing.mtime = this._now();
      existing.atime = this._now();
      this._markDirty();
      return;
    }
    this.writeFile(abs, '', user, '/');
  }

  rename(src, dst, user = null, cwd = '/') {
    const sAbs = this.resolve(src, cwd, false);
    let dAbs = normalizePath(dst, cwd);
    const srcNode = this.nodes.get(sAbs);
    if (!srcNode) throw new VFSError('ENOENT', `${src}: No such file or directory`);
    const sParent = this.nodes.get(dirname(sAbs));
    if (!this.checkPerm(sParent, user, 2 | 1)) throw new VFSError('EACCES', `${src}: Permission denied`);
    const dExisting = this.nodes.get(dAbs);
    if (dExisting && dExisting.type === 'dir') {
      dAbs = normalizePath(`${dAbs}/${basename(sAbs)}`);
    }
    const dParent = this.nodes.get(dirname(dAbs));
    if (!dParent) throw new VFSError('ENOENT', `${dst}: No such file or directory`);
    if (!this.checkPerm(dParent, user, 2 | 1)) throw new VFSError('EACCES', `${dst}: Permission denied`);
    if (sAbs === dAbs) return;

    // Move node and descendants if directory
    const toMove = [];
    const prefix = sAbs === '/' ? '/' : sAbs + '/';
    for (const [k, v] of this.nodes.entries()) {
      if (k === sAbs || k.startsWith(prefix)) {
        toMove.push([k, v]);
      }
    }
    for (const [k] of toMove) this.nodes.delete(k);
    for (const [k, v] of toMove) {
      const newKey = k === sAbs ? dAbs : dAbs + k.slice(sAbs.length);
      this.nodes.set(newKey, v);
    }
    sParent.children.delete(basename(sAbs));
    dParent.children.add(basename(dAbs));
    this._markDirty();
  }

  copy(src, dst, user = null, cwd = '/', opts = {}) {
    const sAbs = this.resolve(src, cwd, !opts.noDeref);
    const sNode = this.nodes.get(sAbs);
    if (!sNode) throw new VFSError('ENOENT', `${src}: No such file or directory`);
    let dAbs = normalizePath(dst, cwd);
    const dExisting = this.nodes.get(dAbs);
    if (dExisting && dExisting.type === 'dir') {
      dAbs = normalizePath(`${dAbs}/${basename(sAbs)}`);
    }
    if (sNode.type === 'dir') {
      if (!opts.recursive) throw new VFSError('EISDIR', `${src}: -r not specified; omitting directory`);
      if (!this.nodes.has(dAbs)) this.mkdir(dAbs, user, '/', { mode: sNode.mode });
      for (const child of sNode.children) {
        this.copy(`${sAbs}/${child}`, `${dAbs}/${child}`, user, '/', opts);
      }
      return;
    }
    if (sNode.type === 'symlink' && opts.noDeref) {
      if (this.nodes.has(dAbs)) this.unlink(dAbs, user, '/');
      this.symlink(sNode.target, dAbs, user, '/');
      return;
    }
    const content = this.readFile(sAbs, user, '/');
    if (sNode.virtualSparse) {
      this.reserveVirtualFile(dAbs, sNode.size || 0, user, '/', { mode: sNode.mode });
      return;
    }
    this.writeFile(dAbs, content, user, '/', { mode: sNode.mode });
  }

  // Reserve simulated file size (used by fallocate/truncate/dd) without allocating real browser RAM
  reserveVirtualFile(path, sizeBytes, user = null, cwd = '/', opts = {}) {
    const resolved = this.resolve(path, cwd, true);
    if (resolved === '/dev/null') return;
    this._checkTraverse(resolved, user, '/');
    const existing = this.nodes.get(resolved);
    const targetBytes = Math.max(0, Math.round(Number(sizeBytes) || 0));
    const now = this._now();
    if (existing) {
      if (existing.type === 'dir') throw new VFSError('EISDIR', `${path}: Is a directory`);
      if (!this.checkPerm(existing, user, 2)) throw new VFSError('EACCES', `${path}: Permission denied`);
      this._checkQuota(resolved, existing.size || 0, targetBytes, path);
      existing.size = targetBytes;
      existing.virtualSparse = true;
      existing.content = '';
      existing.mtime = now;
      existing.ctime = now;
      this._markDirty();
      return;
    }
    const parentPath = dirname(resolved);
    const parent = this.nodes.get(parentPath);
    if (!parent) throw new VFSError('ENOENT', `${path}: No such file or directory`);
    if (parent.type !== 'dir') throw new VFSError('ENOTDIR', `${path}: Not a directory`);
    if (!this.checkPerm(parent, user, 2 | 1)) throw new VFSError('EACCES', `${path}: Permission denied`);
    this._checkQuota(resolved, 0, targetBytes, path);
    this.nodes.set(resolved, {
      type: 'file',
      mode: opts.mode ?? 0o644,
      uid: user ? user.uid : 0,
      gid: user ? user.gid : 0,
      size: targetBytes,
      virtualSparse: true,
      mtime: now,
      ctime: now,
      atime: now,
      nlink: 1,
      content: '',
      target: '',
      children: null,
    });
    parent.children.add(basename(resolved));
    parent.mtime = now;
    this._markDirty();
  }

  walk(rootPath = '/', cb) {
    const start = normalizePath(rootPath);
    const visit = (p, depth) => {
      const entry = this._getNode(p, '/', false);
      if (!entry) return;
      cb(entry.path, entry.node, depth);
      if (entry.node.type === 'dir' && entry.node.children) {
        for (const ch of [...entry.node.children].sort()) {
          visit(p === '/' ? `/${ch}` : `${p}/${ch}`, depth + 1);
        }
      }
    };
    visit(start, 0);
  }

  totalSize(path = '/') {
    let bytes = 0;
    this.walk(path, (p, n) => {
      if (n.type === 'file' && !n.dynamic) bytes += n.size || 0;
    });
    return bytes;
  }

  serialize() {
    const entries = [];
    for (const [path, node] of this.nodes.entries()) {
      entries.push([
        path,
        {
          type: node.type,
          mode: node.mode,
          uid: node.uid,
          gid: node.gid,
          size: node.size,
          mtime: node.mtime,
          ctime: node.ctime,
          atime: node.atime,
          nlink: node.nlink,
          content: node.content,
          target: node.target,
          rdev: node.rdev || '',
          virtualSparse: Boolean(node.virtualSparse),
          children: node.children ? [...node.children] : null,
        },
      ]);
    }
    return { entries, mounts: this.mounts };
  }

  deserialize(data) {
    if (!data || !Array.isArray(data.entries)) return false;
    this.nodes.clear();
    for (const [path, node] of data.entries) {
      this.nodes.set(path, {
        ...node,
        children: node.children ? new Set(node.children) : null,
      });
    }
    this.mounts = Array.isArray(data.mounts) ? data.mounts : [];
    return true;
  }
}

export function createBaseFilesystem(vfs, sys) {
  const dirs = [
    '/bin', '/boot', '/boot/efi', '/dev', '/dev/pts', '/dev/shm',
    '/etc', '/etc/eth', '/etc/init.d', '/etc/runlevels', '/etc/runlevels/sysinit',
    '/etc/runlevels/boot', '/etc/runlevels/default', '/etc/runlevels/shutdown',
    '/etc/network', '/etc/ssh', '/etc/cron.d', '/etc/profile.d',
    '/home', '/lib', '/lib64', '/mnt', '/opt', '/proc', '/root', '/run',
    '/sbin', '/srv', '/sys', '/tmp', '/usr', '/usr/bin', '/usr/lib',
    '/usr/local', '/usr/local/bin', '/usr/sbin', '/usr/share', '/usr/share/doc',
    '/usr/share/man', '/usr/src', '/usr/src/linux', '/var', '/var/cache',
    '/var/cache/eth', '/var/db', '/var/db/eth', '/var/db/eth/recipes',
    '/var/db/eth/installed', '/var/log', '/var/log/eth', '/var/mail', '/var/spool',
    '/var/tmp', '/var/www',
  ];
  for (const d of dirs) vfs.seedDir(d, d === '/tmp' || d === '/var/tmp' ? 0o1777 : d === '/root' ? 0o700 : 0o755, 0, 0);

  // Device nodes
  vfs.seedDevice('/dev/null', 'char', 0o666, '1,3');
  vfs.seedDevice('/dev/zero', 'char', 0o666, '1,5');
  vfs.seedDevice('/dev/urandom', 'char', 0o666, '1,9');
  vfs.seedDevice('/dev/random', 'char', 0o666, '1,8');
  vfs.seedDevice('/dev/tty', 'char', 0o666, '5,0');
  vfs.seedDevice('/dev/tty1', 'char', 0o620, '4,1');
  vfs.seedDevice('/dev/tty2', 'char', 0o620, '4,2');
  vfs.seedDevice('/dev/tty3', 'char', 0o620, '4,3');
  vfs.seedDevice('/dev/tty4', 'char', 0o620, '4,4');
  vfs.seedDevice('/dev/nvme0n1', 'block', 0o660, '259,0');
  vfs.seedDevice('/dev/sda', 'block', 0o660, '8,0');

  // Core /etc files
  vfs.seedFile('/etc/aethxl-release', 'Aethxl Linux release 2.4.0 (Kestrel)\n', 0o644);
  vfs.seedFile('/etc/os-release', [
    'NAME="Aethxl Linux"',
    'PRETTY_NAME="Aethxl Linux 2.4.0 (Kestrel)"',
    'ID=aethxl',
    'VERSION="2.4.0"',
    'VERSION_ID="2.4.0"',
    'VERSION_CODENAME=kestrel',
    'HOME_URL="https://aethxl.org/"',
    'BUG_REPORT_URL="https://bugs.aethxl.org/"',
    'BUILD_ID=rolling-source',
    '',
  ].join('\n'), 0o644);

  vfs.seedFile('/etc/hostname', (sys.hostname || 'aethxl') + '\n', 0o644);
  vfs.seedFile('/etc/hosts', [
    '127.0.0.1   localhost aethxl',
    '::1         localhost ip6-localhost ip6-loopback',
    '10.0.2.15   workstation.aethxl.local',
    '198.51.100.10 repo.aethxl.org',
    '198.51.100.20 docs.aethxl.org',
    '198.51.100.30 irc.aethxl.org',
    '198.51.100.40 mail.aethxl.org',
    '198.51.100.50 dev.aethxl.local',
    '',
  ].join('\n'), 0o644);

  vfs.seedFile('/etc/resolv.conf', 'nameserver 1.1.1.1\nnameserver 8.8.8.8\nsearch aethxl.local\n', 0o644);
  vfs.seedFile('/etc/motd', [
    '',
    'Welcome to Aethxl Linux 2.4.0 (Kestrel) — Independent Source-Based Linux',
    '',
    '  * Packages:  eth search <pkg> | eth pull <pkg> | eth sync',
    '  * Install:   aethxl-install   (install to simulated NVMe/SATA disk)',
    '  * Help:      man aethxl | help | eth --help',
    '  * TTYs:      Alt+F1..Alt+F4 (or: chvt 2)',
    '  * Browser:   Use Ctrl+Shift+W/T/N or :q / Alt+key alternatives',
    '',
  ].join('\n'), 0o644);

  vfs.seedFile('/etc/issue', 'Aethxl Linux 2.4.0 (Kestrel) \\n \\l\nKernel Linux 6.18-LTS on an x86_64\n\n', 0o644);
  vfs.seedFile('/etc/shells', '/bin/sh\n/bin/aethsh\n', 0o644);
  vfs.seedFile('/etc/profile', [
    'export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    'export LANG=en_US.UTF-8',
    'export TERM=xterm-256color',
    'export EDITOR=vim',
    'export PAGER=less',
    'alias ll="ls -la"',
    'alias la="ls -A"',
    'alias l="ls -CF"',
    'alias grep="grep --color=auto"',
    '',
  ].join('\n'), 0o644);

  vfs.seedFile('/etc/fstab', [
    '# /etc/fstab: static file system information.',
    '# <file system>  <mount point>  <type>  <options>          <dump>  <pass>',
    'tmpfs            /              tmpfs   rw,nosuid,nodev    0       0',
    'proc             /proc          proc    nosuid,noexec      0       0',
    'sysfs            /sys           sysfs   nosuid,noexec      0       0',
    'devtmpfs         /dev           devtmpfs rw,nosuid         0       0',
    '',
  ].join('\n'), 0o644);

  vfs.seedFile('/etc/eth/make.conf', [
    '# Aethxl Linux eth source build configuration',
    'CFLAGS="-O2 -pipe -march=x86-64"',
    'CXXFLAGS="${CFLAGS}"',
    'MAKEFLAGS="-j4"',
    'USE="unicode ssl ncurses threads zlib ipv6"',
    'ETH_JOBS=4',
    'ETH_MIRROR="sg-sin-1"',
    'ETH_FETCH_TIMEOUT=30',
    'ETH_KEEP_SOURCES="no"',
    '',
  ].join('\n'), 0o644);

  vfs.seedFile('/etc/network/interfaces', [
    'auto lo',
    'iface lo inet loopback',
    '',
    'auto enp3s0',
    'iface enp3s0 inet dhcp',
    '',
  ].join('\n'), 0o644);

  vfs.seedFile('/etc/timezone', (sys.timezone || 'UTC') + '\n', 0o644);
  vfs.seedFile('/etc/vconsole.conf', `KEYMAP=${sys.keymap || 'us'}\n`, 0o644);
  vfs.seedFile('/etc/doas.conf', [
    '# /etc/doas.conf - Aethxl OpenDoas configuration',
    '# Syntax: permit|deny [nopass] [persist] [keepenv] <user|:group> [as <target>] [cmd <command>]',
    'permit persist :wheel',
    '',
  ].join('\n'), 0o600);

  vfs.seedFile('/etc/passwd', 'root:x:0:0:root:/root:/bin/sh\nnobody:x:65534:65534:nobody:/nonexistent:/sbin/nologin\n', 0o644);
  vfs.seedFile('/etc/group', 'root:x:0:\nwheel:x:10:\nusers:x:100:\nnobody:x:65534:\n', 0o644);
  vfs.seedFile('/etc/shadow', 'root::20080:0:99999:7:::\nnobody:!:20080:0:99999:7:::\n', 0o640);

  // Starter files in /root
  vfs.seedFile('/root/.profile', 'source /etc/profile\n', 0o644);
  vfs.seedFile('/root/.vimrc', [
    '" Aethxl Linux default .vimrc',
    'set number',
    'set tabstop=4',
    'set shiftwidth=4',
    'set expandtab',
    'syntax on',
    'set hlsearch',
    'set autoindent',
    '',
  ].join('\n'), 0o644);
  vfs.seedFile('/root/.keybinds', [
    '# ~/.keybinds - Aethxl keybinding configuration',
    '# Browser-reserved alternatives documented below:',
    '#   Ctrl+W -> Alt+W (or Ctrl+Shift+W)',
    '#   Ctrl+T -> Alt+T (or Ctrl+Shift+T)',
    '#   Ctrl+N -> Alt+N (or Ctrl+Shift+N)',
    'bind "\\C-l" clear-screen',
    'bind "\\C-r" reverse-search-history',
    'bind "\\C-a" beginning-of-line',
    'bind "\\C-e" end-of-line',
    'bind "\\C-u" unix-line-discard',
    'bind "\\C-k" kill-line',
    'bind "\\M-w" unix-word-rubout',
    '',
  ].join('\n'), 0o644);

  vfs.seedFile('/root/welcome.txt', [
    'Aethxl Linux 2.4.0 (Kestrel)',
    '============================',
    '',
    'This is an independent, source-based Linux distribution running in your browser.',
    'All files you create persist automatically in IndexedDB across page reloads.',
    '',
    'Quick start:',
    '  1. Try shell commands: ls -la, ps aux, df -h, free -m, dmesg | head',
    '  2. Explore packages:   eth sync && eth search',
    '  3. Build from source:  eth pull htop',
    '  4. Install to disk:    aethxl-install',
    '  5. Kernel menuconfig:  eth kernel',
    '  6. Edit files:         vim welcome.txt',
    '',
  ].join('\n'), 0o644);

  // Sample scripts & demo workspace files
  vfs.seedFile('/root/hello.sh', [
    '#!/bin/sh',
    'echo "Hello from Aethxl Linux!"',
    'for i in 1 2 3; do',
    '  echo "  loop iteration $i (square=$((i * i)))"',
    'done',
    '',
  ].join('\n'), 0o755);

  vfs.seedFile('/root/notes.md', [
    '# Aethxl Linux Notes',
    '',
    '## Key Features',
    '- Independent source-based distro',
    '- Real POSIX-style shell parser (no eval)',
    '- Persistent IndexedDB filesystem',
    '- OpenRC init system with runlevels',
    '- `eth` source package manager',
    '',
    '## Keyboard Alternatives',
    'Because browsers reserve `Ctrl+W`, `Ctrl+T`, and `Ctrl+N`:',
    '- In Vim splits: use `Ctrl+S` or `Alt+W` prefix (`:sp`, `:vsp`, `Alt+W h/j/k/l`)',
    '- In tmux/screen: prefix is `Ctrl+B` / `Ctrl+A`',
    '- In readline: `Alt+W` deletes word backward',
    '',
  ].join('\n'), 0o644);

  vfs.seedFile('/root/hello.c', [
    '#include <stdio.h>',
    'int main() {',
    '    int sum = 0;',
    '    for (int i = 1; i <= 5; i++) {',
    '        sum = sum + i;',
    '        printf("i=%d sum=%d\\n", i, sum);',
    '    }',
    '    printf("Done from Aethxl C!\\n");',
    '    return 0;',
    '}',
    '',
  ].join('\n'), 0o644);

  vfs.seedFile('/root/demo.py', [
    'name = "Aethxl"',
    'nums = [1, 2, 3, 4, 5]',
    'total = 0',
    'for n in nums:',
    '    total = total + n',
    'print(f"Hello {name}, sum={total}")',
    '',
  ].join('\n'), 0o644);

  vfs.seedFile('/root/todo.txt', [
    '[x] Boot Aethxl Linux Live ISO',
    '[ ] Run eth sync and explore packages',
    '[ ] Install Aethxl to NVMe with aethxl-install',
    '[ ] Build a custom kernel with eth kernel',
    '',
  ].join('\n'), 0o644);

  vfs.seedFile('/root/budget.csv', [
    'Item,Qty,Price,Total',
    'NVMe SSD 512G,1,68,=B2*C2',
    'RAM 16GB LPDDR5,2,42,=B3*C3',
    'Mechanical KB,1,89,=B4*C4',
    'Total,,,=SUM(D2:D4)',
    '',
  ].join('\n'), 0o644);

  vfs.seedFile('/root/sample.json', JSON.stringify({
    distro: 'Aethxl Linux',
    version: '2.4.0',
    codename: 'Kestrel',
    kernel: '6.18-LTS',
    init: 'openrc',
    features: ['source-based', 'eth', 'posix-shell', 'indexeddb'],
    mirror: { id: 'sg-sin-1', region: 'Singapore' },
  }, null, 2) + '\n', 0o644);

  // Boot directory artifacts
  vfs.seedFile('/boot/vmlinuz-6.18-lts', 'AETHXL-LINUX-6.18-LTS-BZIMAGE\n', 0o644);
  vfs.seedFile('/boot/initramfs-6.18-lts.img', 'AETHXL-INITRAMFS-6.18-LTS\n', 0o644);
  vfs.seedFile('/boot/aethboot.cfg', [
    'default=0',
    'timeout=5',
    'title Aethxl Linux 6.18-LTS',
    'kernel /boot/vmlinuz-6.18-lts root=/dev/nvme0n1p2 rw quiet',
    'initrd /boot/initramfs-6.18-lts.img',
    '',
  ].join('\n'), 0o644);

  // Logs
  vfs.seedFile('/var/log/eth/eth.log', '# eth transaction log\n', 0o644);
  vfs.seedFile('/var/log/messages', '[boot] Aethxl Linux syslog initialized\n', 0o644);
  vfs.seedFile('/var/log/auth.log', '', 0o640);

  // Simulated offline web pages for w3m
  vfs.seedFile('/var/www/index.html', [
    '<h1>Aethxl Linux Portal</h1>',
    '<p>Welcome to the simulated offline documentation portal for Aethxl Linux 2.4.0 (Kestrel).</p>',
    '<h2>Local Sites</h2>',
    '<ul>',
    '<li><a href="http://aethxl.org/handbook">Aethxl Handbook</a> - Installation and configuration guide</li>',
    '<li><a href="http://repo.aethxl.org/">Source Repository</a> - Browse eth recipes and mirrors</li>',
    '<li><a href="http://docs.aethxl.org/shell">Shell Reference</a> - Supported POSIX shell syntax</li>',
    '<li><a href="http://docs.aethxl.org/keybinds">Browser Keybinds</a> - Safe alternatives to Ctrl+W/T/N</li>',
    '</ul>',
    '<p>Note: Network access in w3m is simulated offline inside Aethxl Linux.</p>',
    '',
  ].join('\n'), 0o644);

  // Mount entries synced to active VM root disk size (simulated only, zero real RAM allocated)
  const rootDisk = sys.hardware?.disks?.[0];
  const rootBytes = rootDisk?.sizeBytes || 16 * 1024 * 1024 * 1024;
  vfs.setDiskQuota(rootBytes);
  vfs.addMount({ fs: rootDisk?.path || 'tmpfs', target: '/', type: rootDisk ? 'ext4' : 'tmpfs', options: 'rw,relatime', totalKB: Math.round(rootBytes / 1024) });
  vfs.addMount({ fs: 'proc', target: '/proc', type: 'proc', options: 'nosuid,noexec', totalKB: 0 });
  vfs.addMount({ fs: 'sysfs', target: '/sys', type: 'sysfs', options: 'nosuid,noexec', totalKB: 0 });
  vfs.addMount({ fs: 'devtmpfs', target: '/dev', type: 'devtmpfs', options: 'rw,nosuid', totalKB: 0 });
  vfs.addMount({ fs: 'tmpfs', target: '/tmp', type: 'tmpfs', options: 'rw,nosuid,nodev', totalKB: Math.max(64 * 1024, Math.round(((sys.hardware?.memory?.totalMB || 8192) * 1024) / 2)) });

  // Dynamic /proc and /sys files
  vfs.registerDynamic('/proc/version', () =>
    `Linux version 6.18.4-aethxl-lts (root@builder.aethxl.org) (gcc (Aethxl 14.2.0) 14.2.0, GNU ld 2.43) #1 SMP PREEMPT_DYNAMIC ${new Date().toUTCString()}\n`
  );
  vfs.registerDynamic('/proc/uptime', () => {
    const up = Math.max(0.1, (Date.now() - sys.bootTime) / 1000);
    return `${up.toFixed(2)} ${(up * sys.hardware.cpu.threads * 0.92).toFixed(2)}\n`;
  });
  vfs.registerDynamic('/proc/loadavg', () => {
    const snap = sys.procs?.getSnapshot ? sys.procs.getSnapshot(sys) : null;
    const active = snap ? snap.running : (sys.procs ? sys.procs.countRunning() : 1);
    const total = snap ? snap.tasks : (sys.procs ? sys.procs.list().length : 12);
    const [l1, l5, l15] = snap ? snap.loadAvg : [0.12, 0.11, 0.09];
    return `${l1.toFixed(2)} ${l5.toFixed(2)} ${l15.toFixed(2)} ${active}/${total} ${sys.procs ? sys.procs.nextPid : 400}\n`;
  });
  vfs.registerDynamic('/proc/stat', () => {
    const pr = sys.procs;
    const u = pr ? pr.userJiffies : 1240;
    const sy = pr ? pr.sysJiffies : 380;
    const id = pr ? pr.idleJiffies : 98400;
    const io = pr ? pr.ioWaitJiffies : 42;
    const lines = [`cpu  ${u} 0 ${sy} ${id} ${io} 0 0 0 0 0`];
    const loads = pr?.coreLoads || [];
    for (let i = 0; i < loads.length; i++) {
      const busy = Math.round(loads[i] * 10);
      lines.push(`cpu${i} ${Math.round(u / Math.max(1, loads.length) + busy)} 0 ${Math.round(sy / Math.max(1, loads.length))} ${Math.round(id / Math.max(1, loads.length))} 0 0 0 0 0 0`);
    }
    lines.push(`processes ${pr ? pr.nextPid : 412}`);
    lines.push(`procs_running ${pr ? pr.countRunning() : 1}`);
    lines.push(`procs_blocked 0`);
    return lines.join('\n') + '\n';
  });
  vfs.registerDynamic('/proc/cpuinfo', () => {
    const c = sys.hardware.cpu;
    const cps = c.coresPerSocket || c.cores;
    const blocks = [];
    for (let i = 0; i < Math.min(8, c.threads); i++) {
      blocks.push([
        `processor\t: ${i}`,
        `vendor_id\t: ${c.vendorId}`,
        `model name\t: ${c.model}`,
        `cpu MHz\t\t: ${c.baseMhz}.000`,
        `cache size\t: ${c.cacheKB} KB`,
        `physical id\t: ${Math.floor(i / Math.max(1, cps * (c.threadsPerCore || 1)))}`,
        `cpu cores\t: ${cps}`,
        `siblings\t: ${cps * (c.threadsPerCore || 1)}`,
        `flags\t\t: ${c.flags}`,
        '',
      ].join('\n'));
    }
    return blocks.join('\n');
  });
  vfs.registerDynamic('/proc/meminfo', () => {
    const snap = sys.procs?.getSnapshot ? sys.procs.getSnapshot(sys) : null;
    const totalKB = snap ? snap.totalMemKB : sys.hardware.memory.totalMB * 1024;
    const freeKB = snap ? snap.freeKB : Math.max(0, totalKB - 420 * 1024);
    const availKB = snap ? snap.availKB : freeKB;
    const buffKB = snap ? snap.buffKB : 142320;
    const cachedKB = snap ? snap.cachedKB : 1098 * 1024;
    const swapKB = snap ? snap.swapTotalKB : (sys.swapMB ? sys.swapMB * 1024 : 0);
    const swapFreeKB = snap ? snap.swapFreeKB : swapKB;
    return [
      `MemTotal:       ${String(totalKB).padStart(8)} kB`,
      `MemFree:        ${String(freeKB).padStart(8)} kB`,
      `MemAvailable:   ${String(availKB).padStart(8)} kB`,
      `Buffers:        ${String(buffKB).padStart(8)} kB`,
      `Cached:         ${String(cachedKB).padStart(8)} kB`,
      `SwapTotal:      ${String(swapKB).padStart(8)} kB`,
      `SwapFree:       ${String(swapFreeKB).padStart(8)} kB`,
      '',
    ].join('\n');
  });
  vfs.registerDynamic('/proc/cmdline', () => (sys.kernel ? sys.kernel.cmdline : 'root=/dev/nvme0n1p2 rw') + '\n');
  vfs.registerDynamic('/proc/mounts', () =>
    vfs.mounts.map((m) => `${m.fs} ${m.target} ${m.type} ${m.options} 0 0`).join('\n') + '\n'
  );
  vfs.registerDynamic('/proc/filesystems', () => 'nodev\tsysfs\nnodev\tproc\nnodev\ttmpfs\nnodev\tdevtmpfs\n\text4\n\tbtrfs\n\tvfat\n');
  vfs.registerDynamic('/proc/modules', () =>
    sys.hardware.modules.map((m) => `${m.name} ${m.size} ${m.usedBy.length} ${m.usedBy.join(',') || '-'} Live 0xffffffffc0000000`).join('\n') + '\n'
  );
  vfs.registerDynamic('/proc/net/dev', () => {
    const lines = [
      'Inter-|   Receive                                                |  Transmit',
      ' face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed',
      '    lo:  104857     512    0    0    0     0          0         0   104857     512    0    0    0     0       0          0',
    ];
    for (const nic of sys.hardware.nics) {
      lines.push(`${nic.name.padStart(6)}: ${nic.carrier ? 2481920 : 0}   ${nic.carrier ? 2104 : 0}    0    0    0     0          0         0   ${nic.carrier ? 614820 : 0}    ${nic.carrier ? 980 : 0}    0    0    0     0       0          0`);
    }
    return lines.join('\n') + '\n';
  });
  vfs.registerDynamic('/sys/kernel/ostype', () => 'Linux\n');
  vfs.registerDynamic('/sys/kernel/osrelease', () => '6.18.4-aethxl-lts\n');
  vfs.registerDynamic('/sys/class/dmi/id/sys_vendor', () => sys.hardware.vendor + '\n');
  vfs.registerDynamic('/sys/class/dmi/id/product_name', () => sys.hardware.product + '\n');
  vfs.registerDynamic('/sys/class/net', () => 'lo\nenp3s0\nwlan0\n');
}
