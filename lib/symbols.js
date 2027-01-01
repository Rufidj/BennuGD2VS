'use strict';
// Análisis ligero de un .prg: procesos, funciones, tipos, constantes, variables, include e import.
// No es un compilador: busca declaraciones con expresiones regulares sobre el texto sin comentarios.

const TYPE_WORDS = new Set(['int', 'int8', 'int16', 'int32', 'int64', 'uint', 'uint8', 'uint16', 'uint32', 'uint64',
    'byte', 'sbyte', 'word', 'dword', 'qword', 'short', 'long', 'ulong', 'signed', 'unsigned', 'float', 'double',
    'string', 'char', 'bool', 'void', 'pointer', 'struct']);
const SECTION_RE = /^[ \t]*(global|local|private|public|const)\b/i;

/** Sustituye comentarios y el interior de las cadenas por espacios (conserva posiciones y saltos). */
function mask(text) {
    const out = text.split('');
    const n = text.length;
    let i = 0;
    while (i < n) {
        const c = text[i];
        if (c === '/' && text[i + 1] === '/') {
            while (i < n && text[i] !== '\n') out[i++] = ' ';
        } else if (c === '/' && text[i + 1] === '*') {
            out[i++] = ' '; out[i++] = ' ';
            while (i < n && !(text[i] === '*' && text[i + 1] === '/')) { if (text[i] !== '\n') out[i] = ' '; i++; }
            if (i < n) { out[i++] = ' '; out[i++] = ' '; }
        } else if (c === '"' || c === '\'') {
            i++;
            while (i < n && text[i] !== c && text[i] !== '\n') {
                if (text[i] === '\\') { out[i++] = ' '; }
                if (i < n) out[i++] = ' ';
            }
            i++;
        } else i++;
    }
    return out.join('');
}

function lineStarts(text) {
    const s = [0];
    for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) s.push(i + 1);
    return s;
}
function posOf(starts, off) {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= off) lo = mid; else hi = mid - 1; }
    return { line: lo, character: off - starts[lo] };
}

/** Comentarios // justo encima de la línea, como documentación. */
function docAbove(lines, line) {
    const out = [];
    for (let l = line - 1; l >= 0; l--) {
        const m = /^\s*\/\/\s?(.*)$/.exec(lines[l]);
        if (!m) break;
        out.unshift(m[1]);
    }
    // o comentario al final de la misma línea
    if (!out.length) {
        const m = /\/\/\s?(.*)$/.exec(lines[line] || '');
        if (m) out.push(m[1]);
    }
    return out.join('\n').trim();
}

function parseParams(src) {
    const params = [];
    for (let p of src.split(',')) {
        p = p.replace(/\*/g, ' * ').trim();
        if (!p) continue;
        const words = p.split(/\s+/);
        const name = words.pop();
        params.push({ type: words.join(' ').toLowerCase(), name });
    }
    return params;
}

/** Nombres declarados en el texto de una sección (GLOBAL ... END, PRIVATE ... BEGIN). */
function parseVarNames(body, isConst) {
    const names = [];
    let s = body.replace(/\{[^{}]*\}/g, ' ');           // inicializadores de arrays
    let depth = 0;
    for (let stmt of s.split(';')) {
        // STRUCT nombre ... END
        const words = stmt.trim();
        if (!words) continue;
        if (isConst) {
            const m = /^\s*([A-Za-z_]\w*)\s*=\s*(.*)$/s.exec(stmt.trim());
            if (m) names.push({ name: m[1], value: m[2].trim().replace(/\s+/g, ' ') });
            continue;
        }
        let st = stmt.replace(/\[[^\]]*\]/g, ' ');
        // END cierra un STRUCT anterior
        st = st.replace(/\bend\b/gi, () => { if (depth > 0) depth--; return ' '; });
        const sm = /\bstruct\s+([A-Za-z_]\w*)/i.exec(st);
        if (sm) {
            if (depth === 0) names.push({ name: sm[1], type: 'struct' });
            depth++;
            continue; // lo que sigue en esta sentencia son miembros
        }
        if (depth > 0) continue;
        st = st.replace(/=[^,]*/g, ' ');
        const pieces = st.split(',');
        let type = '';
        for (let i = 0; i < pieces.length; i++) {
            const w = pieces[i].replace(/\*/g, ' ').trim().split(/\s+/).filter(Boolean);
            if (!w.length) continue;
            const name = w.pop();
            if (i === 0) type = w.join(' ').toLowerCase();
            if (!/^[A-Za-z_]\w*$/.test(name) || TYPE_WORDS.has(name.toLowerCase())) continue;
            if (i === 0 && !w.length) continue; // palabra suelta: no es declaración
            names.push({ name, type });
        }
    }
    return names;
}

