'use strict';
// Extensión de VS Code para BennuGD2 y BennuGD3 (con libmod_3d).
const vscode = require('vscode');
const path = require('path');
const fs = require('fs');
const cp = require('child_process');
const tc = require('./lib/toolchain');
const language = require('./lib/language');

let output, diagnostics, statusItem, runStatusItem;
let running = null;      // { proc | terminal, file }
let compiling = null;

// ------------------------------------------------------------------ errores del compilador

const ERR_RE = /^(.*?):(\d+):\s*(error|warning|aviso)\s*:\s*(.*)$/gim;

function parseCompilerOutput(text, cwd) {
    const byFile = new Map();
    let m;
    ERR_RE.lastIndex = 0;
    while ((m = ERR_RE.exec(text)) !== null) {
        let file = m[1].trim();
        if (!path.isAbsolute(file)) file = path.resolve(cwd, file);
        const line = Math.max(0, parseInt(m[2], 10) - 1);
        const msg = m[4].trim();
        let range = new vscode.Range(line, 0, line, Number.MAX_SAFE_INTEGER);
        // "( token error: "X" )": subraya esa palabra si está en la línea
        const tok = /token error:\s*"([^"]+)"/i.exec(msg);
        const docText = readLine(file, line);
        if (docText !== null) {
            const first = docText.search(/\S/);
            range = new vscode.Range(line, Math.max(0, first), line, docText.length);
            if (tok) {
                const i = docText.toLowerCase().indexOf(tok[1].toLowerCase());
                if (i >= 0) range = new vscode.Range(line, i, line, i + tok[1].length);
            }
        }
        const sev = m[3].toLowerCase() === 'error' ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning;
        const d = new vscode.Diagnostic(range, msg, sev);
        d.source = 'bennugd';
        if (!byFile.has(file)) byFile.set(file, []);
        byFile.get(file).push(d);
    }
    return byFile;
}

function readLine(file, line) {
    const doc = vscode.workspace.textDocuments.find(d => d.uri.fsPath === file);
    if (doc) return line < doc.lineCount ? doc.lineAt(line).text : null;
    try { const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/); return line < lines.length ? lines[line] : null; } catch { return null; }
}

// ------------------------------------------------------------------ helpers

function engineOrFail(needRunner) {
    const engine = tc.activeEngine();
    const e = tc.ENGINES[engine];
    const loc = tc.locate(engine);
    if (!loc.compiler || (needRunner && !loc.runner)) {
        const missing = !loc.compiler ? e.compiler : e.runner;
        vscode.window.showErrorMessage(
            `No encuentro ${missing} (${e.label}). Indica su carpeta en el ajuste "bennugd.${engine}.binDir" o añádela al PATH.`,
            'Abrir ajustes', 'Cambiar de motor').then(a => {
            if (a === 'Abrir ajustes') vscode.commands.executeCommand('workbench.action.openSettings', `bennugd.${engine}.binDir`);
            if (a === 'Cambiar de motor') vscode.commands.executeCommand('bennugd.selectEngine');
        });
        return null;
    }
    return { engine, e, loc };
}

function currentDoc() {
    const ed = vscode.window.activeTextEditor;
    if (ed && ed.document.languageId === 'bennugd') return ed.document;
    // el último .prg visible
    const vis = vscode.window.visibleTextEditors.find(x => x.document.languageId === 'bennugd');
    return vis ? vis.document : (ed ? ed.document : null);
}

function dcbPath(mainFile, e) {
    return path.join(path.dirname(mainFile), path.basename(mainFile, path.extname(mainFile)) + e.dcb);
}

function spawnCollect(cmd, args, opts, onData) {
    return new Promise((resolve) => {
        let proc;
        try { proc = cp.spawn(cmd, args, opts); } catch (err) { resolve({ code: -1, text: String(err) }); return; }
        let text = '';
        const add = (b) => { const s = b.toString(); text += s; if (onData) onData(s); };
        proc.stdout.on('data', add);
        proc.stderr.on('data', add);
        proc.on('error', (err) => { text += String(err) + '\n'; });
        proc.on('close', (code) => resolve({ code, text }));
        compiling = proc;
    });
}

