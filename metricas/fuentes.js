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
            // Se lee por partes: en las bases grandes este archivo pasa de 100 MB
            const reader = (await XlsxStream.stream(file, e)).getReader();
            const rt = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
            let buf = '';
            for (;;) {
                const { done, value } = await reader.read();
                if (value) buf += value;
                let pos = 0, a, b;
                while ((a = buf.indexOf('<si', pos)) !== -1 && (b = buf.indexOf('</si>', a)) !== -1) {
                    const inner = buf.slice(a, b).replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
                    let t = '', k; rt.lastIndex = 0;
                    while ((k = rt.exec(inner))) t += k[1];
                    shared.push(t.indexOf('&') === -1 ? t : XlsxStream.unesc(t));
                    pos = b + 5;
                }
                buf = buf.slice(pos);
                if (done) break;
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
            rows: async (sheetName, onRow, { quick = null, onProgress = null, desde = null } = {}) => {
                const sh = sheets.find(s => s.name === sheetName);
                if (!sh || !entries[sh.path]) throw new Error(`No existe la hoja "${sheetName}".`);
                const ss = await loadShared();
                let quickRe = null, quickIdx = null;
                if (quick) {
                    quickIdx = new Set(); ss.forEach((v, i) => { if (quick.values.has(String(v).trim())) quickIdx.add(String(i)); });
                    quickRe = new RegExp(`<c r="${XlsxStream.colLetters(quick.col)}\\d+"([^>]*?)>(?:<f\\b[^>]*\\/>|<f\\b[^>]*>[^<]*<\\/f>)?<v>([^<]*)<\\/v>`);
                }
                // desde: { col, min (serial de Excel), iso } → las filas con fecha anterior se saltan sin leer sus celdas.
                // La columna la fija el lector al ver los encabezados (fila 1); si una fecha no se entiende, la fila se lee.
                let desdeRe = null, desdeCol = null;
                const fechaFila = (xml) => {
                    if (desde.col !== desdeCol) { desdeCol = desde.col; desdeRe = desdeCol >= 0 ? new RegExp(`<c r="${XlsxStream.colLetters(desdeCol)}\\d+"([^>]*?)>(?:<f\\b[^>]*\\/>|<f\\b[^>]*>[^<]*<\\/f>)?<v>([^<]*)<\\/v>`) : null; }
                    if (!desdeRe) return true;
                    const m = xml.match(desdeRe); if (!m) return true;
                    if (/\bt="(s|str)"/.test(m[1])) {
                        const t = /\bt="s"/.test(m[1]) ? String(ss[Number(m[2])] ?? '') : XlsxStream.unesc(m[2]);
                        let k = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t.trim());
                        if (k) return `${k[3]}-${k[2].padStart(2, '0')}-${k[1].padStart(2, '0')}` >= desde.iso;
                        k = /^(\d{4})-(\d{2})-(\d{2})/.exec(t.trim());
                        return k ? `${k[1]}-${k[2]}-${k[3]}` >= desde.iso : true;
                    }
                    const v = Number(m[2]); return !(v > 1 && v < desde.min);
                };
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
                        if (n !== 1 && desde && desde.col !== null && !fechaFila(xml)) continue;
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
    if (typeof v === 'number' && v >= 19000101 && v <= 29991231) { const t = String(Math.trunc(v)); return `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}`; }   // AAAAMMDD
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
/** Bases que lee la app. Se reconocen por el nombre del archivo (las de la carpeta «Archivos 2026» y las anteriores). */
/** Versión del cálculo de los datos: si cambia, hay que volver a sincronizar. */
export const VERSION_DATOS = 12;
export const FUENTES = [
    { id: 'horario', nombre: 'Horario de personal', archivo: 'Base Horario de Personal 2026.xlsx', prueba: n => /horario de personal/.test(n), desc: 'Maestro de asesores: área, empresa y horario de cada día.' },
    { id: 'llamadas', nombre: 'Llamadas por agente', archivo: 'Base nueva de Reporte de llamadas por agente 2026.xlsx', prueba: n => /llamadas por agente/.test(n), desc: 'Cada llamada entrante y saliente (todas las hojas del archivo, con campaña y grupo); une las demás bases por ID de llamada y teléfono. Si hay dos archivos de llamadas por agente en la carpeta, se usa el más reciente.' },
    { id: 'tipif', nombre: 'Tipificaciones y reclamos', archivo: 'Base tipificaciones y Reclamos 2026.xlsx', prueba: n => /tipificacion/.test(n), desc: 'Categoría y motivo de cada llamada.' },
    { id: 'nps', nombre: 'NPS y FRC', archivo: 'Base NPS y FRC 2026.xlsx', prueba: n => /\bnps\b/.test(n), desc: 'Encuesta de cada llamada (PRE1 y PRE2).' },
    { id: 'notas', nombre: 'Resultados de calidad Sento', archivo: 'Base Resultados de calidad Sento.xlsx', prueba: n => /sento/.test(n), desc: 'Calificación Sento AI de cada llamada evaluada.' },
    { id: 'prod', nombre: 'Productividad', archivo: 'Base Productividad 2026.xlsx', prueba: n => /productividad/.test(n), desc: 'Login, estados, llamadas y TMO por asesor.' },
    { id: 'logs', nombre: 'Logs de estados', archivo: 'Base Logs 2026.xlsx', prueba: n => /\blogs?\b/.test(n), desc: 'Conexión y estados de cada asesor; con el horario da la adherencia.' },
    { id: 'colas', nombre: 'Métrica por hora 15 s', archivo: 'Base Metrica por Hora 15s 2026.xlsx', prueba: n => /por hora 15|colas por horario/.test(n), desc: 'Entrantes, atendidas, servicio y abandono por cola y hora.' },
    { id: 'c20', nombre: 'Métrica 20 s', archivo: 'Base Metrica 20s 2026.xlsx', prueba: n => /metricas? 20 ?s/.test(n) && !/hora/.test(n), desc: 'Nivel de servicio a 20 s por cola y día.' },
    { id: 'h20', nombre: 'Métrica por hora 20 s', archivo: 'Base Metrica por Hora 20s 2026.xlsx', prueba: n => /por hora 20 ?s/.test(n), desc: 'Servicio a 20 s por cola y hora: el mismo reporte de Neotel que el de 15 s, sacado con el nivel de servicio en 20 s. Mientras esté vacía, por hora solo se ve el de 15 s.' }
];
/** Archivos que se reconocen pero no hacen falta. */
export const IGNORADAS = [
    { prueba: n => /metricas? 15 ?s/.test(n) && !/hora/.test(n), motivo: 'El detalle por hora de 15 s ya trae lo mismo.' }
];
export const identificar = (nombreArchivo) => {
    const n = norm(nombreArchivo).replace(/\.xlsx?$/, '');
    return FUENTES.find(f => f.prueba(n))?.id || null;
};
/** Orden de lectura: el maestro primero; las bases por llamada antes de Llamadas, que las cruza. */
export const ORDEN = ['horario', 'prod', 'logs', 'colas', 'c20', 'h20', 'tipif', 'nps', 'notas', 'llamadas'];

const progreso = (op, txt) => async (pct) => { if (op?.onProgress) await op.onProgress(pct, txt); };
/** Sincronización de solo lo nuevo: op.desde (AAAA-MM-DD) → se leen solo las filas desde esa fecha. */
const corteDe = (op) => op?.desde ? { col: null, iso: op.desde, min: (Date.parse(op.desde + 'T00:00:00Z') / 86400000) + 25569 } : null;

/** Colas por horario: hoja "Base CC Hora". Clave fecha|hora|área → [tot, at, ns, abR, abC, abN, conversación(s), espera(s)] */
export async function leerColas(file, op = {}) {
    const libro = await XlsxStream.open(file);
    const hoja = hojaCon(libro, ['Base CC Hora'], n => /base/i.test(n));
    if (!hoja) throw new Error('No encontré la hoja "Base CC Hora".');
    const datos = new Map(), colas = new Set(); let C = null, filas = 0;
    const corte = corteDe(op);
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
            exigir(C, hoja); if (corte) corte.col = C.fecha; return;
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
    }, { desde: corte, onProgress: progreso(op, 'Leyendo llamadas por hora') });
    return { fuente: 'colas', datos, colas: [...colas], filas };
}

