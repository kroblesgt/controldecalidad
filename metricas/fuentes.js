// =====================================================================
// Métricas Call Center · Lectura de los Excel fuente
// Lee los archivos .xlsx en el navegador (por partes, sin cargarlos completos en memoria),
// agrupa los datos por día y los prepara en "particiones" (mes · área · empresa) para Firebase.
// No depende de la página: también se usa en pruebas con Node.
// =====================================================================

// ---------------------------------------------------------------------
// Lector de .xlsx por flujo (el .xlsx es un ZIP con XML adentro)
// ---------------------------------------------------------------------
export const XlsxStream = {
    supported: () => typeof DecompressionStream === 'function' && typeof TextDecoderStream === 'function',
    unesc: (s) => String(s).replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, g) => {
        const k = g.toLowerCase();
        if (k === 'lt') return '<'; if (k === 'gt') return '>'; if (k === 'amp') return '&'; if (k === 'quot') return '"'; if (k === 'apos') return "'";
        return String.fromCodePoint(k.startsWith('#x') ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
    }),
    colIndex: (letters) => { let n = 0; for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; },
    colLetters: (idx) => { let s = '', n = idx + 1; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; },

    dir: async (file) => {
        const tailLen = Math.min(file.size, 70000);
        const tail = new DataView(await file.slice(file.size - tailLen).arrayBuffer());
        let eocd = -1;
        for (let i = tailLen - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
        if (eocd < 0) throw new Error('El archivo no es un Excel (.xlsx) válido.');
        const cdSize = tail.getUint32(eocd + 12, true), cdOff = tail.getUint32(eocd + 16, true);
        if (cdOff === 0xFFFFFFFF) throw new Error('El archivo es demasiado grande (más de 4 GB).');
        const cd = new DataView(await file.slice(cdOff, cdOff + cdSize).arrayBuffer());
        const dec = new TextDecoder(), entries = {};
        let p = 0;
        while (p + 46 <= cd.byteLength && cd.getUint32(p, true) === 0x02014b50) {
            const nLen = cd.getUint16(p + 28, true), xLen = cd.getUint16(p + 30, true), cLen = cd.getUint16(p + 32, true);
            const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nLen));
            entries[name] = { method: cd.getUint16(p + 10, true), comp: cd.getUint32(p + 20, true), size: cd.getUint32(p + 24, true), off: cd.getUint32(p + 42, true) };
            p += 46 + nLen + xLen + cLen;
        }
        return entries;
    },
    stream: async (file, e) => {
        const h = new DataView(await file.slice(e.off, e.off + 30).arrayBuffer());
        if (h.getUint32(0, true) !== 0x04034b50) throw new Error('El Excel está dañado.');
        const start = e.off + 30 + h.getUint16(26, true) + h.getUint16(28, true);
        let s = file.slice(start, start + e.comp).stream();
        if (e.method === 8) s = s.pipeThrough(new DecompressionStream('deflate-raw'));
        else if (e.method !== 0) throw new Error('Tipo de compresión no soportado.');
        return s.pipeThrough(new TextDecoderStream());
    },
    text: async (file, e) => {
        let out = '';
        const r = (await XlsxStream.stream(file, e)).getReader();
        for (;;) { const { done, value } = await r.read(); if (done) break; out += value; }
        return out;
    },

    open: async (file) => {
        if (!XlsxStream.supported()) throw new Error('Tu navegador no puede leer este archivo. Usa Google Chrome o Microsoft Edge actualizados.');
        const entries = await XlsxStream.dir(file);
        if (!entries['xl/workbook.xml']) throw new Error('El archivo no es un libro de Excel (.xlsx).');
        const wbXml = await XlsxStream.text(file, entries['xl/workbook.xml']);
        const relXml = entries['xl/_rels/workbook.xml.rels'] ? await XlsxStream.text(file, entries['xl/_rels/workbook.xml.rels']) : '';
        const rels = {};
        relXml.replace(/<Relationship\b([^>]*)\/?>/g, (m, a) => { const id = (a.match(/\bId="([^"]+)"/) || [])[1], t = (a.match(/\bTarget="([^"]+)"/) || [])[1]; if (id && t) rels[id] = t; return m; });
        const sheets = [];
        wbXml.replace(/<sheet\b([^>]*)\/?>/g, (m, a) => {
            const name = XlsxStream.unesc((a.match(/\bname="([^"]*)"/) || [])[1] || '');
            const rid = (a.match(/\br:id="([^"]+)"/) || [])[1];
            let t = rels[rid] || '';
            t = t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '');
            sheets.push({ name, path: t });
            return m;
        });
        let shared = null;
        const loadShared = async () => {
            if (shared) return shared;
            shared = [];
            const e = entries['xl/sharedStrings.xml'];
            if (!e) return shared;
            const xml = await XlsxStream.text(file, e);
            const re = /<si>([\s\S]*?)<\/si>/g; let m;
            while ((m = re.exec(xml))) {
                const inner = m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
                let t = ''; const rt = /<t\b[^>]*>([\s\S]*?)<\/t>/g; let k;
                while ((k = rt.exec(inner))) t += k[1];
                shared.push(XlsxStream.unesc(t));
            }
            return shared;
        };
        return {
            sheets,
            sheetNames: sheets.map(s => s.name),
            /**
             * Recorre las filas de una hoja: onRow(valores[], numeroFila). Si onRow devuelve false, se detiene.
             * quick: { col, values:Set } → solo se entregan completas las filas cuya columna `col` tenga uno de esos textos
             * (la fila 1, de encabezados, siempre se entrega).
             */
            rows: async (sheetName, onRow, { quick = null, onProgress = null } = {}) => {
                const sh = sheets.find(s => s.name === sheetName);
                if (!sh || !entries[sh.path]) throw new Error(`No existe la hoja "${sheetName}".`);
                const ss = await loadShared();
                let quickRe = null, quickIdx = null;
                if (quick) {
                    quickIdx = new Set(); ss.forEach((v, i) => { if (quick.values.has(String(v).trim())) quickIdx.add(String(i)); });
                    quickRe = new RegExp(`<c r="${XlsxStream.colLetters(quick.col)}\\d+"([^>]*?)>(?:<f\\b[^>]*\\/>|<f\\b[^>]*>[^<]*<\\/f>)?<v>([^<]*)<\\/v>`);
                }
                const cellRe = /<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
                const parseRow = (xml) => {
                    const out = []; let m; cellRe.lastIndex = 0;
                    while ((m = cellRe.exec(xml))) {
                        const idx = XlsxStream.colIndex(m[1]), attrs = m[2], body = m[3] || '';
                        const t = (attrs.match(/\bt="([^"]+)"/) || [])[1];
                        let v;
                        if (t === 'inlineStr') { const k = body.match(/<t\b[^>]*>([\s\S]*?)<\/t>/); v = k ? XlsxStream.unesc(k[1]) : ''; }
                        else {
                            const k = body.match(/<v>([\s\S]*?)<\/v>/);
                            if (!k) continue;
                            if (t === 's') v = ss[Number(k[1])];
                            else if (t === 'str' || t === 'e') v = XlsxStream.unesc(k[1]);
                            else if (t === 'b') v = k[1] === '1';
                            else v = Number(k[1]);
                        }
                        out[idx] = v;
                    }
                    return out;
                };
                const total = entries[sh.path].size || 1;
                let seen = 0, lastPct = -1, rowNum = 0;
                const reader = (await XlsxStream.stream(file, entries[sh.path])).getReader();
                let buf = '';
                for (;;) {
                    const { done, value } = await reader.read();
                    if (value) { buf += value; seen += value.length; }
                    let pos = 0, end;
                    while ((end = buf.indexOf('</row>', pos)) !== -1) {
                        const st = buf.lastIndexOf('<row', end);
                        const xml = buf.slice(st, end);
                        pos = end + 6; rowNum++;
                        const rAttr = xml.match(/^<row\b[^>]*?\br="(\d+)"/);
                        const n = rAttr ? Number(rAttr[1]) : rowNum;
                        if (n !== 1 && quickRe) {
                            const q = xml.match(quickRe);
                            if (!q || !/\bt="s"/.test(q[1]) || !quickIdx.has(q[2])) continue;
                        }
                        if (onRow(parseRow(xml), n) === false) { reader.cancel().catch(() => {}); return; }
                    }
                    buf = buf.slice(pos);
                    if (onProgress) { const pct = Math.min(99, Math.floor(seen / total * 100)); if (pct !== lastPct) { lastPct = pct; await onProgress(pct); } }
                    if (done) break;
                }
            }
        };
    }
};

