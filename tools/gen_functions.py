#!/usr/bin/env python3
"""Genera data/bennugd.json: funciones, constantes y variables de BennuGD2 y BennuGD3.

Lee las tablas reales de los módulos (FUNC(...), constants_def, globals_def,
locals_def) y añade nombres de parámetros y descripciones de:
  - el manual de BennuGD3 (docs/manual/es/02-*.md), y
  - la documentación de libmod_3d (DOCUMENTACION_MOTOR_3D.md).

Uso:
  python3 tools/gen_functions.py --bgd2 ~/BennuGD2 --bgd3 ~/BennuGD3 [-o data/bennugd.json]
Cualquiera de los dos árboles es opcional.
"""
import argparse, glob, json, os, re, sys

TYPE_NAMES = {'I': 'int', 'i': 'int32', 'W': 'word', 'B': 'byte', 'S': 'string',
              'P': 'pointer', 'F': 'float', 'D': 'double', 'V': 'var'}
RET_NAMES = {'TYPE_INT': 'int', 'TYPE_QWORD': 'qword', 'TYPE_DWORD': 'dword', 'TYPE_WORD': 'word',
             'TYPE_BYTE': 'byte', 'TYPE_SBYTE': 'sbyte', 'TYPE_SHORT': 'short',
             'TYPE_INT32': 'int32', 'TYPE_UINT': 'uint', 'TYPE_STRING': 'string',
             'TYPE_POINTER': 'pointer', 'TYPE_FLOAT': 'float', 'TYPE_DOUBLE': 'double',
             'TYPE_UNDEFINED': 'void', 'TYPE_CHAR': 'char'}
SKIP_MODULES = {'libmod_example'}


def strip_c_comments(src):
    # Quita comentarios sin tocar las cadenas.
    out, i, n = [], 0, len(src)
    while i < n:
        c = src[i]
        if c == '"':
            j = i + 1
            while j < n and src[j] != '"':
                j += 2 if src[j] == '\\' else 1
            out.append(src[i:j + 1]); i = j + 1
        elif src.startswith('//', i):
            j = src.find('\n', i); i = n if j < 0 else j
        elif src.startswith('/*', i):
            j = src.find('*/', i + 2); i = n if j < 0 else j + 2
        else:
            out.append(c); i += 1
    return ''.join(out)


def split_params(sig):
    """'SV++IF' -> ['S', 'V', 'I', 'F'] ('++' es la marca de variable de cualquier tipo)."""
    out, i = [], 0
    while i < len(sig):
        c = sig[i]
        if c == '+':
            i += 1; continue
        out.append(c); i += 1
    return out


FUNC_RE = re.compile(r'FUNC\s*\(\s*"([^"]+)"\s*,\s*"([^"]*)"\s*,\s*(TYPE_\w+)')
CONST_RE = re.compile(r'\{\s*"([A-Za-z_][A-Za-z_0-9]*)"\s*,\s*TYPE_\w+\s*,')


def module_name(path):
    m = re.search(r'(lib\w+?)_exports\.h$', os.path.basename(path))
    return m.group(1) if m else os.path.basename(os.path.dirname(path))


def c_strings_of(block):
    """Concatena los literales de cadena de un bloque C."""
    return ''.join(bytes(s, 'utf-8').decode('unicode_escape', errors='ignore')
                   for s in re.findall(r'"((?:[^"\\]|\\.)*)"', block))


