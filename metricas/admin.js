// =====================================================================
// Métricas Call Center · administración
// Fuentes de datos (sincronización de los Excel), Asesores, Usuarios y roles, Metas.
// =====================================================================
import { createUserWithEmailAndPassword, signOut, sendPasswordResetEmail } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, writeBatch, deleteField, FieldPath } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import * as F from './fuentes.js';
import {
    S, db, auth, authSec, $, esc, ok, fInt, fMS, fFecha, toast, modal, confirmar, vacio, Datos,
    esAdmin, puedeSincronizar, areasConfig, nombreArea, nombreEmpresa, PERMISOS, ROLES_BASE, METAS, meta, limpiarCache, cargarXlsx, mensajeAuth
} from './core.js';

const pausa = () => new Promise(r => setTimeout(r, 0));
const ahoraIso = () => new Date().toISOString();
const fHora = (iso) => iso ? new Date(iso).toLocaleString('es-GT', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const limpiarObj = (o) => JSON.parse(JSON.stringify(o));   // Firestore no acepta undefined

// =====================================================================
// SINCRONIZACIÓN
// =====================================================================
const Vinc = {
    db: null,
    abrir() {
        this.db = this.db || new Promise((res) => {
            try { const r = indexedDB.open('metricas-fuentes', 1); r.onupgradeneeded = () => r.result.createObjectStore('h'); r.onsuccess = () => res(r.result); r.onerror = () => res(null); } catch { res(null); }
        });
        return this.db;
    },
    async get(id) { const d = await this.abrir(); if (!d) return null; return new Promise(res => { try { const q = d.transaction('h').objectStore('h').get(id); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); } catch { res(null); } }); },
    async set(id, v) { const d = await this.abrir(); if (!d) return; await new Promise(res => { try { const t = d.transaction('h', 'readwrite'); t.objectStore('h').put(v, id); t.oncomplete = res; t.onerror = res; } catch { res(); } }); },
    async del(id) { const d = await this.abrir(); if (!d) return; await new Promise(res => { try { const t = d.transaction('h', 'readwrite'); t.objectStore('h').delete(id); t.oncomplete = res; t.onerror = res; } catch { res(); } }); }
};
/** Conjuntos que produce cada fuente. */

async function cargarCatalogo() {
    const snap = await getDocs(collection(db, 'asesores'));
    return new Map(snap.docs.map(d => [d.id, d.data()]));
}
async function guardarCatalogo(cambios) {
    const lista = [...cambios.values()];
    for (let i = 0; i < lista.length; i += 400) {
        const b = writeBatch(db);
        lista.slice(i, i + 400).forEach(c => b.set(doc(db, 'asesores', c.id), limpiarObj(c), { merge: true }));
        await b.commit();
    }
}
async function refrescarManifest() {
    const snap = await getDoc(doc(db, 'config', 'manifest'));
    S.manifest = snap.exists() ? snap.data() : { parts: {}, fuentes: {} };
}
/**
 * Agrega asesores nuevos y actualiza nombre y área de origen, sin tocar lo que el administrador ajustó a mano.
 * El área solo la cambia una fuente igual o más confiable que la que la definió (ver prioridadOrigen).
 * Devuelve { cambios: documentos a guardar, movidos: asesores existentes que cambiaron de área }.
 */
/** «1 - DISTELSA, 5 - COLA SERVICIO TECNICO» → «Distelsa, Cola Servicio Tecnico» */
const gruposCortos = (g) => g ? String(g).split(/,\s*/).map(x => x.replace(/^\d+\s*-\s*/, '').toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase())).join(', ') : '—';
function actualizarCatalogo(cat, lectura, alias) {
    const cambios = new Map(), movidos = new Set();
    const tocar = (id, datos) => { const nuevo = { ...(cat.get(id) || {}), ...datos }; cat.set(id, nuevo); cambios.set(id, nuevo); };
    for (const [id, a] of lectura.asesores || []) {
        const prev = cat.get(id), p = F.prioridadOrigen(lectura.fuente, a);
        if (!prev) { tocar(id, { id, nombre: a.nombre || id, origen: a.origen || '', origenP: p, area: F.areaDe(a.origen), empresa: a.empresa || 'na', activo: true, manual: {}, ...(a.grupos ? { grupos: a.grupos } : {}) }); continue; }
        const upd = {};
        if (!prev.manual?.nombre && a.nombre && a.nombre.length > (prev.nombre || '').length) upd.nombre = a.nombre;
        if (a.origen && p >= (prev.origenP ?? 0) && (a.origen !== prev.origen || p !== prev.origenP)) {
            upd.origen = a.origen; upd.origenP = p;
            const area = F.areaDe(a.origen);
            if (!prev.manual?.area && area !== prev.area) { upd.area = area; movidos.add(id); }
        }
        if (a.empresa && a.empresa !== 'na' && !prev.manual?.empresa && a.empresa !== (prev.empresa || 'na')) { upd.empresa = a.empresa; movidos.add(id); }
        if (a.grupos && a.grupos !== prev.grupos) upd.grupos = a.grupos;
        if (Object.keys(upd).length) tocar(id, upd);
    }
    if (lectura.fuente === 'notas') {
        const lista = [...cat].filter(([id]) => !id.startsWith('n_')).map(([id, c]) => ({ id, nombre: c.nombre, area: c.area }));
        const nombres = new Set([...lectura.datos.keys()].map(k => k.slice(0, k.lastIndexOf('|'))));
        for (const nombre of nombres) {
            const eq = lectura.equipo.get(nombre) || '';
            if (F.emparejarNombre(nombre, lista, alias, F.areaDe(eq))) continue;
            const id = 'n_' + F.slug(nombre);
            if (!cat.has(id)) tocar(id, { id, nombre, origen: eq, origenP: 1, area: F.areaDe(eq), empresa: 'na', activo: true, manual: {}, sinCodigo: true });
        }
    }
    return { cambios, movidos };
}
async function hash(txt) {
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt));
    return [...new Uint8Array(b)].slice(0, 12).map(x => x.toString(16).padStart(2, '0')).join('');
}
/**
 * Sube las particiones nuevas o que cambiaron y borra las que ya no existen
 * (solo de esos conjuntos y esos meses). Actualiza el manifiesto.
 */
async function guardarPartes(dsLista, partes, meses, ui = () => {}, [p0, p1] = [70, 96]) {
    for (const p of partes) p.h = await hash(p.json);
    const actuales = S.manifest?.parts || {};
    const nuevos = new Set(partes.map(p => p.id));
    const escribir = partes.filter(p => actuales[p.id]?.h !== p.h);
    const borrar = Object.entries(actuales).filter(([id, p]) => dsLista.includes(p.ds) && meses.has(p.mes) && !nuevos.has(id)).map(([id, p]) => ({ id, ds: p.ds }));
    // Lotes de hasta 150 partes o 4 MB, uno tras otro (subirlos en paralelo agota la memoria del navegador con lotes grandes)
    let i = 0, hechos = 0;
    while (i < escribir.length) {
        const b = writeBatch(db); let peso = 0, n = 0;
        while (i < escribir.length && n < 150 && peso < 4e6) {
            const p = escribir[i++];
            b.set(doc(db, p.ds, p.id), { ds: p.ds, mes: p.mes, area: p.area, emp: p.emp || null, json: p.json, h: p.h, n: p.n, t: ahoraIso() });
            peso += p.json.length; n++;
        }
        await b.commit(); hechos += n;
        ui(`Subiendo a Firebase… ${hechos} de ${escribir.length}`, p0 + Math.round(hechos / Math.max(1, escribir.length) * (p1 - p0)));
    }
    for (let j = 0; j < borrar.length; j += 400) {
        const b = writeBatch(db);
        borrar.slice(j, j + 400).forEach(x => b.delete(doc(db, x.ds, x.id)));
        await b.commit();
    }
    const parts = {};
    for (const p of escribir) parts[p.id] = { ds: p.ds, mes: p.mes, area: p.area, emp: p.emp || null, h: p.h, n: p.n, t: ahoraIso() };
    if (Object.keys(parts).length) await setDoc(doc(db, 'config', 'manifest'), { parts }, { merge: true });
    if (borrar.length) {
        const args = []; borrar.forEach(x => args.push(new FieldPath('parts', x.id), deleteField()));
        for (let j = 0; j < args.length; j += 800) await updateDoc(doc(db, 'config', 'manifest'), ...args.slice(j, j + 800));
    }
    await refrescarManifest();
    return { escritas: escribir.length, borradas: borrar.length };
}
const NOMBRE_DS = { h20: 'Servicio 20 s por hora', cal: 'Datos para la app de calidad', prod: 'Productividad', notas: 'Notas de calidad', nps: 'NPS y FRC', npsa: 'NPS por cola', colas: 'Llamadas por hora', c20: 'Servicio 20 s', det: 'Detalle por llamada', llam: 'Llamadas por asesor', tipa: 'Tipificaciones', adh: 'Adherencia' };
/**
 * Vuelve a repartir los datos ya guardados de un conjunto por asesor (prod, notas, nps)
 * según el área, la empresa, la visibilidad y los vínculos actuales del catálogo. No necesita los Excel.
 */