// ---------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------
/** Texto comparable: sin tildes, sin tabulaciones, espacios simples, minúsculas. */
export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[\t ​]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
/** Nombre legible: sin tabulaciones ni espacios dobles. */
export const limpio = (s) => String(s ?? '').replace(/[\t ​]/g, ' ').replace(/\s+/g, ' ').replace(/\s+,/g, ',').trim();
export const num = (v) => { if (v === null || v === undefined || v === '') return 0; const n = Number(v); return isNaN(n) ? 0 : n; };
/** Duración a segundos: "h:mm:ss(.ms)" o fracción de día de Excel. */
export const secs = (v) => {
    if (v === null || v === undefined || v === '') return 0;
    if (typeof v === 'number') return v * 86400;
    const p = String(v).trim().split(':');
    if (p.length >= 2) return (Number(p[0]) || 0) * 3600 + (Number(p[1]) || 0) * 60 + (Number(p[2]) || 0);
    const n = Number(v); return isNaN(n) ? 0 : n * 86400;
};
/** Número de serie de Excel → "AAAA-MM-DD". */
export const serialToIso = (n) => {
    if (typeof n !== 'number' || !isFinite(n) || n < 20000 || n > 80000) return null;
    return new Date(Math.round((Math.floor(n) - 25569) * 86400000)).toISOString().slice(0, 10);
};
/** Fecha en cualquiera de los formatos de los reportes → "AAAA-MM-DD". */
export const fechaIso = (v) => {
    if (typeof v === 'number') return serialToIso(v);
    const s = String(v ?? '').trim();
    let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s);
    if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    return null;
};
/** Busca una columna por su encabezado (sin importar tildes ni mayúsculas). last: la última con ese nombre. */
const columna = (H, nombres, last = false) => {
    const lista = Array.isArray(nombres) ? nombres : [nombres];
    for (const nombre of lista) {
        const k = norm(nombre);
        if (last) { for (let i = H.length - 1; i >= 0; i--) if (H[i] === k) return i; }
        else { const i = H.indexOf(k); if (i !== -1) return i; }
    }
    return -1;
};
const exigir = (C, hoja) => {
    const falta = Object.entries(C).filter(([, v]) => v === -1).map(([k]) => k);
    if (falta.length) throw new Error(`En la hoja "${hoja}" faltan columnas: ${falta.join(', ')}.`);
};
const hojaCon = (libro, preferidas, prueba) => {
    for (const p of preferidas) { const s = libro.sheetNames.find(n => norm(n) === norm(p)); if (s) return s; }
    return prueba ? libro.sheetNames.find(prueba) : null;
};

