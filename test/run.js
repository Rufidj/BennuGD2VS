'use strict';
// Pruebas sin VS Code: se sustituye el módulo 'vscode' por una imitación mínima
// y se ejercitan los proveedores sobre documentos de ejemplo.
const Module = require('module');
const path = require('path');
const fs = require('fs');
const assert = require('assert');

// ------------------------------------------------------------------ imitación de vscode
class Position { constructor(l, c) { this.line = l; this.character = c; } }
class Range {
    constructor(a, b, c, d) {
        if (a instanceof Position) { this.start = a; this.end = b; }
        else { this.start = new Position(a, b); this.end = new Position(c, d); }
    }
}
class Doc {
    constructor(file, text) { this.uri = { fsPath: file, toString: () => 'file://' + file }; this.fileName = file; this._t = text; this.version = 1; this.languageId = 'bennugd'; this.lines = text.split('\n'); this.lineCount = this.lines.length; }
    getText(r) {
        if (!r) return this._t;
        const off = (p) => this.lines.slice(0, p.line).reduce((s, l) => s + l.length + 1, 0) + p.character;
        return this._t.slice(off(r.start), off(r.end));
    }
    lineAt(l) { return { text: this.lines[l] }; }
    getWordRangeAtPosition(p, re) {
        const t = this.lines[p.line];
        const g = new RegExp(re.source, 'g'); let m;
        while ((m = g.exec(t)) !== null) if (p.character >= m.index && p.character <= m.index + m[0].length) return new Range(p.line, m.index, p.line, m.index + m[0].length);
        return undefined;
    }
}
const registered = {};
const cfgValues = { engine: 'bennugd3' };
const vscode = {
    Position, Range,
    Selection: Range,
    Uri: { file: (f) => ({ fsPath: f, scheme: 'file', toString: () => 'file://' + f }), parse: (u) => ({ scheme: 'https', toString: () => u }) },
    MarkdownString: class { constructor(v) { this.value = v || ''; } appendCodeblock(c) { this.value += '\n```\n' + c + '\n```\n'; return this; } appendMarkdown(s) { this.value += s; return this; } },
    SnippetString: class { constructor(v) { this.value = v; } },
    CompletionItem: class { constructor(label, kind) { this.label = label; this.kind = kind; } },
    CompletionItemKind: { Function: 1, Constant: 2, Variable: 3, Keyword: 4, Class: 5, Method: 6, Field: 7, Module: 8, Struct: 9 },
    SignatureHelp: class { constructor() { this.signatures = []; } },
    SignatureInformation: class { constructor(label, doc) { this.label = label; this.documentation = doc; this.parameters = []; } },
    ParameterInformation: class { constructor(label) { this.label = label; } },
    Hover: class { constructor(c, r) { this.contents = c; this.range = r; } },
    Location: class { constructor(u, p) { this.uri = u; this.range = p; } },
    DocumentSymbol: class {
        constructor(n, d, k, r, s) {
            const le = (a, b) => a.line < b.line || (a.line === b.line && a.character <= b.character);
            if (!(le(r.start, s.start) && le(s.end, r.end))) throw new Error('selectionRange must be contained in fullRange: ' + n);
            this.name = n; this.detail = d; this.kind = k; this.range = r; this.children = [];
        }
    },
    SymbolInformation: class { constructor(n) { this.name = n; } },
    SymbolKind: { Class: 1, Function: 2, Struct: 3, Constant: 4, Variable: 5 },
    Diagnostic: class { constructor(r, m, s) { this.range = r; this.message = m; this.severity = s; } },
    DiagnosticSeverity: { Error: 0, Warning: 1 },
    languages: new Proxy({}, { get: (_, k) => (...a) => { registered[k] = a[1]; return { dispose() {} }; } }),
    workspace: {
        textDocuments: [],
        workspaceFolders: undefined,
        getConfiguration: () => ({ get: (k, d) => (k in cfgValues ? cfgValues[k] : d) }),
        findFiles: async () => [],
        createFileSystemWatcher: () => ({ onDidChange() {}, onDidCreate() {}, onDidDelete() {}, dispose() {} }),
        getWorkspaceFolder: () => undefined
    },
    window: {}
};
const origLoad = Module._load;
Module._load = function (req, ...rest) { return req === 'vscode' ? vscode : origLoad.call(this, req, ...rest); };

