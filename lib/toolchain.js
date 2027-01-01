'use strict';
// Localiza compilador/intérprete de BennuGD2 y BennuGD3, compila, ejecuta y empaqueta.
const vscode = require('vscode');
const path = require('path');
const fs = require('fs');
const os = require('os');
const cp = require('child_process');

const IS_WIN = process.platform === 'win32';
const EXE = IS_WIN ? '.exe' : '';

const ENGINES = {
    bennugd3: { label: 'BennuGD3', compiler: 'bgd3c', runner: 'bgd3i', dcb: '.dcb3', key: 'bgd3' },
    bennugd2: { label: 'BennuGD2', compiler: 'bgdc', runner: 'bgdi', dcb: '.dcb', key: 'bgd2' }
};

const PLATFORMS = [
    { id: 'linux', label: 'Linux', detail: 'Carpeta con ejecutable y bibliotecas' },
    { id: 'appimage', label: 'AppImage', detail: 'Un solo archivo para Linux' },
    { id: 'windows', label: 'Windows', detail: 'Carpeta con .exe y DLL' },
    { id: 'macos', label: 'macOS', detail: 'Paquete .app' },
    { id: 'android', label: 'Android', detail: 'APK' },
    { id: 'switch', label: 'Nintendo Switch (homebrew)', detail: '.nro' },
    { id: 'ps3', label: 'PS3', detail: '' },
    { id: 'ps4', label: 'PS4', detail: '' }
];

function cfg() { return vscode.workspace.getConfiguration('bennugd'); }

function expand(p) {
    if (!p) return p;
    let out = p.replace(/^~(?=$|[\\/])/, os.homedir());
    const ws = vscode.workspace.workspaceFolders;
    if (ws && ws.length) out = out.replace(/\$\{workspaceFolder\}/g, ws[0].uri.fsPath);
    out = out.replace(/\$\{userHome\}/g, os.homedir());
    return out;
}

function isFile(p) { try { return fs.statSync(p).isFile(); } catch { return false; } }
function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch { return false; } }

function findInPath(name) {
    const dirs = (process.env.PATH || '').split(path.delimiter);
    const exts = IS_WIN ? (process.env.PATHEXT || '.EXE;.BAT;.CMD').split(';') : [''];
    for (const d of dirs) {
        if (!d) continue;
        for (const e of exts) {
            const f = path.join(d, name + e);
            if (isFile(f)) return f;
        }
    }
    return null;
}

// Carpetas típicas donde quedan los binarios tras ./build.sh
function candidateDirs(engine) {
    const home = os.homedir();
    const root = engine === 'bennugd3' ? 'BennuGD3' : 'BennuGD2';
    const plat = IS_WIN ? 'windows' : process.platform === 'darwin' ? 'macosx' : 'linux-gnu';
    const dirs = [];
    const userRoot = expand(cfg().get(engine + '.root'));
    for (const r of [userRoot, path.join(home, root), path.join(home, 'Escritorio', root), path.join(home, 'Desktop', root),
        IS_WIN ? 'C:\\' + root : '/opt/' + root.toLowerCase()]) {
        if (!r) continue;
        dirs.push(path.join(r, 'build', plat, 'bin'), path.join(r, 'build', 'bin'), path.join(r, 'bin'), r);
    }
    return dirs;
}

const locateCache = new Map();
function clearCache() { locateCache.clear(); }

/** Devuelve {compiler, runner, binDir} o campos null si no los encuentra. */
function locate(engine) {
    const hit = locateCache.get(engine);
    if (hit && Date.now() - hit.t < 15000) return hit.v;
    const v = locateUncached(engine);
    locateCache.set(engine, { t: Date.now(), v });
    return v;
}

function locateUncached(engine) {
    const e = ENGINES[engine];
    const bin = expand(cfg().get(engine + '.binDir'));
    const found = { compiler: null, runner: null, binDir: null };
    const tryDir = (d) => {
        if (!d) return false;
        const c = path.join(d, e.compiler + EXE), r = path.join(d, e.runner + EXE);
        if (isFile(c)) { found.compiler = c; found.runner = isFile(r) ? r : null; found.binDir = d; return true; }
        return false;
    };
    if (bin && tryDir(bin)) return found;
    const c = findInPath(e.compiler);
    if (c) { found.compiler = c; found.runner = findInPath(e.runner); found.binDir = path.dirname(c); return found; }
    for (const d of candidateDirs(engine)) if (tryDir(d)) return found;
    return found;
}