export async function reorganizar(dsLista, ui = () => {}, cat = null) {
    cat = cat || await cargarCatalogo();
    let escritas = 0, borradas = 0;
    for (const ds of dsLista) {
        const viejas = Object.entries(S.manifest?.parts || {}).filter(([, p]) => p.ds === ds).map(([id, p]) => ({ id, ...p }));
        if (!viejas.length) continue;
        const regs = [];
        for (let i = 0; i < viejas.length; i++) {
            const p = viejas[i], o = await Datos.parte(p);
            ui(`Reorganizando ${NOMBRE_DS[ds] || ds}… ${i + 1} de ${viejas.length}`, Math.round((i + 1) / viejas.length * 60));
            if (!o) continue;
            for (const [a0, dia, ...fila] of o.filas) {
                const a = cat.get(a0)?.vinculadoA || a0;
                regs.push({ a, f: `${p.mes}-${String(dia).padStart(2, '0')}`, fila, nombre: o.nombres?.[a0], _area: p.area });
            }
        }
        // Si un asesor quedó dos veces el mismo día (por un vínculo), se suman sus valores. Los ocultos se guardan aparte (particionar)
        const unidos = new Map();
        for (const r of regs) {
            const k = `${r.a}|${r.f}`, u = unidos.get(k);
            if (!u) { unidos.set(k, { ...r, fila: [...r.fila] }); continue; }
            r.fila.forEach((x, j) => { u.fila[j] = (ds === 'prod' && F.PROD_CAMPOS[j]?.[0] === 'tmo') ? Math.max(u.fila[j], x) : u.fila[j] + x; });
        }
        const partes = F.particionar(ds, [...unidos.values()], cat, r => r._area);
        const r = await guardarPartes([ds], partes, new Set(viejas.map(p => p.mes)), ui, [60, 98]);
        escritas += r.escritas; borradas += r.borradas;
    }
    return { escritas, borradas };
}
/** Junta los datos de un lote de bases y las sube a Firebase. archivos: { idFuente: File }. ui(texto, porcentaje) */
/**
 * Copia el archivo a memoria justo antes de leerlo. Si cambió después de elegir la carpeta (OneDrive lo estaba actualizando
 * o está abierto en Excel), el navegador lo rechaza («NotReadableError»): se vuelve a pedir a la carpeta y se reintenta.
 */
async function copiaFresca(f, handle, nombre, ui, pct) {
    const esperas = handle ? [0, 3000, 8000, 15000] : [0, 3000];
    let ultimo = null;
    for (const ms of esperas) {
        if (ms) { ui(`«${f.name}» está ocupado; se vuelve a intentar en ${ms / 1000} s…`, pct); await new Promise(r => setTimeout(r, ms)); }
        try {
            const actual = handle ? await handle.getFile() : f;
            const buf = await actual.arrayBuffer();
            return new File([buf], actual.name, { lastModified: actual.lastModified });
        } catch (e) { ultimo = e; if (e?.name === 'NotFoundError' || e?.name === 'NotAllowedError') break; }
    }
    const n = ultimo?.name, motivo = n === 'NotFoundError' ? 'ya no está en la carpeta (¿se movió o cambió de nombre?)'
        : n === 'NotAllowedError' ? 'el navegador quitó el permiso de leer la carpeta; pulsa «Dar permiso» y vuelve a intentar'
        : 'OneDrive lo estaba actualizando o está abierto en Excel. Espera a que OneDrive termine (o cierra el archivo) y vuelve a sincronizar';
    const err = new Error(`No se pudo leer «${f.name}» (${nombre}): ${motivo}. No se guardó ningún cambio.`);
    err.name = 'LecturaArchivo'; throw err;
}

/**
 * ¿Se puede sincronizar solo lo nuevo? Hace falta una sincronización completa anterior con la versión actual de los cálculos.
 * Se vuelve a procesar desde el inicio del mes de hace 10 días (para cerrar recontactos y correcciones de los últimos días);
 * las filas de los 8 días anteriores se leen solo como contexto. Devuelve { corte, lectura } o null.
 */
export function corteRapido() {
    const m = S.manifest, ult = Datos.ultimaFecha();
    if (!m?.ultimo || (m.ultimo.version || 0) < F.VERSION_DATOS || !Object.keys(m.parts || {}).length || !ult || !m.ultimo.completa) return null;
    const d = new Date(ult + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - 10);
    const corte = d.toISOString().slice(0, 8) + '01', l = new Date(corte + 'T12:00:00Z'); l.setUTCDate(l.getUTCDate() - 8);
    return { corte, lectura: l.toISOString().slice(0, 10) };
}