// ---------------------------------------------------------------------
// Áreas del call center
// ---------------------------------------------------------------------
export const AREAS_BASE = [
    { id: 'st', nombre: 'Servicio Técnico' },
    { id: 'ecom', nombre: 'E-Commerce' },
    { id: 'ofi', nombre: 'Oficinas Centrales' },
    { id: 'trans', nombre: 'Transporte' },
    { id: 'teki', nombre: 'Teki' },
    { id: 'viajes', nombre: 'Viajes MAX' },
    { id: 'otras', nombre: 'Otras áreas' }
];
/** Clasifica el nombre de una cola, equipo o área de los reportes. */
export const areaDe = (texto) => {
    const t = norm(texto);
    if (!t) return 'otras';
    if (/correo|whatsapp|redes|saliente|help ?desk|\bnps\b|team leader|coordinador|director|asistente|calidad|pendiente|neotel/.test(t)) return 'otras';
    if (/servicio ?tecnico/.test(t)) return 'st';
    if (/commerce/.test(t)) return 'ecom';
    if (/oficina/.test(t)) return 'ofi';
    if (/transport/.test(t)) return 'trans';
    if (/te(c)?ki/.test(t)) return 'teki';
    if (/viaje/.test(t)) return 'viajes';
    return 'otras';
};
export const EMPRESAS = [
    { id: 'distelsa', nombre: 'Distelsa' },
    { id: 'pronto', nombre: 'Pronto BPO' },
    { id: 'na', nombre: 'Sin asignar' }
];

