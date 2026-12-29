// =====================================================================
// Métricas Call Center · Análisis personalizado (tabla dinámica + dashboard + vistas guardadas)
// =====================================================================
import { collection, query, where, getDocs, addDoc, updateDoc, deleteDoc, doc } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import {
    S, db, $, esc, ok, redondear, fInt, fDec, fPct, fMS, fHM, fNota, fNps, fFecha, clavePeriodo, etiquetaPeriodo, diaSemana, DIAS_L,
    puede, todasEmpresas, nombreArea, nombreEmpresa, esAdmin, meta, Agg, agrupar, Datos, kpi, vacio, tabla, modal, confirmar, toast,
    grafica, SERIE, ejePct, lsGet, lsSet, periodoAnterior, nombresCortos, LETRA_EJE, verTodo, areasVisibles, empresasVisibles } from './core.js';
import { cargarMotivos, motivoDe, COLA_TXT, SUB_TXT, campanaDe, grupoDe, listaCampanas, listaGrupos } from './paginas.js';
import { norm, POR_ASESOR } from './fuentes.js';

// ---------------------------------------------------------------------
// Catálogo: fuentes, dimensiones y medidas
// ---------------------------------------------------------------------
const hDet = (r) => Math.floor(r.t / 3600);
// Nombre de cada asesor por código (se llena al leer los datos): las filas se agrupan por código para que el cruce entre bases haga match
const NOMBRES = new Map();
const DIM = {
    fecha: { lbl: 'Fecha', fn: r => r.fecha, txt: k => fFecha(k), tiempo: true },
    semana: { lbl: 'Semana', fn: r => clavePeriodo(r.fecha, 'semana'), txt: k => etiquetaPeriodo(k, 'semana'), tiempo: true },
    mes: { lbl: 'Mes', fn: r => r.fecha.slice(0, 7), txt: k => etiquetaPeriodo(k, 'mes'), tiempo: true },
    diaSem: { lbl: 'Día de la semana', fn: r => diaSemana(r.fecha), txt: k => DIAS_L[k], tiempo: true },
    hora: { lbl: 'Hora', fn: r => r.t !== undefined ? hDet(r) : r.hora, txt: k => `${String(k).padStart(2, '0')}:00`, tiempo: true },
    area: { lbl: 'Área', fn: r => r.area, txt: k => nombreArea(k) },
    empresa: { lbl: 'Empresa', fn: r => r.emp || 'na', txt: k => nombreEmpresa(k) },
    asesor: { lbl: 'Asesor', fn: r => r.a || r.nombre || '(sin asesor)', txt: k => NOMBRES.get(k) || k },
    categoria: { lbl: 'Categoría', fn: r => r.mot >= 0 ? motivoDe(r.mot).split(' › ')[0] : 'Sin tipificar', txt: k => k },
    motivo: { lbl: 'Motivo', fn: r => motivoDe(r.mot), txt: k => k },
    cola: { lbl: 'Cola', fn: r => r.cola, txt: k => COLA_TXT[k] || `Cola ${k}` },
    // Productividad no trae cola: se toma de Llamadas por agente la cola donde más entrantes atendió ese día
    colaDia: { lbl: 'Cola atendida del día', fn: r => r.colaDia ?? -1, txt: k => Number(k) < 0 ? '(sin entrantes atendidas)' : COLA_TXT[k] || `Cola ${k}` },
    grupo: { lbl: 'Grupo de Neotel', fn: r => grupoDe(r.grp) || '(sin grupo)', txt: k => k },
    campana: { lbl: 'Campaña', fn: r => campanaDe(r.camp) || '(sin campaña)', txt: k => k },
    tipo: { lbl: 'Entrante o saliente', fn: r => r.dir === 1 ? 'Saliente' : 'Entrante', txt: k => k },
    estado: { lbl: 'Estado de la llamada', fn: r => r.sub, txt: k => SUB_TXT[k] || '—' }
};
const aggDet = (rows) => {
    const at = rows.filter(r => r.sub === 0), ev = at.filter(r => r.rec >= 0), rec = ev.filter(r => r.rec === 1).length;
    const enc = rows.filter(r => r.nps >= 0), p1 = enc.map(r => Math.floor(r.nps / 10)).filter(x => x > 0);
    const notas = rows.filter(r => r.nota >= 0);
    const prom = p1.filter(x => x >= 9).length, det = p1.filter(x => x < 7).length;
    return { llamadas: new Set(rows.map(r => r.id)).size, tramos: rows.length, atendidas: at.length, noAt: new Set(rows.filter(r => r.sub !== 0).map(r => r.id)).size,
        recl: at.filter(r => r.recl).length, rec, frcReal: ev.length ? 1 - rec / ev.length : null, encuestas: enc.length,
        nps: p1.length ? (prom - det) / p1.length * 100 : null, detr: det, nota: notas.length ? notas.reduce((s, r) => s + r.nota, 0) / notas.length : null, nNotas: notas.length,
        durProm: at.length ? at.reduce((s, r) => s + r.dur, 0) / at.length : null };
};
const T = ['fecha', 'semana', 'mes', 'diaSem'];
const FUENTES = [
    { id: 'colas', corto: 'Colas', lbl: 'Llamadas por cola y hora', ds: 'colas', agg: Agg.colas, req: () => puede('metricas') && todasEmpresas(), dims: [...T, 'hora', 'area'], medidas: [
        ['tot', 'Entrantes', fInt], ['at', 'Atendidas', fInt], ['ns', 'Atendidas en 15 s', fInt], ['aband', 'Abandonadas', fInt], ['atencion', '% Atención', fPct], ['servicio', '% Servicio 15 s', fPct],
        ['abandono', '% Abandono', fPct], ['asa', 'Espera promedio', fMS], ['convProm', 'Conversación promedio', fMS]] },
    { id: 'c20', corto: 'Servicio 20 s', lbl: 'Servicio a 20 s por cola', ds: 'c20', agg: Agg.c20, req: () => puede('metricas') && todasEmpresas(), dims: [...T, 'area'], medidas: [
        ['tot', 'Entrantes', fInt], ['at', 'Atendidas', fInt], ['ns', 'Atendidas en 20 s', fInt], ['servicio20', '% Servicio 20 s', fPct]] },
    { id: 'prod', corto: 'Productividad', lbl: 'Productividad por asesor', ds: 'prod', agg: Agg.prod, req: () => puede('productividad') || puede('desempeno'), dims: [...T, 'asesor', 'area', 'colaDia', 'empresa'], medidas: [
        ['llam', 'Llamadas entrantes', fInt], ['llamS', 'Llamadas salientes', fInt], ['lph', 'Llamadas por hora', v => fDec(v, 2)], ['tmo', 'TMO', fMS], ['login', 'Horas de login', fHM],
        ['loginDia', 'Login por día', fHM], ['pOcio', '% Ocio', fPct], ['pAdmin', '% Administrativo', fPct], ['pBano', '% Baño', fPct], ['pCoach', '% Coaching', fPct],
        ['convProm', 'Conversación promedio', fMS], ['holdProm', 'Hold promedio', fMS], ['acwProm', 'Postview promedio', fMS], ['perdE', 'Sonaron sin contestar', fInt], ['dias', 'Días con login', fInt],
        ['noConS', 'Salientes no conectadas', fInt], ['pConv', '% Conversación', fPct], ['pAlm', '% Almuerzo', fPct], ['pDesc', '% Descanso', fPct], ['pRrss', '% Redes sociales', fPct], ['pCrm', '% CRM y marcado', fPct], ['ocio', 'Horas de ocio', fHM], ['admin', 'Horas administrativo', fHM],
        ['bano', 'Tiempo de baño', fHM], ['banoDia', 'Baño por día', fHM], ['almuerzo', 'Tiempo de almuerzo', fHM], ['almDia', 'Almuerzo por día', fHM],
        ['descanso', 'Tiempo de descanso', fHM], ['descDia', 'Descanso por día', fHM], ['coaching', 'Tiempo de coaching', fHM], ['coachDia', 'Coaching por día', fHM],
        ['ocioDia', 'Ocio por día', fHM], ['adminDia', 'Administrativo por día', fHM], ['conv', 'Tiempo de conversación', fHM], ['rrss', 'Tiempo en redes sociales', fHM], ['crm', 'Tiempo en CRM y marcado', fHM]] },
    { id: 'notas', corto: 'Calidad', lbl: 'Notas de calidad (Sento)', ds: 'notas', agg: Agg.notas, req: () => puede('notas') || puede('desempeno'), dims: [...T, 'asesor', 'area', 'empresa'], medidas: [
        ['nota', 'Nota promedio', fNota], ['n', 'Llamadas evaluadas', fInt]] },
    { id: 'nps', corto: 'NPS', lbl: 'NPS y FRC por asesor', ds: 'nps', agg: Agg.nps, req: () => puede('nps') || puede('desempeno'), dims: [...T, 'asesor', 'area', 'empresa'], medidas: [
        ['nps', 'NPS', fNps], ['frc', 'FRC encuesta', fPct], ['encuestas', 'Encuestas', fInt], ['resp', 'Respuestas PRE1', fInt], ['p', 'Promotores', fInt], ['de', 'Detractores', fInt], ['tasa', '% Respuesta', fPct]] },
    { id: 'npsa', corto: 'NPS por cola', lbl: 'NPS y FRC por cola', ds: 'npsa', agg: Agg.nps, req: () => (puede('nps') || puede('desempeno')) && todasEmpresas(), dims: [...T, 'area'], medidas: [
        ['nps', 'NPS', fNps], ['frc', 'FRC encuesta', fPct], ['encuestas', 'Encuestas', fInt], ['p', 'Promotores', fInt], ['de', 'Detractores', fInt]] },
    { id: 'llam', corto: 'Llamadas por agente', lbl: 'Llamadas por agente (entrantes, ringing, salientes, recontactos)', ds: 'llam', agg: Agg.llam, req: () => puede('tipif') || puede('desempeno') || puede('productividad') || puede('llamAgente') || puede('recontactos'), dims: [...T, 'asesor', 'area', 'empresa'], medidas: [
        ['at', 'Atendidas', fInt], ['frcReal', 'FRC real', fPct], ['rec', 'Recontactos', fInt], ['pTip', '% Tipificadas', fPct], ['recl', 'Reclamos', fInt], ['pRecl', '% Reclamos', fPct],
        ['perd', 'Ringing (sonó sin contestar)', fInt], ['pRing', '% Ringing', fPct], ['durProm', 'Duración promedio', fMS],
        ['salC', 'Salientes conectadas', fInt], ['salNC', 'Salientes no conectadas', fInt], ['pCont', '% Contactabilidad saliente', fPct], ['durSProm', 'Duración saliente', fMS],
        ['salDC', 'Salientes conectadas campaña Distelsa', fInt], ['salRC', 'Salientes conectadas campaña RRSS', fInt], ['pContR', '% Contactabilidad RRSS', fPct]] },
    { id: 'tipa', corto: 'Motivos', lbl: 'Motivos por cola', ds: 'tipa', agg: Agg.tipa, req: () => (puede('tipif') || puede('desempeno')) && todasEmpresas(), dims: [...T, 'area', 'categoria', 'motivo'], medidas: [
        ['n', 'Llamadas', fInt], ['recl', 'Reclamos', fInt], ['frcReal', 'FRC real', fPct], ['rec', 'Recontactos', fInt], ['nps', 'NPS', fNps], ['frc', 'FRC encuesta', fPct], ['nota', 'Nota Sento', fNota]] },
    { id: 'adh', corto: 'Adherencia', lbl: 'Adherencia al horario', ds: 'adh', agg: rows => Agg.adh(rows, meta('tolerancia') ?? 5), req: () => puede('adherencia') || puede('desempeno'), dims: [...T, 'asesor', 'area', 'empresa'], medidas: [
        ['puntualidad', '% Días puntuales', fPct], ['tardes', 'Entradas tarde', fInt], ['minTarde', 'Minutos tarde', fInt], ['antes', 'Salidas antes', fInt], ['minAntes', 'Minutos antes', fInt],
        ['aus', 'Programado sin conexión', fInt], ['dias', 'Días programados', fInt], ['pConect', '% Conectado vs programado', fPct]] },
    { id: 'det', corto: 'Detalle', lbl: 'Detalle por llamada (máx. 31 días)', ds: 'det', agg: aggDet, req: () => puede('detalle') && todasEmpresas(), dims: [...T, 'hora', 'area', 'cola', 'grupo', 'campana', 'tipo', 'asesor', 'estado', 'categoria', 'motivo'], medidas: [
        ['llamadas', 'Llamadas', fInt], ['atendidas', 'Atendidas', fInt], ['noAt', 'No atendidas', fInt], ['recl', 'Reclamos', fInt], ['rec', 'Recontactos', fInt], ['frcReal', 'FRC real', fPct],
        ['encuestas', 'Encuestas', fInt], ['nps', 'NPS', fNps], ['detr', 'Detractores', fInt], ['nota', 'Nota Sento', fNota], ['durProm', 'Duración promedio', fMS]] }
];
const GRAFICAS = [['bar', 'Barras'], ['barh', 'Barras horizontales'], ['line', 'Líneas'], ['none', 'Sin gráfica']];
const LIMITES = [[0, 'Todos'], [10, 'Primeros 10'], [20, 'Primeros 20'], [50, 'Primeros 50']];
// Filtros propios del reporte (vacío = todos): áreas, empresas, asesores y, en el detalle por llamada, tipo, campañas y grupos
const FILTROS0 = () => ({ areas: [], emps: [], asesores: [], tipo: '', campanas: [], grupos: [], colasDia: [], ocultos: false });
const menorMejor = (k) => MENOR_MEJOR.has(String(k).split('.').pop());
const nueva = () => ({ fuente: 'prod', filas: 'asesor', columnas: '', medidas: ['llam', 'lph', 'tmo'], grafica: 'bar', limite: 20, dashboard: true, comparar: true, porcentajes: true, ...FILTROS0() });