export async function sincronizarTodo(archivos, ui = () => {}, handles = {}, { completa = false } = {}) {
    const t0 = Date.now();
    const alias = S.config?.alias || {};
    const ids = F.ORDEN.filter(id => archivos[id]);
    if (!ids.length) throw new Error('No se reconoció ninguna base. Revisa los nombres de los archivos.');
    // Solo lo nuevo: se leen las filas desde «lectura» y se guarda desde «corte»; los meses anteriores quedan como estaban
    const rap = completa ? null : corteRapido();
    let previo = { motivos: [], frecuentes: [], campanas: [], grupos: [] };
    if (rap) {
        const [dic, cr] = await Promise.all([getDoc(doc(db, 'config', 'dic')), getDoc(doc(db, 'config', 'cruce'))]);
        const dd = dic.exists() ? dic.data() : {};
        previo = { motivos: dd.motivos || [], campanas: dd.campanas || [], grupos: dd.grupos || [], frecuentes: cr.exists() ? cr.data().frecuentes || [] : [] };
    }
    // 1) Lectura (0-60 %), repartida según el tamaño de cada archivo
    const total = ids.reduce((s, id) => s + (archivos[id].size || 1), 0);
    let hecho = 0;
    const lect = {}, meta = {};
    for (const id of ids) {
        const nombre = F.FUENTES.find(x => x.id === id).nombre;
        const base = hecho / total * 60, peso = (archivos[id].size || 1) / total * 60;
        ui(`Leyendo ${nombre}…`, Math.round(base));
        // La copia en memoria solo vive mientras se lee esta base
        const f = await copiaFresca(archivos[id], handles[id], nombre, ui, Math.round(base));
        meta[id] = { name: f.name, lastModified: f.lastModified, size: f.size };
        const op = { onProgress: async (pct) => { ui(`Leyendo ${nombre}${rap ? ' (desde el ' + rap.corte.slice(8) + '/' + rap.corte.slice(5, 7) + ')' : ''}… ${pct}%`, Math.round(base + pct / 100 * peso)); await pausa(); } };
        if (rap && id !== 'horario') Object.assign(op, { desde: rap.lectura, motivos: previo.motivos, frecuentes: previo.frecuentes, campanas: previo.campanas, grupos: previo.grupos });
        lect[id] = await F.LECTORES[id](f, op, { tipif: lect.tipif, nps: lect.nps, notas: lect.notas });
        hecho += f.size || 1;
        await pausa();
    }
    const tLect = Date.now();
    // 2) Catálogo de asesores: primero lo que traen las bases, al final el horario (maestro)
    ui('Actualizando el catálogo de asesores…', 61);
    const cat = await cargarCatalogo();
    const cambios = new Map(), movidos = new Set();
    const juntar = (r) => { r.cambios.forEach((v, k) => cambios.set(k, v)); r.movidos.forEach(k => movidos.add(k)); };
    for (const id of ['prod', 'logs', 'nps', 'llamadas', 'notas']) if (lect[id]) juntar(actualizarCatalogo(cat, lect[id], alias));
    let horario = null;
    if (lect.horario) {
        const lista = [...cat].filter(([id]) => !id.startsWith('n_')).map(([id, c]) => ({ id, nombre: c.nombre, area: c.area }));
        const asesores = new Map(), dias = {}, sinVincular = [];
        for (const h of lect.horario.lista) {
            const id = F.emparejarNombre(h.nombre, lista, alias, F.areaDe(h.cola));
            if (!id) { sinVincular.push(h.nombre); continue; }
            asesores.set(id, { nombre: '', origen: h.cola, empresa: h.empresa }); dias[id] = h.dias;
        }
        juntar(actualizarCatalogo(cat, { fuente: 'horario', asesores }, alias));
        horario = { dias, sinVincular, emparejados: asesores.size, total: lect.horario.lista.length };
    }
    if (cambios.size) await guardarCatalogo(cambios);
    // 3) Horarios vigentes: se guarda una versión cada vez que cambia (la adherencia usa la versión de cada fecha)
    const hs = await getDoc(doc(db, 'config', 'horarios'));
    // (Firestore no acepta listas dentro de listas: cada versión guarda sus horarios como texto JSON)
    let snaps = (hs.exists() ? (hs.data().snaps || []) : []).map(x => ({ desde: x.desde, firma: x.firma, asesores: JSON.parse(x.json || '{}') }));
    if (horario) {
        const firma = await hash(JSON.stringify(Object.keys(horario.dias).sort().map(k => [k, horario.dias[k]])));
        const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Guatemala' });
        if (!snaps.length) snaps = [{ desde: hoy.slice(0, 8) + '01', firma, asesores: horario.dias }];
        else if (snaps[snaps.length - 1].firma !== firma) {
            if (snaps[snaps.length - 1].desde === hoy) snaps[snaps.length - 1] = { desde: hoy, firma, asesores: horario.dias };
            else snaps.push({ desde: hoy, firma, asesores: horario.dias });
        }
        await setDoc(doc(db, 'config', 'horarios'), { snaps: snaps.map(x => ({ desde: x.desde, firma: x.firma, json: JSON.stringify(x.asesores) })), sinVincular: horario.sinVincular, actualizado: ahoraIso() });
    }
    // 4) Registros de cada conjunto
    ui('Cruzando las bases…', 64); await pausa();
    const regs = {};
    for (const id of ['colas', 'c20', 'h20', 'prod', 'nps', 'notas']) if (lect[id]) Object.assign(regs, F.registrosDe(lect[id], cat, alias));
    const cruces = F.cruzar({ llamadas: lect.llamadas, logs: lect.logs, tipif: lect.tipif }, snaps, (a) => cat.get(a)?.area || 'otras');
    if (lect.llamadas) { regs.det = cruces.det; regs.llam = cruces.llam; regs.tipa = cruces.tipa; }
    if (lect.logs && snaps.length) regs.adh = cruces.adh;
    // Para la app de control de calidad (productividad, conexiones y llamadas gestionadas)
    const cal = F.datosCalidad(lect, cat);
    if (cal) regs.cal = cal;
    if (lect.notas?.hojas?.length) {
        let hojas = lect.notas.hojas, json = JSON.stringify(hojas);
        // Un documento admite 1 MB: si no cabe, se quedan las hojas más pequeñas (la de «Resultados» siempre)
        while (json.length > 900000 && hojas.length > 1) { const i = hojas.reduce((m, h, k) => h.n !== 'Resultados' && (m < 0 || h.filas.length > hojas[m].filas.length) ? k : m, -1); if (i < 0) break; hojas = hojas.filter((_, k) => k !== i); json = JSON.stringify(hojas); }
        const fn = meta.notas;
        await setDoc(doc(db, 'config', 'resultados'), { json, archivo: fn.name, modificado: new Date(fn.lastModified).toISOString(), actualizado: ahoraIso() });
    }
    if (lect.tipif || lect.llamadas) await setDoc(doc(db, 'config', 'dic'), { ...(lect.tipif ? { motivos: lect.tipif.motivos } : {}),
        ...(lect.llamadas ? { campanas: lect.llamadas.campanas || [], grupos: lect.llamadas.grupos || [] } : {}), actualizado: ahoraIso() }, { merge: true });
    // Solo lo nuevo: se guardan los días desde el corte (los 8 días de contexto ya están guardados)
    if (rap) for (const ds of Object.keys(regs)) regs[ds] = regs[ds].filter(r => r.f >= rap.corte);
    // Números frecuentes (más de 50 entrantes): se recuerdan de la sincronización completa
    if (!rap && lect.llamadas?.frecuentes) await setDoc(doc(db, 'config', 'cruce'), { frecuentes: lect.llamadas.frecuentes, actualizado: ahoraIso() });
    // 5) Particiones y subida (66-97 %)
    const lista = Object.keys(regs);
    let escritas = 0, borradas = 0;
    const rango = {};
    for (let i = 0; i < lista.length; i++) {
        const ds = lista[i];
        const todos = regs[ds];
        let desde = null, hasta = null;
        for (const r of todos) { if (!desde || r.f < desde) desde = r.f; if (!hasta || r.f > hasta) hasta = r.f; }
        rango[ds] = [desde, hasta];
        // Se guarda todo: los asesores sin área van a «Otras áreas», sin empresa a «Sin asignar» y los ocultos en partes aparte
        const partes = F.particionar(ds, todos, cat, r => F.areaDe(r.equipo || cat.get(r.a)?.origen || ''));
        const p0 = 66 + Math.round(i / lista.length * 31), p1 = 66 + Math.round((i + 1) / lista.length * 31);
        const r = await guardarPartes([ds], partes, new Set(partes.map(p => p.mes)), (t, pct) => ui(`${NOMBRE_DS[ds] || ds}: ${t}`, pct), [p0, p1]);
        escritas += r.escritas; borradas += r.borradas;
    }
    // Solo lo nuevo: si un asesor cambió de área o empresa, sus meses anteriores se reparten de nuevo
    if (rap && movidos.size) {
        const r = await reorganizar(['prod', 'notas', 'nps', 'llam', 'adh'], (t, pct) => ui(t, 97), cat);
        escritas += r.escritas; borradas += r.borradas;
    }
    const tSub = Date.now();
    // 6) Registro de cada base
    ui('Guardando el registro…', 98);
    const DS_DE = { colas: ['colas'], c20: ['c20'], h20: ['h20'], prod: ['prod'], notas: ['notas'], nps: ['nps'], llamadas: ['det'], tipif: ['tipa'], logs: ['adh'], horario: ['adh'] };
    const fuentes = {};
    for (const id of ids) {
        const f = meta[id] || archivos[id], r = (DS_DE[id] || []).map(ds => rango[ds]).find(Boolean) || [null, null];
        const ant = S.manifest?.fuentes?.[id];
        fuentes[id] = { archivo: f.name, modificado: f.lastModified ? new Date(f.lastModified).toISOString() : null, sincronizado: ahoraIso(),
            por: S.perfil?.nombre || S.user?.email || '', filas: rap && ant?.filas ? ant.filas : lect[id].filas,
            desde: rap && ant?.desde && (!r[0] || ant.desde < r[0]) ? ant.desde : r[0], hasta: r[1] || ant?.hasta || null };
    }
    const cruce = lect.llamadas ? { entrantes: lect.llamadas.filas, ...lect.llamadas.cruce } : null;
    await setDoc(doc(db, 'config', 'manifest'), { fuentes, ultimo: { fecha: ahoraIso(), version: F.VERSION_DATOS, completa: rap ? (S.manifest?.ultimo?.completa || null) : ahoraIso(), rapida: rap ? rap.corte : null, cruce, horario: horario ? { emparejados: horario.emparejados, total: horario.total, sinVincular: horario.sinVincular } : null } }, { merge: true });
    await refrescarManifest();
    ui('Listo', 100);
    return { bases: ids.length, escritas, borradas, asesoresNuevos: cambios.size, movidos: movidos.size, cruce, horario, seg: Math.round((Date.now() - t0) / 1000), segLect: Math.round((tLect - t0) / 1000), segSub: Math.round((tSub - tLect) / 1000), desde: rap?.corte || null };
}

// ---------------------------------------------------------------------
// Página «Fuentes de datos»
// ---------------------------------------------------------------------
const fsDir = () => typeof window.showDirectoryPicker === 'function';
/** Archivos de Excel de la carpeta vinculada, reconocidos por nombre. Si hay dos para la misma base, el más reciente. */
async function archivosDeCarpeta(h) {
    const out = {}, handles = {}, otros = [];
    for await (const [nombre, e] of h.entries()) {
        if (e.kind !== 'file' || !/\.xlsx$/i.test(nombre) || nombre.startsWith('~$')) continue;
        const id = F.identificar(nombre);
        if (!id) { otros.push(nombre); continue; }
        const file = await e.getFile();
        if (!out[id] || file.lastModified > out[id].lastModified) { out[id] = file; handles[id] = e; }
    }
    return { archivos: out, handles, otros };
}
const deLista = (files) => {
    const out = {}, otros = [];
    for (const file of files) { const id = F.identificar(file.name); if (!id) { otros.push(file.name); continue; } if (!out[id] || file.lastModified > out[id].lastModified) out[id] = file; }
    return { archivos: out, otros };
};