def parse_vars(text):
    """Extrae variables de primer nivel (y miembros de STRUCT) de un globals_def/locals_def."""
    names, stack = [], []
    tokens = re.findall(r'[A-Za-z_][A-Za-z_0-9]*|\d+|[;\[\]=,]|\S', text)
    i, n = 0, len(tokens)
    types = {'INT', 'INT8', 'INT16', 'INT32', 'INT64', 'UINT', 'UINT8', 'UINT16', 'UINT32', 'UINT64',
             'BYTE', 'WORD', 'DWORD', 'QWORD', 'SBYTE', 'SHORT', 'LONG', 'ULONG', 'FLOAT', 'DOUBLE',
             'STRING', 'CHAR', 'POINTER', 'UNSIGNED', 'SIGNED', 'BOOL'}
    while i < n:
        t = tokens[i]; up = t.upper()
        if up == 'STRUCT':
            name = tokens[i + 1] if i + 1 < n else ''
            entry = {'name': name, 'members': []}
            if stack: stack[-1]['members'].append(name)
            elif not name.startswith('_'): names.append(entry)
            stack.append(entry)
            i += 2
            # salta [N]
            while i < n and tokens[i] in '[]' or (i < n and tokens[i].isdigit()):
                i += 1
            continue
        if up == 'END':
            if stack: stack.pop()
            i += 1; continue
        if t == ';':
            i += 1; continue
        if t == '=':
            # salta el valor inicial hasta ',' o ';'
            while i < n and tokens[i] not in (';', ','): i += 1
            continue
        if re.match(r'[A-Za-z_]', t) and up not in types:
            # ¿es un nombre de variable? lo es si lo sigue ; = o [
            nxt = tokens[i + 1] if i + 1 < n else ';'
            if nxt in (';', '=', '[', ','):
                if not t.startswith('_'):
                    if stack: stack[-1]['members'].append(t)
                    else: names.append({'name': t, 'members': []})
                i += 1
                while i < n and tokens[i] not in (';', ',', '='): i += 1
                if i < n and tokens[i] == ',': i += 1
                continue
        i += 1
    return names


def scan_tree(root, engine, db):
    files = []
    if engine == 'bgd2':
        files += glob.glob(os.path.join(root, 'modules', '*', '*_exports.h'))
        files += glob.glob(os.path.join(root, 'modules', 'libmod_3d', 'src', 'libmod_3d_exports.h'))
        core = os.path.join(root, 'core', 'bgdc', 'main_core.c')
    else:
        files += glob.glob(os.path.join(root, 'bgdmodules', '*', '*_exports.h'))
        files += glob.glob(os.path.join(root, 'bgdmodules', 'libmod_3d', 'src', 'src', 'libmod_3d_exports.h'))
        core = os.path.join(root, 'bgdapps', 'bgdc', 'main_core.c')
    if os.path.exists(core):
        files.append(core)
    for f in sorted(set(files)):
        mod = 'core' if f.endswith('main_core.c') else module_name(f)
        if mod in SKIP_MODULES: continue
        src = strip_c_comments(open(f, encoding='utf-8', errors='replace').read())
        for name, sig, ret in FUNC_RE.findall(src):
            params = split_params(sig)
            key = (name.upper(), ''.join(params))
            e = db['functions'].setdefault(key, {
                'name': name.upper(), 'params': [{'type': TYPE_NAMES.get(p, p)} for p in params],
                'ret': RET_NAMES.get(ret, ret[5:].lower()), 'module': mod, 'engines': []})
            if engine not in e['engines']: e['engines'].append(engine)
        m = re.search(r'constants_def\s*\)?\s*(?:\[\s*\])?\s*=\s*\{(.*?)\n\s*\}\s*;', src, re.S)
        if m:
            for cname in CONST_RE.findall(m.group(1)):
                e = db['constants'].setdefault(cname.upper(), {'name': cname.upper(), 'module': mod, 'engines': []})
                if engine not in e['engines']: e['engines'].append(engine)
        for kind in ('globals', 'locals'):
            m = re.search(kind + r'_def\s*\)?\s*=\s*(.*?);\s*$', src, re.S | re.M)
            if not m: continue
            for v in parse_vars(c_strings_of(m.group(1))):
                key = v['name'].lower()
                e = db['variables'].setdefault(key, {'name': key, 'kind': kind[:-1], 'module': mod,
                                                     'members': [], 'engines': []})
                for mem in v['members']:
                    if mem.lower() not in e['members']: e['members'].append(mem.lower())
                if engine not in e['engines']: e['engines'].append(engine)


# ---------------------------------------------------------------- documentación

SIG_LINE = re.compile(r'^\s*(?:(\w+)\s+)?(\w+)\s*\(([^()]*)\)(?:\s{2,}(.*))?\s*$')


