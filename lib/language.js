'use strict';
// Autocompletado, ayuda de parámetros, hover, ir a definición y esquema.
const vscode = require('vscode');
const path = require('path');
const fs = require('fs');
const symbols = require('./symbols');
const tc = require('./toolchain');

const KEYWORDS = ['PROCESS', 'FUNCTION', 'BEGIN', 'END', 'IF', 'ELSE', 'ELSEIF', 'SWITCH', 'CASE', 'DEFAULT', 'LOOP',
    'WHILE', 'REPEAT', 'UNTIL', 'FOR', 'FROM', 'TO', 'STEP', 'BREAK', 'CONTINUE', 'RETURN', 'FRAME', 'YIELD', 'CLONE',
    'ONEXIT', 'ON EXIT', 'ON ERROR', 'GOTO', 'JMP', 'CALL', 'DEBUG', 'DECLARE', 'IMPORT', 'INCLUDE', 'CONST', 'GLOBAL',
    'LOCAL', 'PRIVATE', 'PUBLIC', 'TYPE', 'STRUCT', 'POINTER', 'SIZEOF', 'OFFSET', 'AND', 'OR', 'XOR', 'NOT', 'BAND',
    'BOR', 'BXOR', 'BNOT', 'MOD', 'INT', 'INT8', 'INT16', 'INT32', 'INT64', 'UINT', 'UINT8', 'UINT16', 'UINT32', 'UINT64',
    'BYTE', 'SBYTE', 'WORD', 'DWORD', 'QWORD', 'SHORT', 'LONG', 'ULONG', 'FLOAT', 'DOUBLE', 'STRING', 'CHAR', 'BOOL',
    'VOID', 'SIGNED', 'UNSIGNED', 'PROGRAM', 'EMBED_FILE', 'TRUE', 'FALSE', 'NULL'];

const MODULE_LABEL = {
    libmod_3d: 'libmod_3d (3D)', libmod_gfx: 'libmod_gfx', libmod_misc: 'libmod_misc', libmod_input: 'libmod_input',
    libmod_sound: 'libmod_sound', libmod_video: 'libmod_video', libmod_net: 'libmod_net', libmod_netx: 'libmod_netx'
};

// ------------------------------------------------------------------ base de datos

let DB = null;
function db(ctx) {
    if (DB) return DB;
    const raw = JSON.parse(fs.readFileSync(path.join(ctx.extensionPath, 'data', 'bennugd.json'), 'utf8'));
    const fn = new Map(), cons = new Map(), vars = new Map();
    for (const f of raw.functions) {
        if (!fn.has(f.name)) fn.set(f.name, []);
        fn.get(f.name).push(f);
    }
    for (const c of raw.constants) cons.set(c.name, c);
    for (const v of raw.variables) vars.set(v.name, v);
    DB = { functions: fn, constants: cons, variables: vars };
    return DB;
}

function engineKey() { return tc.ENGINES[tc.activeEngine()].key; }
function inEngine(item) { return !item.engines || item.engines.includes(engineKey()); }
function engineNote(item) {
    if (!item.engines || item.engines.length > 1) return '';
    return item.engines[0] === 'bgd3' ? 'solo BennuGD3' : 'solo BennuGD2';
}

function caseOf(name) {
    const c = tc.cfg().get('completion.case', 'lower');
    return c === 'upper' ? name.toUpperCase() : name.toLowerCase();
}

function paramText(p) { return [p.type, p.name].filter(Boolean).join(' '); }
function sigText(f, nameCase) {
    const n = nameCase ? caseOf(f.name) : f.name;
    return `${f.ret && f.ret !== 'void' ? f.ret + ' ' : ''}${n}(${f.params.map(paramText).join(', ')})`;
}