export async function fuentes(el) {
    if (!puedeSincronizar()) { el.innerHTML = vacio('Sin permiso', 'Tu rol no puede sincronizar fuentes.'); return; }
    const carpeta = await Vinc.get('carpeta');
    let permiso = null;
    if (carpeta?.handle) { try { permiso = await carpeta.handle.queryPermission({ mode: 'read' }); } catch { permiso = 'denied'; } }
    let encontrados = null;
    if (carpeta?.handle && permiso === 'granted') { try { encontrados = await archivosDeCarpeta(carpeta.handle); } catch (e) { console.warn(e); } }
    const info = S.manifest?.fuentes || {}, ult = S.manifest?.ultimo, rap = corteRapido();
    const fFile = (f) => f ? `<b>${esc(f.name)}</b> · ${esc(fHora(new Date(f.lastModified).toISOString()))}` : '';
    el.innerHTML = `
        ${fsDir() ? '' : '<div class="alert warn"><i class="fas fa-triangle-exclamation"></i><div>Este navegador no puede dejar la carpeta vinculada. Usa <b>Google Chrome</b> o <b>Microsoft Edge</b>; aquí tendrás que elegir los archivos cada vez.</div></div>'}
        <div class="card">
            <div class="card-h"><div><h3>Carpeta de bases</h3><div class="sub">${carpeta ? `Vinculada: <b>${esc(carpeta.nombre)}</b>${permiso === 'granted' ? '' : ' · falta dar permiso de lectura'}` : 'Vincula una sola vez la carpeta donde están todas las bases (por ejemplo «Archivos 2026»). El vínculo queda guardado en este navegador: en otra computadora o en el celular no aparece.'}${!carpeta ? `<div class="hint" style="margin-top:6px">Los botones «${rap ? 'Sincronizar lo nuevo' : 'Sincronizar'}» y «Procesar todo el año» aparecen al vincular la carpeta. Con «Elegir archivos» también se sincroniza solo lo nuevo. Desde el celular conviene sincronizar en la computadora: las bases pesan cerca de 500 MB.</div>` : ''}</div></div>
                <div class="tools">
                    ${fsDir() ? `<button class="btn" id="fCarpeta"><i class="fas fa-folder-open"></i> ${carpeta ? 'Cambiar carpeta' : 'Vincular carpeta'}</button>` : ''}
                    ${carpeta && permiso !== 'granted' ? '<button class="btn" id="fPermiso"><i class="fas fa-key"></i> Dar permiso</button>' : ''}
                    ${carpeta && permiso === 'granted' ? `<button class="btn primary" id="fSync" title="${rap ? `Lee y guarda solo desde el ${esc(fFecha(rap.corte))}; lo anterior queda como está` : 'La primera vez (o después de corregir cálculos) se procesa todo el año'}"><i class="fas fa-rotate"></i> ${rap ? 'Sincronizar lo nuevo' : 'Sincronizar todo'}</button>` : ''}
                    ${carpeta && permiso === 'granted' && rap ? '<button class="btn" id="fSyncTodo" title="Vuelve a leer y guardar todo el año (si corregiste datos de meses anteriores)"><i class="fas fa-arrows-rotate"></i> Procesar todo el año</button>' : ''}
                    <label class="btn ${carpeta ? 'ghost' : 'primary'}" title="Elegir todos los archivos solo esta vez"><i class="fas fa-upload"></i> Elegir archivos<input type="file" accept=".xlsx" multiple hidden id="fArchivos"></label>
                </div></div>
            <div class="card-b" id="fProg" style="display:none"><div class="meta st" style="color:#1d4ed8;font-size:calc(13px * var(--tx, 1));margin-bottom:6px"></div><div class="bar"><span></span></div></div>
            <div class="card-b" style="padding:0">${F.FUENTES.map(f => {
                const i = info[f.id], a = encontrados?.archivos[f.id];
                const nuevo = a && (!i?.modificado || a.lastModified > Date.parse(i.modificado) + 1000);
                const chip = encontrados ? (a ? (nuevo ? '<span class="chip warn">Con cambios</span>' : '<span class="chip ok">Al día</span>') : '<span class="chip bad">No está en la carpeta</span>') : (i ? '<span class="chip ok">Sincronizada</span>' : '<span class="chip">Pendiente</span>');
                return `<div class="src"><div class="ico"><i class="fas fa-file-excel"></i></div>
                    <div><h4>${esc(f.nombre)} ${chip}</h4><div class="meta">${esc(f.desc)}</div>
                    <div class="meta">${a ? `Archivo: ${fFile(a)}` : `Archivo esperado: ${esc(f.archivo)}`}</div>
                    <div class="meta">${i ? `Última sincronización: ${esc(fHora(i.sincronizado))} por ${esc(i.por || '—')} · ${fInt(i.filas)} filas${i.desde ? ` · datos del ${esc(fFecha(i.desde))} al ${esc(fFecha(i.hasta))}` : ''}` : 'Todavía no se ha sincronizado.'}</div></div></div>`;
            }).join('')}</div>
        </div>
        ${ult ? `<div class="card"><div class="card-h"><div><h3>Cruce de las bases</h3><div class="sub">Última sincronización: ${esc(fHora(ult.fecha))}</div></div></div><div class="card-b">${resumenCruce(ult)}</div></div>` : ''}
        <div class="card"><div class="card-b" style="font-size:calc(13px * var(--tx, 1));color:var(--text-2)">
            <b>Cómo funciona.</b> La app lee las bases en tu navegador, las cruza (por ID de llamada, código del asesor y teléfono) y sube a Firebase solo lo que cambió. Los demás usuarios no necesitan los archivos.
            La primera vez de cada sesión el navegador pide permiso para leer la carpeta; si eliges «Permitir en cada visita», ya no lo vuelve a pedir.
            «Sincronizar lo nuevo» lee y guarda solo desde el inicio del mes de hace 10 días (así se cierran los recontactos de los últimos días); lo anterior queda como estaba. Si corriges datos de meses anteriores, usa «Procesar todo el año».
            ${encontrados?.otros?.length ? `<div style="margin-top:8px">Archivos de la carpeta que no se usan: ${esc(encontrados.otros.join(', '))}.</div>` : ''}
            <div style="margin-top:8px"><button class="link-btn" id="limpiarCache"><i class="fas fa-broom"></i> Borrar la copia local de los datos en este navegador</button></div>
        </div></div>`;
    const prog = $('#fProg', el), st = prog.querySelector('.st'), bar = prog.querySelector('.bar span');
    const ui = (t, pct) => { prog.style.display = ''; st.textContent = t; bar.style.width = pct + '%'; };
    let ocupado = false;
    const correr = async (lote, completa = false) => {
        if (ocupado) return; ocupado = true; S.sincronizando = true;
        el.querySelectorAll('button, input').forEach(b => b.disabled = true);
        try {
            const faltan = F.FUENTES.filter(f => !lote.archivos[f.id]).map(f => f.nombre);
            const r = await sincronizarTodo(lote.archivos, ui, lote.handles || {}, { completa });
            toast(`Listo${r.desde ? ` (lo nuevo, desde el ${fFecha(r.desde)})` : ' (todo el año)'}: ${r.bases} bases en ${r.seg} s (lectura ${r.segLect} s, cruce y subida ${r.segSub} s) · ${r.escritas} partes actualizadas.${faltan.length ? ` No venían: ${faltan.join(', ')}.` : ''}`, faltan.length ? 'warn' : 'ok', 9000);
        } catch (e) { console.error(e); ui('Error: ' + (e.message || e), 0); toast('No se pudo sincronizar: ' + (e.message || e), 'error', 10000); ocupado = false; S.sincronizando = false; el.querySelectorAll('button, input').forEach(b => b.disabled = false); return; }
        ocupado = false; S.sincronizando = false; fuentes(el);
    };
    const bc = $('#fCarpeta', el);
    if (bc) bc.onclick = async () => {
        try {
            const h = await window.showDirectoryPicker({ id: 'bases-metricas', mode: 'read' });
            await Vinc.set('carpeta', { handle: h, nombre: h.name, vinculado: ahoraIso() });
            toast(`Carpeta vinculada: ${h.name}`); fuentes(el);
        } catch (e) { if (e?.name !== 'AbortError') toast(e.message || String(e), 'error'); }
    };
    const bp = $('#fPermiso', el);
    if (bp) bp.onclick = async () => { try { const r = await carpeta.handle.requestPermission({ mode: 'read' }); if (r !== 'granted') toast('No se dio permiso para leer la carpeta.', 'warn'); } catch (e) { toast(e.message, 'error'); } fuentes(el); };
    const bs = $('#fSync', el);
    if (bs) bs.onclick = async () => { try { correr(await archivosDeCarpeta(carpeta.handle)); } catch (e) { toast('No se pudo leer la carpeta: ' + e.message, 'error'); } };
    const bt = $('#fSyncTodo', el);
    if (bt) bt.onclick = async () => { if (!confirm('Se vuelve a leer y guardar todo el año. Tarda más; úsalo si corregiste datos de meses anteriores. ¿Continuar?')) return; try { correr(await archivosDeCarpeta(carpeta.handle), true); } catch (e) { toast('No se pudo leer la carpeta: ' + e.message, 'error'); } };
    $('#fArchivos', el).onchange = (e) => { const files = [...e.target.files]; e.target.value = ''; if (files.length) correr(deLista(files)); };
    $('#limpiarCache', el).onclick = async () => { await limpiarCache(); toast('Copia local borrada; los datos se volverán a descargar.'); };
}
const pctTxt = (a, b) => b ? `${Math.round(a / b * 1000) / 10}%` : '—';
function resumenCruce(u) {
    const c = u.cruce, h = u.horario;
    return `<div class="kv">
        ${c ? `<div class="it"><span>Llamadas entrantes</span><b>${fInt(c.entrantes)}</b></div>
        <div class="it"><span>Con tipificación</span><b>${fInt(c.tipif)}</b><small>${pctTxt(c.tipif, c.entrantes)} de las entrantes</small></div>
        <div class="it"><span>Con encuesta NPS</span><b>${fInt(c.nps)}</b></div>
        <div class="it"><span>Notas de Sento ubicadas</span><b>${fInt(c.notas)}</b><small>${pctTxt(c.notas, c.sentoTotal)} de las evaluaciones</small></div>` : ''}
        ${h ? `<div class="it"><span>Horario: asesores vinculados</span><b>${h.emparejados} de ${h.total}</b>${h.sinVincular?.length ? `<small>Sin vincular: ${esc(h.sinVincular.join(', '))}. Vincúlalos en «Asesores».</small>` : ''}</div>` : ''}
    </div>`;
}

// =====================================================================
// ASESORES
// =====================================================================
/** Busca en un Excel una hoja con columnas «Empresa» y código (Neotel / Código / Usuario) → Map código → { empresa } */
async function leerEmpresas(file, codigos) {
    const XLSX = await cargarXlsx();
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const empresaDe = (v) => { const t = F.norm(v); return t.includes('pronto') ? 'pronto' : t.includes('distelsa') ? 'distelsa' : null; };
    const codigoDe = (v) => { const m = String(v ?? '').match(/^\s*(\d{3,6})(?!\d)/); return m ? m[1] : null; };
    let mejor = { filas: 0, mapa: new Map(), hoja: '', fuera: 0 };
    for (const nombre of wb.SheetNames) {
        const filas = XLSX.utils.sheet_to_json(wb.Sheets[nombre], { header: 1, raw: false, defval: '' });
        for (let i = 0; i < Math.min(15, filas.length); i++) {
            const H = filas[i].map(F.norm);
            const ce = H.indexOf('empresa');
            const cc = ['neotel', 'codigo', 'id', 'usuario', 'agente', 'asesor'].map(k => H.indexOf(k)).find(x => x !== -1);
            if (ce === -1 || cc === undefined) continue;
            const mapa = new Map(); let fuera = 0;
            for (const r of filas.slice(i + 1)) {
                const emp = empresaDe(r[ce]);
                const cod = codigoDe(r[cc]) || H.map((h, j) => ['usuario', 'agente'].includes(h) ? codigoDe(r[j]) : null).find(Boolean);
                if (!emp || !cod) continue;
                if (!codigos.has(cod)) { fuera++; continue; }
                mapa.set(cod, { empresa: emp });
            }
            if (mapa.size > mejor.filas) mejor = { filas: mapa.size, mapa, hoja: nombre, fuera };
            break;
        }
    }
    return mejor;
}