/** Raíz del árbol de fuentes (para documentación y shaders del 3D). */
function sourceRoot(engine) {
    const r = expand(cfg().get(engine + '.root'));
    if (r && isDir(r)) return r;
    const loc = locate(engine);
    if (loc.binDir) {
        // .../BennuGDx/build/<plat>/bin -> .../BennuGDx
        let d = loc.binDir;
        for (let i = 0; i < 4; i++) {
            if (isFile(path.join(d, 'CMakeLists.txt')) && isDir(path.join(d, engine === 'bennugd3' ? 'bgdmodules' : 'modules'))) return d;
            d = path.dirname(d);
        }
    }
    const def = path.join(os.homedir(), engine === 'bennugd3' ? 'BennuGD3' : 'BennuGD2');
    return isDir(def) ? def : null;
}

let engineOverride = null; // elegido desde la barra de estado sin tocar ajustes

/** Motor activo: el ajuste, o el primero que esté instalado (BennuGD3 antes). */
function activeEngine() {
    const s = engineOverride || cfg().get('engine', 'auto');
    if (s === 'bennugd3' || s === 'bennugd2') return s;
    if (locate('bennugd3').compiler) return 'bennugd3';
    if (locate('bennugd2').compiler) return 'bennugd2';
    return 'bennugd3';
}
function setEngineOverride(e) { engineOverride = e; }

/** Variables de entorno para ejecutar: las del usuario + las que necesita el 3D. */
function runEnv(engine) {
    const env = Object.assign({}, process.env);
    const user = cfg().get('env') || {};
    const renderer = cfg().get('renderer3d', 'auto');
    if (renderer === 'opengl') {
        if (engine === 'bennugd3') env.G3D_BGD3_VULKAN = '0';
        else env.BGD_BACKEND = 'opengl';
    } else if (renderer === 'vulkan') {
        if (engine === 'bennugd2') env.BGD_BACKEND = 'vulkan';
    }
    if (renderer !== 'opengl' && !env.G3D_GLSL2SPV && !user.G3D_GLSL2SPV) {
        const root = sourceRoot(engine);
        if (root) {
            for (const rel of ['bgdmodules/libmod_3d/src/tools/rhi_vk/glsl2spv.py', 'modules/libmod_3d/tools/rhi_vk/glsl2spv.py']) {
                const p = path.join(root, rel);
                if (isFile(p)) { env.G3D_GLSL2SPV = p; break; }
            }
        }
    }
    for (const k of Object.keys(user)) env[k] = expand(String(user[k]));
    return env;
}

// ------------------------------------------------------------------ archivo principal

function hasMain(text) {
    return /^\s*(program\b|process\s+main\s*\(|function\s+(?:\w+\s+)?main\s*\()/im.test(text);
}

/** El .prg a compilar: el ajuste mainFile, el archivo activo si tiene main, o quien lo incluya. */
async function resolveMainFile(doc) {
    const setting = cfg().get('mainFile');
    if (setting) {
        let p = expand(setting);
        if (!path.isAbsolute(p)) {
            const ws = doc ? vscode.workspace.getWorkspaceFolder(doc.uri) : (vscode.workspace.workspaceFolders || [])[0];
            if (ws) p = path.join(ws.uri.fsPath, p);
        }
        if (isFile(p)) return p;
        vscode.window.showWarningMessage(`bennugd.mainFile no existe: ${p}. Se usa el archivo activo.`);
    }
    if (!doc) return null;
    const file = doc.fileName;
    if (hasMain(doc.getText())) return file;
    // ¿Algún .prg lo incluye?
    const base = path.basename(file).toLowerCase();
    const files = await vscode.workspace.findFiles('**/*.prg', '**/{node_modules,build,.git}/**', 400);
    for (const uri of files) {
        if (uri.fsPath === file) continue;
        let text;
        try { text = fs.readFileSync(uri.fsPath, 'utf8'); } catch { continue; }
        const re = /^\s*(?:#\s*)?include\s+"([^"]+)"/gim;
        let m;
        while ((m = re.exec(text)) !== null) {
            if (path.basename(m[1]).toLowerCase() === base && hasMain(text)) return uri.fsPath;
        }
    }
    return file;
}

module.exports = {
    ENGINES, PLATFORMS, IS_WIN, cfg, expand, locate, sourceRoot, activeEngine, setEngineOverride,
    runEnv, resolveMainFile, clearCache, isFile, isDir, findInPath
};