/** Métrica por hora a 20 s: mismo formato que la de 15 s. Si el archivo todavía está vacío, no hay error: queda sin datos. */
export async function leerColas20(file, op = {}) {
    const libro = await XlsxStream.open(file);
    const hoja = hojaCon(libro, ['Base CC Hora'], n => /base/i.test(n)) || libro.sheetNames[0];
    let H = []; if (hoja) await libro.rows(hoja, (r) => { H = r.map(norm); return false; });
    if (!hoja || columna(H, 'Llamadas Atendidas (Operador < Nivel de Servicio)') === -1) return { fuente: 'h20', datos: new Map(), colas: [], filas: 0, vacia: true };
    if (!hojaCon(libro, ['Base CC Hora'], n => /base/i.test(n))) throw new Error('La hoja de la métrica por hora de 20 s debe llamarse «Base», como la de 15 s.');
    return { ...(await leerColas(file, op)), fuente: 'h20' };
}

/** Métricas 20S: hoja "BD". Clave fecha|área → [tot, at, ns20, abN] */
export async function leer20s(file, op = {}) {
    const libro = await XlsxStream.open(file);
    const hoja = hojaCon(libro, ['BD', 'BDMétricas', 'Base Metrica 20S'], n => /20 ?s|base/i.test(n));
    if (!hoja) throw new Error('No encontré la hoja de datos del servicio a 20 s.');
    const datos = new Map(); let C = null, filas = 0;
    const corte = corteDe(op);
    await libro.rows(hoja, (r, n) => {
        if (n === 1) {
            const H = r.map(norm);
            C = { fecha: columna(H, 'Fecha'), cola: columna(H, 'Cola'), tot: columna(H, 'Llamadas Totales'), at: columna(H, 'Llamadas Atendidas (Operador)'),
                ns: columna(H, 'Llamadas Atendidas (Operador < Nivel de Servicio)'), abN: columna(H, 'Llamadas Abandonadas (No consideradas)') };
            exigir(C, hoja); if (corte) corte.col = C.fecha; return;
        }
        const f = fechaIso(r[C.fecha]); if (!f) return;
        const cola = limpio(r[C.cola]); if (!cola) return;
        filas++;
        const k = `${f}|${areaDe(cola)}`;
        const v = datos.get(k) || [0, 0, 0, 0];
        v[0] += num(r[C.tot]); v[1] += num(r[C.at]); v[2] += num(r[C.ns]); v[3] += num(r[C.abN]);
        datos.set(k, v);
    }, { desde: corte, onProgress: progreso(op, 'Leyendo servicio a 20 s') });
    return { fuente: 'c20', datos, filas };
}

/** Campos de productividad por asesor y día (en este orden se guardan). */
export const PROD_CAMPOS = [
    // [campo, encabezado, ¿última columna con ese nombre?, tipo]
    ['llam', ['Llamadas Conectadas', 'Llamadas Conectadas (Entrante)'], true, 'n'],
    ['llamE', 'Llamadas Conectadas (Entrante)', false, 'n'],
    ['llamS', 'Llamadas Conectadas (Saliente)', false, 'n'],
    ['noConS', 'Llamadas No Conectadas (Saliente)', false, 'n'],
    ['perdE', 'Llamadas Perdidas en Ringing (Entrante)', false, 'n'],
    ['login', ['Login', 'Tiempo de Login'], true, 't'],
    ['ocio', ['Ocio', 'Tiempo Ocioso'], true, 't'],
    ['admin', ['Administrativo', 'Tiempo administrativo'], true, 't'],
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
    ['tmo', 'TMO', true, 't'],
    // Columnas adicionales de la base por hora
    ['rrss1', 'Redes Sociales (Solo Chats Activos)', false, 't'],
    ['rrss2', 'Redes Sociales (Chats Nuevos + Activos)', false, 't'],
    ['preview', 'Tiempo de Preview CRM', false, 't'],
    ['otrosCrm', 'Tiempo Otros CRM', false, 't'],
    ['holdS', 'Tiempo de Hold Saliente', false, 't'],
    ['perdS', 'Llamadas Perdidas en Ringing (Saliente)', false, 'n']
];

/**
 * Datos para la app de control de calidad (conjunto «cal»): por asesor (código Neotel) y día, los mismos valores que esa app
 * leía del reporte de productividad y del de llamadas y conexiones, para que ya no necesite sus propios archivos.
 * [campo, encabezado de la base de Neotel, tipo] n = número, t = tiempo (s), p = porcentaje (0-100), s = segundos con decimales.
 * Las columnas calculadas del reporte salen de estas: «Llamadas Conectadas» = entrantes, «TMO» = promedio de conversación entrante,
 * «Login» = tiempo de login, «% Ocio» = porc. de tiempo ocioso ÷ 100, etc.
 */
export const CAL_PROD = [
    ['llamE', 'Llamadas Conectadas (Entrante)', 'n'], ['llamS', 'Llamadas Conectadas (Saliente)', 'n'], ['noConS', 'Llamadas No Conectadas (Saliente)', 'n'],
    ['perdE', 'Llamadas Perdidas en Ringing (Entrante)', 'n'], ['perdS', 'Llamadas Perdidas en Ringing (Saliente)', 'n'],
    ['login', 'Tiempo de Login', 't'], ['ocio', 'Tiempo Ocioso', 't'], ['admin', 'Tiempo administrativo', 't'], ['almuerzo', 'Almuerzo', 't'], ['bano', 'Baño', 't'],
    ['coaching', 'Coaching', 't'], ['descanso', 'Descanso', 't'], ['testear', 'Testear', 't'], ['rrss', 'Redes Sociales (Solo Chats Activos)', 't'],
    ['rrss2', 'Redes Sociales (Chats Nuevos + Activos)', 't'], ['convE', 'Tiempo de Conversación (Entrante)', 't'], ['convS', 'Tiempo de Conversación (Saliente)', 't'],
    ['marcado', 'Tiempo de Marcado', 't'], ['atenE', 'Tiempo de Atención (Entrante)', 't'], ['atenS', 'Tiempo de Atención (Saliente)', 't'],
    ['preview', 'Tiempo de Preview CRM', 't'], ['postview', 'Tiempo de Postview CRM', 't'], ['otrosCrm', 'Tiempo Otros CRM', 't'],
    ['holdE', 'Tiempo de Hold Entrante', 't'], ['holdS', 'Tiempo de Hold Saliente', 't'],
    ['pOcio', 'Porc. Tiempo Ocioso', 'p'], ['pAdmin', 'Porc. AdministrativeTime', 'p'], ['pAlm', 'Porc. Almuerzo', 'p'], ['pBano', 'Porc. Baño', 'p'], ['pCoach', 'Porc. Coaching', 'p'],
    ['avgConvE', 'Tiempo Prom. de Conversación (Entrante)', 's'], ['avgConvS', 'Tiempo Prom. de Conversación (Saliente)', 's'],
    ['avgAtenE', 'Tiempo Prom. de Atención (Entrante)', 's'], ['avgAtenS', 'Tiempo Prom. de Atención (Saliente)', 's'], ['avgMarcado', 'Tiempo Prom. de Marcado', 's'],
    ['avgPreview', 'Tiempo Prom. de Preview CRM', 's'], ['avgPostview', 'Tiempo Prom. de Postview CRM', 's'],
    ['avgHoldE', 'Promedio de Tiempo de Hold Entrante', 's'], ['avgHoldS', 'Promedio de Tiempo de Hold Saliente', 's'],
    ['avgRingS', 'Promedio de Ringing Saliente', 's'], ['avgDiscado', 'Promedio de Tiempo de Discado', 's']
];
/** hIni/hFin: primera y última hora con login (filas por hora). cI/cO: primer login y último logout; cA/cB: inicio del primer almuerzo
 *  y del primer break (logs); cG: llamadas atendidas en la cola de Servicio Técnico y cU: hora en que terminó la última (segundos del día). */