export async function asesores(el) {
    const cat = [...(await cargarCatalogo()).values()].sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'));
    const cambios = new Map();
    const AREAS = areasConfig(), EMPS = F.EMPRESAS;
    let q = '', fArea = '', fEmp = '', soloSinEmp = false;
    el.innerHTML = `
        <div class="alert info"><i class="fas fa-circle-info"></i><div>El área y la empresa de cada asesor definen dónde aparecen sus datos y quién puede verlos (por ejemplo, el rol de Pronto solo ve a los asesores de Pronto BPO).
            Al guardar, los cambios se aplican de inmediato a Productividad, Notas y NPS.</div></div>
        <div class="card"><div class="card-b">
            <div class="toolbar">
                <div class="search"><i class="fas fa-magnifying-glass"></i><input class="input sm" id="aq" placeholder="Buscar por nombre o código"></div>
                <select class="select sm" id="aa"><option value="">Todas las áreas</option>${AREAS.map(a => `<option value="${a.id}">${esc(a.nombre)}</option>`).join('')}</select>
                <select class="select sm" id="ae"><option value="">Todas las empresas</option>${EMPS.map(e => `<option value="${e.id}">${esc(e.nombre)}</option>`).join('')}</select>
                <label class="check"><input type="checkbox" id="as"> Solo sin empresa</label>
                <div class="grow"></div>
                <span class="muted" id="acount"></span>
                <label class="btn sm" title="Lee un Excel con las columnas Empresa y Neotel (o Código / Usuario), como «Datos del personal» del archivo de horarios"><i class="fas fa-file-import"></i> Importar empresas<input type="file" accept=".xlsx,.xls" hidden id="aimp"></label>
                <button class="btn sm primary" id="aguardar" disabled><i class="fas fa-floppy-disk"></i> Guardar cambios</button>
            </div>
            <div class="toolbar" id="abulk" style="display:none;background:#f3f6fb;padding:8px 10px;border-radius:8px">
                <b id="asel"></b><span class="muted">Asignar a los seleccionados:</span>
                <select class="select sm" id="bArea"><option value="">Área…</option>${AREAS.map(a => `<option value="${a.id}">${esc(a.nombre)}</option>`).join('')}</select>
                <select class="select sm" id="bEmp"><option value="">Empresa…</option>${EMPS.map(e => `<option value="${e.id}">${esc(e.nombre)}</option>`).join('')}</select>
                <button class="btn sm" id="bAct">Activar</button><button class="btn sm" id="bDes">Ocultar</button>
            </div>
            <div class="tbl-wrap" style="max-height:620px"><table class="tbl" id="atbl"></table></div>
            <p class="muted" style="font-size:calc(12px * var(--tx, 1));margin:10px 0 0">«Ocultar» quita de los reportes a quien no atiende llamadas (team leaders, coordinadores, usuarios de prueba). Sus datos no se borran: quedan guardados aparte y quien puede ver todo los consulta en el Análisis personalizado; si lo vuelves a activar, regresan a los reportes al guardar. Los nombres de Sento que no se pudieron unir con un código de Neotel aparecen como «Sin código»: usa «Vincular» para indicar quién es.</p>
        </div></div>`;
    const sel = new Set();
    const val = (a, k) => cambios.get(a.id)?.[k] ?? a[k];
    const pintar = () => {
        let vis = cat.filter(a => !a.vinculadoA);
        if (q) { const t = F.norm(q); vis = vis.filter(a => F.norm(a.nombre).includes(t) || String(a.id).includes(t)); }
        if (fArea) vis = vis.filter(a => val(a, 'area') === fArea);
        if (fEmp) vis = vis.filter(a => val(a, 'empresa') === fEmp);
        if (soloSinEmp) vis = vis.filter(a => (val(a, 'empresa') || 'na') === 'na');
        $('#acount', el).textContent = `${vis.length} de ${cat.length} asesores`;
        $('#atbl', el).innerHTML = `<thead><tr><th style="width:30px"><input type="checkbox" id="aall"></th><th>Código</th><th>Nombre</th><th>Área</th><th>Empresa</th><th>Origen en los reportes</th><th>Grupos en Neotel</th><th class="c">Visible</th><th></th></tr></thead><tbody>
            ${vis.map(a => `<tr data-id="${esc(a.id)}" style="${val(a, 'activo') === false ? 'opacity:.55' : ''}">
                <td><input type="checkbox" class="sel" ${sel.has(a.id) ? 'checked' : ''}></td>
                <td>${a.id.startsWith('n_') ? '<span class="chip warn">Sin código</span>' : esc(a.id)}</td>
                <td class="name">${esc(a.nombre)}</td>
                <td><select class="select sm" data-k="area">${AREAS.map(x => `<option value="${x.id}" ${val(a, 'area') === x.id ? 'selected' : ''}>${esc(x.nombre)}</option>`).join('')}</select></td>
                <td><select class="select sm" data-k="empresa">${EMPS.map(x => `<option value="${x.id}" ${(val(a, 'empresa') || 'na') === x.id ? 'selected' : ''}>${esc(x.nombre)}</option>`).join('')}</select></td>
                <td class="muted">${esc(a.origen || '—')}</td>
                <td class="muted" style="white-space:normal;max-width:280px;font-size:calc(12px * var(--tx, 1))">${esc(gruposCortos(a.grupos))}</td>
                <td class="c"><input type="checkbox" data-k="activo" ${val(a, 'activo') !== false ? 'checked' : ''}></td>
                <td>${a.id.startsWith('n_') ? '<button class="btn sm" data-vinc>Vincular</button>' : ''}</td></tr>`).join('') || '<tr><td colspan="9" class="muted" style="text-align:center;padding:24px">Sin asesores. Sincroniza Productividad o NPS para llenar el catálogo.</td></tr>'}</tbody>`;
        el.querySelectorAll('#atbl tbody tr[data-id]').forEach(tr => {
            const id = tr.dataset.id;
            tr.querySelectorAll('[data-k]').forEach(inp => inp.onchange = () => {
                const k = inp.dataset.k, v = inp.type === 'checkbox' ? inp.checked : inp.value;
                const c = cambios.get(id) || {}; c[k] = v; cambios.set(id, c); marcar();
                if (k === 'activo') tr.style.opacity = v ? '' : '.55';
            });
            tr.querySelector('.sel').onchange = (e) => { if (e.target.checked) sel.add(id); else sel.delete(id); bulk(); };
            const vb = tr.querySelector('[data-vinc]'); if (vb) vb.onclick = () => vincular(cat.find(a => a.id === id));
        });
        const all = $('#aall', el); all.onchange = () => { vis.forEach(a => all.checked ? sel.add(a.id) : sel.delete(a.id)); pintar(); bulk(); };
    };
    const marcar = () => { const b = $('#aguardar', el); b.disabled = !cambios.size; b.innerHTML = `<i class="fas fa-floppy-disk"></i> Guardar cambios${cambios.size ? ` (${cambios.size})` : ''}`; };
    const bulk = () => { $('#abulk', el).style.display = sel.size ? 'flex' : 'none'; $('#asel', el).textContent = `${sel.size} seleccionados`; };
    const aplicar = (k, v) => { sel.forEach(id => { const c = cambios.get(id) || {}; c[k] = v; cambios.set(id, c); }); marcar(); pintar(); };
    $('#bArea', el).onchange = (e) => { if (e.target.value) aplicar('area', e.target.value); e.target.value = ''; };
    $('#bEmp', el).onchange = (e) => { if (e.target.value) aplicar('empresa', e.target.value); e.target.value = ''; };
    $('#bAct', el).onclick = () => aplicar('activo', true);
    $('#bDes', el).onclick = () => aplicar('activo', false);
    $('#aq', el).oninput = (e) => { q = e.target.value; pintar(); };
    $('#aa', el).onchange = (e) => { fArea = e.target.value; pintar(); };
    $('#ae', el).onchange = (e) => { fEmp = e.target.value; pintar(); };
    $('#as', el).onchange = (e) => { soloSinEmp = e.target.checked; pintar(); };
    $('#aimp', el).onchange = async (e) => {
        const file = e.target.files[0]; e.target.value = '';
        if (!file) return;
        try {
            const r = await leerEmpresas(file, new Set(cat.map(a => a.id)));
            if (!r.filas) { toast('No encontré una hoja con las columnas «Empresa» y «Neotel» (o «Código» / «Usuario»).', 'warn', 7000); return; }
            const cuenta = {}; r.mapa.forEach(v => { cuenta[v.empresa] = (cuenta[v.empresa] || 0) + 1; });
            modal({
                titulo: 'Importar empresas', sub: `${file.name} · hoja «${r.hoja}»`,
                cuerpo: `<p style="margin-top:0">Se encontraron <b>${r.filas}</b> asesores con empresa.</p>
                    <ul style="margin:0 0 10px 18px;padding:0">${Object.entries(cuenta).map(([k, n]) => `<li>${esc(nombreEmpresa(k))}: <b>${n}</b></li>`).join('')}
                    ${r.fuera ? `<li class="muted">${r.fuera} códigos no están todavía en el catálogo (se ignoran)</li>` : ''}</ul>
                    <p class="muted" style="margin:0;font-size:calc(12.5px * var(--tx, 1))">Los cambios quedan marcados en la tabla; revisa y pulsa «Guardar cambios».</p>`,
                botones: [{ txt: 'Cancelar' }, { txt: 'Aplicar a la tabla', cls: 'primary', accion: () => {
                    r.mapa.forEach((v, id) => { const a = cat.find(x => x.id === id); if (a && (a.empresa || 'na') !== v.empresa) { const c = cambios.get(id) || {}; c.empresa = v.empresa; cambios.set(id, c); } });
                    marcar(); pintar();
                } }]
            });
        } catch (err) { console.error(err); toast('No se pudo leer el archivo: ' + err.message, 'error'); }
    };
    $('#aguardar', el).onclick = async () => {
        try {
            const lista = [...cambios];
            for (let i = 0; i < lista.length; i += 400) {
                const b = writeBatch(db);
                lista.slice(i, i + 400).forEach(([id, c]) => {
                    const a = cat.find(x => x.id === id);
                    const manual = { ...(a.manual || {}), ...(c.area !== undefined ? { area: true } : {}), ...(c.empresa !== undefined ? { empresa: true } : {}) };
                    b.set(doc(db, 'asesores', id), { ...c, manual }, { merge: true });
                    Object.assign(a, c, { manual });
                });
                await b.commit();
            }
            cambios.clear(); marcar();
            await aplicarADatos('Cambios guardados');
        } catch (e) { console.error(e); toast('No se pudo guardar: ' + e.message, 'error'); }
    };
    /** Reparte otra vez los datos ya guardados según el catálogo (sin volver a leer los Excel). */
    const aplicarADatos = async (inicio, conjuntos = ['prod', 'notas', 'nps', 'llam', 'adh']) => {
        const b = $('#aguardar', el);
        el.querySelectorAll('button, input, select').forEach(x => x.disabled = true);
        try {
            const r = await reorganizar(conjuntos, (t, pct) => { b.innerHTML = `<i class="fas fa-circle-notch spin"></i> ${esc(t)} ${pct}%`; });
            toast(`${inicio} y aplicados a los datos (${r.escritas} partes actualizadas).`, 'ok', 6000);
        } catch (e) { console.error(e); toast('Se guardó el catálogo, pero no se pudieron reorganizar los datos: ' + e.message, 'error', 9000); }
        el.querySelectorAll('button, input, select').forEach(x => x.disabled = false);
        marcar();
    };
    const vincular = (a) => {
        const opciones = cat.filter(x => !x.id.startsWith('n_')).map(x => `<option value="${esc(x.id)}">${esc(x.nombre)} · ${esc(x.id)} · ${esc(nombreArea(x.area))}</option>`).join('');
        modal({
            titulo: 'Vincular nombre de Sento', sub: a.nombre,
            cuerpo: `<p style="margin-top:0">Elige el asesor de Neotel que corresponde a <b>${esc(a.nombre)}</b>. Sus notas se sumarán a las de ese asesor.</p>
                <div class="field"><label>Asesor</label><select class="select" id="vsel">${opciones}</select></div>`,
            botones: [{ txt: 'Cancelar' }, { txt: 'Vincular', cls: 'primary', accion: async (c, m) => {
                const destino = m.querySelector('#vsel').value;
                const aliasNuevo = { ...(S.config?.alias || {}), [F.slug(a.nombre)]: destino };
                await setDoc(doc(db, 'config', 'general'), { alias: aliasNuevo }, { merge: true });
                await setDoc(doc(db, 'asesores', a.id), { vinculadoA: destino, activo: false }, { merge: true });
                S.config = { ...(S.config || {}), alias: aliasNuevo };
                a.vinculadoA = destino; pintar();
                aplicarADatos('Nombre vinculado', ['notas']);
            } }]
        });
    };
    pintar(); marcar();
    // Nombres del horario que no se pudieron unir con un código de Neotel
    const hsnap = await getDoc(doc(db, 'config', 'horarios')).catch(() => null);
    const pend = ((hsnap?.exists() ? hsnap.data().sinVincular : []) || []).filter(n => !(S.config?.alias || {})[F.slug(n)]);
    if (pend.length) {
        const opciones = cat.filter(x => !x.id.startsWith('n_')).map(x => `<option value="${esc(x.id)}">${esc(x.nombre)} · ${esc(x.id)} · ${esc(nombreArea(x.area))}</option>`).join('');
        el.insertAdjacentHTML('afterbegin', `<div class="card" id="hpend"><div class="card-h"><div><h3>Horario: nombres sin vincular</h3><div class="sub">El horario usa nombres cortos; indica qué asesor de Neotel es cada uno. Se aplica en la siguiente sincronización.</div></div></div>
            <div class="card-b" style="padding-top:0">${pend.map((n, i) => `<div class="toolbar" data-h="${i}"><b style="min-width:200px">${esc(n)}</b><select class="select sm" style="max-width:420px"><option value="">Elegir asesor…</option>${opciones}</select><button class="btn sm">Vincular</button></div>`).join('')}</div></div>`);
        el.querySelectorAll('#hpend [data-h]').forEach(row => {
            const n = pend[Number(row.dataset.h)];
            row.querySelector('button').onclick = async () => {
                const destino = row.querySelector('select').value; if (!destino) return toast('Elige el asesor.', 'warn');
                const aliasNuevo = { ...(S.config?.alias || {}), [F.slug(n)]: destino };
                await setDoc(doc(db, 'config', 'general'), { alias: aliasNuevo }, { merge: true });
                S.config = { ...(S.config || {}), alias: aliasNuevo };
                row.remove(); toast(`${n} quedó vinculado. Se aplicará en la siguiente sincronización.`);
            };
        });
    }
}