// ---------------------------------------------------------------------
// Nombres de asesores: Neotel ("1109 - Zabala Pérez, Jessica Jeannette") y Sento ("Jessica Jeannette Zabala Pérez")
// ---------------------------------------------------------------------
export const idDe = (texto) => { const m = /^\s*(\d{3,6})\s*-/.exec(String(texto ?? '')); return m ? m[1] : null; };
export const nombreDe = (texto) => {
    let s = limpio(texto).replace(/^\d{3,6}\s*-\s*/, '');
    // "Apellidos, Nombres" → "Nombres Apellidos"
    const p = s.split(',');
    if (p.length === 2 && p[1].trim()) s = `${p[1].trim()} ${p[0].trim()}`;
    return s.replace(/\s+/g, ' ').trim().replace(/\b(\p{L})(\p{L}*)/gu, (m, a, b) => a.toUpperCase() + b.toLowerCase());
};
export const slug = (s) => norm(s).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const tokens = (s) => norm(String(s ?? '').replace(/^\s*\d{3,6}\s*-\s*/, '').replace(/,/g, ' ')).split(' ').filter(Boolean);
/** ¿Son la misma palabra? Igual, con una letra distinta (Miriam/Mirian) o cortada al final (Alva/Alvarado). */
const mismaPalabra = (a, b, ultima) => {
    if (a === b) return true;
    if (ultima && a.length >= 3 && b.startsWith(a)) return true;
    if (a.length < 4 || b.length < 4 || Math.abs(a.length - b.length) > 1) return false;
    // distancia de edición ≤ 1
    let i = 0, j = 0, dif = 0;
    while (i < a.length && j < b.length) {
        if (a[i] === b[j]) { i++; j++; continue; }
        if (++dif > 1) return false;
        if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
    }
    return dif + (a.length - i) + (b.length - j) <= 1;
};
/**
 * Encuentra el código de Neotel de un nombre de Sento ("Nombres Apellidos").
 * Las palabras de un nombre deben estar todas en el otro (Sento a veces trae un nombre más o uno menos que Neotel,
 * corta el apellido o cambia una letra). Si hay empate, decide el área; si sigue el empate, no se adivina.
 */
export const emparejarNombre = (nombre, catalogo, alias = {}, areaPista = null) => {
    const k = slug(nombre);
    if (alias[k]) return alias[k];
    const S = tokens(nombre);
    if (S.length < 2) return null;
    let cands = [];
    for (const a of catalogo) {
        const T = a._t || (a._t = tokens(a.nombre));
        if (T.length < 2) continue;
        const usados = new Set(); let m = 0;
        S.forEach((w, i) => {
            const j = T.findIndex((t, jj) => !usados.has(jj) && mismaPalabra(w, t, i === S.length - 1));
            if (j !== -1) { usados.add(j); m++; }
        });
        if (m < 2 || (m < S.length && m < T.length)) continue;
        cands.push({ id: a.id, area: a.area, puntos: m / Math.max(S.length, T.length) });
    }
    if (!cands.length) return null;
    const max = Math.max(...cands.map(c => c.puntos));
    cands = cands.filter(c => c.puntos === max);
    if (cands.length > 1 && areaPista) { const mismos = cands.filter(c => c.area === areaPista); if (mismos.length) cands = mismos; }
    return cands.length === 1 ? cands[0].id : null;
};

// ---------------------------------------------------------------------
// Fuentes
// ---------------------------------------------------------------------
export const FUENTES = [
    { id: 'colas', nombre: 'Llamadas por hora', archivo: 'Colas por horario 2026.xlsx', desc: 'Entrantes, atendidas, servicio (15 s) y abandono por cola y hora.' },
    { id: 'c20', nombre: 'Servicio a 20 segundos', archivo: 'Métricas 20S - 2026.xlsx', desc: 'Nivel de servicio a 20 segundos por cola y día.' },
    { id: 'prod', nombre: 'Productividad', archivo: 'Productividad 2026.xlsx', desc: 'Login, estados, llamadas y TMO por asesor y día.' },
    { id: 'notas', nombre: 'Notas de calidad (Sento)', archivo: 'Resultados de calidad Sento.xlsx', desc: 'Calificación Sento AI de cada llamada evaluada.' },
    { id: 'nps', nombre: 'NPS y FRC', archivo: 'NPS 2026.xlsx', desc: 'Encuestas de NPS y resolución en primer contacto.' }
];

const progreso = (op, txt) => async (pct) => { if (op?.onProgress) await op.onProgress(pct, txt); };