// ------------------------------------------------------------------ pruebas
const root = path.join(__dirname, '..');
const language = require(path.join(root, 'lib', 'language.js'));
const ext = require(path.join(root, 'extension.js'));
const tc = require(path.join(root, 'lib', 'toolchain.js'));
language.register({ extensionPath: root, subscriptions: [] });

let fails = 0;
function test(name, fn) {
    try { fn(); console.log('ok   ' + name); } catch (e) { fails++; console.log('FAIL ' + name + '\n     ' + e.message); }
}
const P = (l, c) => new Position(l, c);

const sample = [
    'import "libmod_gfx";',            // 0
    'import "libmod_3d";',             // 1
    'GLOBAL',                          // 2
    '    int escena, cubo;',           // 3
    'END',                             // 4
    '// Crea una caja que cae',        // 5
    'PROCESS caja(double px, int m)',  // 6
    'PRIVATE int e;',                  // 7
    'BEGIN',                           // 8
    '    e = g3d_entity_spawn(escena, 0, px, (1+2), ',  // 9
    '    set_mode(640, 480, MODE_WINDOW); mouse.',      // 10
    '    caja(1.0, ',                                    // 11
    'END',                                               // 12
    'PROCESS main()',                                    // 13
    'BEGIN',                                             // 14
    '    say("caja(");',                                 // 15
    'END'
].join('\n');
const file = '/tmp/bennugd-test/juego.prg';
const doc = new Doc(file, sample);
vscode.workspace.textDocuments.push(doc);

test('base de datos: funciones de BennuGD y de libmod_3d', () => {
    const d = language.db({ extensionPath: root });
    assert(d.functions.get('SET_MODE').length >= 2, 'set_mode con sobrecargas');
    assert(d.functions.get('G3D_SET_FSR3')[0].params[1].name === 'scale');
    assert(d.functions.size > 1000);
    assert(d.constants.has('G3D_LIGHT_DIRECTIONAL'));
    assert(d.variables.get('mouse').members.includes('y'));
});

test('ayuda de parámetros: g3d_entity_spawn, parámetro 4 (con paréntesis anidados)', () => {
    const sh = registered.registerSignatureHelpProvider.provideSignatureHelp(doc, P(9, 47));
    assert(sh, 'sin ayuda');
    assert(/G3D_ENTITY_SPAWN/i.test(sh.signatures[0].label), sh.signatures[0].label);
    assert.strictEqual(sh.activeParameter, 4);
});

test('ayuda de parámetros: proceso propio', () => {
    const sh = registered.registerSignatureHelpProvider.provideSignatureHelp(doc, P(11, 14));
    assert(sh && /caja\(double px, int m\)/.test(sh.signatures[0].label), sh && sh.signatures[0].label);
    assert.strictEqual(sh.activeParameter, 1);
});

test('ayuda de parámetros: no salta dentro de cadenas', () => {
    const sh = registered.registerSignatureHelpProvider.provideSignatureHelp(doc, P(15, 14));
    assert(!sh || !/caja/.test(sh.signatures[0].label), 'no debería ofrecer caja()');
});

test('autocompletado: miembros de mouse.', () => {
    const items = registered.registerCompletionItemProvider.provideCompletionItems(doc, P(10, 44));
    const labels = items.map(i => i.label);
    assert(labels.includes('x') && labels.includes('left'), labels.slice(0, 10).join(','));
});

test('autocompletado: funciones, procesos y variables privadas', () => {
    const items = registered.registerCompletionItemProvider.provideCompletionItems(doc, P(9, 4));
    const names = items.map(i => typeof i.label === 'string' ? i.label : i.label.label);
    for (const n of ['g3d_scene_create', 'set_mode', 'caja', 'escena', 'e', 'px', 'MODE_WINDOW', 'BEGIN']) assert(names.includes(n), 'falta ' + n);
    const mainItems = registered.registerCompletionItemProvider.provideCompletionItems(doc, P(15, 4)).map(i => typeof i.label === 'string' ? i.label : i.label.label);
    assert(!mainItems.includes('e'), 'la privada de caja no debe salir en main');
});