def parse_bgd3_manual(mandir):
    """Devuelve {NOMBRE: [{'params':[(tipo,nombre)], 'doc':..., 'file':..., 'anchor':...}]}"""
    docs = {}
    for f in sorted(glob.glob(os.path.join(mandir, '02-*.md'))):
        text = open(f, encoding='utf-8').read()
        short = {}
        by_anchor = {}
        for names, anc, desc in re.findall(r'^\| \[((?:`[\w.]+`[, .]*)+)\]\(#([^)]*)\) \| (.*?) \|\s*$', text, re.M):
            by_anchor[anc] = desc.strip()
            for nm in re.findall(r'`(\w+)`', names):
                short[nm.upper()] = desc.strip()
        sections = re.split(r'^## ', text, flags=re.M)[1:]
        for sec in sections:
            head, _, body = sec.partition('\n')
            anchor = re.sub(r'[^\w\- ]', '', head.strip().lower()).replace(' ', '-')
            cb = re.search(r'```[^\n]*\n(.*?)```', body, re.S)
            if not cb: continue
            sigs, in_bgd = [], False
            for line in cb.group(1).splitlines():
                if line.startswith('BGDScript'): in_bgd = True
                elif line.startswith('C ') or line.startswith('C\t'): in_bgd = False
                if not in_bgd: continue
                m = SIG_LINE.match(line.replace('BGDScript', ' ', 1) if line.startswith('BGDScript') else line)
                if m:
                    sigs.append(m.groups()[:3])
                    alias = re.search(r'también:\s*([\w, ]+)', m.group(4) or '')
                    if alias:
                        for al in re.findall(r'\w+', alias.group(1)):
                            sigs.append((m.group(1), al, m.group(3)))
            after = body[cb.end():].strip()
            para = ''
            for p in re.split(r'\n\s*\n', after):
                p = p.strip()
                if p and not p.startswith('```') and not p.startswith('|') and not p.startswith('#'):
                    para = p; break
            for ret, name, args in sigs:
                ret = ret or 'void'
                params = []
                for a in [x.strip() for x in args.split(',') if x.strip()]:
                    parts = a.replace('*', ' * ').split()
                    if len(parts) >= 2: params.append((' '.join(parts[:-1]), parts[-1]))
                    else: params.append(('', parts[0]))
                docs.setdefault(name.upper(), []).append({
                    'params': params, 'short': short.get(name.upper(), by_anchor.get(anchor, '')), 'doc': para,
                    'file': os.path.basename(f), 'anchor': anchor})
    return docs


DOC3D_ROW = re.compile(r'^\| `(G3D_\w+)` \| (.*?) \| (.*) \|\s*$', re.M)


def parse_3d_doc(path):
    docs = {}
    text = open(path, encoding='utf-8').read()
    for name, sig, desc in DOC3D_ROW.findall(text):
        names = []
        m = re.match(r'\((.*)\)\s*→', sig)
        if m:
            for a in m.group(1).split(','):
                parts = a.strip().split()
                if len(parts) >= 2 and re.fullmatch(r'[IFSPDVB]', parts[-1]):
                    names.append(' '.join(parts[:-1]))
                elif parts:
                    names.append(None)
        else:
            m = re.match(r'[^`(]*`?\(([^)]*)\)`?', desc)
            if m:
                names = [x.strip() or None for x in m.group(1).split(',')]
        docs[name] = {'names': names, 'doc': desc.strip()}
    return docs


def apply_docs(db, man, doc3d, doc3d_url):
    for (name, sig), f in db['functions'].items():
        if name in man:
            cands = man[name]
            best = next((c for c in cands if len(c['params']) == len(f['params'])), None)
            if best:
                for p, (t, n) in zip(f['params'], best['params']):
                    p['name'] = n
            c0 = best or cands[0]
            f['doc'] = c0['short'] + ('\n\n' + c0['doc'] if c0['doc'] else '') if c0['short'] else c0['doc']
            f['ref'] = 'bgd3doc:%s#%s' % (c0['file'], c0['anchor'])
        elif name in doc3d:
            d = doc3d[name]
            if len(d['names']) == len(f['params']):
                for p, n in zip(f['params'], d['names']):
                    if n and re.fullmatch(r'[\w\[\]\.]+', n): p['name'] = n
            f['doc'] = d['doc']
            f['ref'] = 'g3ddoc:' + name.lower()


PROTO_RE = re.compile(r'\b(g3d_\w+)\s*\(([^;{}()]*)\)\s*;')