/**
 * Lista para elegir varios (áreas, asesores, campañas…): se abre junto al botón; sin marcar ninguno = todos.
 * opciones: () => [[valor, texto, detalle]]; sel: () => valores elegidos; alCambiar(valores) se llama con cada cambio.
 */
function multiSel(boton, { titulo, opciones, sel, buscar = false, alCambiar }) {
    boton.onclick = (e) => {
        e.stopPropagation();
        document.querySelectorAll('.colsel').forEach(x => x.remove());
        const pan = document.createElement('div'); pan.className = 'colsel';
        const ops = opciones(), cur = new Set(sel().map(String));
        let q = '';
        pan.innerHTML = `<div class="colsel-h"><b>${esc(titulo)}</b><button class="btn ghost sm" data-x aria-label="Cerrar"><i class="fas fa-xmark"></i></button></div>
            ${buscar ? '<input class="input sm" data-q placeholder="Buscar por nombre o código…" style="margin-bottom:8px">' : ''}
            <div class="colsel-p"><button class="btn sm" data-todos>Todos</button>${buscar ? '<button class="btn sm" data-vis>Marcar los que se ven</button>' : ''}</div>
            <p class="muted" style="font-size:calc(12.5px * var(--tx, 1));margin:0 0 6px">Sin marcar ninguno se incluyen todos.</p>
            <div class="colsel-l" data-l></div>`;
        const lista = pan.querySelector('[data-l]');
        const visibles = () => { const t = norm(q); return ops.filter(o => !t || norm(`${o[1]} ${o[2] || ''} ${o[0]}`).includes(t)); };
        const avisar = () => alCambiar(ops.map(o => o[0]).filter(v => cur.has(String(v))));
        const pintar = () => {
            const vis = visibles();
            lista.innerHTML = vis.length ? vis.map(([v, t, d]) => `<label class="check"><input type="checkbox" value="${esc(String(v))}" ${cur.has(String(v)) ? 'checked' : ''}> <span>${esc(t)}${d ? ` <small class="muted">${esc(d)}</small>` : ''}</span></label>`).join('')
                : `<p class="muted" style="margin:6px 0">${ops.length ? 'Sin coincidencias.' : 'No hay opciones en este periodo.'}</p>`;
            lista.querySelectorAll('input').forEach(i => i.onchange = () => { if (i.checked) cur.add(i.value); else cur.delete(i.value); avisar(); });
        };
        pan.querySelector('[data-x]').onclick = () => pan.remove();
        pan.querySelector('[data-todos]').onclick = () => { cur.clear(); pintar(); avisar(); };
        if (buscar) {
            const inp = pan.querySelector('[data-q]'); inp.oninput = () => { q = inp.value; pintar(); };
            pan.querySelector('[data-vis]').onclick = () => { visibles().forEach(o => cur.add(String(o[0]))); pintar(); avisar(); };
            setTimeout(() => inp.focus(), 0);
        }
        pintar();
        document.body.appendChild(pan);
        const r = boton.getBoundingClientRect();
        if (window.innerWidth > 760) { pan.style.top = (r.bottom + window.scrollY + 6) + 'px'; pan.style.left = Math.max(12, Math.min(r.left, window.innerWidth - 352)) + 'px'; }
        const fuera = (ev) => { if (!pan.contains(ev.target) && ev.target !== boton && !boton.contains(ev.target)) { pan.remove(); document.removeEventListener('click', fuera); } };
        setTimeout(() => document.addEventListener('click', fuera), 0);
    };
}
// Indicadores donde un valor más bajo es mejor (para pintar la variación en verde o rojo)
const MENOR_MEJOR = new Set(['tmo', 'abandono', 'aband', 'asa', 'pOcio', 'pAdmin', 'pBano', 'bano', 'banoDia', 'ocio', 'ocioDia', 'admin', 'adminDia', 'rec', 'recl', 'pRecl', 'tardes', 'minTarde', 'antes', 'minAntes', 'aus', 'perd', 'perdE', 'detr', 'de', 'noAt', 'holdProm', 'acwProm']);
const esPuntos = (fmt) => fmt === fPct || fmt === fNota || fmt === fNps;
/** Variación contra el periodo anterior: puntos en porcentajes, notas y NPS; % en cantidades y tiempos */
const variacion = (k, fmt, v, a) => {
    if (!ok(v) || !ok(a)) return { txt: '—', n: null };
    const d = v - a;
    if (esPuntos(fmt)) { const p = fmt === fPct ? d * 100 : d; return { n: p, txt: `${p > 0 ? '+' : ''}${p.toLocaleString('es-GT', { maximumFractionDigits: 1, minimumFractionDigits: fmt === fPct ? 1 : 0 })} pts` }; }
    if (a === 0) return { txt: '—', n: null };
    const r = d / Math.abs(a) * 100; return { n: r, txt: `${r > 0 ? '+' : ''}${r.toLocaleString('es-GT', { maximumFractionDigits: 1, minimumFractionDigits: 1 })}%` };
};
const varHtml = (k, x) => { if (x.n === null) return '<span class="muted">—</span>'; if (Math.abs(x.n) < 0.05) return `<span class="muted">${x.txt}</span>`; const bueno = (x.n > 0) !== menorMejor(k); return `<span class="delta ${bueno ? 'up' : 'down'}" style="display:inline-flex"><i class="fas ${x.n > 0 ? 'fa-arrow-up' : 'fa-arrow-down'}"></i>${x.txt}</span>`; };
const esConteo = (fmt) => fmt === fInt;