// =====================================================================
// USUARIOS Y ROLES
// =====================================================================
const checks = (nombre, items, marcados, todasLbl = null) => `
    ${todasLbl ? `<label class="check" style="margin-bottom:8px"><input type="checkbox" data-todas="${nombre}" ${marcados.includes('*') ? 'checked' : ''}> ${esc(todasLbl)}</label>` : ''}
    <div class="checks" data-grupo="${nombre}" style="${marcados.includes('*') ? 'opacity:.5;pointer-events:none' : ''}">${items.map(i => `<label class="check"><input type="checkbox" name="${nombre}" value="${esc(i.id)}" ${marcados.includes(i.id) ? 'checked' : ''}> ${esc(i.nombre)}</label>`).join('')}</div>`;
const leerChecks = (m, nombre) => { const t = m.querySelector(`[data-todas="${nombre}"]`); if (t?.checked) return ['*']; return [...m.querySelectorAll(`input[name="${nombre}"]:checked`)].map(i => i.value); };
const enlazarTodas = (m) => m.querySelectorAll('[data-todas]').forEach(t => t.onchange = () => { const g = m.querySelector(`[data-grupo="${t.dataset.todas}"]`); g.style.opacity = t.checked ? '.5' : ''; g.style.pointerEvents = t.checked ? 'none' : ''; });
const resumenLista = (v, fn) => !v?.length ? '<span class="muted">Según el rol</span>' : v.includes('*') ? 'Todas' : v.map(fn).join(', ');