/** Colas por horario: hoja "Base CC Hora". Clave fecha|hora|área → [tot, at, ns, abR, abC, abN, conversación(s), espera(s)] */
export async function leerColas(file, op = {}) {
    const libro = await XlsxStream.open(file);
    const hoja = hojaCon(libro, ['Base CC Hora'], n => /base/i.test(n));
    if (!hoja) throw new Error('No encontré la hoja "Base CC Hora".');
    const datos = new Map(), colas = new Set(); let C = null, filas = 0;
    await libro.rows(hoja, (r, n) => {
        if (n === 1) {
            const H = r.map(norm);
            C = {
                fecha: columna(H, 'Fecha'), hora: columna(H, 'Rango Horario'), cola: columna(H, 'Cola'),
                tot: columna(H, 'Llamadas Totales'), at: columna(H, 'Llamadas Atendidas (Operador)'),
                ns: columna(H, 'Llamadas Atendidas (Operador < Nivel de Servicio)'),
                abR: columna(H, 'Llamadas Abandonadas (En Ringing)'), abC: columna(H, 'Llamadas Abandonadas (En Cola)'),
                abN: columna(H, 'Llamadas Abandonadas (No consideradas)'),
                conv: columna(H, 'Tiempo de Conversación'), espera: columna(H, 'Tiempo Prom. en Cola')
            };
            exigir(C, hoja); return;
        }
        const f = fechaIso(r[C.fecha]); if (!f) return;
        const hm = /^(\d{1,2})/.exec(String(r[C.hora] ?? '')); if (!hm) return;
        const cola = limpio(r[C.cola]); if (!cola) return;
        colas.add(cola); filas++;
        const k = `${f}|${Number(hm[1])}|${areaDe(cola)}`;
        const v = datos.get(k) || [0, 0, 0, 0, 0, 0, 0, 0];
        const at = num(r[C.at]);
        v[0] += num(r[C.tot]); v[1] += at; v[2] += num(r[C.ns]); v[3] += num(r[C.abR]); v[4] += num(r[C.abC]); v[5] += num(r[C.abN]);
        v[6] += secs(r[C.conv]); v[7] += secs(r[C.espera]) * at;
        datos.set(k, v);
    }, { onProgress: progreso(op, 'Leyendo llamadas por hora') });
    return { fuente: 'colas', datos, colas: [...colas], filas };
}

/** Métricas 20S: hoja "BD". Clave fecha|área → [tot, at, ns20, abN] */
export async function leer20s(file, op = {}) {
    const libro = await XlsxStream.open(file);
    const hoja = hojaCon(libro, ['BD', 'BDMétricas']);
    if (!hoja) throw new Error('No encontré la hoja "BD".');
    const datos = new Map(); let C = null, filas = 0;
    await libro.rows(hoja, (r, n) => {
        if (n === 1) {
            const H = r.map(norm);
            C = { fecha: columna(H, 'Fecha'), cola: columna(H, 'Cola'), tot: columna(H, 'Llamadas Totales'), at: columna(H, 'Llamadas Atendidas (Operador)'),
                ns: columna(H, 'Llamadas Atendidas (Operador < Nivel de Servicio)'), abN: columna(H, 'Llamadas Abandonadas (No consideradas)') };
            exigir(C, hoja); return;
        }
        const f = fechaIso(r[C.fecha]); if (!f) return;
        const cola = limpio(r[C.cola]); if (!cola) return;
        filas++;
        const k = `${f}|${areaDe(cola)}`;
        const v = datos.get(k) || [0, 0, 0, 0];
        v[0] += num(r[C.tot]); v[1] += num(r[C.at]); v[2] += num(r[C.ns]); v[3] += num(r[C.abN]);
        datos.set(k, v);
    }, { onProgress: progreso(op, 'Leyendo servicio a 20 s') });
    return { fuente: 'c20', datos, filas };
}

/** Campos de productividad por asesor y día (en este orden se guardan). */
export const PROD_CAMPOS = [
    // [campo, encabezado, ¿última columna con ese nombre?, tipo]
    ['llam', 'Llamadas Conectadas', true, 'n'],
    ['llamE', 'Llamadas Conectadas (Entrante)', false, 'n'],
    ['llamS', 'Llamadas Conectadas (Saliente)', false, 'n'],
    ['noConS', 'Llamadas No Conectadas (Saliente)', false, 'n'],
    ['perdE', 'Llamadas Perdidas en Ringing (Entrante)', false, 'n'],
    ['login', 'Login', true, 't'],
    ['ocio', 'Ocio', true, 't'],
    ['admin', 'Administrativo', true, 't'],
    ['almuerzo', 'Almuerzo', true, 't'],
    ['bano', 'Baño', true, 't'],
    ['coaching', 'Coaching', true, 't'],
    ['descanso', 'Descanso', false, 't'],
    ['testear', 'Testear', false, 't'],
    ['convE', 'Tiempo de Conversación (Entrante)', false, 't'],
    ['convS', 'Tiempo de Conversación (Saliente)', false, 't'],
    ['atenE', 'Tiempo de Atención (Entrante)', false, 't'],
    ['atenS', 'Tiempo de Atención (Saliente)', false, 't'],
    ['postview', 'Tiempo de Postview CRM', false, 't'],
    ['holdE', 'Tiempo de Hold Entrante', false, 't'],
    ['marcado', 'Tiempo de Marcado', false, 't'],
    ['tmo', 'TMO', true, 't']
];