// ------------------------------------------------------------------ compilar

async function compile(opts = {}) {
    const t = engineOrFail(false);
    if (!t) return null;
    const doc = currentDoc();
    if (tc.cfg().get('saveBeforeCompile', true)) await vscode.workspace.saveAll(false);
    const main = await tc.resolveMainFile(doc);
    if (!main) { vscode.window.showErrorMessage('No hay ningún archivo .prg abierto para compilar.'); return null; }
    const cwd = path.dirname(main);
    const args = (tc.cfg().get('compilerArgs') || []).map(tc.expand);
    if (opts.extraArgs) args.push(...opts.extraArgs);
    args.push(main);

    diagnostics.clear();
    output.clear();
    if (tc.cfg().get('revealOutput', 'onError') === 'always') output.show(true);
    output.appendLine(`> ${t.loc.compiler} ${args.map(a => /\s/.test(a) ? `"${a}"` : a).join(' ')}`);
    statusItem.text = `$(sync~spin) ${t.e.label}: compilando…`;
    const r = await spawnCollect(t.loc.compiler, args, { cwd, env: tc.runEnv(t.engine) }, s => output.append(s));
    compiling = null;
    updateStatus();

    const byFile = parseCompilerOutput(r.text, cwd);
    for (const [file, ds] of byFile) diagnostics.set(vscode.Uri.file(file), ds);
    const errors = [...byFile.values()].flat().filter(d => d.severity === vscode.DiagnosticSeverity.Error).length;
    if (r.code !== 0 || errors) {
        output.show(true);
        const first = [...byFile.entries()].find(([, ds]) => ds.some(d => d.severity === vscode.DiagnosticSeverity.Error));
        if (first && tc.cfg().get('jumpToError', true)) {
            const d = first[1].find(x => x.severity === vscode.DiagnosticSeverity.Error);
            const ed = await vscode.window.showTextDocument(vscode.Uri.file(first[0]), { preserveFocus: false });
            ed.selection = new vscode.Selection(d.range.start, d.range.start);
            ed.revealRange(d.range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
        }
        vscode.window.setStatusBarMessage(`$(error) ${t.e.label}: error al compilar`, 5000);
        return null;
    }
    vscode.window.setStatusBarMessage(`$(check) ${t.e.label}: compilado ${path.basename(main)}`, 4000);
    return { main, t };
}

// ------------------------------------------------------------------ ejecutar

function stop() {
    if (!running) return false;
    if (running.proc) {
        // bgdi/bgd3i no siempre atienden SIGTERM: se corta del todo
        try { running.proc.kill(tc.IS_WIN ? undefined : 'SIGKILL'); } catch { /* ya había terminado */ }
    }
    if (running.terminal) running.terminal.dispose();
    running = null;
    updateStatus();
    return true;
}

async function run(opts = {}) {
    let res = null;
    if (opts.compile !== false) {
        res = await compile();
        if (!res) return;
    }
    const t = res ? res.t : engineOrFail(true);
    if (!t) return;
    if (!t.loc.runner) { engineOrFail(true); return; }
    const main = res ? res.main : await tc.resolveMainFile(currentDoc());
    if (!main) return;
    const dcb = dcbPath(main, t.e);
    if (!tc.isFile(dcb)) { vscode.window.showErrorMessage(`No existe ${path.basename(dcb)}: compila primero.`); return; }
    stop();
    const cwd = path.dirname(main);
    const args = [dcb, ...(tc.cfg().get('runArgs') || []).map(tc.expand)];
    const env = tc.runEnv(t.engine);

    if (tc.cfg().get('runIn', 'output') === 'terminal') {
        const term = vscode.window.createTerminal({ name: `${t.e.label}: ${path.basename(main)}`, shellPath: t.loc.runner, shellArgs: args, cwd, env });
        term.show(true);
        running = { terminal: term, file: main };
        updateStatus();
        return;
    }
    output.appendLine('');
    output.appendLine(`> ${t.loc.runner} ${args.map(a => /\s/.test(a) ? `"${a}"` : a).join(' ')}`);
    if (tc.cfg().get('revealOutput', 'onError') !== 'never') output.show(true);
    const proc = cp.spawn(t.loc.runner, args, { cwd, env });
    running = { proc, file: main };
    proc.stdout.on('data', b => output.append(b.toString()));
    proc.stderr.on('data', b => output.append(b.toString()));
    proc.on('error', err => output.appendLine(String(err)));
    proc.on('close', (code, signal) => {
        output.appendLine(`\n[${t.e.label}] terminado ${signal ? '(' + signal + ')' : 'con código ' + code}`);
        if (running && running.proc === proc) { running = null; updateStatus(); }
    });
    updateStatus();
}

// ------------------------------------------------------------------ BennuGD3: paquetes y C

async function buildTarget(target, outDir) {
    if (tc.activeEngine() !== 'bennugd3') {
        vscode.window.showWarningMessage('Los paquetes y la traducción a C son de BennuGD3. Cambia de motor en la barra de estado.');
        return;
    }
    const extra = ['-t', target];
    if (outDir) extra.push('--out', outDir);
    const res = await compile({ extraArgs: extra });
    if (!res) return;
    output.show(true);
    const dir = outDir || path.join(path.dirname(res.main), target === 'c' ? '' : 'out');
    vscode.window.showInformationMessage(target === 'c' ? 'Traducido a C.' : `Paquete ${target} creado.`, 'Abrir carpeta')
        .then(a => { if (a) vscode.env.openExternal(vscode.Uri.file(dir)); });
}

async function buildPackage() {
    const pick = await vscode.window.showQuickPick(tc.PLATFORMS.map(p => ({ label: p.label, description: p.id, detail: p.detail, id: p.id })),
        { placeHolder: 'Plataforma del paquete (bgd3c -t …)' });
    if (!pick) return;
    const out = tc.expand(tc.cfg().get('packageOutDir') || '');
    await buildTarget(pick.id, out || null);
}

// ------------------------------------------------------------------ motor / barra de estado

function updateStatus() {
    const engine = tc.activeEngine();
    const e = tc.ENGINES[engine];
    const loc = tc.locate(engine);
    statusItem.text = `${loc.compiler ? '$(rocket)' : '$(warning)'} ${e.label}`;
    statusItem.tooltip = loc.compiler ? `${loc.compiler}\nClic para cambiar de motor` : `No encuentro ${e.compiler}. Clic para elegir motor.`;
    const show = vscode.window.activeTextEditor && vscode.window.activeTextEditor.document.languageId === 'bennugd';
    if (show || running) statusItem.show(); else statusItem.hide();
    if (running) {
        runStatusItem.text = '$(debug-stop) Detener';
        runStatusItem.tooltip = `Detener ${path.basename(running.file)}`;
        runStatusItem.command = 'bennugd.stop';
    } else {
        runStatusItem.text = '$(play) Ejecutar';
        runStatusItem.tooltip = 'Compilar y ejecutar';
        runStatusItem.command = 'bennugd.run';
    }
    if (show || running) runStatusItem.show(); else runStatusItem.hide();
}

async function selectEngine() {
    const items = Object.entries(tc.ENGINES).map(([id, e]) => {
        const loc = tc.locate(id);
        return { label: e.label, id, description: loc.compiler ? path.dirname(loc.compiler) : 'no encontrado', detail: id === 'bennugd3' ? 'bgd3c / bgd3i · .dcb3 · paquetes y C nativo' : 'bgdc / bgdi · .dcb' };
    });
    items.push({ label: 'Automático', id: 'auto', description: 'BennuGD3 si está instalado; si no, BennuGD2' });
    const pick = await vscode.window.showQuickPick(items, { placeHolder: `Motor actual: ${tc.ENGINES[tc.activeEngine()].label}` });
    if (!pick) return;
    const target = vscode.workspace.workspaceFolders ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
    tc.setEngineOverride(null);
    await tc.cfg().update('engine', pick.id, target);
    tc.clearCache();
    updateStatus();
}

async function openDocs() {
    const items = [];
    const r3 = tc.sourceRoot('bennugd3');
    const man = r3 && path.join(r3, 'docs', 'manual', 'es', 'README.md');
    items.push({ label: 'Manual de BennuGD3', target: man && tc.isFile(man) ? vscode.Uri.file(man) : vscode.Uri.parse('https://github.com/Rufidj/BennuGD3/tree/modulos-bgd2/docs/manual/es') });
    const d3 = [r3 && path.join(r3, 'bgdmodules/libmod_3d/src/DOCUMENTACION_MOTOR_3D.md'), tc.sourceRoot('bennugd2') && path.join(tc.sourceRoot('bennugd2'), 'modules/libmod_3d/DOCUMENTACION_MOTOR_3D.md')].find(p => p && tc.isFile(p));
    items.push({ label: 'Motor 3D (libmod_3d): documentación', target: d3 ? vscode.Uri.file(d3) : vscode.Uri.parse('https://github.com/Rufidj/libmod_3d/blob/vulkan/DOCUMENTACION_MOTOR_3D.md') });
    items.push({ label: 'Motor 3D (libmod_3d): lista completa de funciones', target: vscode.Uri.parse('https://github.com/Rufidj/libmod_3d/blob/vulkan/docs/API.md') });
    const pick = await vscode.window.showQuickPick(items);
    if (!pick) return;
    if (pick.target.scheme === 'file') {
        if (pick.target.fsPath.endsWith('.md')) vscode.commands.executeCommand('markdown.showPreview', pick.target);
        else vscode.window.showTextDocument(pick.target);
    } else vscode.env.openExternal(pick.target);
}

// ------------------------------------------------------------------ activación

function activate(ctx) {
    output = vscode.window.createOutputChannel('BennuGD');
    diagnostics = vscode.languages.createDiagnosticCollection('bennugd');
    statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
    statusItem.command = 'bennugd.selectEngine';
    runStatusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 49);

    ctx.subscriptions.push(output, diagnostics, statusItem, runStatusItem,
        vscode.commands.registerCommand('bennugd.compile', () => compile()),
        vscode.commands.registerCommand('bennugd.run', () => run({ compile: tc.cfg().get('compileBeforeRun', true) })),
        vscode.commands.registerCommand('bennugd.runOnly', () => run({ compile: false })),
        vscode.commands.registerCommand('bennugd.stop', () => { if (!stop()) vscode.window.setStatusBarMessage('No hay nada en marcha', 2000); }),
        vscode.commands.registerCommand('bennugd.selectEngine', selectEngine),
        vscode.commands.registerCommand('bennugd.buildPackage', buildPackage),
        vscode.commands.registerCommand('bennugd.translateToC', () => buildTarget('c', null)),
        vscode.commands.registerCommand('bennugd.openDocs', openDocs),
        // nombres antiguos (atajos y tareas de la versión 1)
        vscode.commands.registerCommand('bennugd2.compile', () => compile()),
        vscode.commands.registerCommand('bennugd2.run', () => run({ compile: tc.cfg().get('compileBeforeRun', true) })),
        vscode.window.onDidChangeActiveTextEditor(updateStatus),
        vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('bennugd')) { tc.clearCache(); updateStatus(); } }),
        { dispose: () => { stop(); if (compiling) try { compiling.kill(); } catch { /* */ } } }
    );
    language.register(ctx);
    updateStatus();
}

function deactivate() { stop(); }

module.exports = { activate, deactivate, _parseCompilerOutput: parseCompilerOutput };