export const CAL_CAMPOS = [...CAL_PROD.map(c => c[0]), 'hIni', 'hFin', 'cI', 'cO', 'cA', 'cB', 'cG', 'cU'];
/** Cola de la hoja «Base- llamadas» del reporte de ST (la que usaba la app de calidad para las llamadas gestionadas). */
const COLA_CALIDAD = 5;

/** Productividad: hoja "Base Productividad" (filas "Total" de cada día) y hoja "Datos" (área de cada asesor). */
export async function leerProd(file, op = {}) {
    const libro = await XlsxStream.open(file);
    const hoja = hojaCon(libro, ['Base Productividad'], n => /productividad/i.test(n)) || libro.sheetNames[0];
    if (!hoja) throw new Error('No encontré la hoja de productividad.');
    // Base nueva: una fila por asesor y hora (sin filas "Total" ni columna "Usuario #")
    let H0 = []; await libro.rows(hoja, (r) => { H0 = r.map(norm); return false; });
    const horaria = columna(H0, 'Usuario #', true) === -1;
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
    const ci = [], totales = new Map();
    const cc = [], calT = new Map(), calH = new Map();   // para la app de calidad
    const corte = corteDe(op);
    await libro.rows(hoja, (r, n) => {
        if (n === 1) {
            const H = r.map(norm);
            C = { id: columna(H, 'Usuario #', true), usuario: columna(H, 'Usuario'), cola: columna(H, 'Cola', true),
                fecha: columna(H, 'Fecha 2', true), fecha2: columna(H, 'Fecha'), rango: columna(H, 'Rango Horario') };
            if (C.fecha === -1) C.fecha = C.fecha2;
            exigir(horaria ? { Usuario: C.usuario, Fecha: C.fecha } : { 'Usuario #': C.id, Fecha: C.fecha, 'Rango Horario': C.rango }, hoja);
            if (corte) corte.col = C.fecha >= 0 ? C.fecha : C.fecha2;
            PROD_CAMPOS.forEach(([f, col, last], i) => { ci[i] = columna(H, col, last); });
            CAL_PROD.forEach(([, col], i) => { cc[i] = columna(H, col); });
            if (ci[0] === -1 || ci[5] === -1) throw new Error(`En la hoja "${hoja}" faltan las columnas "Llamadas Conectadas" o "Login".`);
            return;
        }
        const esTotal = String(r[C.rango] ?? '').trim() === 'Total';
        // Base anterior: solo filas "Total". Base nueva (por hora): se usa su fila "Total" del día (igual que el reporte);
        // si un día no la trae, se suman sus horas
        if (!horaria && !esTotal) return;
        const id = horaria ? idDe(r[C.usuario]) : String(r[C.id] ?? '').trim(); if (!id || !/^\d{3,6}$/.test(id)) return;
        const f = fechaIso(r[C.fecha]) || fechaIso(r[C.fecha2]); if (!f) return;
        {   // App de calidad: la fila Total tal cual; de las filas por hora, la hora estimada de ingreso y salida
            const k = `${id}|${f}`;
            // (el ocio negativo que a veces trae Neotel cuenta como 0, igual que la columna «Ocio» del reporte)
            if (esTotal) calT.set(k, CAL_PROD.map(([c, , tipo], i) => cc[i] === -1 ? null : tipo === 'n' || tipo === 'p' ? num(r[cc[i]]) : tipo === 's' ? Math.round(secs(r[cc[i]]) * 1000) / 1000
                : c === 'ocio' ? Math.max(0, Math.round(secs(r[cc[i]]))) : Math.round(secs(r[cc[i]]))));
            else {
                const hm = /^(\d{1,2}):(\d{2})/.exec(String(r[C.rango] ?? '').trim()), lg = secs(r[cc[5]]);
                if (hm && lg > 0) {
                    const h0 = Number(hm[1]) * 3600 + Number(hm[2]) * 60, e = calH.get(k) || [Infinity, -Infinity];
                    e[0] = Math.min(e[0], h0 + Math.max(0, 3600 - lg)); e[1] = Math.max(e[1], h0 + Math.min(3600, lg)); calH.set(k, e);
                }
            }
        }
        const login = secs(r[ci[5]]); if (login <= 0 && !num(r[ci[0]])) return;
        if (!datos.has(`${id}|${f}`)) filas++;
        const v = PROD_CAMPOS.map(([, , , tipo], i) => ci[i] === -1 ? 0 : tipo === 'n' ? num(r[ci[i]]) : Math.round(secs(r[ci[i]])));
        const k = `${id}|${f}`;
        if (horaria && esTotal) totales.set(k, v);
        else {
            const prev = datos.get(k);
            if (prev) v.forEach((x, i) => { prev[i] = PROD_CAMPOS[i][0] === 'tmo' ? Math.max(prev[i], x) : prev[i] + x; });
            else datos.set(k, v);
        }
        const o = asesores.get(id), cola = C.cola !== -1 ? limpio(r[C.cola]) : '';
        if (!o) asesores.set(id, { nombre: nombreDe(r[C.usuario]), origen: cola, datos: false });
        else if (cola && (!o.origen || norm(o.origen) === 'pendiente')) { o.origen = cola; o.datos = false; }
    }, { desde: corte, quick: horaria ? null : { col: 2, values: new Set(['Total']) }, onProgress: progreso(op, 'Leyendo productividad') });
    for (const [k, v] of totales) datos.set(k, v);   // la fila "Total" del día manda sobre la suma de horas
    // TMO del día = conversación entrante ÷ llamadas entrantes (igual al TMO del reporte anterior; «atención» es solo el timbrado)
    const iT = PROD_CAMPOS.findIndex(c => c[0] === 'tmo'), iA = PROD_CAMPOS.findIndex(c => c[0] === 'convE'), iL = PROD_CAMPOS.findIndex(c => c[0] === 'llamE');
    if (horaria || ci[iT] === -1) for (const v of datos.values()) v[iT] = v[iL] > 0 ? Math.round(v[iA] / v[iL]) : 0;
    for (const [k, v] of datos) if (v[5] <= 0) datos.delete(k);
    return { fuente: 'prod', datos, asesores, filas: datos.size, cal: { totales: calT, horas: calH } };
}

/** Notas de calidad (Sento): hoja "BD llamadas". Clave nombre|fecha → [suma, cantidad] */
export async function leerNotas(file, op = {}) {
    const libro = await XlsxStream.open(file);
    // App de calidad: las demás hojas (tablas de «Resultados», «Feedback»…), hasta 3000 filas cada una, tal como vienen
    const hojas = [];
    for (const n of libro.sheetNames) {
        if (/^bd/i.test(n.trim())) continue;
        const filas = [];
        await libro.rows(n, (r, i) => { if (i > 3000) return false; filas.push(r.map(v => v === undefined ? null : v)); });
        hojas.push({ n, filas });
    }
    const hoja = hojaCon(libro, ['BD llamadas'], n => /bd/i.test(n));
    if (!hoja) throw new Error('No encontré la hoja "BD llamadas".');
    const datos = new Map(), equipos = new Map(), porLlamada = new Map(); let C = null, filas = 0;
    const corte = corteDe(op);
    await libro.rows(hoja, (r, n) => {
        if (n === 1) {
            const H = r.map(norm);
            C = { equipo: columna(H, 'Equipo'), agente: columna(H, 'Agente'), fecha: columna(H, 'Fecha y hora'), nota: columna(H, 'Calificación Sento AI'),
                archivo: columna(H, 'Nombre de archivo'), linea: columna(H, 'Línea cliente') };
            exigir({ Equipo: C.equipo, Agente: C.agente, 'Fecha y hora': C.fecha, 'Calificación Sento AI': C.nota }, hoja); if (corte) corte.col = C.fecha; return;
        }
        const nota = Number(r[C.nota]); if (r[C.nota] === undefined || r[C.nota] === '' || isNaN(nota)) return;
        const f = fechaIso(r[C.fecha]); if (!f) return;
        const nombre = limpio(r[C.agente]); if (!nombre) return;
        filas++;
        const k = `${nombre}|${f}`, v = datos.get(k) || [0, 0];
        v[0] += nota; v[1]++; datos.set(k, v);
        // Archivo "AAAAMMDD-HHMMSS-<agente>-<teléfono>": sirve para ubicar la llamada evaluada
        const pa = String(C.archivo !== -1 ? r[C.archivo] ?? '' : '').split('-');
        if (pa.length >= 4 && /^\d{8}$/.test(pa[0]) && /^\d{6}$/.test(pa[1])) {
            const tel = soloDigitos(C.linea !== -1 && r[C.linea] !== undefined && r[C.linea] !== '' ? r[C.linea] : pa[3]);
            const kk = `${pa[2]}|${tel}|${pa[0]}`, l = porLlamada.get(kk) || [];
            l.push([Number(pa[1].slice(0, 2)) * 3600 + Number(pa[1].slice(2, 4)) * 60 + Number(pa[1].slice(4, 6)), nota]);
            porLlamada.set(kk, l);
        }
        const eq = limpio(r[C.equipo]);
        if (eq) { const e = equipos.get(nombre) || {}; e[eq] = (e[eq] || 0) + 1; equipos.set(nombre, e); }
    }, { desde: corte, onProgress: progreso(op, 'Leyendo notas de calidad') });
    // Equipo más frecuente de cada asesor
    const equipo = new Map([...equipos].map(([n, e]) => [n, Object.entries(e).sort((a, b) => b[1] - a[1])[0][0]]));
    return { fuente: 'notas', datos, equipo, porLlamada, filas, hojas };
}