/** Productividad: hoja "Base Productividad" (filas "Total" de cada día) y hoja "Datos" (área de cada asesor). */
export async function leerProd(file, op = {}) {
    const libro = await XlsxStream.open(file);
    const hoja = hojaCon(libro, ['Base Productividad'], n => /productividad/i.test(n));
    if (!hoja) throw new Error('No encontré la hoja "Base Productividad".');
    const asesores = new Map();   // id → { nombre, origen }
    const hojaDatos = hojaCon(libro, ['Datos']);
    if (hojaDatos) {
        let D = null;
        await libro.rows(hojaDatos, (r) => {
            if (!D) { const H = r.map(norm); if (H.includes('usuario') && H.includes('cola')) D = { nombre: H.indexOf('nombre'), usuario: H.indexOf('usuario'), cola: H.indexOf('cola') }; return; }
            const id = String(r[D.usuario] ?? '').trim(); if (!/^\d{3,6}$/.test(id)) return;
            const nombre = nombreDe(r[D.nombre]);
            const prev = asesores.get(id);
            // Si el código se repite, se queda el nombre más completo y la última área
            asesores.set(id, { nombre: prev && prev.nombre.length > nombre.length ? prev.nombre : nombre, origen: limpio(r[D.cola]) || prev?.origen || '', datos: true });
        });
    }
    const datos = new Map(); let C = null, filas = 0;
    const ci = [];
    await libro.rows(hoja, (r, n) => {
        if (n === 1) {
            const H = r.map(norm);
            C = { id: columna(H, 'Usuario #', true), usuario: columna(H, 'Usuario'), cola: columna(H, 'Cola', true),
                fecha: columna(H, 'Fecha 2', true), fecha2: columna(H, 'Fecha'), rango: columna(H, 'Rango Horario') };
            if (C.fecha === -1) C.fecha = C.fecha2;
            exigir({ 'Usuario #': C.id, Fecha: C.fecha, 'Rango Horario': C.rango }, hoja);
            PROD_CAMPOS.forEach(([f, col, last], i) => { ci[i] = columna(H, col, last); });
            if (ci[0] === -1 || ci[5] === -1) throw new Error(`En la hoja "${hoja}" faltan las columnas "Llamadas Conectadas" o "Login".`);
            return;
        }
        if (String(r[C.rango] ?? '').trim() !== 'Total') return;
        const id = String(r[C.id] ?? '').trim(); if (!/^\d{3,6}$/.test(id)) return;
        const f = fechaIso(r[C.fecha]) || fechaIso(r[C.fecha2]); if (!f) return;
        const login = secs(r[ci[5]]); if (login <= 0) return;
        filas++;
        const v = PROD_CAMPOS.map(([, , , tipo], i) => ci[i] === -1 ? 0 : tipo === 'n' ? num(r[ci[i]]) : Math.round(secs(r[ci[i]])));
        const k = `${id}|${f}`, prev = datos.get(k);
        if (prev) v.forEach((x, i) => { prev[i] = PROD_CAMPOS[i][0] === 'tmo' ? Math.max(prev[i], x) : prev[i] + x; });
        else datos.set(k, v);
        const o = asesores.get(id), cola = C.cola !== -1 ? limpio(r[C.cola]) : '';
        if (!o) asesores.set(id, { nombre: nombreDe(r[C.usuario]), origen: cola, datos: false });
        else if (cola && (!o.origen || norm(o.origen) === 'pendiente')) { o.origen = cola; o.datos = false; }
    }, { quick: { col: 2, values: new Set(['Total']) }, onProgress: progreso(op, 'Leyendo productividad') });
    return { fuente: 'prod', datos, asesores, filas };
}