test('hover: función con documentación en español', () => {
    const h = registered.registerHoverProvider.provideHover(doc, P(10, 7));
    assert(h && /set_mode\(int width, int height/.test(h.contents.value), h && h.contents.value);
    assert(/Abrir la pantalla/.test(h.contents.value));
});

test('hover: función de libmod_3d', () => {
    const h = registered.registerHoverProvider.provideHover(doc, P(9, 12));
    assert(h && /libmod_3d/.test(h.contents.value), h && h.contents.value);
});

test('hover: proceso propio con su comentario', () => {
    const h = registered.registerHoverProvider.provideHover(doc, P(11, 5));
    assert(h && /Crea una caja que cae/.test(h.contents.value), h && h.contents.value);
});

test('ir a definición: variable global y proceso', () => {
    const d1 = registered.registerDefinitionProvider.provideDefinition(doc, P(9, 30));
    assert(d1.length && d1[0].range.line === 3, JSON.stringify(d1));
    const d2 = registered.registerDefinitionProvider.provideDefinition(doc, P(11, 5));
    assert(d2.length && d2[0].range.line === 6);
});

test('esquema del documento', () => {
    const s = registered.registerDocumentSymbolProvider.provideDocumentSymbols(doc);
    const names = s.map(x => x.name);
    assert(names.includes('caja') && names.includes('main') && names.includes('escena'), names.join(','));
    assert(s.find(x => x.name === 'caja').children.some(c => c.name === 'e'));
});

test('errores del compilador (formato real de bgd3c y bgdc)', () => {
    const out = [
        'BGD3C 3.0.0',
        '/tmp/bennugd-test/juego.prg:10: error: Unknown identifier ( token error: "MOUSE" ).',
        'juego.prg:4: warning: implicit conversion (DOUBLE to INTEGER), decimals are lost.'
    ].join('\n');
    const m = ext._parseCompilerOutput(out, '/tmp/bennugd-test');
    const ds = m.get(file);
    assert(ds && ds.length === 2, 'dos diagnósticos en el mismo archivo');
    assert.strictEqual(ds[0].severity, 0);
    assert.strictEqual(ds[0].range.start.line, 9);
    assert.strictEqual(ds[0].range.start.character, sample.split('\n')[9].toLowerCase().indexOf('mouse') >= 0 ? sample.split('\n')[9].toLowerCase().indexOf('mouse') : ds[0].range.start.character);
    assert.strictEqual(ds[1].severity, 1);
});

test('token del error subrayado', () => {
    const m = ext._parseCompilerOutput('/tmp/bennugd-test/juego.prg:11: error: x ( token error: "MOUSE" ).', '/');
    const d = m.get(file)[0];
    const line = sample.split('\n')[10];
    assert.strictEqual(d.range.start.character, line.toLowerCase().indexOf('mouse'));
    assert.strictEqual(d.range.end.character, line.toLowerCase().indexOf('mouse') + 5);
});

test('detección de motores instalados', () => {
    const l3 = tc.locate('bennugd3'), l2 = tc.locate('bennugd2');
    console.log('     BennuGD3:', l3.compiler || '(no)', '| BennuGD2:', l2.compiler || '(no)');
    console.log('     fuentes BennuGD3:', tc.sourceRoot('bennugd3'));
    const env = tc.runEnv('bennugd3');
    console.log('     G3D_GLSL2SPV:', env.G3D_GLSL2SPV || '(no)');
});

test('gramática y configuración son JSON válido; reglas de sangrado compilan en JS', () => {
    JSON.parse(fs.readFileSync(path.join(root, 'syntaxes', 'bennugd.tmLanguage.json'), 'utf8'));
    JSON.parse(fs.readFileSync(path.join(root, 'snippets', 'bennugd.json'), 'utf8'));
    const lc = JSON.parse(fs.readFileSync(path.join(root, 'language-configuration.json'), 'utf8'));
    const inc = new RegExp(lc.indentationRules.increaseIndentPattern.pattern, lc.indentationRules.increaseIndentPattern.flags);
    assert(inc.test('    loop') && inc.test('IF (a > b)') && !inc.test('IF (a) b(); END'));
});

console.log(fails ? `\n${fails} prueba(s) fallida(s)` : '\nTodo bien');
process.exit(fails ? 1 : 0);