def parse_c_headers(srcdir):
    """Nombres de parámetros de los prototipos C g3d_xxx (misma firma que G3D_XXX)."""
    names = {}
    for h in glob.glob(os.path.join(srcdir, '*.h')):
        text = strip_c_comments(open(h, encoding='utf-8', errors='replace').read())
        for fn, args in PROTO_RE.findall(text):
            args = args.strip()
            if not args or args == 'void':
                names.setdefault(fn.upper(), [])
                continue
            ps = []
            for a in args.split(','):
                m = re.search(r'([A-Za-z_]\w*)\s*(\[[^\]]*\])?\s*$', a.strip())
                ps.append(m.group(1) if m and len(a.split()) > 1 else None)
            names.setdefault(fn.upper(), ps)
    return names


def apply_c_names(db, cnames):
    for (name, sig), f in db['functions'].items():
        ps = cnames.get(name)
        if ps is None or len(ps) != len(f['params']):
            continue
        for p, n in zip(f['params'], ps):
            if not p.get('name') and n:
                p['name'] = n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--bgd2'); ap.add_argument('--bgd3')
    ap.add_argument('-o', default=os.path.join(os.path.dirname(__file__), '..', 'data', 'bennugd.json'))
    a = ap.parse_args()
    db = {'functions': {}, 'constants': {}, 'variables': {}}
    if a.bgd2: scan_tree(os.path.expanduser(a.bgd2), 'bgd2', db)
    if a.bgd3: scan_tree(os.path.expanduser(a.bgd3), 'bgd3', db)
    # variables del núcleo (las define el compilador, no un módulo)
    for name, kind, members in [('id', 'local', []), ('father', 'local', []), ('son', 'local', []),
                                ('smallbro', 'local', []), ('bigbro', 'local', []), ('priority', 'local', []),
                                ('reserved', 'local', ['process_type', 'frame_percent', 'status',
                                                       'saved_status', 'saved_priority']),
                                ('argc', 'global', []), ('argv', 'global', []), ('os_id', 'global', [])]:
        db['variables'].setdefault(name, {'name': name, 'kind': kind, 'module': 'core', 'members': members,
                                          'engines': ['bgd2', 'bgd3']})
    man, doc3d = {}, {}
    if a.bgd3:
        mdir = os.path.join(os.path.expanduser(a.bgd3), 'docs', 'manual', 'es')
        if os.path.isdir(mdir): man = parse_bgd3_manual(mdir)
    for root, sub in ((a.bgd3, 'bgdmodules/libmod_3d/src/DOCUMENTACION_MOTOR_3D.md'),
                      (a.bgd2, 'modules/libmod_3d/DOCUMENTACION_MOTOR_3D.md')):
        if root and not doc3d:
            p = os.path.join(os.path.expanduser(root), sub)
            if os.path.exists(p): doc3d = parse_3d_doc(p)
    apply_docs(db, man, doc3d, None)
    for root, sub in ((a.bgd3, 'bgdmodules/libmod_3d/src/src'), (a.bgd2, 'modules/libmod_3d/src')):
        if root and os.path.isdir(os.path.join(os.path.expanduser(root), sub)):
            apply_c_names(db, parse_c_headers(os.path.join(os.path.expanduser(root), sub)))
            break
    out = {
        'functions': sorted(db['functions'].values(), key=lambda f: (f['name'], len(f['params']))),
        'constants': sorted(db['constants'].values(), key=lambda c: c['name']),
        'variables': sorted(db['variables'].values(), key=lambda v: v['name']),
    }
    os.makedirs(os.path.dirname(os.path.abspath(a.o)), exist_ok=True)
    with open(a.o, 'w', encoding='utf-8') as fh:
        json.dump(out, fh, ensure_ascii=False, separators=(',', ':'))
    nd = sum(1 for f in out['functions'] if f.get('doc'))
    nn = sum(1 for f in out['functions'] if f['params'] and all(p.get('name') for p in f['params']))
    nparams = sum(1 for f in out['functions'] if f['params'])
    print('%d de %d funciones con parámetros tienen todos los nombres' % (nn, nparams), file=sys.stderr)
    print('%d funciones (%d con descripción), %d constantes, %d variables -> %s' % (
        len(out['functions']), nd, len(out['constants']), len(out['variables']), a.o), file=sys.stderr)


if __name__ == '__main__':
    main()