/** Notas de calidad (Sento): hoja "BD llamadas". Clave nombre|fecha → [suma, cantidad] */
export async function leerNotas(file, op = {}) {
    const libro = await XlsxStream.open(file);
    const hoja = hojaCon(libro, ['BD llamadas'], n => /bd/i.test(n));
    if (!hoja) throw new Error('No encontré la hoja "BD llamadas".');
    const datos = new Map(), equipos = new Map(); let C = null, filas = 0;
    await libro.rows(hoja, (r, n) => {
        if (n === 1) {
            const H = r.map(norm);
            C = { equipo: columna(H, 'Equipo'), agente: columna(H, 'Agente'), fecha: columna(H, 'Fecha y hora'), nota: columna(H, 'Calificación Sento AI') };
            exigir(C, hoja); return;
        }
        const nota = Number(r[C.nota]); if (r[C.nota] === undefined || r[C.nota] === '' || isNaN(nota)) return;
        const f = fechaIso(r[C.fecha]); if (!f) return;
        const nombre = limpio(r[C.agente]); if (!nombre) return;
        filas++;
        const k = `${nombre}|${f}`, v = datos.get(k) || [0, 0];
        v[0] += nota; v[1]++; datos.set(k, v);
        const eq = limpio(r[C.equipo]);
        if (eq) { const e = equipos.get(nombre) || {}; e[eq] = (e[eq] || 0) + 1; equipos.set(nombre, e); }
    }, { onProgress: progreso(op, 'Leyendo notas de calidad') });
    // Equipo más frecuente de cada asesor
    const equipo = new Map([...equipos].map(([n, e]) => [n, Object.entries(e).sort((a, b) => b[1] - a[1])[0][0]]));
    return { fuente: 'notas', datos, equipo, filas };
}

/** NPS y FRC: hoja "Base". Por asesor (clave id|fecha) y por área de la encuesta (clave área|fecha) → [prom, neutros, detract, sinResp, seResuelve, noSeResuelve] */
export async function leerNps(file, op = {}) {
    const libro = await XlsxStream.open(file);
    const hoja = hojaCon(libro, ['Base'], n => /base/i.test(n));
    if (!hoja) throw new Error('No encontré la hoja "Base".');
    const datos = new Map(), porArea = new Map(), asesores = new Map(); let C = null, filas = 0;
    await libro.rows(hoja, (r, n) => {
        if (n === 1) {
            const H = r.map(norm);
            C = { fecha: columna(H, 'FECHA_INICIO_LLAMADA'), agente: columna(H, 'AGENTE'), cola: columna(H, 'Cola'),
                p: columna(H, 'Promotor'), ne: columna(H, 'Neutro'), de: columna(H, 'Detractor'), nr: columna(H, 'No Responde'),
                si: columna(H, 'SE Resuelve'), no: columna(H, 'No se Resuelve') };
            exigir(C, hoja); return;
        }
        const f = fechaIso(r[C.fecha]); if (!f) return;
        filas++;
        const x = [num(r[C.p]), num(r[C.ne]), num(r[C.de]), num(r[C.nr]), num(r[C.si]), num(r[C.no])];
        const area = areaDe(r[C.cola]);
        const ka = `${area}|${f}`, va = porArea.get(ka) || [0, 0, 0, 0, 0, 0];
        x.forEach((y, i) => { va[i] += y; }); porArea.set(ka, va);
        const id = idDe(r[C.agente]);
        if (!id) return;
        const k = `${id}|${f}`, v = datos.get(k) || [0, 0, 0, 0, 0, 0];
        x.forEach((y, i) => { v[i] += y; }); datos.set(k, v);
        const a = asesores.get(id) || { nombre: nombreDe(r[C.agente]), colas: {} };
        const cola = limpio(r[C.cola]); if (cola) a.colas[cola] = (a.colas[cola] || 0) + 1;
        asesores.set(id, a);
    }, { onProgress: progreso(op, 'Leyendo encuestas NPS') });
    // Área de cada asesor: la cola donde más encuestas tuvo
    for (const a of asesores.values()) { a.origen = Object.entries(a.colas).sort((x, y) => y[1] - x[1])[0]?.[0] || ''; delete a.colas; }
    return { fuente: 'nps', datos, porArea, asesores, filas };
}

export const LECTORES = { colas: leerColas, c20: leer20s, prod: leerProd, notas: leerNotas, nps: leerNps };

/**
 * Qué tan confiable es el área que trae cada fuente para un asesor:
 * 3 = hoja «Datos» de Productividad (el maestro del reporte); 2 = cola con más encuestas NPS;
 * 1 = cola de las filas de Productividad o equipo de Sento; 0 = sin dato o «pendiente».
 */
export const prioridadOrigen = (fuente, a) => {
    const t = norm(a?.origen);
    if (!t || t === 'pendiente') return 0;
    if (fuente === 'prod') return a.datos ? 3 : 1;
    if (fuente === 'nps') return 2;
    return 1;
};

