// Real POSIX-style shell tokenizer (no eval)
// Preserves quoting/expansion boundaries inside WORD tokens as structured parts.

export function tokenize(input) {
  const tokens = [];
  let i = 0;
  const len = input.length;
  const pendingHeredocs = []; // { token, delim, quoted }

  const isSpace = (c) => c === ' ' || c === '\t';
  const isOpStart = (c) => '|&;()<>'.includes(c);

  function readSubshell(start) {
    // Reads balanced $(...) starting just after '$('
    let depth = 1;
    let j = start;
    let quote = null;
    while (j < len && depth > 0) {
      const ch = input[j];
      if (quote) {
        if (ch === '\\' && quote === '"' && j + 1 < len) j += 2;
        else {
          if (ch === quote) quote = null;
          j++;
        }
      } else {
        if (ch === '\\' && j + 1 < len) j += 2;
        else if (ch === '\'' || ch === '"') { quote = ch; j++; }
        else if (ch === '$' && input[j + 1] === '(') { depth++; j += 2; }
        else if (ch === '(') { depth++; j++; }
        else if (ch === ')') { depth--; j++; }
        else j++;
      }
    }
    return { content: input.slice(start, j - (depth === 0 ? 1 : 0)), end: j };
  }

  function readArith(start) {
    // Reads balanced $((...)) starting just after '$(('
    let depth = 2;
    let j = start;
    while (j < len && depth > 0) {
      if (input[j] === '(') { depth++; j++; }
      else if (input[j] === ')') { depth--; j++; }
      else j++;
    }
    return { content: input.slice(start, j - (depth === 0 ? 2 : 0)), end: j };
  }

  function readBacktick(start) {
    let j = start;
    let out = '';
    while (j < len && input[j] !== '`') {
      if (input[j] === '\\' && j + 1 < len) {
        out += input[j + 1];
        j += 2;
      } else {
        out += input[j];
        j++;
      }
    }
    return { content: out, end: j < len ? j + 1 : j };
  }

  function readBraceParam(start) {
    let j = start;
    let depth = 1;
    while (j < len && depth > 0) {
      if (input[j] === '\\' && j + 1 < len) j += 2;
      else if (input[j] === '{') { depth++; j++; }
      else if (input[j] === '}') { depth--; j++; }
      else j++;
    }
    return { content: input.slice(start, j - (depth === 0 ? 1 : 0)), end: j };
  }

  function consumeHeredocs() {
    while (pendingHeredocs.length > 0 && i < len) {
      const hd = pendingHeredocs.shift();
      let body = '';
      while (i < len) {
        let nl = input.indexOf('\n', i);
        if (nl === -1) nl = len;
        const line = input.slice(i, nl);
        i = nl < len ? nl + 1 : len;
        const cmp = hd.stripTabs ? line.replace(/^\t+/, '') : line;
        if (cmp === hd.delim) break;
        body += (hd.stripTabs ? line.replace(/^\t+/, '') : line) + '\n';
      }
      hd.token.heredoc = body;
      hd.token.heredocQuoted = hd.quoted;
    }
  }

  function readWord() {
    const parts = []; // { type: 'lit'|'sq'|'dq'|'var'|'param'|'cmd'|'arith'|'glob', value }
    let raw = '';
    let quoted = false;
    let buf = '';

    const flush = (type = 'lit') => {
      if (buf.length > 0) {
        parts.push({ type, value: buf });
        buf = '';
      }
    };

    while (i < len) {
      const ch = input[i];
      if (isSpace(ch) || ch === '\n' || isOpStart(ch)) break;

      if (ch === '\\' && i + 1 < len) {
        if (input[i + 1] === '\n') { i += 2; continue; }
        quoted = true;
        flush();
        parts.push({ type: 'sq', value: input[i + 1] });
        raw += '\\' + input[i + 1];
        i += 2;
        continue;
      }

      if (ch === '\'') {
        quoted = true;
        flush();
        i++;
        let s = '';
        while (i < len && input[i] !== '\'') {
          s += input[i++];
        }
        if (i < len) i++;
        parts.push({ type: 'sq', value: s });
        raw += `'${s}'`;
        continue;
      }

      if (ch === '"') {
        quoted = true;
        flush();
        i++;
        const dqParts = [];
        let dbuf = '';
        const dflush = () => {
          if (dbuf.length > 0) { dqParts.push({ type: 'lit', value: dbuf }); dbuf = ''; }
        };
        while (i < len && input[i] !== '"') {
          const c = input[i];
          if (c === '\\' && i + 1 < len && '"\\$`\n'.includes(input[i + 1])) {
            if (input[i + 1] === '\n') { i += 2; continue; }
            dbuf += input[i + 1];
            i += 2;
          } else if (c === '$') {
            if (input[i + 1] === '(' && input[i + 2] === '(') {
              dflush();
              const ar = readArith(i + 3);
              dqParts.push({ type: 'arith', value: ar.content });
              i = ar.end;
            } else if (input[i + 1] === '(') {
              dflush();
              const sub = readSubshell(i + 2);
              dqParts.push({ type: 'cmd', value: sub.content });
              i = sub.end;
            } else if (input[i + 1] === '{') {
              dflush();
              const bp = readBraceParam(i + 2);
              dqParts.push({ type: 'param', value: bp.content });
              i = bp.end;
            } else if (i + 1 < len && /[A-Za-z0-9_?$#@*!-]/.test(input[i + 1])) {
              dflush();
              i++;
              if ('?$#@*!-0123456789'.includes(input[i])) {
                dqParts.push({ type: 'var', value: input[i++] });
              } else {
                let name = '';
                while (i < len && /[A-Za-z0-9_]/.test(input[i])) name += input[i++];
                dqParts.push({ type: 'var', value: name });
              }
            } else {
              dbuf += c;
              i++;
            }
          } else if (c === '`') {
            dflush();
            const bt = readBacktick(i + 1);
            dqParts.push({ type: 'cmd', value: bt.content });
            i = bt.end;
          } else {
            dbuf += c;
            i++;
          }
        }
        if (i < len) i++;
        dflush();
        parts.push({ type: 'dq', value: dqParts });
        raw += '"..."';
        continue;
      }

      if (ch === '$') {
        if (input[i + 1] === '(' && input[i + 2] === '(') {
          flush();
          const ar = readArith(i + 3);
          parts.push({ type: 'arith', value: ar.content });
          raw += `$(${ar.content})`;
          i = ar.end;
          continue;
        }
        if (input[i + 1] === '(') {
          flush();
          const sub = readSubshell(i + 2);
          parts.push({ type: 'cmd', value: sub.content });
          raw += `$(${sub.content})`;
          i = sub.end;
          continue;
        }
        if (input[i + 1] === '{') {
          flush();
          const bp = readBraceParam(i + 2);
          parts.push({ type: 'param', value: bp.content });
          raw += `\${${bp.content}}`;
          i = bp.end;
          continue;
        }
        if (i + 1 < len && /[A-Za-z0-9_?$#@*!-]/.test(input[i + 1])) {
          flush();
          i++;
          if ('?$#@*!-0123456789'.includes(input[i])) {
            const v = input[i++];
            parts.push({ type: 'var', value: v });
            raw += '$' + v;
          } else {
            let name = '';
            while (i < len && /[A-Za-z0-9_]/.test(input[i])) name += input[i++];
            parts.push({ type: 'var', value: name });
            raw += '$' + name;
          }
          continue;
        }
      }

      if (ch === '`') {
        flush();
        const bt = readBacktick(i + 1);
        parts.push({ type: 'cmd', value: bt.content });
        raw += '`' + bt.content + '`';
        i = bt.end;
        continue;
      }

      buf += ch;
      raw += ch;
      i++;
    }

    flush();
    return { type: 'WORD', parts, value: raw, quoted };
  }

  while (i < len) {
    const ch = input[i];

    if (isSpace(ch)) {
      i++;
      continue;
    }

    if (ch === '\r') {
      i++;
      continue;
    }

    if (ch === '#') {
      // Comment only at start of token
      while (i < len && input[i] !== '\n') i++;
      continue;
    }

    if (ch === '\n') {
      tokens.push({ type: 'NEWLINE', value: '\n' });
      i++;
      if (pendingHeredocs.length > 0) consumeHeredocs();
      continue;
    }

    // Numeric fd redirect like 2>, 2>&1, 1>&2
    if ((ch === '0' || ch === '1' || ch === '2') && (input[i + 1] === '>' || input[i + 1] === '<')) {
      const fd = Number(ch);
      i++;
      const op = readRedirOp();
      tokens.push({ type: 'REDIR', value: op, fd });
      continue;
    }

    if (ch === '|' && input[i + 1] === '|') {
      tokens.push({ type: 'OR_IF', value: '||' });
      i += 2;
      continue;
    }
    if (ch === '&' && input[i + 1] === '&') {
      tokens.push({ type: 'AND_IF', value: '&&' });
      i += 2;
      continue;
    }
    if (ch === '&' && input[i + 1] === '>') {
      tokens.push({ type: 'REDIR', value: input[i + 2] === '>' ? '&>>' : '&>', fd: -1 });
      i += input[i + 2] === '>' ? 3 : 2;
      continue;
    }
    if (ch === ';' && input[i + 1] === ';') {
      tokens.push({ type: 'DSEMI', value: ';;' });
      i += 2;
      continue;
    }
    if (ch === '|') { tokens.push({ type: 'PIPE', value: '|' }); i++; continue; }
    if (ch === '&') { tokens.push({ type: 'BG', value: '&' }); i++; continue; }
    if (ch === ';') { tokens.push({ type: 'SEMI', value: ';' }); i++; continue; }
    if (ch === '(') { tokens.push({ type: 'LPAREN', value: '(' }); i++; continue; }
    if (ch === ')') { tokens.push({ type: 'RPAREN', value: ')' }); i++; continue; }

    if (ch === '>' || ch === '<') {
      const op = readRedirOp();
      const tok = { type: 'REDIR', value: op, fd: op.startsWith('<') ? 0 : 1 };
      tokens.push(tok);
      if (op === '<<' || op === '<<-') {
        while (i < len && isSpace(input[i])) i++;
        const dw = readWord();
        const delim = dw.parts.map((p) => (p.type === 'dq' ? p.value.map((x) => x.value).join('') : p.value)).join('');
        pendingHeredocs.push({ token: tok, delim, quoted: dw.quoted, stripTabs: op === '<<-' });
      }
      continue;
    }

    tokens.push(readWord());
  }

  function readRedirOp() {
    if (input[i] === '>' && input[i + 1] === '>') { i += 2; return '>>'; }
    if (input[i] === '>' && input[i + 1] === '&') { i += 2; return '>&'; }
    if (input[i] === '>') { i++; return '>'; }
    if (input[i] === '<' && input[i + 1] === '<' && input[i + 2] === '-') { i += 3; return '<<-'; }
    if (input[i] === '<' && input[i + 1] === '<') { i += 2; return '<<'; }
    if (input[i] === '<') { i++; return '<'; }
    return input[i++];
  }

  return tokens;
}

export function isAssignmentWord(tok) {
  if (!tok || tok.type !== 'WORD') return false;
  const first = tok.parts[0];
  if (!first || first.type !== 'lit') return false;
  return /^[A-Za-z_][A-Za-z0-9_]*(\+?)=/.test(first.value);
}

export function wordLiteral(tok) {
  if (!tok || tok.type !== 'WORD') return '';
  return tok.parts.map((p) => {
    if (p.type === 'lit' || p.type === 'sq') return p.value;
    if (p.type === 'dq') return p.value.map((x) => (typeof x.value === 'string' ? x.value : '')).join('');
    return '';
  }).join('');
}