/** NPS y FRC: hoja "Base". Por asesor (clave id|fecha) y por área de la encuesta (clave área|fecha) → [prom, neutros, detract, sinResp, seResuelve, noSeResuelve] */
export async function leerNps(file, op = {}) {
    const libro = await XlsxStream.open(file);
    const hoja = hojaCon(libro, ['Base'], n => /base/i.test(n));
    if (!hoja) throw new Error('No encontré la hoja "Base".');
    const datos = new Map(), porArea = new Map(), asesores = new Map(), porLlamada = new Map(); let C = null, filas = 0, nueva = false;
    const corte = corteDe(op);
    await libro.rows(hoja, (r, n) => {
        if (n === 1) {
            const H = r.map(norm);
            C = { fecha: columna(H, 'FECHA_INICIO_LLAMADA'), agente: columna(H, 'AGENTE'), cola: columna(H, ['Cola', 'AREA']),
                p: columna(H, 'Promotor'), ne: columna(H, 'Neutro'), de: columna(H, 'Detractor'), nr: columna(H, 'No Responde'),
                si: columna(H, 'SE Resuelve'), no: columna(H, 'No se Resuelve'),
                pre1: columna(H, 'PRE1'), pre2: columna(H, 'PRE2'), id: columna(H, 'IDLLAMADA') };
            nueva = C.pre1 !== -1;
            exigir(nueva ? { FECHA_INICIO_LLAMADA: C.fecha, AGENTE: C.agente, PRE1: C.pre1, PRE2: C.pre2 }
                : { FECHA_INICIO_LLAMADA: C.fecha, AGENTE: C.agente, Cola: C.cola, Promotor: C.p, Neutro: C.ne, Detractor: C.de, 'No Responde': C.nr, 'SE Resuelve': C.si, 'No se Resuelve': C.no }, hoja);
            if (corte) corte.col = C.fecha; return;
        }
        const f = fechaIso(r[C.fecha]); if (!f) return;
        filas++;
        let x;
        if (nueva) {
            // PRE1: 1 a 10 (9-10 promotor, 7-8 neutro, 1-6 detractor); PRE2: 1 = se resolvió, 2 = no
            const p1 = Number(r[C.pre1]), p2 = Number(r[C.pre2]), ok1 = r[C.pre1] !== '' && !isNaN(p1);
            x = [ok1 && p1 >= 9 ? 1 : 0, ok1 && p1 >= 7 && p1 < 9 ? 1 : 0, ok1 && p1 < 7 ? 1 : 0, ok1 ? 0 : 1, p2 === 1 ? 1 : 0, p2 === 2 ? 1 : 0];
            if (C.id !== -1) porLlamada.set(String(r[C.id] ?? '').trim(), (ok1 ? p1 : 0) * 10 + (p2 === 1 || p2 === 2 ? p2 : 0));
        } else x = [num(r[C.p]), num(r[C.ne]), num(r[C.de]), num(r[C.nr]), num(r[C.si]), num(r[C.no])];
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
    }, { desde: corte, onProgress: progreso(op, 'Leyendo encuestas NPS') });
    // Área de cada asesor: la cola donde más encuestas tuvo
    for (const a of asesores.values()) { a.origen = Object.entries(a.colas).sort((x, y) => y[1] - x[1])[0]?.[0] || ''; delete a.colas; }
    return { fuente: 'nps', datos, porArea, asesores, porLlamada, filas };
}

// ---------------------------------------------------------------------
// Bases nuevas: horario, logs, tipificaciones y llamadas (cruces por ID de llamada)
// ---------------------------------------------------------------------
export const soloDigitos = (v) => String(v ?? '').replace(/\D/g, '');
/** "2026-01-22 12:21:48.907" o número de serie → { f:"AAAA-MM-DD", s: segundos del día } */
export const fechaHora = (v) => {
    if (typeof v === 'number') { const f = serialToIso(v); if (!f) return null; return { f, s: Math.round((v - Math.floor(v)) * 86400) }; }
    const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(String(v ?? '').trim());
    if (!m) return null;
    return { f: `${m[1]}-${m[2]}-${m[3]}`, s: Number(m[4]) * 3600 + Number(m[5]) * 60 + Number(m[6] || 0) };
};
const DIA0 = Date.UTC(2024, 0, 1) / 1000;
/** Segundos desde 2024 (para comparar llamadas de distintos días). */
const absoluto = (fh) => fh ? (Date.UTC(+fh.f.slice(0, 4), +fh.f.slice(5, 7) - 1, +fh.f.slice(8, 10)) / 1000 - DIA0 + fh.s) : null;
/** Número de cola de Neotel → nombre del área */
export const COLA_NOMBRE = { 2: 'Oficinas Centrales', 3: 'Transporte', 4: 'E-Commerce', 5: 'Servicio Técnico', 6: 'Teki', 11: 'Viajes MAX' };
export const areaCola = (n) => areaDe(COLA_NOMBRE[n] || '');
export const SUB_ESTADOS = ['Atendida', 'Sonó sin contestar', 'Abandonada en cola', 'Abandonada', 'Marcando'];
const empresaDe = (v) => { const t = norm(v); return t.includes('pronto') ? 'pronto' : t.includes('distelsa') ? 'distelsa' : 'na'; };

/** Horario de personal: una fila por asesor; por día Entrada, Salida, inicio y fin de almuerzo (minutos del día). */
export async function leerHorario(file, op = {}) {
    const libro = await XlsxStream.open(file);
    const hoja = libro.sheetNames[0];
    const filasX = [];
    await libro.rows(hoja, (r) => { filasX.push(r); });
    const iH = filasX.findIndex(r => { const H = (r || []).map(norm); return H.includes('agente') && H.includes('empresa'); });
    if (iH === -1) throw new Error('En el horario faltan las columnas «Agente» y «Empresa».');
    const H = filasX[iH].map(norm), D = (filasX[iH - 1] || []).map(norm);
    const C = { cola: H.indexOf('cola'), emp: H.indexOf('empresa'), ag: H.indexOf('agente') };
    const DIAS = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];
    const ini = DIAS.map(d => D.indexOf(d));
    // Si la fila de los días no está, se toma cada «Entrada» en orden
    if (ini.some(i => i === -1)) { let k = 0; H.forEach((h, i) => { if (h === 'entrada' && k < 7) ini[k++] = i; }); }
    const min = (v) => { if (v === undefined || v === null || v === '') return null; const s = secs(v); return s > 0 || /^0?0:00/.test(String(v)) ? Math.round(s / 60) : null; };
    const lista = [];
    for (const r of filasX.slice(iH + 1)) {
        const nombre = limpio(r?.[C.ag]); if (!nombre) continue;
        const dias = ini.map(i => {
            if (i === -1) return null;
            const e = min(r[i]), s = min(r[i + 1]);
            if (e === null || s === null || s <= e) return null;
            const ai = min(r[i + 2]), af = min(r[i + 3]);
            return [e, s, ai !== null && af !== null && af > ai ? ai : -1, ai !== null && af !== null && af > ai ? af : -1];
        });
        lista.push({ nombre, cola: limpio(r[C.cola]), empresa: empresaDe(r[C.emp]), dias });
    }
    if (op.onProgress) await op.onProgress(100, 'Leyendo horario');
    return { fuente: 'horario', lista, filas: lista.length };
}