// Enlaces a la documentación: el manual local si el árbol existe; si no, GitHub.
function docLink(ref) {
    if (!ref) return null;
    if (ref.startsWith('bgd3doc:')) {
        const rel = ref.slice(8);
        const [file, anchor] = rel.split('#');
        const root = tc.sourceRoot('bennugd3');
        const local = root && path.join(root, 'docs', 'manual', 'es', file);
        if (local && fs.existsSync(local)) return vscode.Uri.file(local).toString();
        return `https://github.com/Rufidj/BennuGD3/blob/modulos-bgd2/docs/manual/es/${file}#${anchor}`;
    }
    if (ref.startsWith('g3ddoc:')) {
        const root3 = tc.sourceRoot('bennugd3');
        const root2 = tc.sourceRoot('bennugd2');
        for (const p of [root3 && path.join(root3, 'bgdmodules/libmod_3d/src/DOCUMENTACION_MOTOR_3D.md'),
            root2 && path.join(root2, 'modules/libmod_3d/DOCUMENTACION_MOTOR_3D.md')]) {
            if (p && fs.existsSync(p)) return vscode.Uri.file(p).toString();
        }
        return 'https://github.com/Rufidj/libmod_3d/blob/vulkan/DOCUMENTACION_MOTOR_3D.md';
    }
    return null;
}