// ---------------------------------------------------------------------
// Vistas guardadas (colección «vistas»)
// ---------------------------------------------------------------------
async function listarVistas() {
    const uid = S.user.uid, out = new Map();
    const [mias, comp] = await Promise.all([getDocs(query(collection(db, 'vistas'), where('uid', '==', uid))), getDocs(query(collection(db, 'vistas'), where('compartida', '==', true))).catch(() => ({ docs: [] }))]);
    [...mias.docs, ...comp.docs].forEach(d => out.set(d.id, { id: d.id, ...d.data() }));
    return [...out.values()].sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'));
}

// ---------------------------------------------------------------------
// Página
// ---------------------------------------------------------------------
let CFG = null, VISTA = null;
export async function custom(el, ctx) {
    const fuentes = FUENTES.filter(f => f.req());
    if (!fuentes.length) { el.innerHTML = vacio('Sin datos disponibles', 'Tu rol no tiene módulos con datos para analizar.', 'fa-lock'); return; }
    CFG = { ...FILTROS0(), ...(CFG || lsGet(`metricas.custom.${S.user.uid}`, null) || nueva()) };
    if (!(CFG.fuente === 'cruce' && fuentes.length > 1) && !fuentes.some(f => f.id === CFG.fuente)) CFG = { ...nueva(), fuente: fuentes[0].id, filas: fuentes[0].dims.includes('asesor') ? 'asesor' : 'fecha', medidas: [fuentes[0].medidas[0][0]] };
    let vistas = [];
    try { [vistas] = await Promise.all([listarVistas(), cargarMotivos()]); } catch (e) { console.warn('Vistas', e); }
    if (!ctx.vigente()) return;
    // Cruce: varias bases juntas, emparejadas por lo que va en filas (y columnas): el mismo asesor (por código), la misma fecha, semana, mes o área
    const basesCruce = () => fuentes.filter(x => (CFG.bases || []).includes(x.id));
    const fuenteCruce = () => {
        const bs = basesCruce();
        return { id: 'cruce', lbl: 'Cruce de bases', bases: bs, dims: bs.length ? bs[0].dims.filter(d => bs.every(b => b.dims.includes(d))) : ['fecha'],
            medidas: bs.flatMap(b => b.medidas.map(([k, t, fmt]) => [`${b.id}.${k}`, `${t} (${b.corto})`, fmt, b.id, t])),
            // Cada base se calcula con sus propias filas; si una base no tiene datos en ese grupo, sus valores quedan vacíos (—)
            agg: (rows) => { const o = {}; for (const b of bs) { const sub = rows.filter(r => r._b === b.id); if (!sub.length) continue; const a = b.agg(sub); for (const [k] of b.medidas) o[`${b.id}.${k}`] = a[k]; } return o; } };
    };
    const F = () => CFG.fuente === 'cruce' ? fuenteCruce() : FUENTES.find(f => f.id === CFG.fuente);
    const basesDe = (f) => f.bases || [f];
    const usaAse = () => basesDe(F()).some(b => b.dims.includes('asesor')), usaEmp = () => basesDe(F()).some(b => b.dims.includes('empresa'));
    const conDet = () => basesDe(F()).some(b => b.id === 'det'), conOcultos = () => verTodo() && basesDe(F()).some(b => POR_ASESOR.has(b.ds));
    /** Al pasar al cruce (o cambiar sus bases): filas comunes y al menos un valor de cada base */
    const ajustarCruce = () => {
        if (!CFG.bases?.length) CFG.bases = ['prod', 'notas', 'nps', 'llam'].filter(id => fuentes.some(x => x.id === id));
        const f = fuenteCruce();
        if (!f.dims.includes(CFG.filas)) CFG.filas = f.dims.includes('asesor') ? 'asesor' : f.dims[0] || 'fecha';
        if (CFG.columnas && !f.dims.includes(CFG.columnas)) CFG.columnas = '';
        CFG.medidas = CFG.medidas.filter(k => f.medidas.some(m => m[0] === k));
        for (const b of f.bases) if (!CFG.medidas.some(k => k.startsWith(b.id + '.'))) CFG.medidas.push(`${b.id}.${b.medidas[0][0]}`);
    };
    const conProd = () => basesDe(F()).some(b => b.id === 'prod');
    const hayFiltros = () => CFG.areas.length || CFG.emps.length || CFG.asesores.length || CFG.tipo || CFG.campanas.length || CFG.grupos.length || (conProd() && (CFG.colasDia || []).length) || CFG.ocultos;
    let ASES = new Map();   // asesores del periodo: código → { n: nombre, d: detalle }
    const opt = (lista, sel) => lista.map(([v, t]) => `<option value="${esc(v)}" ${String(sel) === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('');
    const pintarPanel = () => {
        if (CFG.fuente === 'cruce') ajustarCruce();
        const f = F();
        el.innerHTML = `
        <div class="card"><div class="card-h"><div><h3>${VISTA ? esc(VISTA.nombre) : 'Nueva vista'}</h3><div class="sub">${VISTA ? `${VISTA.uid === S.user.uid ? 'Tuya' : 'Compartida por ' + esc(VISTA.autor || '')}${VISTA.compartida ? ' · visible para todos' : ''}` : 'Arma tu tabla y guárdala como vista para volver a usarla'}</div></div>
            <div class="tools">
                <select class="select sm" id="cVista"><option value="">Vistas guardadas…</option>${vistas.map(v => `<option value="${v.id}" ${VISTA?.id === v.id ? 'selected' : ''}>${esc(v.nombre)}${v.uid !== S.user.uid ? ' (compartida)' : ''}</option>`).join('')}</select>
                <button class="btn sm" id="cNueva"><i class="fas fa-plus"></i> Nueva</button>
                <button class="btn sm primary" id="cGuardar"><i class="fas fa-floppy-disk"></i> ${VISTA && (VISTA.uid === S.user.uid || esAdmin()) ? 'Guardar' : 'Guardar como vista'}</button>
                ${VISTA && (VISTA.uid === S.user.uid || esAdmin()) ? '<button class="btn sm ghost" id="cMas" title="Renombrar, compartir o eliminar"><i class="fas fa-ellipsis"></i></button>' : ''}
            </div></div>
            <div class="card-b"><div class="cgrid">
                <div class="fgrp"><label>Datos</label><select class="select sm" id="cFuente">${opt([...fuentes.map(x => [x.id, x.lbl]), ...(fuentes.length > 1 ? [['cruce', 'Cruzar varias bases (match)']] : [])], CFG.fuente)}</select></div>
                <div class="fgrp"><label>Filas</label><select class="select sm" id="cFilas">${opt(f.dims.map(d => [d, DIM[d].lbl]), CFG.filas)}</select></div>
                <div class="fgrp"><label>Columnas (opcional)</label><select class="select sm" id="cCols"><option value="">— Ninguna —</option>${opt(f.dims.filter(d => d !== CFG.filas).map(d => [d, DIM[d].lbl]), CFG.columnas)}</select></div>
                <div class="fgrp"><label>Gráfica</label><select class="select sm" id="cGraf">${opt(GRAFICAS, CFG.grafica)}</select></div>
                <div class="fgrp"><label>Mostrar</label><select class="select sm" id="cLim">${opt(LIMITES, CFG.limite)}</select></div>
                <div class="fgrp"><label>Formato</label><label class="check" style="height:32px"><input type="checkbox" id="cDash" ${CFG.dashboard ? 'checked' : ''}> Tarjetas de totales</label></div>
                <div class="fgrp"><label>Comparativo</label><label class="check" style="height:32px"><input type="checkbox" id="cComp" ${CFG.comparar ? 'checked' : ''}> Contra el periodo anterior</label></div>
                <div class="fgrp"><label>Porcentajes</label><label class="check" style="height:32px"><input type="checkbox" id="cPct" ${CFG.porcentajes ? 'checked' : ''}> ${CFG.columnas ? '% de cada fila' : '% del total'}</label></div>
            </div>
            ${f.bases ? `<div class="fgrp" style="margin-top:14px"><label>Bases a cruzar</label>
                <div class="checks">${fuentes.map(x => `<label class="check"><input type="checkbox" name="cBase" value="${x.id}" ${CFG.bases.includes(x.id) ? 'checked' : ''}> ${esc(x.corto)}</label>`).join('')}</div>
                <div style="display:flex;flex-wrap:wrap;gap:6px 18px;align-items:center;margin-top:8px">
                    <label class="check"><input type="checkbox" id="cMatch" ${CFG.soloMatch ? 'checked' : ''}> Solo filas que aparecen en todas las bases</label>
                    <span class="muted" style="font-size:calc(12.5px * var(--tx, 1))">Se emparejan por lo que elijas en «Filas»${CFG.columnas ? ' y «Columnas»' : ''}: ${esc(DIM[CFG.filas].lbl.toLowerCase())}${CFG.filas === 'asesor' ? ' (por código de Neotel)' : ''}. Es como un BUSCARV entre bases.</span>
                </div></div>` : ''}
            <div class="fgrp" style="margin-top:12px"><label>Valores ${CFG.columnas ? '(con columnas se usa el primero)' : ''}</label>
                ${f.bases ? f.bases.map(b => `<div class="perm-g">${esc(b.corto)}</div><div class="checks">${b.medidas.map(([k, t]) => `<label class="check"><input type="checkbox" name="cMed" value="${b.id}.${k}" ${CFG.medidas.includes(`${b.id}.${k}`) ? 'checked' : ''}> ${esc(t)}</label>`).join('')}</div>`).join('')
                    : `<div class="checks">${f.medidas.map(([k, t]) => `<label class="check"><input type="checkbox" name="cMed" value="${k}" ${CFG.medidas.includes(k) ? 'checked' : ''}> ${esc(t)}</label>`).join('')}</div>`}</div>
            <p class="muted" style="font-size:calc(12px * var(--tx, 1));margin:10px 0 0">Usa el periodo de los filtros de arriba; las áreas, empresas y asesores se eligen en «Filtrar el reporte», junto a los resultados. Los porcentajes y promedios se calculan sobre el total de cada grupo (no se promedian porcentajes).</p>
        </div></div>
        <div class="card cfil"><div class="card-b">
            <div class="cfil-h"><i class="fas fa-filter"></i><b>Filtrar el reporte</b><span class="muted">Periodo: del ${esc(fFecha(ctx.desde))} al ${esc(fFecha(ctx.hasta))} (se cambia arriba)</span></div>
            <div class="cfiltros">
                    <button class="btn sm cf" id="cfAreas"></button>
                    ${usaEmp() && (empresasVisibles().length > 1 || CFG.ocultos) ? '<button class="btn sm cf" id="cfEmps"></button>' : ''}
                    ${usaAse() ? '<button class="btn sm cf" id="cfAses"></button>' : ''}
                    ${conProd() ? '<button class="btn sm cf" id="cfColaDia" title="Cola donde el asesor atendió más entrantes ese día (de Llamadas por agente)"></button>' : ''}
                    ${conDet() ? `<select class="select sm" id="cfTipo">${opt([['', 'Entrantes y salientes'], ['ent', 'Solo entrantes'], ['sal', 'Solo salientes']], CFG.tipo)}</select>
                        ${listaCampanas().length ? '<button class="btn sm cf" id="cfCamp"></button>' : ''}${listaGrupos().length ? '<button class="btn sm cf" id="cfGrp"></button>' : ''}` : ''}
                    ${conOcultos() ? `<label class="check" title="Asesores marcados como ocultos en «Asesores» (team leaders, usuarios de prueba…)"><input type="checkbox" id="cfOcu" ${CFG.ocultos ? 'checked' : ''}> Incluir asesores ocultos</label>` : ''}
                    <button class="btn sm ghost" id="cfQuitar" ${hayFiltros() ? '' : 'hidden'}><i class="fas fa-filter-circle-xmark"></i> Quitar filtros</button>
                </div>
        </div></div>
        <div id="cRes" class="content-in"></div>`;
        const cambio = () => { lsSet(`metricas.custom.${S.user.uid}`, CFG); pintarPanel(); calcular(); };
        // Filtros: se aplican al momento, sin volver a dibujar el panel (la lista abierta sigue en su lugar)
        let espera = null;
        const cambioFiltro = (inmediato = false) => { lsSet(`metricas.custom.${S.user.uid}`, CFG); pintarFiltrosBtn(); clearTimeout(espera); espera = setTimeout(calcular, inmediato ? 0 : 450); };
        const nombres = (vals, dic, todos) => !vals.length ? `<b>${todos}</b>` : vals.length <= 2 ? `<b>${esc(vals.map(dic).join(', '))}</b>` : `<b>${vals.length} elegidos</b>`;
        const pintarFiltrosBtn = () => {
            const b = (id, icon, lbl, html, activo) => { const x = $(id, el); if (x) { x.innerHTML = `<i class="fas ${icon}"></i> ${lbl}: ${html}`; x.classList.toggle('on', activo); } };
            b('#cfAreas', 'fa-layer-group', 'Áreas', nombres(CFG.areas, nombreArea, 'Todas'), CFG.areas.length > 0);
            b('#cfEmps', 'fa-building', 'Empresas', nombres(CFG.emps, nombreEmpresa, 'Todas'), CFG.emps.length > 0);
            b('#cfAses', 'fa-user', 'Asesores', nombres(CFG.asesores.map(x => x.n || x.a), x => x, 'Todos'), CFG.asesores.length > 0);
            b('#cfCamp', 'fa-bullhorn', 'Campañas', nombres(CFG.campanas, campanaDe, 'Todas'), CFG.campanas.length > 0);
            b('#cfColaDia', 'fa-headset', 'Cola atendida', nombres(CFG.colasDia || [], k => DIM.colaDia.txt(k), 'Todas'), (CFG.colasDia || []).length > 0);
            b('#cfGrp', 'fa-users-rectangle', 'Grupos', nombres(CFG.grupos, grupoDe, 'Todos'), CFG.grupos.length > 0);
            const q = $('#cfQuitar', el); if (q) q.hidden = !hayFiltros();
        };
        pintarFiltrosBtn();
        multiSel($('#cfAreas', el), { titulo: 'Áreas', opciones: () => areasVisibles().map(a => [a, nombreArea(a)]), sel: () => CFG.areas, alCambiar: v => { CFG.areas = v; cambioFiltro(); } });
        if ($('#cfEmps', el)) multiSel($('#cfEmps', el), { titulo: 'Empresas', opciones: () => [...empresasVisibles().map(e => [e, nombreEmpresa(e)]), ...(CFG.ocultos && verTodo() ? [['oculto', 'Asesores ocultos']] : [])],
            sel: () => CFG.emps, alCambiar: v => { CFG.emps = v; cambioFiltro(); } });
        if ($('#cfAses', el)) multiSel($('#cfAses', el), { titulo: 'Asesores', buscar: true,
            // Los del periodo (con los filtros de área y empresa) y los ya elegidos aunque no tengan datos en este periodo
            opciones: () => { const m = new Map(ASES); CFG.asesores.forEach(x => { if (!m.has(x.a)) m.set(x.a, { n: x.n || x.a, d: 'sin datos en este periodo' }); });
                return [...m].map(([a, o]) => [a, o.n, o.d || (/^\d+$/.test(a) ? a : '')]).sort((x, y) => x[1].localeCompare(y[1], 'es')); },
            sel: () => CFG.asesores.map(x => x.a),
            alCambiar: v => { const n = new Map([...CFG.asesores.map(x => [x.a, x.n]), ...[...ASES].map(([a, o]) => [a, o.n])]); CFG.asesores = v.map(a => ({ a, n: n.get(a) || a })); cambioFiltro(); } });
        if ($('#cfCamp', el)) multiSel($('#cfCamp', el), { titulo: 'Campañas', opciones: () => listaCampanas(), sel: () => CFG.campanas, alCambiar: v => { CFG.campanas = v.map(Number); cambioFiltro(); } });
        if ($('#cfGrp', el)) multiSel($('#cfGrp', el), { titulo: 'Grupos de Neotel', buscar: true, opciones: () => listaGrupos(), sel: () => CFG.grupos, alCambiar: v => { CFG.grupos = v.map(Number); cambioFiltro(); } });
        if ($('#cfColaDia', el)) multiSel($('#cfColaDia', el), { titulo: 'Cola atendida del día', opciones: () => [...Object.entries(COLA_TXT).map(([k, t]) => [Number(k), t]), [-1, '(sin entrantes atendidas)']],
            sel: () => CFG.colasDia || [], alCambiar: v => { CFG.colasDia = v.map(Number); cambioFiltro(); } });
        if ($('#cfTipo', el)) $('#cfTipo', el).onchange = (e) => { CFG.tipo = e.target.value; cambioFiltro(true); };
        if ($('#cfOcu', el)) $('#cfOcu', el).onchange = (e) => { CFG.ocultos = e.target.checked; if (!CFG.ocultos) CFG.emps = CFG.emps.filter(x => x !== 'oculto'); cambio(); };
        $('#cfQuitar', el).onclick = () => { Object.assign(CFG, FILTROS0()); cambio(); };
        $('#cFuente', el).onchange = (e) => {
            CFG.fuente = e.target.value;
            if (CFG.fuente === 'cruce') { ajustarCruce(); cambio(); return; }
            const nf = FUENTES.find(x => x.id === CFG.fuente);
            if (!nf.dims.includes(CFG.filas)) CFG.filas = nf.dims.includes('asesor') ? 'asesor' : 'fecha';
            if (!nf.dims.includes(CFG.columnas)) CFG.columnas = '';
            CFG.medidas = CFG.medidas.map(m => m.includes('.') && m.startsWith(nf.id + '.') ? m.slice(nf.id.length + 1) : m).filter(m => nf.medidas.some(x => x[0] === m));
            if (!CFG.medidas.length) CFG.medidas = [nf.medidas[0][0]];
            cambio();
        };
        el.querySelectorAll('input[name="cBase"]').forEach(i => i.onchange = () => {
            const sel = [...el.querySelectorAll('input[name="cBase"]:checked')].map(x => x.value);
            if (!sel.length) { i.checked = true; return; }
            CFG.bases = sel; ajustarCruce(); cambio();
        });
        if ($('#cMatch', el)) $('#cMatch', el).onchange = (e) => { CFG.soloMatch = e.target.checked; cambio(); };
        $('#cFilas', el).onchange = (e) => { CFG.filas = e.target.value; if (CFG.columnas === CFG.filas) CFG.columnas = ''; cambio(); };
        $('#cCols', el).onchange = (e) => { CFG.columnas = e.target.value; cambio(); };
        $('#cGraf', el).onchange = (e) => { CFG.grafica = e.target.value; cambio(); };
        $('#cLim', el).onchange = (e) => { CFG.limite = Number(e.target.value); cambio(); };
        $('#cDash', el).onchange = (e) => { CFG.dashboard = e.target.checked; cambio(); };
        $('#cComp', el).onchange = (e) => { CFG.comparar = e.target.checked; cambio(); };
        $('#cPct', el).onchange = (e) => { CFG.porcentajes = e.target.checked; cambio(); };
        el.querySelectorAll('input[name="cMed"]').forEach(i => i.onchange = () => { const s = [...el.querySelectorAll('input[name="cMed"]:checked')].map(x => x.value); if (!s.length) { i.checked = true; return; } CFG.medidas = F().medidas.map(m => m[0]).filter(m => s.includes(m)); cambio(); });
        $('#cVista', el).onchange = (e) => {
            const v = vistas.find(x => x.id === e.target.value); if (!v) return;
            VISTA = v; CFG = { ...nueva(), ...v.config };
            if (!v.config.areas && v.filtros?.area && v.filtros.area !== '*') CFG.areas = [v.filtros.area];
            if (!v.config.emps && v.filtros?.emp && v.filtros.emp !== '*') CFG.emps = [v.filtros.emp];
            lsSet(`metricas.custom.${S.user.uid}`, CFG); aplicarFiltrosVista(v);
        };
        $('#cNueva', el).onclick = () => { VISTA = null; CFG = nueva(); if (!fuentes.some(x => x.id === CFG.fuente)) CFG.fuente = fuentes[0].id; cambio(); };
        $('#cGuardar', el).onclick = () => guardar();
        if ($('#cMas', el)) $('#cMas', el).onclick = () => opciones();
    };
    /** Al abrir una vista con periodo guardado, se aplica a los filtros de arriba */
    const aplicarFiltrosVista = (v) => {
        if (v.filtros && window.metricasFiltros) window.metricasFiltros(v.filtros);
        else { pintarPanel(); calcular(); }
    };
    const guardar = () => {
        const propia = VISTA && (VISTA.uid === S.user.uid || esAdmin());
        modal({
            titulo: propia ? 'Guardar vista' : 'Guardar como vista',
            cuerpo: `<div class="field"><label>Nombre</label><input class="input" id="vn" value="${esc(VISTA?.nombre || '')}" placeholder="Ej.: TMO semanal de ST"></div>
                <label class="check"><input type="checkbox" id="vp" ${VISTA?.filtros ? 'checked' : ''}> Guardar también el periodo de los filtros de arriba</label>
                <p class="muted" style="font-size:calc(12.5px * var(--tx, 1));margin:4px 0 0 26px">Las áreas, empresas y asesores elegidos en «Filtrar el reporte» siempre se guardan con la vista.</p>
                <label class="check" style="margin-top:8px"><input type="checkbox" id="vc" ${VISTA?.compartida ? 'checked' : ''}> Compartir con todos los usuarios (cada quien ve solo los datos que su rol permite)</label>`,
            botones: [{ txt: 'Cancelar' }, ...(propia ? [{ txt: 'Guardar como nueva', accion: (c, m) => grabar(m, false) }] : []), { txt: 'Guardar', cls: 'primary', accion: (c, m) => grabar(m, propia) }]
        });
    };
    const grabar = async (m, actualizar) => {
        const nombre = m.querySelector('#vn').value.trim();
        if (!nombre) { toast('Escribe un nombre para la vista.', 'warn'); return false; }
        const f = S.filtros;
        const data = { nombre, config: { ...CFG }, compartida: m.querySelector('#vc').checked, actualizado: new Date().toISOString(),
            filtros: m.querySelector('#vp').checked ? { modo: f.modo, dia: f.dia, semana: f.semana, mes: f.mes, anio: f.anio, desde: f.desde, hasta: f.hasta, area: f.area, emp: f.emp } : null };
        try {
            if (actualizar) { await updateDoc(doc(db, 'vistas', VISTA.id), data); VISTA = { ...VISTA, ...data }; }
            else { const r = await addDoc(collection(db, 'vistas'), { ...data, uid: S.user.uid, autor: S.perfil?.nombre || '', creado: data.actualizado }); VISTA = { id: r.id, ...data, uid: S.user.uid, autor: S.perfil?.nombre || '' }; }
            vistas = await listarVistas(); toast('Vista guardada.'); pintarPanel(); calcular();
        } catch (e) { console.error(e); toast('No se pudo guardar: ' + e.message, 'error'); return false; }
    };
    const opciones = () => {
        const mm = modal({
            titulo: VISTA.nombre, sub: 'Opciones de la vista',
            cuerpo: '<p style="margin-top:0">Para cambiar el nombre o compartirla usa «Guardar». Eliminarla no borra datos, solo la vista.</p>',
            botones: [{ txt: '<i class="fas fa-trash"></i> Eliminar vista', cls: 'danger', accion: async () => {
                if (!(await confirmar('Eliminar vista', `¿Eliminar <b>${esc(VISTA.nombre)}</b>?`, 'Eliminar', 'danger'))) return false;
                try { await deleteDoc(doc(db, 'vistas', VISTA.id)); VISTA = null; vistas = await listarVistas(); toast('Vista eliminada.'); pintarPanel(); calcular(); } catch (e) { toast(e.message, 'error'); }
            } }, { txt: 'Cerrar' }]
        });
        return mm;
    };
    // -----------------------------------------------------------------
    const calcular = async () => {
        const res = $('#cRes', el); const f = F();
        res.innerHTML = '<div class="card"><div class="card-b"><div class="skeleton" style="height:260px"></div></div></div>';
        let desde = ctx.desde; const hasta = ctx.hasta;
        const bases = basesDe(f);
        // El detalle por llamada es muy grande: con él se miran como máximo 31 días (también en el cruce)
        if (bases.some(b => b.id === 'det')) { const l = new Date(hasta + 'T12:00:00Z'); l.setUTCDate(l.getUTCDate() - 30); const li = l.toISOString().slice(0, 10); if (desde < li) desde = li; }
        const [a0, a1] = periodoAnterior(desde, hasta);
        let SIN_COLA = false;
        const ases = new Set(CFG.asesores.map(x => x.a));
        // Filtros de cada base (las que no tienen empresa o asesor no se filtran por eso)
        const filtroDe = (b) => {
            const emp = b.dims.includes('empresa'), det = b.id === 'det';
            return (r) => (!CFG.areas.length || CFG.areas.includes(r.area)) && (!emp || !CFG.emps.length || CFG.emps.includes(r.emp || 'na'))
                && (!det || ((!CFG.tipo || (CFG.tipo === 'sal') === (r.dir === 1)) && (!CFG.campanas.length || CFG.campanas.includes(r.camp)) && (!CFG.grupos.length || CFG.grupos.includes(r.grp))));
        };
        const leerBase = async (b, d0, d1) => {
            const op = { area: CFG.areas.length === 1 ? CFG.areas[0] : '*', emp: b.dims.includes('empresa') && CFG.emps.length === 1 && CFG.emps[0] !== 'oculto' ? CFG.emps[0] : '*',
                ocultos: CFG.ocultos && verTodo() && POR_ASESOR.has(b.ds), propias: true };
            const rs = await Datos.filas(b.ds, d0, d1, op), fil = filtroDe(b);
            // Productividad: se le pone a cada asesor y día la cola que atendió (de Llamadas por agente) cuando se usa en filas, columnas o filtro
            const colasDia = CFG.colasDia || [];
            if (b.id === 'prod' && (CFG.filas === 'colaDia' || CFG.columnas === 'colaDia' || colasDia.length)) {
                const ll = await Datos.filas('llam', d0, d1, { ...op, emp: '*' }).catch(() => []);
                const m = new Map(ll.map(x => [`${x.a}|${x.fecha}`, x.colaP]));
                SIN_COLA = SIN_COLA || (ll.length > 0 && ll.every(x => x.colaP === undefined));
                rs.forEach(r => { const c = m.get(`${r.a}|${r.fecha}`); r.colaDia = c === undefined || c === null ? -1 : Number(c); });
            }
            return rs.filter(r => { r._b = b.id; return fil(r) && (b.id !== 'prod' || !colasDia.length || colasDia.includes(r.colaDia)); });
        };
        const [, cur, ant] = await Promise.all([cargarMotivos(), Promise.all(bases.map(b => leerBase(b, desde, hasta))), CFG.comparar ? Promise.all(bases.map(b => leerBase(b, a0, a1))) : []]);
        if (!ctx.vigente() || !$('#cRes', el)) return;
        const rows0 = cur.flat(), prev0 = ant.flat();
        // Asesores que se pueden elegir: los que tienen datos en el periodo con los demás filtros
        ASES = new Map();
        for (const r of [...prev0, ...rows0]) if (r.a && r.nombre) NOMBRES.set(r.a, r.nombre);
        if (usaAse()) for (const r of rows0) if (r.a && !ASES.has(r.a)) ASES.set(r.a, { n: NOMBRES.get(r.a) || r.a, d: [nombreArea(r.area), r.emp === 'oculto' ? 'oculto' : '', /^\d+$/.test(r.a) ? r.a : ''].filter(Boolean).join(' · ') });
        const pasa = (r) => !ases.size || !r.a || ases.has(r.a) || !basesDe(f).find(b => b.id === r._b)?.dims.includes('asesor');
        const rows = rows0.filter(pasa), prevRows = prev0.filter(pasa);
        if (!rows.length) { res.innerHTML = vacio('No hay datos con esta selección', hayFiltros() ? 'Revisa «Filtrar el reporte» o prueba con otro periodo.' : 'Prueba con otro periodo o fuente de datos.', 'fa-table-cells'); return; }
        const dF = DIM[CFG.filas], dC = CFG.columnas ? DIM[CFG.columnas] : null;
        const meds = f.medidas.filter(m => CFG.medidas.includes(m[0]));
        let total = f.agg(rows); const comp = CFG.comparar && prevRows.length > 0; let totalA = comp ? f.agg(prevRows) : {};
        let grupos = [...agrupar(rows, dF.fn)].map(([k, v]) => ({ k, etiqueta: dF.txt(k), filas: v, ...f.agg(v) }));
        // Cruce con «Solo filas que aparecen en todas las bases»: como un BUSCARV que descarta lo que no encontró
        if (f.bases && CFG.soloMatch) {
            grupos = grupos.filter(g => f.bases.every(b => g.filas.some(r => r._b === b.id)));
            const claves = new Set(grupos.map(g => g.k));
            total = f.agg(grupos.flatMap(g => g.filas)); if (comp) totalA = f.agg(prevRows.filter(r => claves.has(dF.fn(r))));
            if (!grupos.length) { res.innerHTML = vacio('Ninguna fila aparece en todas las bases', 'Quita «Solo filas que aparecen en todas las bases» o cambia las bases a cruzar.', 'fa-code-merge'); return; }
        }
        const m0 = meds[0][0];
        grupos.sort(dF.tiempo ? (a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0) : (a, b) => (b[m0] ?? -Infinity) - (a[m0] ?? -Infinity));
        if (CFG.limite && !dF.tiempo) grupos = grupos.slice(0, CFG.limite);
        // Periodo anterior: mismo valor de la fila (asesor, área…) o, en filas de tiempo, la posición equivalente
        if (comp) {
            const prevG = [...agrupar(prevRows, dF.fn)].map(([k, v]) => ({ k, ...f.agg(v) }));
            if (dF.tiempo && CFG.filas !== 'diaSem' && CFG.filas !== 'hora') { prevG.sort((a, b) => (a.k < b.k ? -1 : 1)); grupos.forEach((g, i) => { g.ant = prevG[i] || null; }); }
            else { const m = new Map(prevG.map(x => [x.k, x])); grupos.forEach(g => { g.ant = m.get(g.k) || null; }); }
        }
        let colsVal = [];
        if (dC) {
            colsVal = [...new Set(rows.map(dC.fn))].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
            if (colsVal.length > 40) colsVal = colsVal.slice(0, 40);
            for (const g of grupos) { const sub = agrupar(g.filas, dC.fn); g.c = {}; for (const cv of colsVal) { const v = sub.get(cv); g.c[cv] = v ? f.agg(v)[m0] : null; } }
        }
        // Tarjetas
        let html = '';
        if (comp) html += `<p class="muted" style="font-size:calc(12.5px * var(--tx, 1));margin:0">Comparado con el periodo anterior: del ${esc(fFecha(a0))} al ${esc(fFecha(a1))}.</p>`;
        if (CFG.dashboard) html += `<div class="grid k4">${meds.slice(0, 8).map(([k, t, fmt]) => kpi({ lbl: t, valor: total[k], fmt, anterior: comp ? totalA[k] : null, mejor: menorMejor(k) ? -1 : 1,
            nota: comp && ok(totalA[k]) ? `Antes: ${fmt(totalA[k])}` : '' })).join('')}</div>`;
        const titulo = dC ? `${meds[0][1]} por ${dF.lbl.toLowerCase()} y ${dC.lbl.toLowerCase()}` : `${meds.map(m => m[1]).join(', ')} por ${dF.lbl.toLowerCase()}`;
        // Con muchos nombres (asesores, motivos…) las barras van horizontales para que se lean completos
        const nG = grupos.length, horizAuto = CFG.grafica === 'bar' && !dF.tiempo && nG > 8, horizG = CFG.grafica === 'barh' || horizAuto;
        const nSer = dC ? Math.min(colsVal.length, 9) : Math.max(1, meds.length);
        const alto = horizG ? Math.max(280, Math.min(nG, 50) * (nSer > 1 && !dC ? 22 + 14 * Math.min(nSer, 4) : 34) + 80) : 380;
        if (CFG.grafica !== 'none') html += `<div class="card"><div class="card-h"><div><h3>${esc(titulo)}</h3><div class="sub">Del ${esc(fFecha(desde))} al ${esc(fFecha(hasta))}</div></div></div><div class="card-b"><div class="chart-box" style="height:${alto}px"><canvas id="cG"></canvas></div></div></div>`;
        html += `<div class="card"><div class="card-h"><div><h3>Tabla</h3><div class="sub">${esc(f.bases ? 'Cruce: ' + f.bases.map(b => b.corto).join(' + ') : f.lbl)} · ${fInt(rows.length)} registros</div></div></div><div class="card-b"><div id="cT"></div></div></div>`;
        if (SIN_COLA) html = `<div class="alert warn" style="margin-bottom:12px"><i class="fas fa-circle-info"></i> La cola atendida se llena con la próxima sincronización completa de las bases (Ajustes › Fuentes › Sincronizar). Mientras tanto aparece como «sin entrantes atendidas».</div>` + html;
        res.innerHTML = html;
        // Gráfica
        let fuera = 0;
        if (CFG.grafica !== 'none') {
            const horiz = horizG, tipo = horiz ? 'bar' : CFG.grafica;
            let datasets, ejes = {};
            const esPct = (fmt) => fmt === fPct;
            // Tiempos (h:mm o m:ss): el eje se lee igual que la tabla, no en segundos
            const ejeTiempo = (fmt, max) => {
                if (fmt !== fHM && fmt !== fMS) return {};
                const pasos = fmt === fHM ? [300, 600, 900, 1800, 3600, 7200, 14400, 28800, 86400] : [15, 30, 60, 120, 300, 600, 1800];
                const paso = pasos.find(x => (max || 0) / x <= 8) || pasos[pasos.length - 1];
                return { ticks: { stepSize: paso, callback: v => fmt(v) } };
            };
            if (dC) {
                const series = colsVal.slice(0, 9);
                const f0 = meds[0][2]; datasets = series.map((cv, i) => ({ label: dC.txt(cv), data: grupos.map(g => g.c[cv]), backgroundColor: SERIE[i % SERIE.length], borderColor: SERIE[i % SERIE.length], tension: .3, pointRadius: 2, fmtEtiqueta: f0 === fPct ? (v => Math.round(v * 100) + '%') : f0 === fMS ? fMS : f0 === fHM ? fHM : undefined }));
                ejes[horiz ? 'x' : 'y'] = esPct(meds[0][2]) ? ejePct({ max: undefined }) : { beginAtZero: true, ...ejeTiempo(meds[0][2], Math.max(0, ...grupos.flatMap(g => colsVal.slice(0, 9).map(cv => ok(g.c[cv]) ? g.c[cv] : 0)))) };
            } else {
                // Solo se grafican valores del mismo tipo que el primero (todos %, todos cantidades o todos tiempos); el resto queda en la tabla
                const fam = (fm) => fm === fPct ? 'pct' : (fm === fMS || fm === fHM) ? 'tiempo' : (fm === fNota || fm === fNps) ? 'puntos' : 'n';
                const dos = meds.filter(x => fam(x[2]) === fam(meds[0][2])).slice(0, 4);
                fuera = meds.length - dos.length;
                const pctPrin = esPct(dos[0][2]);
                // Un valor mucho más chico que el primero (p. ej. llamadas por hora junto a llamadas) va en su propio eje para que se vea
                const maxDe = (k) => Math.max(0, ...grupos.map(g => ok(g[k]) ? Math.abs(g[k]) : 0));
                const max0 = maxDe(dos[0][0]);
                datasets = dos.map(([k, t, fmt], i) => {
                    const otroEje = i > 0 && max0 > 0 && maxDe(k) < max0 * 0.15;
                    return { label: t, data: grupos.map(g => ok(g[k]) ? (fmt === fMS || fmt === fHM ? Math.round(g[k]) : g[k]) : null), backgroundColor: SERIE[i], borderColor: SERIE[i], borderRadius: 4, tension: .3, pointRadius: 3,
                        [horiz ? 'xAxisID' : 'yAxisID']: otroEje ? 'y2' : (horiz ? 'x' : 'y'), fmtEtiqueta: (fmt === fInt && CFG.porcentajes && total[k]) ? (v => `${Math.round(v).toLocaleString('es-GT')} (${Math.round(v / total[k] * 100)}%)`) : fmt === fPct ? (v => Math.round(v * 100) + '%') : fmt === fMS ? fMS : fmt === fHM ? fHM : fmt === fNota ? fNota : fmt === fNps ? fNps : undefined };
                });
                if (comp) {
                    const [k, t, fmt] = dos[0];
                    datasets.push({ label: `${t} (periodo anterior)`, data: grupos.map(g => ok(g.ant?.[k]) ? (fmt === fMS || fmt === fHM ? Math.round(g.ant[k]) : g.ant[k]) : null), backgroundColor: '#cbd5e1', borderColor: '#94a3b8', borderDash: [5, 4], borderRadius: 4, tension: .3, pointRadius: 3,
                        [horiz ? 'xAxisID' : 'yAxisID']: horiz ? 'x' : 'y', fmtEtiqueta: (fmt === fInt && CFG.porcentajes && totalA[k]) ? (v => `${Math.round(v).toLocaleString('es-GT')} (${Math.round(v / totalA[k] * 100)}%)`) : datasets[0].fmtEtiqueta, order: 5 });
                }
                ejes[horiz ? 'x' : 'y'] = pctPrin ? ejePct({ max: undefined }) : { beginAtZero: true, ...ejeTiempo(dos[0][2], Math.max(max0, ...(comp ? grupos.map(g => ok(g.ant?.[dos[0][0]]) ? g.ant[dos[0][0]] : 0) : []))) };
                if (datasets.some(d => d.yAxisID === 'y2' || d.xAxisID === 'y2')) ejes.y2 = { position: horiz ? 'top' : 'right', axis: horiz ? 'x' : 'y', beginAtZero: true, grid: { drawOnChartArea: false }, ...(pctPrin ? ejePct({ max: undefined }) : {}) };
            }
            const fmtTip = (c) => { const fmt = dC ? meds[0][2] : (meds[c.datasetIndex] || meds[0])[2] || fInt; const v = horiz ? c.parsed.x : c.parsed.y; return `${c.dataset.label}: ${fmt(v)}`; };
            if (fuera) {
                const otros = meds.filter(x => !datasets.some(d => d.label === x[1])).map(x => `«${esc(x[1])}»`);
                document.getElementById('cG').closest('.card-b').insertAdjacentHTML('beforeend', `<p class="muted" style="font-size:calc(14px * var(--tx, 1));margin:10px 0 0">${otros.join(', ')} ${otros.length === 1 ? 'se mide distinto' : 'se miden distinto'}, por eso ${otros.length === 1 ? 'está' : 'están'} solo en la tabla.</p>`);
            }
            const etiquetas = grupos.map(g => String(g.etiqueta)), cortas = CFG.filas === 'asesor' ? nombresCortos(etiquetas) : etiquetas;
            grafica(document.getElementById('cG'), {
                type: tipo, data: { labels: cortas, datasets },
                options: { indexAxis: horiz ? 'y' : 'x', spanGaps: true, interaction: { mode: 'index', intersect: false },
                    scales: { ...ejes, [horiz ? 'y' : 'x']: { grid: { display: false }, ticks: { autoSkip: !horiz, font: LETRA_EJE,
                        callback: function (v) { const t = this.getLabelForValue(v); return t.length > 42 ? t.slice(0, 40) + '…' : t; } } } },
                    plugins: { tooltip: { callbacks: { title: it => etiquetas[it[0].dataIndex], label: fmtTip } } } }
            });
        }
        // Tabla
        const colsT = [{ k: 'etiqueta', lbl: dF.lbl, first: true, ...(dF.tiempo ? { exp: g => g.etiqueta } : {}) }];
        const conPct = CFG.porcentajes;
        if (dC) {
            const f0 = meds[0][2], pctFila = conPct && esConteo(f0);
            colsVal.forEach(cv => colsT.push({ k: 'c_' + cv, lbl: String(dC.txt(cv)), cls: 'r', fmt: f0,
                ...(pctFila ? { html: g => ok(g['c_' + cv]) ? `${f0(g['c_' + cv])}<br><small class="muted">${fPct(g[m0] ? g['c_' + cv] / g[m0] : null)}</small>` : '—', exp: g => g['c_' + cv] } : {}) }));
            colsT.push({ k: m0, lbl: 'Total', cls: 'r', fmt: f0 });
            if (conPct && esConteo(f0)) colsT.push({ k: 'pt_' + m0, lbl: '% del total', cls: 'r', fmt: fPct });
            if (comp) { colsT.push({ k: 'a_' + m0, lbl: 'Total anterior', cls: 'r', fmt: f0 }); colsT.push({ k: 'v_' + m0, lbl: 'Variación', cls: 'r', html: g => varHtml(m0, variacion(m0, f0, g[m0], g['a_' + m0])), exp: g => variacion(m0, f0, g[m0], g['a_' + m0]).txt }); }
        } else meds.forEach(([k, t, fmt]) => {
            colsT.push({ k, lbl: t, cls: 'r', fmt });
            if (conPct && esConteo(fmt)) colsT.push({ k: 'pt_' + k, lbl: `% ${t.charAt(0).toLowerCase()}${t.slice(1)}`, cls: 'r', fmt: fPct, titulo: 'Participación sobre el total' });
            if (comp) {
                colsT.push({ k: 'a_' + k, lbl: `${t} anterior`, cls: 'r', fmt });
                colsT.push({ k: 'v_' + k, lbl: 'Variación', cls: 'r', html: g => varHtml(k, variacion(k, fmt, g[k], g['a_' + k])), exp: g => variacion(k, fmt, g[k], g['a_' + k]).txt });
            }
        });
        const ponerExtras = (o, base, ant) => meds.forEach(([k]) => { o['pt_' + k] = ok(base[k]) && total[k] ? base[k] / total[k] : null; o['a_' + k] = ant ? ant[k] : null; });
        const filasT = grupos.map(g => { const o = { ...g }; if (dC) colsVal.forEach(cv => { o['c_' + cv] = g.c[cv]; }); ponerExtras(o, g, g.ant); delete o.filas; delete o.ant; return o; });
        const tot = { etiqueta: 'Total', ...total }; ponerExtras(tot, total, comp ? totalA : null);
        if (dC) { const sub = agrupar(rows, dC.fn); colsVal.forEach(cv => { tot['c_' + cv] = sub.get(cv) ? f.agg(sub.get(cv))[m0] : null; }); }
        tabla(document.getElementById('cT'), colsT, { filas: filasT, total: tot, buscar: ['etiqueta'], exportar: VISTA?.nombre || 'Análisis personalizado', hoja: 'Datos', filasMax: 500 });
    };
    pintarPanel();
    calcular();
}