/** Logs de estados: por asesor y día, primera conexión, última desconexión y tiempo en cada estado. */
const ESTADO_CAMPO = (t) => /login/.test(t) ? 'login' : /admin/.test(t) ? 'admin' : /bano/.test(t) ? 'bano' : /almuerzo/.test(t) ? 'alm'
    : /descanso/.test(t) ? 'desc' : /coaching/.test(t) ? 'coach' : /rrss|redes/.test(t) ? 'rrss' : /test/.test(t) ? 'test' : null;
export async function leerLogs(file, op = {}) {
    const libro = await XlsxStream.open(file);
    const hoja = hojaCon(libro, ['Base'], n => /base|log/i.test(n)) || libro.sheetNames[0];
    const datos = new Map(), asesores = new Map(), cx = new Map(); let C = null, filas = 0; const vistos = new Set();
    const corte = corteDe(op);
    await libro.rows(hoja, (r, n) => {
        if (n === 1) {
            const H = r.map(norm);
            C = { id: columna(H, 'ID Agente'), ag: columna(H, 'Agente'), ini: columna(H, 'Inicio'), fin: columna(H, 'Fin'), dur: columna(H, ['Duración', 'Duracion']), est: columna(H, 'Estado') };
            exigir(C, hoja); if (corte) corte.col = C.ini; return;
        }
        const id = String(r[C.id] ?? '').trim(); if (!/^\d{3,6}$/.test(id)) return;
        const a = fechaHora(r[C.ini]); if (!a) return;
        // Si un día quedó cargado dos veces (una copia con sesiones aún abiertas, «Fin» = 01/01/2000), se toma una sola fila por sesión:
        // las abiertas (fin antes del inicio) no cuentan y las repetidas (mismo asesor, inicio y estado) se leen una vez
        const b0 = fechaHora(r[C.fin]);
        if (b0 && (b0.f < a.f || (b0.f === a.f && b0.s < a.s))) return;
        const unica = `${id}|${r[C.ini]}|${r[C.est]}`; if (vistos.has(unica)) return; vistos.add(unica);
        {   // App de calidad: [primer login, último logout, primer almuerzo, primer break] en segundos del día
            const est = String(r[C.est] ?? ''), k = `${id}|${a.f}`, e = cx.get(k) || [null, null, null, null], s0 = Math.min(a.s, 86399);
            const pausa = /almuerzo/i.test(est) ? 2 : /descanso|break/i.test(est) ? 3 : -1;
            if (pausa >= 0) { e[pausa] = e[pausa] === null ? s0 : Math.min(e[pausa], s0); cx.set(k, e); }
            else if (/login/i.test(est)) {
                const b = fechaHora(r[C.fin]), sal = b ? (b.f === a.f ? Math.min(b.s, 86399) : 86399) : s0;
                e[0] = e[0] === null ? s0 : Math.min(e[0], s0); e[1] = e[1] === null ? sal : Math.max(e[1], sal); cx.set(k, e);
            }
        }
        const campo = ESTADO_CAMPO(norm(String(r[C.est] ?? '').replace(/^\s*\d+\s*-\s*/, ''))); if (!campo) return;
        const b = fechaHora(r[C.fin]);
        filas++;
        const k = `${id}|${a.f}`;
        const v = datos.get(k) || { ent: null, sal: null, login: 0, admin: 0, bano: 0, alm: 0, desc: 0, coach: 0, rrss: 0, test: 0, act: null };
        v[campo] += Math.round(secs(r[C.dur]));
        if (campo !== 'login' && b && b.f === a.f) { const m = Math.floor(b.s / 60); if (v.act === null || m > v.act) v.act = m; }
        if (campo === 'login') {
            const ent = Math.floor(a.s / 60), sal = b && b.f === a.f ? Math.floor(b.s / 60) : null;
            if (v.ent === null || ent < v.ent) v.ent = ent;
            if (sal !== null && (v.sal === null || sal > v.sal)) v.sal = sal;
        }
        datos.set(k, v);
        if (!asesores.has(id)) asesores.set(id, { nombre: nombreDe(r[C.ag]), origen: '' });
    }, { desde: corte, onProgress: progreso(op, 'Leyendo logs de estados') });
    return { fuente: 'logs', datos, asesores, filas, cx };
}

/** Tipificaciones: motivo de cada llamada (ID de llamada) y reclamos. */
export async function leerTipif(file, op = {}) {
    const libro = await XlsxStream.open(file);
    // En la sincronización de solo lo nuevo se parte de los motivos ya guardados: cada uno conserva su número
    const porLlamada = new Map(), reclamos = new Set(), motivos = [...(op.motivos || [])], idx = new Map(motivos.map((m, i) => [m, i])); let C = null, filas = 0, error = null, leidas = 0;
    const corte = corteDe(op);
    // Si el reporte viene partido en varias hojas (como el de llamadas por agente), se leen todas las que traen las columnas
    for (const hoja of libro.sheetNames) await libro.rows(hoja, (r, n) => {
        if (n === 1) {
            const H = r.map(norm);
            C = { cat: columna(H, ['Categoria', 'Categoría']), sub: columna(H, ['Sub Categoria', 'Sub Categoría']), mot: columna(H, 'Motivo'), id: columna(H, 'ID Llamada') };
            try { exigir(C, hoja); leidas++; } catch (e) { error ||= e; C = null; }
            if (corte) corte.col = C ? columna(H, 'Inicio') : -1; return;
        }
        if (!C) return;
        const cat = limpio(r[C.cat]); if (!cat) return;
        const id = String(r[C.id] ?? '').trim(); if (!id) return;
        filas++;
        if (norm(cat) === 'reclamo') reclamos.add(id);
        if (porLlamada.has(id)) return;   // se queda la primera tipificación de la llamada
        const etiqueta = [cat, limpio(r[C.sub]), limpio(r[C.mot])].filter(Boolean).join(' › ');
        let i = idx.get(etiqueta);
        if (i === undefined) { i = motivos.length; motivos.push(etiqueta); idx.set(etiqueta, i); }
        porLlamada.set(id, i);
    }, { desde: corte, onProgress: progreso(op, `Leyendo tipificaciones${libro.sheetNames.length > 1 ? ` (hoja ${hoja})` : ''}`) });
    if (!leidas) throw error;
    return { fuente: 'tipif', porLlamada, reclamos, motivos, filas };
}

/**
 * Llamadas por agente: solo las entrantes. Se cruza cada llamada con su tipificación y su encuesta (ID de llamada)
 * y con su nota de Sento (asesor + teléfono + día, a menos de 10 minutos). También se marcan los recontactos:
 * el mismo teléfono vuelve a llamar entre 2 minutos y 7 días después de colgar.
 * ctx: { tipif, nps, notas } (lecturas ya hechas)
 */