function functionMarkdown(list) {
    const md = new vscode.MarkdownString(undefined, true);
    md.appendCodeblock(list.map(f => sigText(f, true)).join('\n'), 'bennugd');
    const f = list.find(x => x.doc) || list[0];
    const meta = [f.module ? `\`${MODULE_LABEL[f.module] || f.module}\`` : '', engineNote(f)].filter(Boolean).join(' · ');
    if (meta) md.appendMarkdown(meta + '\n\n');
    if (f.doc) md.appendMarkdown(f.doc.replace(/ \(BGDScript\) \/ `BGC_\w+` \(C\)/g, '').replace(/ \(BGDScript\) \/ `[^`]*` \(C\)/g, '') + '\n\n');
    const link = docLink(f.ref);
    if (link) md.appendMarkdown(`[Abrir documentación](${link})`);
    return md;
}

// ------------------------------------------------------------------ símbolos del proyecto

const parsed = new Map(); // ruta -> {version|mtime, data}

function parseDoc(doc) {
    const key = doc.uri.fsPath;
    const hit = parsed.get(key);
    if (hit && hit.v === 'd' + doc.version) return hit.data;
    const data = symbols.parse(doc.getText());
    parsed.set(key, { v: 'd' + doc.version, data });
    return data;
}

function parseFile(file) {
    const open = vscode.workspace.textDocuments.find(d => d.uri.fsPath === file);
    if (open) return parseDoc(open);
    let st;
    try { st = fs.statSync(file); } catch { return null; }
    const hit = parsed.get(file);
    if (hit && hit.v === 'm' + st.mtimeMs) return hit.data;
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
    const data = symbols.parse(text);
    parsed.set(file, { v: 'm' + st.mtimeMs, data });
    return data;
}

function resolveInclude(fromFile, inc) {
    const cands = [path.resolve(path.dirname(fromFile), inc)];
    for (const w of vscode.workspace.workspaceFolders || []) cands.push(path.resolve(w.uri.fsPath, inc));
    return cands.find(c => tc.isFile(c)) || null;
}

/** El archivo y todo lo que incluye (recursivo), más los archivos del área de trabajo ya vistos. */
function projectFiles(doc) {
    const seen = new Set();
    const order = [];
    const walk = (file, depth) => {
        if (seen.has(file) || depth > 12) return;
        seen.add(file);
        const data = file === doc.uri.fsPath ? parseDoc(doc) : parseFile(file);
        if (!data) return;
        order.push({ file, data });
        for (const inc of data.includes) {
            const r = resolveInclude(file, inc.path);
            if (r) walk(r, depth + 1);
        }
    };
    walk(doc.uri.fsPath, 0);
    // Si este archivo es un include, su principal y lo que este incluye también cuentan
    for (const [file] of parsed) {
        if (seen.has(file) || !/\.prg$/i.test(file)) continue;
        const data = parseFile(file);
        if (data && data.includes.some(i => { const r = resolveInclude(file, i.path); return r && seen.has(r); })) walk(file, 0);
    }
    return order;
}

let workspaceIndexed = false;
async function indexWorkspace() {
    if (workspaceIndexed) return;
    workspaceIndexed = true;
    const uris = await vscode.workspace.findFiles('**/*.{prg,inc,PRG,INC}', '**/{node_modules,build,.git}/**', 2000);
    for (const u of uris) parseFile(u.fsPath);
}

function collectSymbols(doc) {
    const out = { procs: [], types: [], consts: [], vars: [], defines: [], imports: new Set() };
    for (const { file, data } of projectFiles(doc)) {
        for (const k of ['procs', 'types', 'consts', 'vars', 'defines']) for (const s of data[k]) out[k].push(Object.assign({ file }, s));
        for (const i of data.imports) out.imports.add(i);
    }
    return out;
}

// ------------------------------------------------------------------ utilidades de texto

function wordAt(doc, pos) {
    const r = doc.getWordRangeAtPosition(pos, /[A-Za-z_][A-Za-z_0-9]*/);
    return r ? { range: r, word: doc.getText(r) } : null;
}

function inCommentOrString(doc, pos) {
    const text = doc.getText(new vscode.Range(new vscode.Position(Math.max(0, pos.line - 200), 0), pos));
    const m = symbols.mask(text + 'X');
    return m[m.length - 1] !== 'X';
}

/** Busca la llamada abierta en la que está el cursor: nombre y número de parámetro. */
function callContext(doc, pos) {
    const start = new vscode.Position(Math.max(0, pos.line - 30), 0);
    const raw = doc.getText(new vscode.Range(start, pos));
    const text = symbols.mask(raw);
    let depth = 0, commas = 0;
    for (let i = text.length - 1; i >= 0; i--) {
        const c = text[i];
        if (c === ')' || c === ']') depth++;
        else if (c === '[') { if (depth > 0) depth--; else return null; }
        else if (c === '(') {
            if (depth > 0) { depth--; continue; }
            const before = text.slice(0, i).match(/([A-Za-z_][A-Za-z_0-9]*)\s*$/);
            if (!before) return null;
            return { name: before[1], active: commas };
        } else if (c === ',' && depth === 0) commas++;
        else if (c === ';' && depth === 0) return null;
    }
    return null;
}

// ------------------------------------------------------------------ proveedores

function register(ctx) {
    const sel = [{ language: 'bennugd', scheme: 'file' }, { language: 'bennugd', scheme: 'untitled' }];
    const D = () => db(ctx);
    indexWorkspace();

    const completion = vscode.languages.registerCompletionItemProvider(sel, {
        provideCompletionItems(doc, pos) {
            if (inCommentOrString(doc, pos)) return undefined;
            const line = doc.lineAt(pos.line).text.slice(0, pos.character);
            const items = [];

            // miembro: mouse.x, screen.fullscreen, jugador.vida
            const mem = /([A-Za-z_]\w*)\s*(?:\[[^\]]*\])?\s*\.\s*(\w*)$/.exec(line);
            if (mem) {
                const base = mem[1].toLowerCase();
                const v = D().variables.get(base);
                const sy = collectSymbols(doc);
                let members = v ? v.members : [];
                if (!members.length) {
                    const uv = sy.vars.find(x => x.name.toLowerCase() === base);
                    const t = uv && sy.types.find(t => t.name.toLowerCase() === (uv.type || '').toLowerCase());
                    if (t) members = t.members;
                }
                for (const m of members) items.push(new vscode.CompletionItem(m, vscode.CompletionItemKind.Field));
                return items;
            }

            // import "..."
            if (/\bimport\s+"[^"]*$/i.test(line)) {
                const mods = new Set();
                for (const [, list] of D().functions) for (const f of list) if (inEngine(f)) mods.add(f.module);
                mods.delete('core');
                return [...mods].sort().map(m => new vscode.CompletionItem(m, vscode.CompletionItemKind.Module));
            }

            const sy = collectSymbols(doc);
            const imported = sy.imports;

            for (const [name, list] of D().functions) {
                const avail = list.filter(inEngine);
                if (!avail.length) continue;
                const f = avail[0];
                const label = caseOf(name);
                const it = new vscode.CompletionItem({ label, description: f.module }, vscode.CompletionItemKind.Function);
                it.detail = avail.map(x => sigText(x, true)).join('\n');
                it._fns = avail; // la documentación se calcula al mostrarla (resolveCompletionItem)
                it.insertText = new vscode.SnippetString(label + (avail.every(x => !x.params.length) ? '()' : '($0)'));
                it.command = { command: 'editor.action.triggerParameterHints', title: '' };
                it.sortText = (imported.has(f.module) || f.module === 'core' ? '1' : '3') + label;
                items.push(it);
            }
            for (const [name, c] of D().constants) {
                if (!inEngine(c)) continue;
                const it = new vscode.CompletionItem({ label: name, description: c.module }, vscode.CompletionItemKind.Constant);
                it.sortText = (imported.has(c.module) ? '2' : '4') + name.toLowerCase();
                items.push(it);
            }
            for (const [name, v] of D().variables) {
                if (!inEngine(v)) continue;
                const it = new vscode.CompletionItem({ label: name, description: v.kind + ' · ' + v.module }, vscode.CompletionItemKind.Variable);
                it.sortText = '1' + name;
                items.push(it);
            }
            // del usuario
            const here = sy.procs.find(p => p.file === doc.uri.fsPath && !p.declare && pos.line >= p.line && pos.line <= p.endLine);
            const seen = new Set();
            for (const p of sy.procs) {
                if (seen.has('p' + p.name.toLowerCase())) continue;
                seen.add('p' + p.name.toLowerCase());
                const it = new vscode.CompletionItem({ label: p.name, description: p.kind }, p.kind === 'process' ? vscode.CompletionItemKind.Class : vscode.CompletionItemKind.Method);
                it.detail = `${p.kind} ${p.name}(${p.params.map(paramText).join(', ')})`;
                if (p.doc) it.documentation = p.doc;
                it.insertText = new vscode.SnippetString(p.name + (p.params.length ? '($0)' : '()'));
                it.command = { command: 'editor.action.triggerParameterHints', title: '' };
                it.sortText = '0' + p.name.toLowerCase();
                items.push(it);
            }
            for (const v of sy.vars) {
                if (v.scope && (!here || here.name !== v.scope)) continue;
                if (seen.has('v' + v.name.toLowerCase())) continue;
                seen.add('v' + v.name.toLowerCase());
                const it = new vscode.CompletionItem({ label: v.name, description: v.kind }, vscode.CompletionItemKind.Variable);
                it.detail = `${v.kind} ${v.type} ${v.name}`.replace(/\s+/g, ' ');
                it.sortText = '0' + v.name.toLowerCase();
                items.push(it);
            }
            if (here) for (const p of here.params) {
                const it = new vscode.CompletionItem({ label: p.name, description: 'parámetro' }, vscode.CompletionItemKind.Variable);
                it.sortText = '0' + p.name.toLowerCase();
                items.push(it);
            }
            for (const c of sy.consts.concat(sy.defines)) {
                const it = new vscode.CompletionItem({ label: c.name, description: c.value !== undefined ? '= ' + c.value : '' }, vscode.CompletionItemKind.Constant);
                it.sortText = '0' + c.name.toLowerCase();
                items.push(it);
            }
            for (const t of sy.types) {
                const it = new vscode.CompletionItem({ label: t.name, description: 'type' }, vscode.CompletionItemKind.Struct);
                it.sortText = '0' + t.name.toLowerCase();
                items.push(it);
            }
            for (const k of KEYWORDS) {
                const it = new vscode.CompletionItem(tc.cfg().get('completion.keywordCase', 'upper') === 'lower' ? k.toLowerCase() : k, vscode.CompletionItemKind.Keyword);
                it.sortText = '5' + k;
                items.push(it);
            }
            return items;
        },
        resolveCompletionItem(item) {
            if (item._fns && !item.documentation) item.documentation = functionMarkdown(item._fns);
            return item;
        }
    }, '.', '"');

    const signature = vscode.languages.registerSignatureHelpProvider(sel, {
        provideSignatureHelp(doc, pos) {
            const call = callContext(doc, pos);
            if (!call) return null;
            let list = (D().functions.get(call.name.toUpperCase()) || []).filter(inEngine);
            const sh = new vscode.SignatureHelp();
            if (list.length) {
                for (const f of list) {
                    const si = new vscode.SignatureInformation(sigText(f, true), f.doc ? new vscode.MarkdownString(f.doc.split('\n\n')[0]) : undefined);
                    si.parameters = f.params.map(p => new vscode.ParameterInformation(paramText(p)));
                    sh.signatures.push(si);
                }
            } else {
                const sy = collectSymbols(doc);
                const ps = sy.procs.filter(p => p.name.toLowerCase() === call.name.toLowerCase());
                if (!ps.length) return null;
                const p = ps.find(x => !x.declare) || ps[0];
                const si = new vscode.SignatureInformation(`${p.kind} ${p.name}(${p.params.map(paramText).join(', ')})`, p.doc || undefined);
                si.parameters = p.params.map(x => new vscode.ParameterInformation(paramText(x)));
                sh.signatures.push(si);
                list = [{ params: p.params }];
            }
            // la sobrecarga más corta que admite el parámetro activo
            let best = 0, bestLen = Infinity;
            list.forEach((f, i) => { if (f.params.length > call.active && f.params.length < bestLen) { best = i; bestLen = f.params.length; } });
            sh.activeSignature = best;
            sh.activeParameter = call.active;
            return sh;
        }
    }, '(', ',');

    const hover = vscode.languages.registerHoverProvider(sel, {
        provideHover(doc, pos) {
            const w = wordAt(doc, pos);
            if (!w || inCommentOrString(doc, pos)) return null;
            const up = w.word.toUpperCase();
            const sy = collectSymbols(doc);
            const lo = w.word.toLowerCase();
            const p = sy.procs.find(x => x.name.toLowerCase() === lo && !x.declare) || sy.procs.find(x => x.name.toLowerCase() === lo);
            if (p) {
                const md = new vscode.MarkdownString();
                md.appendCodeblock(`${p.kind}${p.kind === 'function' && p.ret ? ' ' + p.ret : ''} ${p.name}(${p.params.map(paramText).join(', ')})`, 'bennugd');
                if (p.doc) md.appendMarkdown(p.doc + '\n\n');
                md.appendMarkdown(`*${path.basename(p.file)}:${p.line + 1}*`);
                return new vscode.Hover(md, w.range);
            }
            const fns = D().functions.get(up);
            if (fns) return new vscode.Hover(functionMarkdown(fns), w.range);
            const here = sy.procs.find(x => x.file === doc.uri.fsPath && !x.declare && pos.line >= x.line && pos.line <= x.endLine);
            const v = sy.vars.find(x => x.name.toLowerCase() === lo && (!x.scope || (here && here.name === x.scope)));
            if (v) {
                const md = new vscode.MarkdownString();
                md.appendCodeblock(`${v.kind} ${v.type ? v.type + ' ' : ''}${v.name}`, 'bennugd');
                if (v.doc) md.appendMarkdown(v.doc);
                return new vscode.Hover(md, w.range);
            }
            const c = sy.consts.find(x => x.name.toLowerCase() === lo) || sy.defines.find(x => x.name.toLowerCase() === lo);
            if (c) {
                const md = new vscode.MarkdownString();
                md.appendCodeblock(`${c.args !== undefined ? '#define' : 'const'} ${c.name}${c.args || ''} = ${c.value}`, 'bennugd');
                return new vscode.Hover(md, w.range);
            }
            const k = D().constants.get(up);
            if (k) return new vscode.Hover(new vscode.MarkdownString(`constante \`${k.name}\` · \`${k.module}\`${engineNote(k) ? ' · ' + engineNote(k) : ''}`), w.range);
            const gv = D().variables.get(lo);
            if (gv) {
                const md = new vscode.MarkdownString(`variable ${gv.kind === 'global' ? 'global' : 'local (de cada proceso)'} \`${gv.name}\` · \`${gv.module}\``);
                if (gv.members.length) md.appendMarkdown('\n\nCampos: ' + gv.members.map(m => '`' + m + '`').join(', '));
                return new vscode.Hover(md, w.range);
            }
            return null;
        }
    });

    const definition = vscode.languages.registerDefinitionProvider(sel, {
        provideDefinition(doc, pos) {
            // include "archivo"
            const line = doc.lineAt(pos.line).text;
            const inc = /include\s+"([^"]+)"/i.exec(line);
            if (inc && pos.character >= inc.index) {
                const r = resolveInclude(doc.uri.fsPath, inc[1]);
                if (r) return new vscode.Location(vscode.Uri.file(r), new vscode.Position(0, 0));
            }
            const w = wordAt(doc, pos);
            if (!w) return null;
            const lo = w.word.toLowerCase();
            const sy = collectSymbols(doc);
            const here = sy.procs.find(x => x.file === doc.uri.fsPath && !x.declare && pos.line >= x.line && pos.line <= x.endLine);
            const found = []
                .concat(sy.procs.filter(x => x.name.toLowerCase() === lo).sort((a, b) => a.declare - b.declare))
                .concat(sy.vars.filter(x => x.name.toLowerCase() === lo && (!x.scope || (here && here.name === x.scope))))
                .concat(sy.consts.filter(x => x.name.toLowerCase() === lo))
                .concat(sy.types.filter(x => x.name.toLowerCase() === lo))
                .concat(sy.defines.filter(x => x.name.toLowerCase() === lo));
            if (!found.length) {
                // procesos de otros archivos del área de trabajo
                for (const [file, hit] of parsed) for (const p of hit.data.procs) if (p.name.toLowerCase() === lo) found.push(Object.assign({ file }, p));
            }
            return found.map(s => new vscode.Location(vscode.Uri.file(s.file), new vscode.Position(s.line, s.character)));
        }
    });

    const outline = vscode.languages.registerDocumentSymbolProvider(sel, {
        provideDocumentSymbols(doc) {
            const data = parseDoc(doc);
            const out = [];
            const mk = (name, detail, kind, line, ch, endLine) => {
                const sel = new vscode.Range(line, ch, line, ch + name.length);
                const last = endLine == null || endLine <= line ? null : Math.min(endLine, doc.lineCount - 1);
                const range = last == null ? new vscode.Range(line, 0, line, ch + name.length)
                    : new vscode.Range(line, 0, last, doc.lineAt(last).text.length);
                return new vscode.DocumentSymbol(name, detail, kind, range, sel);
            };
            for (const p of data.procs) {
                if (p.declare) continue;
                const s = mk(p.name, `${p.kind}(${p.params.map(paramText).join(', ')})`, p.kind === 'process' ? vscode.SymbolKind.Class : vscode.SymbolKind.Function, p.line, p.character, p.endLine);
                for (const v of data.vars.filter(v => v.scope === p.name)) s.children.push(mk(v.name, v.kind + ' ' + v.type, vscode.SymbolKind.Variable, v.line, v.character));
                out.push(s);
            }
            for (const t of data.types) out.push(mk(t.name, 'type', vscode.SymbolKind.Struct, t.line, t.character));
            for (const c of data.consts) out.push(mk(c.name, '= ' + c.value, vscode.SymbolKind.Constant, c.line, c.character));
            for (const d of data.defines) out.push(mk(d.name, '#define ' + d.value, vscode.SymbolKind.Constant, d.line, d.character));
            for (const v of data.vars.filter(v => !v.scope)) out.push(mk(v.name, v.kind + ' ' + v.type, vscode.SymbolKind.Variable, v.line, v.character));
            return out;
        }
    });

    const wsSymbols = vscode.languages.registerWorkspaceSymbolProvider({
        async provideWorkspaceSymbols(query) {
            await indexWorkspace();
            const q = query.toLowerCase();
            const out = [];
            for (const [file, hit] of parsed) for (const p of hit.data.procs) {
                if (p.declare || (q && !p.name.toLowerCase().includes(q))) continue;
                out.push(new vscode.SymbolInformation(p.name, p.kind === 'process' ? vscode.SymbolKind.Class : vscode.SymbolKind.Function, path.basename(file),
                    new vscode.Location(vscode.Uri.file(file), new vscode.Position(p.line, p.character))));
            }
            return out;
        }
    });

    const watcher = vscode.workspace.createFileSystemWatcher('**/*.{prg,inc,PRG,INC}');
    watcher.onDidChange(u => parseFile(u.fsPath));
    watcher.onDidCreate(u => parseFile(u.fsPath));
    watcher.onDidDelete(u => parsed.delete(u.fsPath));

    ctx.subscriptions.push(completion, signature, hover, definition, outline, wsSymbols, watcher);
}

module.exports = { register, db };
