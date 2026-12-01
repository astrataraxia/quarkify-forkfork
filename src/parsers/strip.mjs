export const REGEX_PREFIX_KEYWORDS = new Set([
  'return', 'case', 'throw', 'typeof', 'void', 'delete', 'in', 'of',
  'instanceof', 'new', 'else', 'yield', 'await', 'do', 'export', 'default',
]);

// Strip comments, string literals, and language-specific literals (JS/TS templates & regex,
// C# preprocessor / raw / verbatim / interpolated strings, Rust raw strings & lifetimes,
// Go backtick raw strings) while preserving exact character length and every '\n'.
export function stripCStyleCode(text, { isJs = false, isCs = false, isRs = false, isGo = false, hashComments = false } = {}) {
  const n = text.length;
  const out = new Array(n);
  let i = 0;
  let prevType = 'exprStart';
  const templateStack = [];
  const csInterpStack = [];

  const scanTemplateText = () => {
    while (i < n) {
      const ch = text[i];
      if (ch === '\\') {
        out[i] = ' ';
        if (i + 1 < n) {
          out[i + 1] = text[i + 1] === '\n' ? '\n' : ' ';
          i += 2;
        } else {
          i++;
        }
        continue;
      }
      if (ch === '`') {
        out[i++] = ' ';
        prevType = 'exprEnd';
        return;
      }
      if (ch === '$' && text[i + 1] === '{') {
        out[i++] = ' ';
        out[i++] = ' ';
        templateStack.push(0);
        prevType = 'exprStart';
        return;
      }
      out[i++] = ch === '\n' ? '\n' : ' ';
    }
  };

  const scanCsStringText = (verbatim, interpolated) => {
    while (i < n) {
      const ch = text[i];
      if (!verbatim && ch === '\\') {
        out[i] = ' ';
        if (i + 1 < n) {
          out[i + 1] = text[i + 1] === '\n' ? '\n' : ' ';
          i += 2;
        } else {
          i++;
        }
        continue;
      }
      if (verbatim && ch === '"' && text[i + 1] === '"') {
        out[i++] = ' ';
        out[i++] = ' ';
        continue;
      }
      if (ch === '"') {
        out[i++] = '"';
        prevType = 'exprEnd';
        return;
      }
      if (interpolated && ch === '{') {
        if (text[i + 1] === '{') {
          out[i++] = ' ';
          out[i++] = ' ';
          continue;
        }
        out[i++] = ' ';
        csInterpStack.push({ braceDepth: 0, verbatim });
        prevType = 'exprStart';
        return;
      }
      if (interpolated && ch === '}' && text[i + 1] === '}') {
        out[i++] = ' ';
        out[i++] = ' ';
        continue;
      }
      out[i++] = ch === '\n' ? '\n' : ' ';
    }
  };

  while (i < n) {
    const c = text[i];

    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
      out[i++] = c;
      continue;
    }

    if (c === '/' && text[i + 1] === '/') {
      out[i++] = ' ';
      out[i++] = ' ';
      while (i < n && text[i] !== '\n') out[i++] = ' ';
      continue;
    }

    if (c === '/' && text[i + 1] === '*') {
      out[i++] = ' ';
      out[i++] = ' ';
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) {
        out[i] = text[i] === '\n' ? '\n' : ' ';
        i++;
      }
      if (i < n) { out[i++] = ' '; out[i++] = ' '; }
      continue;
    }

    if (hashComments && c === '#') {
      out[i++] = ' ';
      while (i < n && text[i] !== '\n') out[i++] = ' ';
      continue;
    }

    if (isCs && c === '#') {
      let k = i - 1;
      while (k >= 0 && (text[k] === ' ' || text[k] === '\t')) k--;
      if (k < 0 || text[k] === '\n') {
        out[i++] = ' ';
        while (i < n && text[i] !== '\n') out[i++] = ' ';
        continue;
      }
    }

    if (isCs) {
      let p = i;
      while (p < n && text[p] === '$') p++;
      if (text[p] === '"' && text[p + 1] === '"' && text[p + 2] === '"') {
        let q = p;
        while (q < n && text[q] === '"') q++;
        const quoteLen = q - p;
        while (i < q) out[i++] = ' ';
        while (i < n) {
          if (text[i] === '"') {
            let run = 0;
            while (i + run < n && text[i + run] === '"') run++;
            if (run >= quoteLen) {
              for (let r = 0; r < quoteLen; r++) out[i++] = ' ';
              break;
            }
          }
          out[i] = text[i] === '\n' ? '\n' : ' ';
          i++;
        }
        prevType = 'exprEnd';
        continue;
      }

      if ((c === '$' && text[i + 1] === '@' && text[i + 2] === '"') ||
          (c === '@' && text[i + 1] === '$' && text[i + 2] === '"')) {
        out[i++] = ' ';
        out[i++] = ' ';
        out[i++] = '"';
        scanCsStringText(true, true);
        continue;
      }
      if (c === '@' && text[i + 1] === '"') {
        out[i++] = ' ';
        out[i++] = '"';
        scanCsStringText(true, false);
        continue;
      }
      if (c === '$' && text[i + 1] === '"') {
        out[i++] = ' ';
        out[i++] = '"';
        scanCsStringText(false, true);
        continue;
      }
    }

    if (isRs) {
      let p = i;
      if (text[p] === 'b' && text[p + 1] === 'r') p++;
      if (text[p] === 'r' && (text[p + 1] === '"' || text[p + 1] === '#')) {
        let hashes = 0;
        let q = p + 1;
        while (q < n && text[q] === '#') { hashes++; q++; }
        if (text[q] === '"') {
          while (i <= q) out[i++] = ' ';
          while (i < n) {
            if (text[i] === '"') {
              let run = 0;
              while (run < hashes && text[i + 1 + run] === '#') run++;
              if (run === hashes) {
                for (let r = 0; r <= hashes; r++) out[i++] = ' ';
                break;
              }
            }
            out[i] = text[i] === '\n' ? '\n' : ' ';
            i++;
          }
          prevType = 'exprEnd';
          continue;
        }
      }
      if (c === "'") {
        let isCharLit = false;
        if (text[i + 1] === '\\') {
          let look = i + 2;
          while (look < n && look < i + 12 && text[look] !== '\n') {
            if (text[look] === "'") { isCharLit = true; break; }
            look++;
          }
        } else if (i + 2 < n && text[i + 1] !== '\n' && text[i + 2] === "'") {
          isCharLit = true;
        }
        if (!isCharLit) {
          out[i++] = ' ';
          continue;
        }
      }
    }

    if (isGo && c === '`') {
      out[i++] = ' ';
      while (i < n) {
        const ch = text[i];
        if (ch === '`') { out[i++] = ' '; break; }
        out[i++] = ch === '\n' ? '\n' : ' ';
      }
      prevType = 'exprEnd';
      continue;
    }

    if (c === '"' || c === "'") {
      const quote = c;
      out[i++] = quote;
      while (i < n) {
        const ch = text[i];
        if (ch === '\\') {
          out[i] = ' ';
          if (i + 1 < n) {
            out[i + 1] = text[i + 1] === '\n' ? '\n' : ' ';
            i += 2;
          } else {
            i++;
          }
          continue;
        }
        if (ch === quote) {
          out[i++] = quote;
          break;
        }
        out[i++] = ch === '\n' ? '\n' : ' ';
      }
      prevType = 'exprEnd';
      continue;
    }

    if (isJs && c === '`') {
      out[i++] = ' ';
      scanTemplateText();
      continue;
    }

    if (isJs && c === '/' && prevType === 'exprStart' && text[i - 1] !== '<' && text[i + 1] !== '>') {
      let look = i + 1;
      let inCls = false;
      let hasClosingSlash = false;
      while (look < n && text[look] !== '\n') {
        const lch = text[look];
        if (lch === '\\') { look += 2; continue; }
        if (lch === '[') { inCls = true; look++; continue; }
        if (lch === ']' && inCls) { inCls = false; look++; continue; }
        if (lch === '/' && !inCls) { hasClosingSlash = true; break; }
        look++;
      }
      if (hasClosingSlash) {
        out[i++] = ' ';
        let inClass = false;
        while (i < n) {
          const ch = text[i];
          if (ch === '\n') { out[i++] = '\n'; break; }
          if (ch === '\\') {
            out[i] = ' ';
            if (i + 1 < n && text[i + 1] !== '\n') { out[i + 1] = ' '; i += 2; }
            else i++;
            continue;
          }
          if (ch === '[') { inClass = true; out[i++] = ' '; continue; }
          if (ch === ']' && inClass) { inClass = false; out[i++] = ' '; continue; }
          if (ch === '/' && !inClass) { out[i++] = ' '; break; }
          out[i++] = ' ';
        }
        while (i < n && /[a-zA-Z]/.test(text[i])) out[i++] = ' ';
        prevType = 'exprEnd';
        continue;
      }
    }

    if (isJs && templateStack.length > 0) {
      if (c === '{') {
        templateStack[templateStack.length - 1]++;
        out[i++] = c;
        prevType = 'exprStart';
        continue;
      }
      if (c === '}') {
        if (templateStack[templateStack.length - 1] === 0) {
          templateStack.pop();
          out[i++] = ' ';
          scanTemplateText();
          continue;
        }
        templateStack[templateStack.length - 1]--;
        out[i++] = c;
        prevType = 'exprStart';
        continue;
      }
    }

    if (isCs && csInterpStack.length > 0) {
      const top = csInterpStack[csInterpStack.length - 1];
      if (c === '{') {
        top.braceDepth++;
        out[i++] = c;
        prevType = 'exprStart';
        continue;
      }
      if (c === '}') {
        if (top.braceDepth === 0) {
          csInterpStack.pop();
          out[i++] = ' ';
          scanCsStringText(top.verbatim, true);
          continue;
        }
        top.braceDepth--;
        out[i++] = c;
        prevType = 'exprStart';
        continue;
      }
    }

    if (/[A-Za-z0-9_$]/.test(c)) {
      const start = i;
      while (i < n && /[A-Za-z0-9_$]/.test(text[i])) {
        out[i] = text[i];
        i++;
      }
      const word = text.slice(start, i);
      prevType = REGEX_PREFIX_KEYWORDS.has(word) ? 'exprStart' : 'exprEnd';
      continue;
    }

    out[i++] = c;
    if (c === ')' || c === ']') {
      prevType = 'exprEnd';
    } else if (c === '+' && text[i] === '+') {
      out[i++] = '+';
      prevType = 'exprEnd';
    } else if (c === '-' && text[i] === '-') {
      out[i++] = '-';
      prevType = 'exprEnd';
    } else {
      prevType = 'exprStart';
    }
  }

  return out.join('');
}

export function stripGenerics(s) {
  let prev = s;
  while (true) {
    const next = prev.replace(/<[^<>]*>/g, '');
    if (next === prev) return next;
    prev = next;
  }
}

export function blankGenerics(s) {
  let prev = s;
  while (true) {
    const next = prev.replace(/<[^<>]*>/g, (m) => ' '.repeat(m.length));
    if (next === prev) return next;
    prev = next;
  }
}

export function countDelimiters(line) {
  let braceDelta = 0;
  let parenDelta = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '{') braceDelta++;
    else if (c === '}') braceDelta--;
    else if (c === '(') parenDelta++;
    else if (c === ')') parenDelta--;
  }
  return { braceDelta, parenDelta };
}