export async function leerLlamadas(file, op = {}, ctx = {}) {
    const libro = await XlsxStream.open(file);
    // El reporte nuevo viene partido en varias hojas (Base1, Base2…): se leen todas las que traen los encabezados de llamadas
    const hojas = libro.sheetNames.filter(n => /base/i.test(n));
    if (!hojas.length) hojas.push(libro.sheetNames[0]);
    const L = { id: [], f: [], t: [], ini: [], fin: [], a: [], ani: [], cola: [], sub: [], dur: [], mot: [], recl: [], nps: [], nota: [], rec: [], dir: [], camp: [], grp: [] };
    const asesores = new Map(), usadas = new Set(); let C = null, filas = 0, maxAbs = 0;
    const T = ctx.tipif, N = ctx.nps, S = ctx.notas;
    const SUB = { agent: 0, ringing: 1, queued: 2, '': 3, dialing: 4 };
    // Campañas y grupos (columnas del reporte nuevo): cada nombre conserva su número entre sincronizaciones
    const campanas = [...(op.campanas || [])], grupos = [...(op.grupos || [])];
    const iCamp = new Map(campanas.map((x, i) => [x, i])), iGrp = new Map(grupos.map((x, i) => [x, i]));
    const indice = (lista, mapa, v) => { const t = String(v ?? '').replace(/\s+/g, ' ').trim(); if (!t || t === 'undefined') return -1; if (!mapa.has(t)) { mapa.set(t, lista.length); lista.push(t); } return mapa.get(t); };
    const corte = corteDe(op);
    for (const hoja of hojas) await libro.rows(hoja, (r, n) => {
        if (n === 1) {
            const H = r.map(norm);
            C = { id: columna(H, 'IDLLAMADA'), us: columna(H, 'USUARIO'), cola: columna(H, 'COLA'), sub: columna(H, 'SUB_ESTADO'), ani: columna(H, 'ANI_TELEFONO'),
                ini: columna(H, 'INICIO'), fin: columna(H, 'FIN'), dur: columna(H, 'DURACION_AGENTE'), dir: columna(H, 'DIRECCION') };
            exigir(C, hoja);
            Object.assign(C, { camp: columna(H, ['NOMBRE_CAMPAÑA', 'NOMBRE_CAMPANA']), grp: columna(H, 'GRUPO'), grpAg: columna(H, 'GRUPOS_DEL_AGENTE') });
            if (corte) corte.col = C.ini; return;
        }
        // Entrantes y salientes (las salientes solo cuentan por asesor; recontactos y motivos son de las entrantes)
        const dir = norm(r[C.dir]) === 'entrante' ? 0 : norm(r[C.dir]) === 'saliente' ? 1 : -1;
        if (dir < 0) return;
        const a0 = fechaHora(r[C.ini]); if (!a0) return;
        if (dir === 0) filas++;
        const id = String(r[C.id] ?? '').trim(), ag = idDe(r[C.us]) || '', ani = soloDigitos(r[C.ani]), cola = num(r[C.cola]);
        const sub = SUB[norm(r[C.sub])] ?? 3;
        const ini = absoluto(a0), fh = fechaHora(r[C.fin]), fin = fh ? absoluto(fh) : ini;
        if (dir === 0 && ini > maxAbs) maxAbs = ini;
        let nota = -1;
        if (S && ag && ani && dir === 0) {
            const l = S.porLlamada.get(`${ag}|${ani}|${a0.f.replace(/-/g, '')}`);
            if (l) for (let j = 0; j < l.length; j++) { const kk = `${ag}|${ani}|${a0.f}|${j}`; if (!usadas.has(kk) && Math.abs(l[j][0] - a0.s) <= 600) { usadas.add(kk); nota = l[j][1]; break; } }
        }
        L.id.push(id); L.f.push(a0.f); L.t.push(a0.s); L.ini.push(ini); L.fin.push(fin); L.a.push(ag); L.ani.push(ani); L.cola.push(cola); L.sub.push(sub);
        L.dur.push(num(r[C.dur])); L.mot.push(T?.porLlamada.get(id) ?? -1); L.recl.push(T?.reclamos.has(id) ? 1 : 0);
        L.nps.push(N?.porLlamada.get(id) ?? -1); L.nota.push(nota); L.rec.push(-1); L.dir.push(dir);
        L.camp.push(C.camp >= 0 ? indice(campanas, iCamp, r[C.camp]) : -1); L.grp.push(C.grp >= 0 ? indice(grupos, iGrp, r[C.grp]) : -1);
        if (ag) {
            const o = asesores.get(ag) || { nombre: nombreDe(r[C.us]), colas: {} };
            if (dir === 0 && sub === 0 && COLA_NOMBRE[cola]) o.colas[COLA_NOMBRE[cola]] = (o.colas[COLA_NOMBRE[cola]] || 0) + 1;
            // Grupos del agente en Neotel (p. ej. «1 - DISTELSA, 5 - COLA SERVICIO TECNICO»): el último que se vio
            if (C.grpAg >= 0 && r[C.grpAg]) o.grupos = String(r[C.grpAg]).replace(/\s+/g, ' ').trim();
            asesores.set(ag, o);
        }
    }, { desde: corte, onProgress: progreso(op, `Leyendo llamadas${hojas.length > 1 ? ` (hoja ${hoja})` : ''}`) });
    for (const o of asesores.values()) {
        o.origen = Object.entries(o.colas).sort((x, y) => y[1] - x[1])[0]?.[0] || '';
        // Sin entrantes atendidas: el área sale de sus grupos de Neotel, solo si pertenece a una única cola de llamadas
        // (los números de grupo no son los de cola: «11 - COLA REDES…» no es Viajes MAX, por eso se compara por nombre)
        if (!o.origen && o.grupos) {
            const areas = new Set(o.grupos.split(/,\s*/).map(g => g.replace(/^\d+\s*-\s*/, '')).filter(g => /\bcola\b/i.test(g) && !/venta|encuesta/i.test(norm(g))).map(areaDe).filter(a => a !== 'otras'));
            if (areas.size === 1) { const ar = [...areas][0], nom = Object.values(COLA_NOMBRE).find(n => areaDe(n) === ar); if (nom) { o.origen = nom; o.porGrupo = true; } }
        }
        delete o.colas;
    }
    // Recontactos
    // (se excluyen números con más de 50 entrantes en la base: conmutadores, tiendas, números internos)
    const SIETE = 7 * 86400, orden = [], frec = new Map();
    for (let i = 0; i < L.id.length; i++) if (L.dir[i] === 0) frec.set(L.ani[i], (frec.get(L.ani[i]) || 0) + 1);
    // En la sincronización de solo lo nuevo se suman los números frecuentes de la última completa (con un mes no llegarían a 50)
    const frecuentes = new Set([...(op.frecuentes || []), ...[...frec].filter(([, n]) => n > 50).map(([a]) => a)]);
    for (let i = 0; i < L.id.length; i++) if (L.dir[i] === 0 && L.ani[i].length >= 8 && !frecuentes.has(L.ani[i])) orden.push(i);
    orden.sort((x, y) => L.ani[x] < L.ani[y] ? -1 : L.ani[x] > L.ani[y] ? 1 : L.ini[x] - L.ini[y]);
    for (let k = 0; k < orden.length; k++) {
        const i = orden[k]; if (L.sub[i] !== 0) continue;
        // Llamadas de los últimos 7 días: la ventana sigue abierta y no se evalúan (contarlas solo cuando hay recontacto inflaría la tasa)
        if (maxAbs - L.ini[i] < SIETE) continue;
        let r = 0;
        for (let q = k + 1; q < orden.length && L.ani[orden[q]] === L.ani[i]; q++) {
            const j = orden[q]; if (L.ini[j] <= L.fin[i] + 120) continue;
            if (L.ini[j] - L.ini[i] <= SIETE) r = 1;
            break;
        }
        L.rec[i] = r;
    }
    const sentoTotal = S ? [...S.porLlamada.values()].reduce((x, l) => x + l.length, 0) : 0;
    const ent = (i) => L.dir[i] === 0;
    return { fuente: 'llamadas', L, asesores, filas, frecuentes: [...frecuentes], campanas, grupos, hojas, salientes: L.dir.filter(d => d === 1).length,
        cruce: { tipif: L.mot.filter((x, i) => x >= 0 && ent(i)).length, nps: L.nps.filter((x, i) => x >= 0 && ent(i)).length, notas: L.nota.filter(x => x >= 0).length, sentoTotal } };
}

/**
 * Arma los conjuntos cruzados: det (detalle por llamada), llam (por asesor y día), tipa (por área, día y motivo)
 * y adh (adherencia al horario). snaps: [{ desde, asesores: { id: dias[7] } }] ordenados por fecha.
 */
