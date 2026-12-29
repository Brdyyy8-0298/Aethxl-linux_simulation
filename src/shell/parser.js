// Recursive-descent AST parser for Aethxl shell (no eval)

import { tokenize, isAssignmentWord, wordLiteral } from './tokenizer.js';

const KEYWORDS = new Set(['if', 'then', 'elif', 'else', 'fi', 'for', 'in', 'do', 'done', 'while', 'until', 'case', 'esac', 'function', '{', '}']);

export function parse(input) {
  const tokens = tokenize(input);
  let pos = 0;

  const peek = (offset = 0) => tokens[pos + offset] || null;
  const next = () => tokens[pos++] || null;
  const skipNewlines = () => { while (peek() && peek().type === 'NEWLINE') pos++; };
  const isWord = (t, kw = null) => t && t.type === 'WORD' && (kw === null || (!t.quoted && wordLiteral(t) === kw));
  const atEnd = () => pos >= tokens.length;

  function parseList(stopSet = null) {
    const items = [];
    skipNewlines();
    while (!atEnd()) {
      const t = peek();
      if (t.type === 'RPAREN' || t.type === 'DSEMI') break;
      if (stopSet && t.type === 'WORD' && !t.quoted && stopSet.has(wordLiteral(t))) break;
      const andOr = parseAndOr();
      if (!andOr) break;
      let bg = false;
      if (peek() && peek().type === 'BG') {
        bg = true;
        next();
      } else if (peek() && peek().type === 'SEMI') {
        next();
      }
      items.push({ node: andOr, background: bg });
      skipNewlines();
    }
    return { type: 'List', items };
  }

  function parseAndOr() {
    let left = parsePipeline();
    if (!left) return null;
    while (peek() && (peek().type === 'AND_IF' || peek().type === 'OR_IF')) {
      const op = next().type === 'AND_IF' ? '&&' : '||';
      skipNewlines();
      const right = parsePipeline();
      if (!right) break;
      left = { type: 'AndOr', op, left, right };
    }
    return left;
  }

  function parsePipeline() {
    let negated = false;
    if (isWord(peek(), '!')) {
      negated = true;
      next();
    }
    const commands = [];
    const first = parseCommand();
    if (!first) return null;
    commands.push(first);
    while (peek() && peek().type === 'PIPE') {
      next();
      skipNewlines();
      const cmd = parseCommand();
      if (!cmd) break;
      commands.push(cmd);
    }
    if (commands.length === 1 && !negated) return commands[0];
    return { type: 'Pipeline', commands, negated };
  }

  function parseRedirs() {
    const redirs = [];
    while (peek() && peek().type === 'REDIR') {
      const r = next();
      if (r.value === '<<' || r.value === '<<-') {
        redirs.push({ op: r.value, fd: r.fd, heredoc: r.heredoc || '', quoted: r.heredocQuoted });
      } else {
        const target = peek() && peek().type === 'WORD' ? next() : null;
        redirs.push({ op: r.value, fd: r.fd, target });
      }
    }
    return redirs;
  }

  function parseCommand() {
    skipNewlines();
    const t = peek();
    if (!t) return null;

    if (t.type === 'LPAREN') {
      next();
      const body = parseList();
      if (peek() && peek().type === 'RPAREN') next();
      const redirs = parseRedirs();
      return { type: 'Subshell', body, redirs };
    }

    if (isWord(t, '{')) {
      next();
      const body = parseList(new Set(['}']));
      if (isWord(peek(), '}')) next();
      const redirs = parseRedirs();
      return { type: 'Group', body, redirs };
    }

    if (isWord(t, 'if')) return parseIf();
    if (isWord(t, 'for')) return parseFor();
    if (isWord(t, 'while')) return parseWhile(false);
    if (isWord(t, 'until')) return parseWhile(true);
    if (isWord(t, 'case')) return parseCase();
    if (isWord(t, 'function')) return parseFunction(true);

    // Function definition: name() { ... }
    if (t.type === 'WORD' && !t.quoted && peek(1)?.type === 'LPAREN' && peek(2)?.type === 'RPAREN') {
      return parseFunction(false);
    }

    return parseSimpleCommand();
  }

  function parseSimpleCommand() {
    const assigns = [];
    const args = [];
    const redirs = [];

    while (!atEnd()) {
      const t = peek();
      if (['PIPE', 'AND_IF', 'OR_IF', 'SEMI', 'BG', 'NEWLINE', 'RPAREN', 'DSEMI'].includes(t.type)) break;
      if (t.type === 'REDIR') {
        redirs.push(...parseRedirs());
        continue;
      }
      if (args.length === 0 && isAssignmentWord(t)) {
        // Check for array assignment: arr=(a b c) or arr+=(d)
        const lit = wordLiteral(t);
        const eqIdx = lit.indexOf('=');
        const isAppend = lit[eqIdx - 1] === '+';
        const name = lit.slice(0, isAppend ? eqIdx - 1 : eqIdx);
        const afterEq = lit.slice(eqIdx + 1);
        if (afterEq === '' && peek(1)?.type === 'LPAREN') {
          next(); // name=
          next(); // (
          const elements = [];
          while (!atEnd() && peek().type !== 'RPAREN') {
            if (peek().type === 'NEWLINE') { next(); continue; }
            elements.push(next());
          }
          if (peek()?.type === 'RPAREN') next();
          assigns.push({ name, isArray: true, append: isAppend, elements });
          continue;
        }
        assigns.push({ name, isArray: false, append: isAppend, word: next() });
        continue;
      }
      if (t.type === 'WORD') {
        args.push(next());
        continue;
      }
      break;
    }

    if (assigns.length === 0 && args.length === 0 && redirs.length === 0) return null;
    return { type: 'Simple', assigns, args, redirs };
  }

  function parseIf() {
    next(); // if
    const branches = [];
    const cond = parseList(new Set(['then']));
    if (isWord(peek(), 'then')) next();
    const body = parseList(new Set(['elif', 'else', 'fi']));
    branches.push({ cond, body });

    while (isWord(peek(), 'elif')) {
      next();
      const c = parseList(new Set(['then']));
      if (isWord(peek(), 'then')) next();
      const b = parseList(new Set(['elif', 'else', 'fi']));
      branches.push({ cond: c, body: b });
    }

    let elseBody = null;
    if (isWord(peek(), 'else')) {
      next();
      elseBody = parseList(new Set(['fi']));
    }
    if (isWord(peek(), 'fi')) next();
    const redirs = parseRedirs();
    return { type: 'If', branches, elseBody, redirs };
  }

  function parseFor() {
    next(); // for
    const varTok = next();
    const varName = varTok ? wordLiteral(varTok) : 'i';
    let words = null;
    skipNewlines();
    if (isWord(peek(), 'in')) {
      next();
      words = [];
      while (!atEnd()) {
        const t = peek();
        if (t.type === 'SEMI' || t.type === 'NEWLINE') { next(); break; }
        if (isWord(t, 'do')) break;
        words.push(next());
      }
    } else if (peek()?.type === 'SEMI' || peek()?.type === 'NEWLINE') {
      next();
    }
    skipNewlines();
    if (isWord(peek(), 'do')) next();
    const body = parseList(new Set(['done']));
    if (isWord(peek(), 'done')) next();
    const redirs = parseRedirs();
    return { type: 'For', varName, words, body, redirs };
  }

  function parseWhile(isUntil) {
    next(); // while / until
    const cond = parseList(new Set(['do']));
    if (isWord(peek(), 'do')) next();
    const body = parseList(new Set(['done']));
    if (isWord(peek(), 'done')) next();
    const redirs = parseRedirs();
    return { type: isUntil ? 'Until' : 'While', cond, body, redirs };
  }

  function parseCase() {
    next(); // case
    const expr = next();
    skipNewlines();
    if (isWord(peek(), 'in')) next();
    skipNewlines();
    const cases = [];
    while (!atEnd() && !isWord(peek(), 'esac')) {
      if (peek().type === 'LPAREN') next();
      const patterns = [];
      while (!atEnd() && peek().type !== 'RPAREN') {
        if (peek().type === 'PIPE') { next(); continue; }
        if (peek().type === 'WORD') patterns.push(next());
        else break;
      }
      if (peek()?.type === 'RPAREN') next();
      const body = parseList(new Set(['esac']));
      if (peek()?.type === 'DSEMI') next();
      skipNewlines();
      cases.push({ patterns, body });
    }
    if (isWord(peek(), 'esac')) next();
    const redirs = parseRedirs();
    return { type: 'Case', expr, cases, redirs };
  }

  function parseFunction(hasKeyword) {
    if (hasKeyword) next();
    const name = wordLiteral(next());
    if (peek()?.type === 'LPAREN') { next(); if (peek()?.type === 'RPAREN') next(); }
    skipNewlines();
    const body = parseCommand();
    return { type: 'Function', name, body };
  }

  return parseList();
}