export async function usuarios(el, tab = 'u') {
    const [us, rs] = await Promise.all([getDocs(collection(db, 'usuarios')), getDocs(collection(db, 'roles'))]);
    const lista = us.docs.map(d => ({ uid: d.id, ...d.data() })).sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'));
    const roles = Object.fromEntries(rs.docs.map(d => [d.id, d.data()]));
    const nombreRol = (id) => id === 'admin' ? 'Administrador' : roles[id]?.nombre || id;
    el.innerHTML = `<div class="card"><div class="card-b">
        <div class="tabs"><button data-t="u" class="${tab === 'u' ? 'on' : ''}"><i class="fas fa-user"></i> Usuarios (${lista.length})</button><button data-t="r" class="${tab === 'r' ? 'on' : ''}"><i class="fas fa-shield-halved"></i> Roles (${Object.keys(roles).length + 1})</button></div>
        <div id="ucont"></div></div></div>`;
    el.querySelectorAll('.tabs button').forEach(b => b.onclick = () => usuarios(el, b.dataset.t));
    const cont = $('#ucont', el);
    if (tab === 'u') {
        cont.innerHTML = `<div class="toolbar"><div class="grow"></div><button class="btn primary sm" id="unuevo"><i class="fas fa-user-plus"></i> Nuevo usuario</button></div>
            <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Nombre</th><th>Correo</th><th>Rol</th><th>Áreas</th><th>Empresas</th><th class="c">Estado</th><th></th></tr></thead><tbody>
            ${lista.map(u => `<tr data-uid="${esc(u.uid)}"><td class="name">${esc(u.nombre)}</td><td>${esc(u.email)}</td><td>${esc(nombreRol(u.rol))}</td>
                <td>${u.rol === 'admin' ? 'Todas' : resumenLista(u.areas, nombreArea)}</td><td>${u.rol === 'admin' ? 'Todas' : resumenLista(u.empresas, nombreEmpresa)}</td>
                <td class="c">${u.activo !== false ? '<span class="chip ok">Activo</span>' : '<span class="chip bad">Inactivo</span>'}</td>
                <td>${u.rol === 'admin' && !esAdmin() ? '' : '<button class="btn sm ghost" data-e><i class="fas fa-pen"></i> Editar</button><button class="btn sm ghost" data-r title="Enviar correo para cambiar la contraseña"><i class="fas fa-key"></i></button>'}</td></tr>`).join('')}
            </tbody></table></div>`;
        $('#unuevo', cont).onclick = () => editarUsuario(null);
        cont.querySelectorAll('tr[data-uid]').forEach(tr => {
            const u = lista.find(x => x.uid === tr.dataset.uid);
            if (!tr.querySelector('[data-e]')) return;
            tr.querySelector('[data-e]').onclick = () => editarUsuario(u);
            tr.querySelector('[data-r]').onclick = async () => {
                if (!(await confirmar('Cambiar contraseña', `Se enviará a <b>${esc(u.email)}</b> un correo para que elija una contraseña nueva.`, 'Enviar correo'))) return;
                try { await sendPasswordResetEmail(auth, u.email); toast('Correo enviado.'); } catch (e) { toast('No se pudo enviar: ' + e.message, 'error'); }
            };
        });
    } else {
        cont.innerHTML = `<div class="toolbar"><div class="grow"></div><button class="btn primary sm" id="rnuevo"><i class="fas fa-plus"></i> Nuevo rol</button></div>
            <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Rol</th><th>Módulos</th><th>Áreas</th><th>Empresas</th><th class="c">Exportar</th><th class="c">Sincronizar</th><th class="r">Usuarios</th><th></th></tr></thead><tbody>
            <tr><td class="name">Administrador</td><td style="white-space:normal;min-width:240px">Todos, incluida la administración</td><td><b>Todo</b></td><td><b>Todo</b> <span class="muted">(con ocultos)</span></td><td class="c">Sí</td><td class="c">Sí</td><td class="r">${lista.filter(u => u.rol === 'admin').length}</td><td class="muted">Fijo</td></tr>
            ${Object.entries(roles).map(([id, r]) => `<tr data-rid="${esc(id)}"><td class="name">${esc(r.nombre)}</td><td style="white-space:normal;min-width:240px">${esc(PERMISOS.filter(p => (r.modulos || []).includes(p.id) || (p.id === 'fuentes' && r.sincronizar)).map(p => p.nombre).join(', ') || '—')}</td>
                <td>${r.verTodo ? '<b>Todo</b>' : r.areas?.includes('*') ? 'Todas' : r.areas?.length ? esc(r.areas.map(nombreArea).join(', ')) : '<span class="muted">Se asignan a cada usuario</span>'}</td>
                <td>${r.verTodo ? '<b>Todo</b> <span class="muted">(con ocultos)</span>' : r.empresas?.includes('*') ? 'Todas' : esc((r.empresas || []).map(nombreEmpresa).join(', '))}</td>
                <td class="c">${r.exportar ? 'Sí' : 'No'}</td><td class="c">${r.sincronizar ? 'Sí' : 'No'}</td><td class="r">${lista.filter(u => u.rol === id).length}</td>
                <td><button class="btn sm ghost" data-e><i class="fas fa-pen"></i> Editar</button></td></tr>`).join('')}
            </tbody></table></div>`;
        $('#rnuevo', cont).onclick = () => editarRol(null);
        cont.querySelectorAll('tr[data-rid]').forEach(tr => tr.querySelector('[data-e]').onclick = () => editarRol(tr.dataset.rid));
    }
    function editarUsuario(u) {
        const nuevo = !u;
        const rolSel = u?.rol || Object.keys(roles)[0] || (esAdmin() ? 'admin' : '');
        const m = modal({
            titulo: nuevo ? 'Nuevo usuario' : 'Editar usuario', sub: nuevo ? 'La persona entrará con su correo y la contraseña temporal; luego puede cambiarla.' : u.email,
            cuerpo: `
                <div class="row2"><div class="field"><label>Nombre</label><input class="input" id="un" value="${esc(u?.nombre || '')}"></div>
                <div class="field"><label>Correo</label><input class="input" id="ue" type="email" value="${esc(u?.email || '')}" ${nuevo ? '' : 'disabled'}></div></div>
                ${nuevo ? '<div class="field"><label>Contraseña temporal</label><input class="input" id="up" type="text" placeholder="Mínimo 8 caracteres"><span class="hint">Compártela por un medio privado. La persona puede cambiarla con «Olvidé mi contraseña».</span></div>' : ''}
                <div class="row2"><div class="field"><label>Rol</label><select class="select" id="ur" ${u?.uid === S.user.uid ? 'disabled' : ''}>
                    ${esAdmin() ? `<option value="admin" ${rolSel === 'admin' ? 'selected' : ''}>Administrador</option>` : ''}${Object.entries(roles).map(([id, r]) => `<option value="${esc(id)}" ${rolSel === id ? 'selected' : ''}>${esc(r.nombre)}</option>`).join('')}</select></div>
                <div class="field"><label>Estado</label><select class="select" id="ua" ${u?.uid === S.user.uid ? 'disabled' : ''}><option value="1" ${u?.activo !== false ? 'selected' : ''}>Activo</option><option value="0" ${u?.activo === false ? 'selected' : ''}>Inactivo (no puede entrar)</option></select></div></div>
                <div id="uScope">
                    <div class="field"><label>Áreas que puede ver</label>${checks('areas', areasConfig(), u?.areas || [], 'Usar las del rol')}<span class="hint">Si marcas «Usar las del rol», aplica lo definido en el rol. Para un Team Leader, marca solo su área.</span></div>
                    <div class="field"><label>Empresas que puede ver</label>${checks('empresas', F.EMPRESAS, u?.empresas || [], 'Usar las del rol')}</div>
                </div>`,
            botones: [{ txt: 'Cancelar' }, { txt: nuevo ? 'Crear usuario' : 'Guardar', cls: 'primary', accion: async (cerrar, mm) => {
                const nombre = mm.querySelector('#un').value.trim(), email = mm.querySelector('#ue').value.trim().toLowerCase(), rol = mm.querySelector('#ur').value;
                const activo = mm.querySelector('#ua').value === '1';
                // «Usar las del rol» marcado = lista vacía (se toma la del rol)
                const usarRol = (n) => mm.querySelector(`[data-todas="${n}"]`).checked;
                const areas = usarRol('areas') ? [] : [...mm.querySelectorAll('input[name="areas"]:checked')].map(i => i.value);
                const empresas = usarRol('empresas') ? [] : [...mm.querySelectorAll('input[name="empresas"]:checked')].map(i => i.value);
                if (!nombre) { toast('Escribe el nombre.', 'warn'); return false; }
                if (rol !== 'admin' && !usarRol('areas') && !areas.length) { toast('Marca al menos un área o «Usar las del rol».', 'warn'); return false; }
                if (rol !== 'admin' && !(roles[rol]?.areas?.length) && usarRol('areas')) { toast('Ese rol no define áreas: marca las áreas de esta persona.', 'warn'); return false; }
                try {
                    if (nuevo) {
                        const pass = mm.querySelector('#up').value;
                        if (!/^\S+@\S+\.\S+$/.test(email)) { toast('Escribe un correo válido.', 'warn'); return false; }
                        if (pass.length < 8) { toast('La contraseña temporal debe tener al menos 8 caracteres.', 'warn'); return false; }
                        const cred = await createUserWithEmailAndPassword(authSec, email, pass);
                        await signOut(authSec);
                        await setDoc(doc(db, 'usuarios', cred.user.uid), { nombre, email, rol, areas, empresas, activo, creado: ahoraIso(), creadoPor: S.user.uid });
                        toast(`Usuario creado: ${email}`);
                    } else {
                        await updateDoc(doc(db, 'usuarios', u.uid), { nombre, ...(u.uid === S.user.uid ? {} : { rol, activo }), areas, empresas });
                        toast('Usuario actualizado.');
                    }
                    usuarios(el, 'u');
                } catch (e) {
                    console.error(e);
                    toast('No se pudo guardar: ' + mensajeAuth(e), 'error', 9000); return false;
                }
            } }]
        });
        // «Usar las del rol» = sin lista propia
        const b = m.el;
        ['areas', 'empresas'].forEach(n => { const t = b.querySelector(`[data-todas="${n}"]`); t.checked = !(u?.[n]?.length); });
        enlazarTodas(b);
        b.querySelectorAll('[data-todas]').forEach(t => t.dispatchEvent(new Event('change')));
        const sc = () => { b.querySelector('#uScope').style.display = b.querySelector('#ur').value === 'admin' ? 'none' : ''; };
        b.querySelector('#ur').onchange = sc; sc();
    }
    function editarRol(id) {
        const r = id ? roles[id] : { nombre: '', modulos: ['resumen', 'productividad', 'notas', 'nps', 'desempeno'], areas: [], empresas: ['*'], exportar: true, sincronizar: false };
        const tiene = (p) => r.modulos?.includes(p) || (p === 'fuentes' && r.sincronizar);
        const gruposP = [...new Set(PERMISOS.map(p => p.grupo))];
        const mr = modal({
            titulo: id ? 'Editar rol' : 'Nuevo rol',
            cuerpo: `
                <div class="field"><label>Nombre del rol</label><input class="input" id="rn" value="${esc(r.nombre)}"></div>
                <div class="field"><label>Módulos (los mismos del menú)</label>${gruposP.map(g => `<div class="perm-g">${esc(g)}</div><div class="checks">${PERMISOS.filter(p => p.grupo === g).map(p => `<label class="check" title="${esc(p.hint || '')}"><input type="checkbox" name="mod" value="${p.id}" ${tiene(p.id) ? 'checked' : ''}> ${esc(p.nombre)}</label>`).join('')}</div>`).join('')}
                    <span class="hint">«Llamadas y servicio», «Detalle por llamada» y el NPS por cola solo se muestran a roles que ven todas las empresas. «Asesores» necesita también «Fuentes de datos». Con «Usuarios y roles» no se pueden crear ni cambiar administradores.</span></div>
                <div class="field"><label class="check" style="font-weight:600"><input type="checkbox" id="rvt" ${r.verTodo ? 'checked' : ''}> Ver todo</label>
                    <span class="hint">Todas las áreas y empresas, incluidos los asesores, campañas y grupos sin área o sin empresa y los asesores ocultos (en el Análisis personalizado). Igual que el administrador, pero solo en los módulos marcados arriba.</span></div>
                <div id="rScope">
                <div class="field"><label>Áreas</label>${checks('areas', areasConfig(), r.areas || [], 'Todas las áreas')}<span class="hint">Déjalas sin marcar para asignarlas a cada usuario (por ejemplo, Team Leaders).</span></div>
                <div class="field"><label>Empresas</label>${checks('empresas', F.EMPRESAS, r.empresas || [], 'Todas las empresas')}</div>
                </div>
                <div style="display:flex;gap:20px"><label class="check"><input type="checkbox" id="rx" ${r.exportar ? 'checked' : ''}> Puede exportar a Excel</label></div>`,
            botones: [
                ...(id ? [{ txt: '<i class="fas fa-trash"></i> Eliminar', cls: 'danger', accion: async () => {
                    if (lista.some(u => u.rol === id)) { toast('Hay usuarios con este rol: cámbialos antes de eliminarlo.', 'warn'); return false; }
                    if (!(await confirmar('Eliminar rol', `¿Eliminar el rol <b>${esc(r.nombre)}</b>?`, 'Eliminar', 'danger'))) return false;
                    await deleteDoc(doc(db, 'roles', id)); toast('Rol eliminado.'); usuarios(el, 'r');
                } }] : []),
                { txt: 'Cancelar' },
                { txt: 'Guardar', cls: 'primary', accion: async (cerrar, mm) => {
                    const nombre = mm.querySelector('#rn').value.trim();
                    if (!nombre) { toast('Escribe el nombre del rol.', 'warn'); return false; }
                    const verTodo = mm.querySelector('#rvt').checked;
                    const empresas = verTodo ? ['*'] : leerChecks(mm, 'empresas');
                    if (!empresas.length) { toast('Marca al menos una empresa.', 'warn'); return false; }
                    const modulos = [...mm.querySelectorAll('input[name="mod"]:checked')].map(i => i.value);
                    const data = { nombre, modulos, areas: verTodo ? ['*'] : leerChecks(mm, 'areas'), empresas, verTodo, exportar: mm.querySelector('#rx').checked, sincronizar: modulos.includes('fuentes') };
                    const rid = id || F.slug(nombre).slice(0, 30) || 'rol_' + Date.now();
                    if (!id && (rid === 'admin' || roles[rid])) { toast('Ya existe un rol con ese nombre.', 'warn'); return false; }
                    try { await setDoc(doc(db, 'roles', rid), data); toast('Rol guardado.'); usuarios(el, 'r'); }
                    catch (e) { toast('No se pudo guardar: ' + e.message, 'error'); return false; }
                } }
            ]
        });
        enlazarTodas(mr.el);
        const vt = mr.el.querySelector('#rvt'), alcance = () => { const sc = mr.el.querySelector('#rScope'); sc.style.opacity = vt.checked ? '.45' : ''; sc.style.pointerEvents = vt.checked ? 'none' : ''; };
        vt.onchange = alcance; alcance();
        // «Asesores» trabaja con las fuentes: al marcarlo se marca también «Fuentes de datos»
        const ca = mr.el.querySelector('input[name="mod"][value="asesores"]'), cf = mr.el.querySelector('input[name="mod"][value="fuentes"]');
        if (ca && cf) { ca.onchange = () => { if (ca.checked) cf.checked = true; }; cf.onchange = () => { if (!cf.checked) ca.checked = false; }; }
    }
}