/**
 * Sesiones que quedaron abiertas: si el logout llega mucho después del fin de turno (o de la última actividad), la salida real es
 * la última actividad (última llamada o último estado que no es login) o el fin de turno, lo que sea más tarde. Ese tiempo de más
 * no suma como conexión. Se corrigen los logs (salida y login) y la salida que usa la app de calidad.
 */
export function corregirSesionesAbiertas(lg, L, snaps = []) {
    if (lg._corregido) return; lg._corregido = true;
    const ult = new Map();   // asesor|día → fin de su última llamada, en minutos
    if (L) for (let i = 0; i < L.id.length; i++) { if (!L.a[i] || L.sub[i] !== 0) continue; const k = `${L.a[i]}|${L.f[i]}`, m = Math.floor((L.t[i] + (L.dur[i] || 0)) / 60); if (!(ult.get(k) >= m)) ult.set(k, m); }
    const snapDe = (f) => { let x = null; for (const s of snaps) if (s.desde <= f) x = s; return x; };
    lg.abiertas = 0;
    for (const [k, v] of lg.datos) {
        if (v.sal === null) continue;
        const [a, f] = k.split('|'), dow = (new Date(f + 'T12:00:00Z').getUTCDay() + 6) % 7, p = snapDe(f)?.asesores?.[a]?.[dow];
        if (!p) continue;   // solo con horario asignado: sin él no se sabe cuándo debía salir (hay puestos sin llamadas)
        const act = Math.max(v.act ?? -1, ult.get(k) ?? -1);
        const limite = Math.max(p[1], act);
        if (v.sal <= limite + 30) continue;
        const sobra = (v.sal - limite) * 60;
        v.salNeotel = v.sal; v.sal = limite; v.login = Math.max(0, v.login - sobra); lg.abiertas++;
        const x = lg.cx?.get(k); if (x && x[1] !== null) x[1] = Math.min(x[1], limite * 60);
    }
}

export function cruzar(lect, snaps = [], areaAsesor = () => 'otras') {
    const out = { det: [], llam: [], tipa: [], adh: [] };
    const ll = lect.llamadas;
    if (ll) {
        const L = ll.L, porA = new Map(), porM = new Map();
        // Cola atendida por asesor y día: entrantes atendidas por cola (se guarda la que más atendió)
        const colasA = new Map();
        // Campaña de salientes por redes sociales (NOMBRE_CAMPAÑA del reporte nuevo, p. ej. «SALIENTE DISTELSA RRSS»)
        const rrss = new Set((ll.campanas || []).map((c, i) => /rrss|redes/i.test(c) ? i : -1).filter(i => i >= 0));
        // Cierres automáticos del sistema (p. ej. TimeoutCategorization): no cuentan como tipificadas por el asesor
        const sistema = new Set((lect.tipif?.motivos || []).map((m, i) => /^resoluciones de sistema/.test(norm(m)) ? i : -1).filter(i => i >= 0));
        for (let i = 0; i < L.id.length; i++) {
            const f = L.f[i], sal = L.dir[i] === 1;
            // Las salientes no tienen cola: se ubican en el área del asesor que llamó
            const area = sal ? (L.a[i] ? areaAsesor(L.a[i]) : 'otras') : areaCola(L.cola[i]);
            out.det.push({ f, area, a: L.a[i], fila: [L.t[i], L.a[i], L.ani[i], L.cola[i], L.sub[i], L.dur[i], L.mot[i], L.recl[i], L.nps[i], L.nota[i], L.rec[i], L.id[i], L.dir[i], L.camp[i], L.grp[i]] });
            if (sal) {
                // Por asesor: conectadas, no conectadas y llamadas a números cortos (extensiones o transferencias)
                if (L.a[i]) {
                    const k = `${L.a[i]}|${f}`, v = porA.get(k) || [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
                    if (L.ani[i].length < 8) v[9]++; else if (L.sub[i] === 0) { v[7]++; v[11] += L.dur[i]; if (rrss.has(L.camp[i])) v[12]++; } else { v[8]++; if (rrss.has(L.camp[i])) v[13]++; }
                    porA.set(k, v);
                }
                continue;
            }
            const p1 = L.nps[i] >= 0 ? Math.floor(L.nps[i] / 10) : 0, p2 = L.nps[i] >= 0 ? L.nps[i] % 10 : 0;
            if (L.a[i]) {
                const k = `${L.a[i]}|${f}`, v = porA.get(k) || [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
                if (L.sub[i] === 0) { v[0]++; if (L.rec[i] >= 0) { v[1]++; v[2] += L.rec[i]; } if (L.mot[i] >= 0 && !sistema.has(L.mot[i])) v[3]++; v[4] += L.recl[i]; v[6] += L.dur[i];
                    const cc = colasA.get(k) || {}; cc[L.cola[i]] = (cc[L.cola[i]] || 0) + 1; colasA.set(k, cc); }
                else if (L.sub[i] === 1) v[5]++;
                else if (L.sub[i] === 4) v[10]++;
                porA.set(k, v);
            }
            if (L.sub[i] === 0) {
                const k = `${f}|${area}|${L.mot[i]}`, v = porM.get(k) || [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
                v[0]++; if (L.rec[i] >= 0) { v[1]++; v[2] += L.rec[i]; }
                if (p1) { if (p1 >= 9) v[3]++; else if (p1 >= 7) v[4]++; else v[5]++; }
                if (p2 === 1) v[6]++; else if (p2 === 2) v[7]++;
                if (L.nota[i] >= 0) { v[8] += L.nota[i]; v[9]++; }
                v[10] += L.recl[i];
                porM.set(k, v);
            }
        }
        out.llam = [...porA].map(([k, v]) => {
            const [a, f] = k.split('|'), cc = colasA.get(k);
            const cola = cc ? Number(Object.entries(cc).sort((x, y) => y[1] - x[1] || Number(x[0]) - Number(y[0]))[0][0]) : -1;
            return { a, f, fila: [...v, Number.isFinite(cola) ? cola : -1] };
        });
        out.tipa = [...porM].map(([k, v]) => { const [f, area, mot] = k.split('|'); return { f, area, fila: [Number(mot), ...v] }; });
    }
    const lg = lect.logs;
    if (lg) corregirSesionesAbiertas(lg, lect.llamadas?.L, snaps);
    if (lg && snaps.length) {
        const desde = snaps[0].desde;
        let hasta = desde; for (const k of lg.datos.keys()) { const f = k.slice(k.indexOf('|') + 1); if (f > hasta) hasta = f; }
        const snapDe = (f) => { let s = null; for (const x of snaps) if (x.desde <= f) s = x; return s; };
        const ids = new Set(); snaps.forEach(s => Object.keys(s.asesores).forEach(i => ids.add(i)));
        for (const k of lg.datos.keys()) { const [a, f] = k.split('|'); if (f >= desde) ids.add(a); }
        for (let d = new Date(desde + 'T12:00:00Z'); d.toISOString().slice(0, 10) <= hasta; d.setUTCDate(d.getUTCDate() + 1)) {
            const f = d.toISOString().slice(0, 10), dow = (d.getUTCDay() + 6) % 7, sn = snapDe(f);
            for (const a of ids) {
                const p = sn?.asesores[a]?.[dow] || null, v = lg.datos.get(`${a}|${f}`);
                if (!p && !v) continue;
                const ent = v?.ent ?? -1, sal = v?.sal ?? -1;
                const progS = p ? ((p[1] - p[0]) - (p[2] >= 0 ? p[3] - p[2] : 0)) * 60 : 0;
                out.adh.push({ a, f, fila: [p ? 1 : 0, p ? p[0] : -1, p ? p[1] : -1, ent, sal,
                    p && v && ent >= 0 ? Math.max(0, ent - p[0]) : -1, p && v && sal >= 0 ? Math.max(0, p[1] - sal) : -1,
                    v?.login || 0, progS, v?.admin || 0, v?.bano || 0, v?.alm || 0, v?.desc || 0, v?.coach || 0, p && !v ? 1 : 0] });
            }
        }
    }
    return out;
}

export const LECTORES = { colas: leerColas, c20: leer20s, h20: leerColas20, prod: leerProd, notas: leerNotas, nps: leerNps, horario: leerHorario, logs: leerLogs, tipif: leerTipif, llamadas: leerLlamadas };

/**
 * Qué tan confiable es el área que trae cada fuente para un asesor:
 * 3 = hoja «Datos» de Productividad (el maestro del reporte); 2 = cola con más encuestas NPS;
 * 1 = cola de las filas de Productividad o equipo de Sento; 0 = sin dato o «pendiente».
 */
export const prioridadOrigen = (fuente, a) => {
    const t = norm(a?.origen);
    if (!t || t === 'pendiente') return 0;
    if (fuente === 'horario') return 4;
    if (fuente === 'prod') return a.datos ? 3 : 1;
    if (fuente === 'llamadas') return a.porGrupo ? 2 : 3;   // por grupos de Neotel (sin entrantes atendidas) vale menos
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
    h20: ['dia', 'hora', 'tot', 'at', 'ns'],
    prod: ['a', 'dia', ...PROD_CAMPOS.map(c => c[0])],
    notas: ['a', 'dia', 'suma', 'n'],
    nps: ['a', 'dia', 'p', 'ne', 'de', 'nr', 'si', 'no'],
    npsa: ['dia', 'p', 'ne', 'de', 'nr', 'si', 'no'],
    det: ['dia', 't', 'a', 'ani', 'cola', 'sub', 'dur', 'mot', 'recl', 'nps', 'nota', 'rec', 'id', 'dir', 'camp', 'grp'],
    llam: ['a', 'dia', 'at', 'ev', 'rec', 'tip', 'recl', 'perd', 'dur', 'salC', 'salNC', 'salInt', 'dial', 'durS', 'salRC', 'salRNC', 'colaP'],
    tipa: ['dia', 'mot', 'n', 'ev', 'rec', 'p', 'ne', 'de', 'si', 'no', 'notaS', 'notaN', 'recl'],
    adh: ['a', 'dia', 'prog', 'entP', 'salP', 'ent', 'sal', 'tarde', 'antes', 'login', 'progS', 'admin', 'bano', 'alm', 'desc', 'coach', 'aus'],
    cal: ['dia', 'a', 'cola', ...CAL_CAMPOS]
};
/** Conjuntos con datos de personas (se separan por empresa) y de área (solo por área). */
export const POR_ASESOR = new Set(['prod', 'notas', 'nps', 'llam', 'adh']);
/** Conjuntos por área que también guardan nombres de asesores. */
const CON_NOMBRES = new Set([...POR_ASESOR, 'det', 'cal']);
/** Límite por documento de Firestore (1 MB): las partes más grandes se dividen. */
const MAX_JSON = 850000;

const redondear = (x) => typeof x === 'number' ? Math.round(x * 100) / 100 : x;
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
            // Los ocultos no se pierden: van en partes aparte («oculto») que los reportes no leen
            emp = c?.activo === false ? 'oculto' : c?.empresa || 'na';
        } else area = r.area;
        const id = idParticion(ds, mes, area, emp);
        const g = grupos.get(id) || { id, ds, mes, area, emp, filas: [], nombres: {} };
        g.filas.push(POR_ASESOR.has(ds) ? [r.a, dia, ...r.fila.map(redondear)] : [dia, ...r.fila.map(redondear)]);
        if (CON_NOMBRES.has(ds) && r.a && !g.nombres[r.a]) g.nombres[r.a] = catalogo.get(r.a)?.nombre || r.nombre || r.a;
        grupos.set(id, g);
    }
    const partes = [];
    for (const g of grupos.values()) {
        g.filas.sort((x, y) => POR_ASESOR.has(ds) ? (String(x[0]).localeCompare(String(y[0])) || x[1] - y[1]) : (x[0] - y[0] || (x[1] || 0) - (y[1] || 0)));
        const armar = (filas) => JSON.stringify({ cols: COLUMNAS[ds], filas, ...(CON_NOMBRES.has(ds) ? { nombres: g.nombres } : {}) });
        let json = armar(g.filas);
        if (json.length <= MAX_JSON) { partes.push({ id: g.id, ds: g.ds, mes: g.mes, area: g.area, emp: g.emp, n: g.filas.length, json }); continue; }
        // Parte demasiado grande: se divide en trozos (id~0, id~1, …) que se leen juntos
        const k = Math.ceil(json.length / MAX_JSON) + 1, tam = Math.ceil(g.filas.length / k);
        for (let i = 0; i * tam < g.filas.length; i++) {
            const filas = g.filas.slice(i * tam, (i + 1) * tam);
            partes.push({ id: `${g.id}~${i}`, ds: g.ds, mes: g.mes, area: g.area, emp: g.emp, n: filas.length, json: armar(filas) });
        }
    }
    return partes;
}