// ---------------------------------------------------------------------
// Particiones para Firebase: un documento por conjunto · mes · área (· empresa)
// ---------------------------------------------------------------------
/** Campos guardados en cada fila de cada conjunto (la fila es una lista de números). */
export const COLUMNAS = {
    colas: ['dia', 'hora', 'tot', 'at', 'ns', 'abR', 'abC', 'abN', 'conv', 'espera'],
    c20: ['dia', 'tot', 'at', 'ns', 'abN'],
    prod: ['a', 'dia', ...PROD_CAMPOS.map(c => c[0])],
    notas: ['a', 'dia', 'suma', 'n'],
    nps: ['a', 'dia', 'p', 'ne', 'de', 'nr', 'si', 'no'],
    npsa: ['dia', 'p', 'ne', 'de', 'nr', 'si', 'no']
};
/** Conjuntos con datos de personas (se separan por empresa) y de área (solo por área). */
export const POR_ASESOR = new Set(['prod', 'notas', 'nps']);

const redondear = (x) => Math.round(x * 100) / 100;
export const idParticion = (ds, mes, area, emp) => emp ? `${ds}_${mes}_${area}_${emp}` : `${ds}_${mes}_${area}`;

/**
 * Arma las particiones de un conjunto.
 * registros: [{ a?, f:"AAAA-MM-DD", fila:[...] }]; catalogo: Map id → { area, empresa, nombre }
 * areaRespaldo(registro): área cuando el asesor no está en el catálogo.
 */
export function particionar(ds, registros, catalogo = new Map(), areaRespaldo = () => 'otras') {
    const grupos = new Map();
    for (const r of registros) {
        const mes = r.f.slice(0, 7), dia = Number(r.f.slice(8, 10));
        let area, emp = null;
        if (POR_ASESOR.has(ds)) {
            const c = catalogo.get(r.a);
            area = c?.area || areaRespaldo(r);
            emp = c?.empresa || 'na';
        } else area = r.area;
        const id = idParticion(ds, mes, area, emp);
        const g = grupos.get(id) || { id, ds, mes, area, emp, filas: [], nombres: {} };
        g.filas.push(POR_ASESOR.has(ds) ? [r.a, dia, ...r.fila.map(redondear)] : [dia, ...r.fila.map(redondear)]);
        if (POR_ASESOR.has(ds) && !g.nombres[r.a]) g.nombres[r.a] = catalogo.get(r.a)?.nombre || r.nombre || r.a;
        grupos.set(id, g);
    }
    return [...grupos.values()].map(g => {
        g.filas.sort((x, y) => POR_ASESOR.has(ds) ? (String(x[0]).localeCompare(String(y[0])) || x[1] - y[1]) : (x[0] - y[0] || (x[1] || 0) - (y[1] || 0)));
        const json = JSON.stringify({ cols: COLUMNAS[ds], filas: g.filas, ...(POR_ASESOR.has(ds) ? { nombres: g.nombres } : {}) });
        return { id: g.id, ds: g.ds, mes: g.mes, area: g.area, emp: g.emp, n: g.filas.length, json };
    });
}

/** Convierte lo leído de una fuente en registros por conjunto. */
export function registrosDe(lectura, catalogo, alias = {}) {
    const out = {};
    if (lectura.fuente === 'colas') {
        out.colas = [...lectura.datos].map(([k, v]) => { const [f, h, area] = k.split('|'); return { f, area, fila: [Number(h), ...v] }; });
    } else if (lectura.fuente === 'c20') {
        out.c20 = [...lectura.datos].map(([k, v]) => { const [f, area] = k.split('|'); return { f, area, fila: v }; });
    } else if (lectura.fuente === 'prod') {
        out.prod = [...lectura.datos].map(([k, v]) => { const [a, f] = k.split('|'); return { a, f, fila: v }; });
    } else if (lectura.fuente === 'nps') {
        out.nps = [...lectura.datos].map(([k, v]) => { const [a, f] = k.split('|'); return { a, f, fila: v }; });
        out.npsa = [...lectura.porArea].map(([k, v]) => { const [area, f] = k.split('|'); return { f, area, fila: v }; });
    } else if (lectura.fuente === 'notas') {
        const lista = [...catalogo.entries()].filter(([id]) => !id.startsWith('n_')).map(([id, c]) => ({ id, nombre: c.nombre, area: c.area }));
        const cache = new Map();
        out.notas = [...lectura.datos].map(([k, v]) => {
            const i = k.lastIndexOf('|'), nombre = k.slice(0, i), f = k.slice(i + 1);
            const equipo = lectura.equipo.get(nombre);
            if (!cache.has(nombre)) cache.set(nombre, emparejarNombre(nombre, lista, alias, areaDe(equipo)) || 'n_' + slug(nombre));
            return { a: cache.get(nombre), f, fila: v, nombre, equipo };
        });
    }
    return out;
}