function parse(text) {
    const m = mask(text);
    const starts = lineStarts(text);
    const lines = text.split(/\r?\n/);
    const res = { procs: [], types: [], consts: [], vars: [], includes: [], imports: [], defines: [] };

    let r;
    const procRe = /^[ \t]*(declare[ \t]+)?(process|function)[ \t]+(?:([A-Za-z_]\w*)[ \t]*(\*[ \t]*)?[ \t]+)?([A-Za-z_]\w*)[ \t]*\(([^)]*)\)/gim;
    while ((r = procRe.exec(m)) !== null) {
        const nameOff = r.index + r[0].lastIndexOf(r[5], r[0].indexOf('('));
        const p = posOf(starts, nameOff);
        res.procs.push({
            name: r[5], kind: r[2].toLowerCase(), declare: !!r[1],
            ret: r[3] ? (r[3] + (r[4] ? ' *' : '')).toLowerCase() : (r[2].toLowerCase() === 'process' ? 'int' : 'int'),
            params: parseParams(text.slice(r.index + r[0].indexOf('(') + 1, r.index + r[0].length - 1)),
            line: p.line, character: p.character, offset: r.index, doc: docAbove(lines, p.line)
        });
    }
    // Fin aproximado de cada proceso: el siguiente proceso (para el esquema y el ámbito de PRIVATE)
    const bodies = res.procs.filter(p => !p.declare).sort((a, b) => a.offset - b.offset);
    for (let i = 0; i < bodies.length; i++) {
        bodies[i].endOffset = i + 1 < bodies.length ? bodies[i + 1].offset - 1 : m.length;
        bodies[i].endLine = posOf(starts, Math.max(bodies[i].offset, bodies[i].endOffset)).line;
    }

    const typeRe = /^[ \t]*type[ \t]+([A-Za-z_]\w*)/gim;
    while ((r = typeRe.exec(m)) !== null) {
        const p = posOf(starts, r.index + r[0].length - r[1].length);
        const after = m.slice(r.index + r[0].length);
        const se = /\b(struct|end)\b/gi;
        let d = 0, endAt = after.length, t;
        while ((t = se.exec(after)) !== null) {
            if (t[1].toLowerCase() === 'struct') d++;
            else if (d > 0) d--;
            else { endAt = t.index; break; }
        }
        const body = after.slice(0, endAt);
        res.types.push({ name: r[1], line: p.line, character: p.character, members: parseVarNames(body, false).map(v => v.name), doc: docAbove(lines, p.line) });
    }

    // Secciones de datos
    const sectRe = /^[ \t]*(global|local|private|public|const)\b/gim;
    while ((r = sectRe.exec(m)) !== null) {
        const kind = r[1].toLowerCase();
        const from = r.index + r[0].length;
        // hasta END (al nivel 0, contando STRUCT ... END), BEGIN, otra sección o proceso
        const rest = m.slice(from);
        const stop = /^[ \t]*(begin|process|function|declare|global|local|private|public|const|type|struct|end)\b/gim;
        let depth = 0, endAt = rest.length, s;
        while ((s = stop.exec(rest)) !== null) {
            const w = s[1].toLowerCase();
            if (w === 'struct') { depth++; continue; }
            if (w === 'end') { if (depth > 0) { depth--; continue; } endAt = s.index; break; }
            endAt = s.index; break;
        }
        // STRUCT en la misma línea que otra cosa (p. ej. "STRUCT pos int x, y; END") no afecta: se quitan luego
        const body = m.slice(from, from + endAt);
        const owner = bodies.find(p => r.index >= p.offset && r.index <= p.endOffset);
        const scope = (kind === 'private' || kind === 'public') && owner ? owner.name : null;
        for (const v of parseVarNames(body, kind === 'const')) {
            const rel = new RegExp('\\b' + v.name + '\\b').exec(body);
            const p = posOf(starts, from + (rel ? rel.index : 0));
            const entry = { name: v.name, type: v.type || '', value: v.value, kind, scope, line: p.line, character: p.character, doc: docAbove(lines, p.line) };
            if (kind === 'const') res.consts.push(entry); else res.vars.push(entry);
        }
    }

    const incRe = /^[ \t]*#?[ \t]*include[ \t]+"([^"]+)"/gim;
    while ((r = incRe.exec(text)) !== null) {
        if (m[r.index + r[0].indexOf('include')] === ' ') continue; // estaba comentado
        res.includes.push({ path: r[1], line: posOf(starts, r.index).line });
    }
    const impRe = /\bimport[ \t]+"([^"]+)"/gi;
    while ((r = impRe.exec(text)) !== null) {
        if (m[r.index] === ' ') continue;
        res.imports.push(r[1].toLowerCase());
    }
    const defRe = /^[ \t]*#[ \t]*define[ \t]+([A-Za-z_]\w*)(\([^)]*\))?[ \t]*(.*)$/gim;
    while ((r = defRe.exec(m)) !== null) {
        const p = posOf(starts, r.index + r[0].indexOf(r[1]));
        res.defines.push({ name: r[1], args: r[2] || '', value: (r[3] || '').trim(), line: p.line, character: p.character });
    }
    return res;
}

module.exports = { parse, mask, lineStarts, posOf };