/**
 * Conjunto «cal» para la app de control de calidad: un registro por asesor y día con la fila Total de productividad,
 * la hora estimada (filas por hora), los logs (ingreso, salida, almuerzo, break) y las llamadas atendidas en la cola de ST.
 * Solo se arma con las tres bases a la vista (productividad, logs y llamadas), para no guardar días incompletos.
 */
export function datosCalidad(lect, catalogo = new Map()) {
    const P = lect.prod?.cal, X = lect.logs?.cx, L = lect.llamadas?.L;
    if (!P || !X || !L) return null;
    const gu = new Map();
    for (let i = 0; i < L.id.length; i++) {
        if (L.sub[i] !== 0 || L.cola[i] !== COLA_CALIDAD || !L.a[i]) continue;
        const k = `${L.a[i]}|${L.f[i]}`, e = gu.get(k) || [0, 0];
        const finS = L.fin[i] - (L.ini[i] - L.t[i]);   // hora de fin en segundos del mismo día
        e[0]++; e[1] = Math.max(e[1], finS >= 0 && finS < 86400 ? finS : L.t[i]);
        gu.set(k, e);
    }
    const out = [];
    for (const [k, v] of P.totales) {
        const [a, f] = k.split('|'), h = P.horas.get(k), x = X.get(k), g = gu.get(k), c = catalogo.get(a);
        out.push({ f, area: 'todas', a, nombre: c?.nombre || lect.prod.asesores?.get(a)?.nombre || a,
            fila: [a, c?.origen || lect.prod.asesores?.get(a)?.origen || '', ...v, h && isFinite(h[0]) ? h[0] : null, h && isFinite(h[1]) ? h[1] : null,
                x ? x[0] : null, x ? x[1] : null, x ? x[2] : null, x ? x[3] : null, g ? g[0] : 0, g ? g[1] : null] });
    }
    return out;
}

/** Convierte lo leído de una fuente en registros por conjunto. */
export function registrosDe(lectura, catalogo, alias = {}) {
    const out = {};
    if (lectura.fuente === 'colas') {
        out.colas = [...lectura.datos].map(([k, v]) => { const [f, h, area] = k.split('|'); return { f, area, fila: [Number(h), ...v] }; });
    } else if (lectura.fuente === 'h20') {
        out.h20 = [...lectura.datos].map(([k, v]) => { const [f, h, area] = k.split('|'); return { f, area, fila: [Number(h), v[0], v[1], v[2]] }; });
    } else if (lectura.fuente === 'c20') {
        out.c20 = [...lectura.datos].map(([k, v]) => { const [f, area] = k.split('|'); return { f, area, fila: v }; });
    } else if (lectura.fuente === 'prod') {
        out.prod = [...lectura.datos].map(([k, v]) => { const [a, f] = k.split('|'); return { a, f, fila: v }; });
    } else if (lectura.fuente === 'nps') {
        out.nps = [...lectura.datos].map(([k, v]) => { const [a, f] = k.split('|'); return { a, f, fila: v }; });
        out.npsa = [...lectura.porArea].map(([k, v]) => { const [area, f] = k.split('|'); return { f, area, fila: v }; });
    } else if (lectura.fuente === 'cruces') {
        Object.assign(out, lectura.registros);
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