// =====================================================================
// METAS
// =====================================================================
export async function metas(el) {
    const AREAS = areasConfig().filter(a => a.id !== 'otras');
    const g = S.config?.metas || {}, pa = S.config?.metasArea || {};
    const aTexto = (def, v) => v === undefined || v === null || v === '' ? '' : def.tipo === 'pct' ? String(Math.round(Number(v) * 1000) / 10) : def.tipo === 'seg' ? fMS(Number(v)) : String(v);
    const deTexto = (def, s) => {
        s = String(s ?? '').trim(); if (!s) return null;
        if (def.tipo === 'seg') { const p = s.split(':'); return p.length === 2 ? Number(p[0]) * 60 + Number(p[1]) : Number(s); }
        const n = Number(s.replace(',', '.')); if (isNaN(n)) return undefined;
        return def.tipo === 'pct' ? n / 100 : n;
    };
    const unidad = (d) => d.tipo === 'pct' ? '%' : d.tipo === 'seg' ? 'm:ss' : '';
    el.innerHTML = `<div class="card"><div class="card-h"><div><h3>Metas</h3><div class="sub">La meta general aplica a todas las áreas; si un área tiene su propia meta, se usa esa. Deja vacío para no evaluar ese indicador.</div></div>
        <div class="tools"><button class="btn primary" id="mg"><i class="fas fa-floppy-disk"></i> Guardar metas</button></div></div>
        <div class="card-b"><div class="tbl-wrap" style="max-height:none"><table class="tbl"><thead><tr><th>Indicador</th><th>General</th>${AREAS.map(a => `<th>${esc(a.nombre)}</th>`).join('')}</tr></thead><tbody>
        ${METAS.map(d => `<tr><td class="name">${esc(d.lbl)}${unidad(d) ? ` <small style="display:inline;color:var(--text-3)">(${unidad(d)})</small>` : ''}</td>
            <td><input class="input sm" style="width:90px" data-m="${d.k}" data-a="" value="${esc(aTexto(d, g[d.k] ?? d.def))}"></td>
            ${AREAS.map(a => `<td><input class="input sm" style="width:90px" data-m="${d.k}" data-a="${a.id}" placeholder="—" value="${esc(aTexto(d, pa[a.id]?.[d.k]))}"></td>`).join('')}</tr>`).join('')}
        </tbody></table></div>
        <p class="muted" style="font-size:calc(12px * var(--tx, 1));margin:12px 0 0">Semáforo: verde en meta; amarillo cerca (3 puntos en porcentajes, 5 en NPS o 5–10% en tiempos); rojo fuera de meta. La nota de calidad usa verde desde la meta y amarillo desde el segundo valor.</p></div></div>`;
    $('#mg', el).onclick = async () => {
        const metasG = {}, metasA = {};
        for (const inp of el.querySelectorAll('[data-m]')) {
            const d = METAS.find(x => x.k === inp.dataset.m), v = deTexto(d, inp.value);
            if (v === undefined) { toast(`Revisa el valor de «${d.lbl}».`, 'warn'); inp.focus(); return; }
            if (!inp.dataset.a) metasG[d.k] = v;
            else if (v !== null) (metasA[inp.dataset.a] = metasA[inp.dataset.a] || {})[d.k] = v;
        }
        try {
            await setDoc(doc(db, 'config', 'general'), { metas: metasG, metasArea: metasA }, { mergeFields: ['metas', 'metasArea'] });
            S.config = { ...(S.config || {}), metas: metasG, metasArea: metasA };
            toast('Metas guardadas.');
        } catch (e) { toast('No se pudieron guardar: ' + e.message, 'error'); }
    };
}

// =====================================================================
// PRIMER USO: roles y configuración iniciales
// =====================================================================
/**
 * Versión 3: agrega los módulos de cruces a los roles base. Versión 4: un permiso por módulo del menú; cada rol conserva lo
 * que ya veía (Resumen si veía algún indicador, Llamadas por agente si veía productividad, Recontactos si veía tipificaciones,
 * Fuentes de datos si podía sincronizar).
 */
export async function migrar(desde = 1) {
    const b = writeBatch(db), rs = await getDocs(collection(db, 'roles'));
    for (const d of rs.docs) {
        const r = d.data(), m = new Set(r.modulos || []);
        if (desde < 3 && ROLES_BASE[d.id]) ROLES_BASE[d.id].modulos.filter(x => ['tipif', 'adherencia', 'detalle', 'custom'].includes(x)).forEach(x => m.add(x));
        if (['metricas', 'productividad', 'notas', 'nps', 'desempeno'].some(x => m.has(x))) m.add('resumen');
        if (m.has('productividad')) m.add('llamAgente');
        if (m.has('tipif')) m.add('recontactos');
        if (r.sincronizar) m.add('fuentes');
        b.update(doc(db, 'roles', d.id), { modulos: [...m] });
    }
    b.set(doc(db, 'config', 'general'), { version: 4 }, { merge: true });
    await b.commit();
}
/** Crea solo lo que falte: roles base, configuración general y registro de datos. */
export async function sembrarInicio() {
    const [g, m, rs] = await Promise.all([getDoc(doc(db, 'config', 'general')), getDoc(doc(db, 'config', 'manifest')), getDocs(collection(db, 'roles'))]);
    if (g.exists() && m.exists() && rs.size) return;
    const b = writeBatch(db);
    if (!rs.size) for (const [id, r] of Object.entries(ROLES_BASE)) b.set(doc(db, 'roles', id), r);
    if (!g.exists()) b.set(doc(db, 'config', 'general'), { areas: F.AREAS_BASE, metas: Object.fromEntries(METAS.map(x => [x.k, x.def])), metasArea: {}, alias: {}, version: 4 });
    if (!m.exists()) b.set(doc(db, 'config', 'manifest'), { parts: {}, fuentes: {} });
    await b.commit();
}
export { meta };
