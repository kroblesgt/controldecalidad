// =====================================================================
// Métricas Call Center · páginas de análisis
// Resumen, Llamadas y servicio, Productividad, Notas de calidad, NPS y FRC, Desempeño por asesor.
// =====================================================================
import {
    S, esc, ok, iniciales, redondear, fInt, fDec, fPct, fMS, fHM, fNota, fNps, fFecha,
    periodos, clavePeriodo, etiquetaPeriodo, detallePeriodo, periodoAnterior, diasEntre, diaSemana, DIAS_L,
    puede, todasEmpresas, areasVisibles, nombreArea, nombreEmpresa, esAdmin, puedeSincronizar, puedeExportar,
    meta, estado, metaTexto, Agg, agrupar, Datos, kpi, vacio, tabla, exportarExcel, modal,
    grafica, COLOR, SERIE, ejePct, db, verNS, selectorColumnas, nombresCortos, LETRA_EJE, lineaMeta, escalaTexto, areasFiltro, MODULOS, puedeVerModulo
} from './core.js';
import { doc, getDoc } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

// ---------------------------------------------------------------------
// Piezas comunes
// ---------------------------------------------------------------------
/** Horarios asignados (versiones del «Horario de personal» con la fecha desde la que rigen). null si no hay permiso. */
let horCache = null;
async function horariosAsignados() {
    const v = S.manifest?.ultimo?.fecha || '';
    if (horCache && horCache.v === v) return horCache.snaps;
    try {
        const d = await getDoc(doc(db, 'config', 'horarios'));
        const snaps = (d.exists() ? d.data().snaps || [] : []).map(x => ({ desde: x.desde, asesores: JSON.parse(x.json || '{}') })).sort((a, b) => a.desde.localeCompare(b.desde));
        horCache = { v, snaps }; return snaps;
    } catch (e) { if (e?.code !== 'permission-denied') console.warn(e); horCache = { v, snaps: null }; return null; }
}
/** Versión del horario vigente en una fecha. */
const horarioEn = (snaps, f) => { let s = null; for (const x of snaps || []) if (x.desde <= f) s = x; return s || (snaps || [])[0] || null; };
const hhmm = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
/** Celda de un día: turno y almuerzo; null = descanso. */
const celdaTurno = (d) => !d ? '<span class="muted">Descanso</span>'
    : `<b>${hhmm(d[0])} – ${hhmm(d[1])}</b>${d[2] >= 0 ? `<small class="muted" style="display:block">Almuerzo ${hhmm(d[2])} – ${hhmm(d[3])}</small>` : ''}`;
const textoTurno = (d) => !d ? 'Descanso' : `${hhmm(d[0])} – ${hhmm(d[1])}${d[2] >= 0 ? ` (almuerzo ${hhmm(d[2])} – ${hhmm(d[3])})` : ''}`;
/** Horas programadas en la semana (sin el almuerzo). */
const horasSemana = (dias) => (dias || []).reduce((t, d) => t + (d ? d[1] - d[0] - (d[2] >= 0 ? d[3] - d[2] : 0) : 0), 0) / 60;
const DIAS_C = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const card = (titulo, sub = '', cuerpo = '', tools = '') => `<div class="card"><div class="card-h"><div><h3>${esc(titulo)}</h3>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div>${tools ? `<div class="tools">${tools}</div>` : ''}</div><div class="card-b">${cuerpo}</div></div>`;
const canvas = (id, cls = '') => `<div class="chart-box ${cls}"><canvas id="${id}"></canvas></div>`;
const opts = (ctx) => ({ area: ctx.area, emp: ctx.emp });
const sinDatos = (que) => vacio('Todavía no hay datos de ' + que,
    puedeSincronizar() ? 'Sincroniza los archivos de Excel en <a href="#/fuentes">Fuentes de datos</a>.' : 'Cuando el administrador sincronice los archivos, aparecerán aquí.', 'fa-database');
const sinPeriodo = () => vacio('No hay datos en este periodo', 'Prueba con otro rango de fechas, área o empresa.', 'fa-calendar-xmark');
const hayParticiones = (ds) => Object.values(S.manifest?.parts || {}).some(p => p.ds === ds);
/** Agrupa filas por periodo y calcula con fn. */
const porPeriodo = (rows, gran, fn) => { const g = agrupar(rows, r => clavePeriodo(r.fecha, gran)); return new Map([...g].map(([k, v]) => [k, fn(v)])); };
/** Granularidad de tendencias de calidad y NPS (por día es demasiado variable). */
const granTendencia = (ctx) => ctx.gran === 'dia' ? (diasEntre(ctx.desde, ctx.hasta) > 120 ? 'mes' : 'semana') : ctx.gran;
const nombreCol = (f) => `<span class="name">${esc(f.nombre)}<small>${esc([nombreArea(f.area), f.emp ? nombreEmpresa(f.emp) : ''].filter(Boolean).join(' · '))}</small></span>`;
const chipEst = (est, txt) => `<span class="chip ${est || ''}">${esc(txt)}</span>`;
const tipLabel = (fmt) => (c) => `${c.dataset.label}: ${fmt(c.parsed.y ?? c.parsed.x)}`;
/** NPS y FRC por asesor solo se evalúan con suficientes encuestas. */
const npsEval = (x, area) => x && x.resp >= (meta('minEncuestas') || 1) ? estado('nps', x.nps, area) : null;
const frcEval = (x, area) => x && (x.si + x.no) >= (meta('minEncuestas') || 1) ? estado('frc', x.frc, area) : null;
/** ¿El NPS del área se calcula con todas las encuestas de la cola? Solo si se ven todas las empresas. */
const npsDeArea = (ctx) => todasEmpresas() && ctx.emp === '*';


/**
 * Gráfica de nivel de servicio en porcentajes: barras de % Atención, % Servicio (15 s y/o 20 s según el filtro) y % Abandono,
 * con la meta de servicio como línea. Las cantidades van en la tabla de abajo.
 */
const fPctE = (v) => `${(Math.round(v * 1000) / 10).toLocaleString('es-GT', { minimumFractionDigits: 1 })}%`;
/** Metas de atención, servicio (15 s y/o 20 s, juntas si son iguales) y abandono, cada una del color de su barra. */
function metasServicio(n, ar, eje) {
    const op = (nombre, color) => ({ nombre, color, ...(eje ? { eje } : {}) });
    const s15 = verNS('15') ? meta('servicio', ar) : null, s20 = verNS('20') ? meta('servicio20', ar) : null;
    const serv = ok(s15) && ok(s20) && s15 === s20 ? lineaMeta('servicio', ar, n, op('de servicio 15 y 20 s', 'rgba(47,125,79,.85)'))
        : [...(ok(s15) ? lineaMeta('servicio', ar, n, op('de servicio 15 s', 'rgba(47,125,79,.85)')) : []), ...(ok(s20) ? lineaMeta('servicio20', ar, n, op('de servicio 20 s', 'rgba(0,128,198,.85)')) : [])];
    return eje ? serv : [...lineaMeta('atencion', ar, n, op('de atención', 'rgba(27,63,134,.8)')), ...serv, ...lineaMeta('abandono', ar, n, op('de abandono', 'rgba(179,38,30,.8)'))];
}
function graficaServicio(canvas, ks, gran, m, m20, ar) {
    // En pantallas angostas la gráfica se desliza de lado para que cada barra conserve su número
    const nBarras = 2 + (verNS('15') ? 1 : 0) + (verNS('20') ? 1 : 0), box = canvas?.parentElement, ancho = ks.length * (nBarras * 34 + 28);
    if (box && box.clientWidth < ancho) {
        const w = document.createElement('div'); w.className = 'chart-scroll';
        box.parentNode.insertBefore(w, box); w.appendChild(box); box.style.width = ancho + 'px';
        w.insertAdjacentHTML('beforebegin', '<p class="legend-note" style="margin:0 0 6px">Desliza la gráfica hacia los lados para ver todos los días.</p>');
    }
    // Cada indicador lleva su meta en la leyenda y una raya punteada sobre cada barra (solo el nivel de servicio elegido)
    const conMeta = (k, nombre, extra) => { const v = meta(k, ar), def = { servicio: 1, servicio20: 1, atencion: 1, abandono: -1 }[k];
        return { ...extra, nombre, label: ok(v) ? `${nombre} (meta ${def < 0 ? '≤' : '≥'} ${fPct(v, 0)})` : nombre, ...(ok(v) ? { meta: v } : {}) }; };
    return grafica(canvas, {
        type: 'bar',
        data: { labels: ks.map(k => etiquetaPeriodo(k, gran)), datasets: [
            conMeta('atencion', '% Atención', { data: ks.map(k => m.get(k)?.atencion ?? null), backgroundColor: COLOR.azul, borderRadius: 4, fmtEtiqueta: fPctE }),
            ...(verNS('15') ? [conMeta('servicio', '% Servicio 15 s', { data: ks.map(k => m.get(k)?.servicio ?? null), backgroundColor: COLOR.verde, borderRadius: 4, fmtEtiqueta: fPctE })] : []),
            ...(verNS('20') ? [conMeta('servicio20', '% Servicio 20 s', { data: ks.map(k => m20.get(k)?.servicio20 ?? null), backgroundColor: COLOR.teal, borderRadius: 4, fmtEtiqueta: fPctE })] : []),
            conMeta('abandono', '% Abandono', { data: ks.map(k => m.get(k)?.abandono ?? null), backgroundColor: COLOR.rojo, borderRadius: 4, fmtEtiqueta: fPctE, colorMeta: '#8F1F18' })
        ] },
        options: { layout: { padding: { top: 24 } }, interaction: { mode: 'index', intersect: false }, datasets: { bar: { categoryPercentage: .8, barPercentage: .94 } },
            scales: { x: { grid: { display: false }, ticks: { font: { size: 14, weight: '600' } } }, y: ejePct({ max: 1.05, ticks: { callback: v => v <= 1 ? Math.round(v * 100) + '%' : '' } }) },
            plugins: { tooltip: { callbacks: { title: it => detallePeriodo(ks[it[0].dataIndex], gran), label: c => `${c.dataset.nombre || c.dataset.label}: ${fPct(c.parsed.y)}${typeof c.dataset.meta === 'number' ? ` (meta ${fPct(c.dataset.meta, 0)})` : ''}`,
                afterBody: it => { const x = m.get(ks[it[0].dataIndex]); return x ? [`Entrantes: ${fInt(x.tot)} · Atendidas: ${fInt(x.at)} · Abandonadas: ${fInt(x.aband)}`] : []; } } } } }
    });
}
/** Tabla de cantidades y porcentajes por periodo, para acompañar la gráfica de servicio. */
function tablaServicio(cont, ks, gran, m, m20, ar, exportar) {
    const filas = ks.filter(k => m.has(k)).map(k => ({ k, periodo: detallePeriodo(k, gran), ...m.get(k), servicio20: m20.get(k)?.servicio20 ?? null, ns20: m20.get(k)?.ns ?? null }));
    const tot = filas.reduce((a, f) => { a.tot += f.tot; a.at += f.at; a.aband += f.aband; a.ns += f.ns || 0; if (f.ns20 != null) a.ns20 = (a.ns20 || 0) + f.ns20; return a; }, { tot: 0, at: 0, aband: 0, ns: 0, ns20: null });
    tabla(cont, [
        { k: 'k', lbl: gran === 'dia' ? 'Día' : gran === 'semana' ? 'Semana' : 'Mes', first: true, html: f => esc(f.k === 'Total' ? 'Total' : detallePeriodo(f.k, gran)), exp: f => f.periodo },
        { k: 'tot', lbl: 'Entrantes', cls: 'r', fmt: fInt },
        { k: 'at', lbl: 'Atendidas', cls: 'r', fmt: fInt },
        ...(verNS('15') ? [{ k: 'ns', lbl: 'Atendidas en 15 s', cls: 'r', fmt: fInt, titulo: 'Llamadas contestadas en 15 segundos o menos' }] : []),
        ...(verNS('20') ? [{ k: 'ns20', lbl: 'Atendidas en 20 s', cls: 'r', fmt: fInt, titulo: 'Llamadas contestadas en 20 segundos o menos' }] : []),
        { k: 'aband', lbl: 'Abandonadas', cls: 'r', fmt: fInt },
        { k: 'atencion', lbl: '% Atención', cls: 'r', fmt: fPct, est: f => estado('atencion', f.atencion, ar) },
        ...(verNS('15') ? [{ k: 'servicio', lbl: '% Servicio 15 s', cls: 'r', fmt: fPct, est: f => estado('servicio', f.servicio, ar) }] : []),
        ...(verNS('20') ? [{ k: 'servicio20', lbl: '% Servicio 20 s', cls: 'r', fmt: fPct, est: f => estado('servicio20', f.servicio20, ar) }] : []),
        { k: 'abandono', lbl: '% Abandono', cls: 'r', fmt: fPct, est: f => estado('abandono', f.abandono, ar) }
    ], { filas, orden: { k: 'k', dir: 1 }, exportar, hoja: 'Servicio', total: { k: 'Total', periodo: 'Total', ...tot, atencion: tot.tot ? tot.at / tot.tot : null,
        servicio: filas.reduce((a, f) => a + f.ns, 0) / (tot.tot || 1), servicio20: (() => { let n = 0, t = 0; for (const k of ks) { const x = m20.get(k); if (x) { n += x.ns; t += x.tot; } } return t ? n / t : null; })(), abandono: tot.tot ? tot.aband / tot.tot : null } });
}

// =====================================================================
// RESUMEN
// =====================================================================
export async function resumen(el, ctx) {
    const vm = puede('metricas') && todasEmpresas(), vp = puede('productividad') || puede('desempeno'),
        vn = puede('notas') || puede('desempeno'), vs = puede('nps') || puede('desempeno');
    const [a0, a1] = periodoAnterior(ctx.desde, ctx.hasta), o = opts(ctx);
    const dsNps = npsDeArea(ctx) ? 'npsa' : 'nps';
    const L = (ds, cond, d, h) => cond ? Datos.filas(ds, d, h, o) : Promise.resolve([]);
    const [colas, colasA, c20, c20A, prod, prodA, notas, notasA, nps, npsA] = await Promise.all([
        L('colas', vm, ctx.desde, ctx.hasta), L('colas', vm, a0, a1), L('c20', vm, ctx.desde, ctx.hasta), L('c20', vm, a0, a1),
        L('prod', vp, ctx.desde, ctx.hasta), L('prod', vp, a0, a1), L('notas', vn, ctx.desde, ctx.hasta), L('notas', vn, a0, a1),
        L(dsNps, vs, ctx.desde, ctx.hasta), L(dsNps, vs, a0, a1)
    ]);
    if (!ctx.vigente()) return;
    if (!Object.keys(S.manifest?.parts || {}).length) { el.innerHTML = sinDatos('ningún reporte'); return; }
    const C = Agg.colas(colas), CA = Agg.colas(colasA), C20 = Agg.c20(c20), C20A = Agg.c20(c20A);
    const P = Agg.prod(prod), PA = Agg.prod(prodA), N = Agg.notas(notas), NA = Agg.notas(notasA), Q = Agg.nps(nps), QA = Agg.nps(npsA);
    const ar = ctx.area;
    const tarjetas = [];
    if (vm) tarjetas.push(
        kpi({ lbl: 'Llamadas entrantes', icon: 'fa-phone', valor: C.tot || null, anterior: CA.tot || null, nota: `${fInt(C.at)} atendidas` }),
        ...(verNS('15') ? [kpi({ lbl: '% Servicio (15 s)', icon: 'fa-gauge-high', valor: C.servicio, anterior: CA.servicio, fmt: fPct, est: estado('servicio', C.servicio, ar), metaTxt: metaTexto('servicio', ar, fPct) })] : []),
        ...(verNS('20') ? [kpi({ lbl: '% Servicio (20 s)', icon: 'fa-gauge', valor: C20.servicio20, anterior: C20A.servicio20, fmt: fPct, est: estado('servicio20', C20.servicio20, ar), metaTxt: metaTexto('servicio20', ar, fPct) })] : []),
        kpi({ lbl: '% Abandono', icon: 'fa-phone-slash', valor: C.abandono, anterior: CA.abandono, fmt: fPct, mejor: -1, est: estado('abandono', C.abandono, ar), metaTxt: metaTexto('abandono', ar, fPct) }));
    if (vp) tarjetas.push(
        kpi({ lbl: 'Llamadas por hora', icon: 'fa-headset', valor: P.lph, anterior: PA.lph, fmt: v => fDec(v, 1), est: estado('lph', P.lph, ar), metaTxt: metaTexto('lph', ar, v => fDec(v, 1)), nota: `${fInt(new Set(prod.map(r => r.a)).size)} asesores` }),
        kpi({ lbl: 'TMO', icon: 'fa-stopwatch', valor: P.tmo, anterior: PA.tmo, fmt: fMS, mejor: -1, est: estado('tmo', P.tmo, ar), metaTxt: metaTexto('tmo', ar, fMS) }));
    if (vn) tarjetas.push(kpi({ lbl: 'Nota de calidad', icon: 'fa-star', valor: N.nota, anterior: NA.nota, fmt: fNota, est: estado('nota', N.nota, ar), metaTxt: `Verde ≥ ${meta('nota', ar)}`, nota: `${fInt(N.n)} llamadas evaluadas` }));
    if (vs) tarjetas.push(
        kpi({ lbl: 'NPS', icon: 'fa-face-smile', valor: Q.nps, anterior: QA.nps, fmt: fNps, est: estado('nps', Q.nps, ar), metaTxt: metaTexto('nps', ar, fNps), nota: `${fInt(Q.resp)} respuestas` }),
        kpi({ lbl: 'FRC', icon: 'fa-circle-check', valor: Q.frc, anterior: QA.frc, fmt: fPct, est: estado('frc', Q.frc, ar), metaTxt: metaTexto('frc', ar, fPct) }));
    const g2 = granTendencia(ctx);
    const multiArea = ctx.area === '*' && areasFiltro().length > 1;
    el.innerHTML = `
        <div class="grid k4">${tarjetas.join('')}</div>
        <div class="grid">
            ${vm ? card('Llamadas y nivel de servicio', `% por ${ctx.gran === 'dia' ? 'día' : ctx.gran}; las cantidades están en la tabla`, colas.length ? `${canvas('gLlam', 'lg')}<div id="tLlam" style="margin-top:14px"></div>` : sinPeriodo()) : ''}
            ${vn || vs ? card('Calidad y satisfacción', `Por ${g2}`, notas.length || nps.length ? canvas('gCal') : sinPeriodo()) : ''}
        </div>
        ${multiArea ? card('Comparativo por área', 'Mismo periodo; la comparación con el periodo anterior está en las tarjetas', '<div id="tArea"></div>') : ''}
        ${!vm && vp ? card('Llamadas por hora del equipo', `Por ${ctx.gran === 'dia' ? 'día' : ctx.gran}`, prod.length ? canvas('gProd') : sinPeriodo()) : ''}`;
    if (vm && colas.length) {
        const ks = periodos(ctx.desde, ctx.hasta, ctx.gran), m = porPeriodo(colas, ctx.gran, Agg.colas), m20r = porPeriodo(c20, ctx.gran, Agg.c20);
        graficaServicio(document.getElementById('gLlam'), ks, ctx.gran, m, m20r, ctx.area);
        tablaServicio(document.getElementById('tLlam'), ks, ctx.gran, m, m20r, ctx.area, 'Llamadas y nivel de servicio');
    }
    if ((vn || vs) && (notas.length || nps.length)) {
        const ks = periodos(ctx.desde, ctx.hasta, g2), mn = porPeriodo(notas, g2, Agg.notas), mq = porPeriodo(nps, g2, Agg.nps);
        const ds = [];
        if (vn) ds.push({ label: 'Nota de calidad', data: ks.map(k => mn.get(k)?.nota ?? null), borderColor: COLOR.azul, backgroundColor: COLOR.azul, tension: .3, yAxisID: 'y' });
        if (vs) ds.push({ label: 'NPS', data: ks.map(k => mq.get(k)?.nps ?? null), borderColor: COLOR.naranja, backgroundColor: COLOR.naranja, tension: .3, yAxisID: 'y' },
            { label: 'FRC', data: ks.map(k => mq.get(k)?.frc ?? null), borderColor: COLOR.teal, backgroundColor: COLOR.teal, borderDash: [5, 4], tension: .3, yAxisID: 'y2' });
        if (vn) ds.push(...lineaMeta('nota', ctx.area, ks.length, { nombre: 'de nota', color: 'rgba(27,63,134,.7)', eje: 'y' }));
        if (vs) ds.push(...lineaMeta('nps', ctx.area, ks.length, { nombre: 'de NPS', color: 'rgba(217,145,11,.8)', eje: 'y' }), ...lineaMeta('frc', ctx.area, ks.length, { nombre: 'de FRC', color: 'rgba(0,128,198,.8)', eje: 'y2' }));
        grafica(document.getElementById('gCal'), {
            type: 'line', data: { labels: ks.map(k => etiquetaPeriodo(k, g2)), datasets: ds },
            options: { spanGaps: true, interaction: { mode: 'index', intersect: false }, scales: { y: { suggestedMin: 40, suggestedMax: 100 }, y2: { position: 'right', ...ejePct({ min: 0.4 }), grid: { drawOnChartArea: false }, display: vs } },
                plugins: { tooltip: { callbacks: { label: c => c.dataset.label === 'FRC' ? `FRC: ${fPct(c.parsed.y)}` : `${c.dataset.label}: ${redondear(c.parsed.y)}` } } } }
        });
    }
    if (!vm && vp && prod.length) {
        const ks = periodos(ctx.desde, ctx.hasta, ctx.gran), m = porPeriodo(prod, ctx.gran, Agg.prod);
        const mLph = lineaMeta('lph', ctx.area, ks.length, { nombre: 'de llamadas por hora', fmt: v => fDec(v, 1) });
        grafica(document.getElementById('gProd'), { type: 'line', data: { labels: ks.map(k => etiquetaPeriodo(k, ctx.gran)), datasets: [{ label: 'Llamadas por hora', data: ks.map(k => m.get(k)?.lph ?? null), borderColor: COLOR.azul, backgroundColor: COLOR.azulSuave, fill: true, tension: .3 }, ...mLph] },
            options: { spanGaps: true, plugins: { legend: { display: mLph.length > 0 }, tooltip: { callbacks: { label: tipLabel(v => fDec(v, 2)) } } } } });
    }
    if (multiArea) {
        const filas = areasFiltro().map(a => {
            const c = Agg.colas(colas.filter(r => r.area === a)), c2 = Agg.c20(c20.filter(r => r.area === a)), p = Agg.prod(prod.filter(r => r.area === a));
            const n = Agg.notas(notas.filter(r => r.area === a)), q = Agg.nps(nps.filter(r => r.area === a));
            return { area: a, nombre: nombreArea(a), tot: c.tot || null, servicio: c.servicio, servicio20: c2.servicio20, abandono: c.abandono, lph: p.lph, tmo: p.tmo, nota: n.nota, nps: q.nps, frc: q.frc, asesores: new Set(prod.filter(r => r.area === a).map(r => r.a)).size || null };
        }).filter(f => f.tot || f.lph || f.nota || f.nps);
        const cols = [
            { k: 'nombre', lbl: 'Área', first: true, html: f => `<span class="name">${esc(f.nombre)}</span>` },
            ...(vm ? [{ k: 'tot', lbl: 'Entrantes', cls: 'r', fmt: fInt }, ...(verNS('15') ? [{ k: 'servicio', lbl: '% Servicio 15 s', cls: 'r', fmt: fPct, est: f => estado('servicio', f.servicio, f.area) }] : []),
                ...(verNS('20') ? [{ k: 'servicio20', lbl: '% Servicio 20 s', cls: 'r', fmt: fPct, est: f => estado('servicio20', f.servicio20, f.area) }] : []), { k: 'abandono', lbl: '% Abandono', cls: 'r', fmt: fPct, est: f => estado('abandono', f.abandono, f.area) }] : []),
            ...(vp ? [{ k: 'asesores', lbl: 'Asesores', cls: 'r', fmt: fInt }, { k: 'lph', lbl: 'Llam./hora', cls: 'r', fmt: v => fDec(v, 2), est: f => estado('lph', f.lph, f.area) }, { k: 'tmo', lbl: 'TMO', cls: 'r', fmt: fMS, est: f => estado('tmo', f.tmo, f.area) }] : []),
            ...(vn ? [{ k: 'nota', lbl: 'Nota', cls: 'r', fmt: fNota, est: f => estado('nota', f.nota, f.area) }] : []),
            ...(vs ? [{ k: 'nps', lbl: 'NPS', cls: 'r', fmt: fNps, est: f => estado('nps', f.nps, f.area) }, { k: 'frc', lbl: 'FRC', cls: 'r', fmt: fPct, est: f => estado('frc', f.frc, f.area) }] : [])
        ];
        tabla(document.getElementById('tArea'), cols, { filas, orden: vm ? { k: 'tot', dir: -1 } : { k: 'nombre', dir: 1 }, exportar: 'Resumen por área' });
    }
}

// =====================================================================
// LLAMADAS Y SERVICIO
// =====================================================================
export async function llamadas(el, ctx) {
    if (!hayParticiones('colas')) { el.innerHTML = sinDatos('llamadas'); return; }
    const [a0, a1] = periodoAnterior(ctx.desde, ctx.hasta), o = { area: ctx.area, emp: '*' };
    const [rows, prev, r20, r20p, rh20] = await Promise.all([Datos.filas('colas', ctx.desde, ctx.hasta, o), Datos.filas('colas', a0, a1, o), Datos.filas('c20', ctx.desde, ctx.hasta, o), Datos.filas('c20', a0, a1, o),
        verNS('20') && hayParticiones('h20') ? Datos.filas('h20', ctx.desde, ctx.hasta, o) : []]);
    if (!ctx.vigente()) return;
    if (!rows.length) { el.innerHTML = sinPeriodo(); return; }
    const C = Agg.colas(rows), CA = Agg.colas(prev), C2 = Agg.c20(r20), C2A = Agg.c20(r20p), ar = ctx.area;
    // Servicio a 20 s por hora: solo si la «Base Metrica por Hora 20s» trae datos de estas fechas
    const ver15 = verNS('15'), hay20 = verNS('20') && rh20.length > 0, hmBotones = ver15 && hay20;
    const falta20 = verNS('20') && !hay20 ? `<p class="legend-note" style="margin:10px 0 0">Por hora todavía no hay servicio a 20 s: la «Base Metrica por Hora 20s» ${hayParticiones('h20') ? 'no trae estas fechas' : 'está vacía'}. Saca de Neotel el mismo reporte por hora que el de 15 s, con el nivel de servicio en 20 s, pégalo en ese archivo y sincroniza.</p>` : '';
    el.innerHTML = `
        <div class="grid k4">
            ${kpi({ lbl: 'Entrantes', icon: 'fa-phone', valor: C.tot, anterior: CA.tot || null })}
            ${kpi({ lbl: 'Atendidas', icon: 'fa-phone-volume', valor: C.at, anterior: CA.at || null, nota: `${fInt(C.aband)} abandonadas` })}
            ${kpi({ lbl: '% Atención', icon: 'fa-headset', valor: C.atencion, anterior: CA.atencion, fmt: fPct, est: estado('atencion', C.atencion, ar), metaTxt: metaTexto('atencion', ar, fPct) })}
            ${verNS('15') ? kpi({ lbl: '% Servicio (15 s)', icon: 'fa-gauge-high', valor: C.servicio, anterior: CA.servicio, fmt: fPct, est: estado('servicio', C.servicio, ar), metaTxt: metaTexto('servicio', ar, fPct) }) : ''}
            ${verNS('20') ? kpi({ lbl: '% Servicio (20 s)', icon: 'fa-gauge', valor: C2.servicio20, anterior: C2A.servicio20, fmt: fPct, est: estado('servicio20', C2.servicio20, ar), metaTxt: metaTexto('servicio20', ar, fPct) }) : ''}
            ${kpi({ lbl: '% Abandono', icon: 'fa-phone-slash', valor: C.abandono, anterior: CA.abandono, fmt: fPct, mejor: -1, est: estado('abandono', C.abandono, ar), metaTxt: metaTexto('abandono', ar, fPct) })}
            ${kpi({ lbl: 'Espera promedio', icon: 'fa-hourglass-half', valor: C.asa, anterior: CA.asa, fmt: fMS, mejor: -1, nota: 'Tiempo en cola de las atendidas' })}
            ${kpi({ lbl: 'Conversación promedio', icon: 'fa-comments', valor: C.convProm, anterior: CA.convProm, fmt: fMS, mejor: -1 })}
        </div>
        ${card('Nivel de servicio', `% de atención, servicio y abandono por ${ctx.gran === 'dia' ? 'día' : ctx.gran}; las cantidades están en «Detalle por periodo»`, canvas('gTend', 'lg'))}
        <div class="grid c2">
            ${card('Perfil por hora', `Barras: llamadas promedio por día en cada hora. Línea: nivel de servicio${ver15 && hay20 ? ' a 15 y 20 s' : ver15 ? ' a 15 s' : hay20 ? ' a 20 s' : ''} (no se marca en horas con muy pocas llamadas)`, canvas('gHora', 'lg') + falta20)}
            ${card('Servicio por día de la semana y hora', `% de servicio${hmBotones ? '' : ver15 ? ' a 15 s' : hay20 ? ' a 20 s' : ' a 15 s'}; al pasar el cursor, llamadas promedio`, '<div id="hm" style="overflow:auto"></div>' + falta20,
                hmBotones ? '<div class="seg" id="hmNS"><button class="on" data-v="15">15 s</button><button data-v="20">20 s</button></div>' : '')}
        </div>
        ${card('Detalle por periodo', '', '<div id="tPer"></div>')}
        ${ctx.area === '*' && areasFiltro().length > 1 ? card('Detalle por área', '', '<div id="tArea"></div>') : ''}`;
    // Tendencia
    const ks = periodos(ctx.desde, ctx.hasta, ctx.gran), m = porPeriodo(rows, ctx.gran, Agg.colas), m20 = porPeriodo(r20, ctx.gran, Agg.c20);
    graficaServicio(document.getElementById('gTend'), ks, ctx.gran, m, m20, ar);
    // Perfil por hora
    const nDias = new Set(rows.map(r => r.fecha)).size || 1;
    const horas = [...new Set(rows.map(r => r.hora))].sort((a, b) => a - b);
    const mh = new Map([...agrupar(rows, r => r.hora)].map(([h, v]) => [h, Agg.colas(v)]));
    const mh20 = new Map([...agrupar(rh20, r => r.hora)].map(([h, v]) => [h, Agg.h20(v)]));
    // Las horas de las orillas casi sin llamadas (antes de abrir y después de cerrar) no se dibujan,
    // y en horas con muy pocas llamadas el % no dice nada (1 de 2 es 50 %): esas muestran solo la barra
    const pico = Math.max(...horas.map(h => mh.get(h).tot), 1);
    const hG = [...horas];
    while (hG.length > 1 && mh.get(hG[0]).tot < pico * .02) hG.shift();
    while (hG.length > 1 && mh.get(hG[hG.length - 1]).tot < pico * .02) hG.pop();
    const conPct = (h, v) => mh.get(h).tot < Math.max(5, pico * .05) ? null : v;
    const linea = (label, color, data, extra = {}) => ({ type: 'line', label, data, borderColor: color, backgroundColor: color, yAxisID: 'y2', tension: .35, spanGaps: true,
        borderWidth: 3, pointRadius: 4.5, pointHoverRadius: 6, pointBackgroundColor: '#fff', pointBorderColor: color, pointBorderWidth: 2.5, order: 1, fondoEtiqueta: !(ver15 && hay20), ...extra });
    grafica(document.getElementById('gHora'), {
        type: 'bar',
        data: { labels: hG.map(h => `${h}:00`), datasets: [
            { label: 'Llamadas por día', data: hG.map(h => mh.get(h).tot / nDias), backgroundColor: 'rgba(27,63,134,.2)', hoverBackgroundColor: 'rgba(27,63,134,.32)',
                borderColor: 'rgba(27,63,134,.55)', borderWidth: { top: 2, left: 0, right: 0, bottom: 0 }, borderRadius: 4, order: 2, etiquetaBase: true, colorEtiqueta: '#12285A',
                fmtEtiqueta: v => Math.round(v).toLocaleString('es-GT') },
            ...(ver15 ? [linea('% Servicio (15 s)', COLOR.verde, hG.map(h => conPct(h, mh.get(h).servicio)))] : []),
            ...(hay20 ? [linea('% Servicio (20 s)', ver15 ? COLOR.morado : COLOR.teal, hG.map(h => conPct(h, mh20.get(h)?.servicio20 ?? null)))] : []),
            ...metasServicio(hG.length, ar, 'y2').map(d => ver15 && hay20 && /20 s/.test(d.label) && !/15/.test(d.label) ? { ...d, borderColor: 'rgba(110,75,189,.8)' } : d)
        ] },
        options: { interaction: { mode: 'index', intersect: false }, layout: { padding: { top: 30 * escalaTexto } },
            scales: { x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: false, callback(v, i) { return this.chart.width < 520 ? String(hG[i]) : `${hG[i]}:00`; } } }, y: { beginAtZero: true, grace: '8%', title: { display: true, text: 'Llamadas por día', font: { size: 12, weight: '600' } } },
                y2: { position: 'right', ...ejePct(), grid: { drawOnChartArea: false }, title: { display: true, text: '% de servicio', font: { size: 12, weight: '600' } } } },
            plugins: { legend: { position: 'bottom' },
                tooltip: { callbacks: { title: it => `${hG[it[0].dataIndex]}:00 a ${hG[it[0].dataIndex]}:59`,
                    label: c => c.dataset.yAxisID === 'y2' ? `${c.dataset.label}: ${fPct(c.parsed.y)}` : `${c.dataset.label}: ${fDec(c.parsed.y, 1)}`,
                    footer: it => { const h = hG[it[0].dataIndex]; return conPct(h, 1) === null ? 'Muy pocas llamadas para medir el servicio' : ''; } } } } }
    });
    // Mapa de calor día × hora
    const hmap = agrupar(rows, r => `${diaSemana(r.fecha)}|${r.hora}`), hmap20 = agrupar(rh20, r => `${diaSemana(r.fecha)}|${r.hora}`);
    const diasCon = (d) => new Set(rows.filter(r => diaSemana(r.fecha) === d).map(r => r.fecha)).size || 1;
    const dias = [0, 1, 2, 3, 4, 5, 6].filter(d => rows.some(r => diaSemana(r.fecha) === d));
    const pintarHM = (ns) => {
        document.getElementById('hm').innerHTML = `<table class="tbl" style="min-width:100%"><thead><tr><th>Día</th>${horas.map(h => `<th class="c">${h}</th>`).join('')}</tr></thead><tbody>
        ${dias.map(d => `<tr><td class="name">${DIAS_L[d]}</td>${horas.map(h => {
            const v = hmap.get(`${d}|${h}`); if (!v) return '<td class="hm na">—</td>';
            const a = Agg.colas(v), v20 = ns === '20' ? Agg.h20(hmap20.get(`${d}|${h}`) || []) : null;
            const sv = ns === '20' ? v20.servicio20 : a.servicio, est = estado(ns === '20' ? 'servicio20' : 'servicio', sv, ar) || 'na';
            return `<td class="hm ${est}" title="${esc(`${DIAS_L[d]} ${h}:00 · servicio ${ns} s · ${fDec(a.tot / diasCon(d), 1)} llamadas por día · ${fInt(a.aband)} abandonadas en total`)}">${ok(sv) ? Math.round(sv * 100) : '—'}</td>`;
        }).join('')}</tr>`).join('')}</tbody></table>`;
    };
    pintarHM(!ver15 && hay20 ? '20' : '15');
    const seg = document.getElementById('hmNS');
    if (seg) seg.querySelectorAll('button').forEach(b => b.onclick = () => { seg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); pintarHM(b.dataset.v); });
    // Tabla por periodo
    const filasP = ks.filter(k => m.has(k)).map(k => ({ k, periodo: detallePeriodo(k, ctx.gran), ...m.get(k), servicio20: m20.get(k)?.servicio20 ?? null, ns20: m20.get(k)?.ns ?? null }));
    const colsP = [
        { k: 'k', lbl: 'Periodo', first: true, html: f => `<span class="name">${esc(etiquetaPeriodo(f.k, ctx.gran))}<small>${esc(f.periodo)}</small></span>`, exp: f => f.periodo },
        { k: 'tot', lbl: 'Entrantes', cls: 'r', fmt: fInt }, { k: 'at', lbl: 'Atendidas', cls: 'r', fmt: fInt },
        ...(verNS('15') ? [{ k: 'ns', lbl: 'Atendidas en 15 s', cls: 'r', fmt: fInt, titulo: 'Llamadas contestadas en 15 segundos o menos' }] : []),
        ...(verNS('20') ? [{ k: 'ns20', lbl: 'Atendidas en 20 s', cls: 'r', fmt: fInt, titulo: 'Llamadas contestadas en 20 segundos o menos' }] : []),
        { k: 'aband', lbl: 'Abandonadas', cls: 'r', fmt: fInt },
        { k: 'atencion', lbl: '% Atención', cls: 'r', fmt: fPct, est: f => estado('atencion', f.atencion, ar) },
        ...(verNS('15') ? [{ k: 'servicio', lbl: '% Servicio 15 s', cls: 'r', fmt: fPct, est: f => estado('servicio', f.servicio, ar) }] : []),
        ...(verNS('20') ? [{ k: 'servicio20', lbl: '% Servicio 20 s', cls: 'r', fmt: fPct, est: f => estado('servicio20', f.servicio20, ar) }] : []),
        { k: 'abandono', lbl: '% Abandono', cls: 'r', fmt: fPct, est: f => estado('abandono', f.abandono, ar) },
        { k: 'asa', lbl: 'Espera prom.', cls: 'r', fmt: fMS }, { k: 'convProm', lbl: 'Conversación prom.', cls: 'r', fmt: fMS }
    ];
    tabla(document.getElementById('tPer'), colsP, { filas: filasP, orden: { k: 'k', dir: 1 }, total: { k: 'Total', periodo: `${fFecha(ctx.desde)} al ${fFecha(ctx.hasta)}`, ...C, servicio20: C2.servicio20, ns20: r20.length ? C2.ns : null }, exportar: 'Llamadas por periodo', hoja: 'Por periodo' });
    const tA = document.getElementById('tArea');
    if (tA) {
        const filasA = areasFiltro().map(a => ({ area: a, nombre: nombreArea(a), ...Agg.colas(rows.filter(r => r.area === a)), ...(c => ({ servicio20: c.servicio20, ns20: c.tot ? c.ns : null }))(Agg.c20(r20.filter(r => r.area === a))) })).filter(f => f.tot);
        tabla(tA, [{ k: 'nombre', lbl: 'Área', first: true, html: f => `<span class="name">${esc(f.nombre)}</span>` }, ...colsP.slice(1).map(c => ({ ...c, est: c.est ? (f) => estado(c.k, f[c.k], f.area) : undefined }))],
            { filas: filasA, orden: { k: 'tot', dir: -1 }, exportar: 'Llamadas por área', hoja: 'Por área' });
    }
}

// =====================================================================
// PRODUCTIVIDAD
// =====================================================================
const porAsesor = (rows, fn) => [...agrupar(rows, r => r.a)].map(([a, v]) => ({ a, nombre: v[0].nombre, area: v[v.length - 1].area, emp: v[v.length - 1].emp, ...fn(v) }));
export async function productividad(el, ctx) {
    if (!hayParticiones('prod')) { el.innerHTML = sinDatos('productividad'); return; }
    const [a0, a1] = periodoAnterior(ctx.desde, ctx.hasta);
    const [rows, prev] = await Promise.all([Datos.filas('prod', ctx.desde, ctx.hasta, opts(ctx)), Datos.filas('prod', a0, a1, opts(ctx))]);
    if (!ctx.vigente()) return;
    if (!rows.length) { el.innerHTML = sinPeriodo(); return; }
    const T = Agg.prod(rows), TA = Agg.prod(prev), ar = ctx.area;
    const filas = porAsesor(rows, Agg.prod);
    el.innerHTML = `
        <div class="grid k4">
            ${kpi({ lbl: 'Asesores con datos', icon: 'fa-users', valor: filas.length, anterior: new Set(prev.map(r => r.a)).size || null })}
            ${kpi({ lbl: 'Llamadas atendidas', icon: 'fa-phone', valor: T.llam, anterior: TA.llam || null, nota: `Entrantes conectadas · además ${fInt(T.llamS)} salientes` })}
            ${kpi({ lbl: 'Llamadas por hora', icon: 'fa-headset', valor: T.lph, anterior: TA.lph, fmt: v => fDec(v, 2), est: estado('lph', T.lph, ar), metaTxt: metaTexto('lph', ar, v => fDec(v, 1)), nota: 'Llamadas ÷ horas netas' })}
            ${kpi({ lbl: 'TMO', icon: 'fa-stopwatch', valor: T.tmo, anterior: TA.tmo, fmt: fMS, mejor: -1, est: estado('tmo', T.tmo, ar), metaTxt: metaTexto('tmo', ar, fMS) })}
            ${kpi({ lbl: 'Horas de login por día', icon: 'fa-clock', valor: T.loginDia, anterior: TA.loginDia, fmt: fHM })}
            ${kpi({ lbl: '% Ocio', icon: 'fa-mug-hot', valor: T.pOcio, anterior: TA.pOcio, fmt: fPct, mejor: -1, est: estado('pOcio', T.pOcio, ar), metaTxt: metaTexto('pOcio', ar, fPct) })}
            ${kpi({ lbl: 'Postview promedio', icon: 'fa-pen-to-square', valor: T.acwProm, anterior: TA.acwProm, fmt: fMS, mejor: -1, nota: 'Por llamada entrante' })}
            ${kpi({ lbl: 'Hold promedio', icon: 'fa-pause', valor: T.holdProm, anterior: TA.holdProm, fmt: fMS, mejor: -1, nota: 'Por llamada entrante' })}
        </div>
        <div class="grid c2">
            ${card('Llamadas por asesor', 'Entrantes y salientes conectadas en el periodo', `<div class="chart-box lg" style="height:${Math.max(320, Math.min(filas.length, 40) * 30 + 60)}px"><canvas id="gAse"></canvas></div>`)}
            ${card('Tendencia del equipo', `Llamadas por hora y TMO por ${ctx.gran === 'dia' ? 'día' : ctx.gran}`, canvas('gTend', 'lg'))}
        </div>
        ${card('Distribución del tiempo', 'Cómo se reparte el tiempo de login de cada asesor (los 25 con más horas)', `<div class="chart-box" style="height:${Math.max(340, Math.min(filas.length, 25) * 34 + 80)}px"><canvas id="gDist"></canvas></div>`)}
        ${card('Detalle por asesor', 'Haz clic en un asesor para ver su ficha de desempeño', '<div id="tAse"></div>', '<button class="btn sm" id="pCols"></button>')}`;
    const orden = [...filas].filter(f => f.llamE + f.llamS > 0).sort((a, b) => b.llam - a.llam).slice(0, 40);
    grafica(document.getElementById('gAse'), {
        type: 'bar', data: { labels: nombresCortos(orden.map(f => f.nombre)), datasets: [{ label: 'Entrantes', data: orden.map(f => f.llamE), backgroundColor: COLOR.azul }, { label: 'Salientes', data: orden.map(f => f.llamS), backgroundColor: '#7CC3EE' }] },
        options: { indexAxis: 'y', scales: { x: { stacked: true, beginAtZero: true }, y: { stacked: true, grid: { display: false }, ticks: { autoSkip: false, font: LETRA_EJE } } },
            plugins: { tooltip: { callbacks: { title: it => orden[it[0].dataIndex].nombre } } } }
    });
    const ks = periodos(ctx.desde, ctx.hasta, ctx.gran), m = porPeriodo(rows, ctx.gran, Agg.prod);
    grafica(document.getElementById('gTend'), {
        type: 'line', data: { labels: ks.map(k => etiquetaPeriodo(k, ctx.gran)), datasets: [
            { label: 'Llamadas por hora', data: ks.map(k => m.get(k)?.lph ?? null), borderColor: COLOR.azul, backgroundColor: COLOR.azulSuave, fill: true, tension: .3, yAxisID: 'y' },
            { label: 'TMO (min)', data: ks.map(k => ok(m.get(k)?.tmo) ? m.get(k).tmo / 60 : null), borderColor: COLOR.naranja, backgroundColor: COLOR.naranja, tension: .3, yAxisID: 'y2' },
            ...lineaMeta('lph', ar, ks.length, { nombre: 'de llamadas por hora', color: 'rgba(27,63,134,.75)', eje: 'y', fmt: v => fDec(v, 1) }),
            ...lineaMeta('tmo', ar, ks.length, { nombre: 'de TMO', color: 'rgba(217,145,11,.85)', eje: 'y2', conv: v => v / 60 })
        ] },
        options: { spanGaps: true, interaction: { mode: 'index', intersect: false }, scales: { y: { beginAtZero: true, title: { display: true, text: 'Llamadas por hora' } }, y2: { position: 'right', beginAtZero: true, grid: { drawOnChartArea: false }, title: { display: true, text: 'TMO (min)' } } },
            plugins: { tooltip: { callbacks: { title: it => detallePeriodo(ks[it[0].dataIndex], ctx.gran), label: c => c.dataset.yAxisID === 'y2' ? `TMO: ${fMS(c.parsed.y * 60)}` : `Llamadas por hora: ${fDec(c.parsed.y, 2)}` } } } }
    });
    // Distribución del tiempo de login
    const SEG = [['pConv', 'Conversación', COLOR.azul], ['pOcio', 'Ocio', '#9aa8bd'], ['pAdmin', 'Administrativo', COLOR.morado], ['pAlm', 'Almuerzo', '#F2B93B'],
        ['pBano', 'Baño', COLOR.teal], ['pDesc', 'Descanso', '#7CC3EE'], ['pCoach', 'Coaching', COLOR.verde], ['pRrss', 'Redes sociales', '#c2417a'], ['pCrm', 'CRM y marcado', COLOR.naranja], ['pTest', 'Testear', '#5b6b82']];
    const dist = [...filas].filter(f => f.login > 0).sort((a, b) => b.login - a.login).slice(0, 25);
    grafica(document.getElementById('gDist'), {
        type: 'bar', data: { labels: nombresCortos(dist.map(f => f.nombre)), datasets: SEG.map(([k, l, c]) => ({ label: l, data: dist.map(f => f[k] || 0), backgroundColor: c, fmtEtiqueta: v => Math.round(v * 100) + '%' })) },
        options: { indexAxis: 'y', scales: { x: { stacked: true, ...ejePct() }, y: { stacked: true, grid: { display: false }, ticks: { autoSkip: false, font: LETRA_EJE } } },
            plugins: { tooltip: { callbacks: { title: it => dist[it[0].dataIndex].nombre, label: c => `${c.dataset.label}: ${fPct(c.parsed.x)} · ${fHM(c.parsed.x * dist[c.dataIndex].login)}` } } } }
    });
    // Todas las columnas de la base, de las más usadas a las menos usadas
    const COLS = [
        { k: 'nombre', lbl: 'Asesor', first: true, html: nombreCol, exp: f => f.nombre },
        { k: 'login', lbl: 'Login', cls: 'r', fmt: fHM, titulo: 'Horas de login en el periodo' },
        { k: 'llam', lbl: 'Entrantes', cls: 'r', fmt: fInt, titulo: 'Llamadas entrantes conectadas' },
        { k: 'lph', lbl: 'Llam./hora', cls: 'r', fmt: v => fDec(v, 2), est: f => estado('lph', f.lph, f.area), titulo: 'Llamadas ÷ (login − almuerzo − coaching)' },
        { k: 'tmo', lbl: 'TMO', cls: 'r', fmt: fMS, est: f => estado('tmo', f.tmo, f.area), titulo: 'Conversación entrante ÷ llamadas entrantes, promedio de los días' },
        { k: 'pOcio', lbl: '% Ocio', cls: 'r', fmt: fPct, est: f => estado('pOcio', f.pOcio, f.area) },
        { k: 'llamS', lbl: 'Salientes', cls: 'r', fmt: fInt, titulo: 'Llamadas salientes conectadas' },
        { k: 'perdE', lbl: 'Ringing entrantes', cls: 'r', fmt: fInt, titulo: 'Entrantes que sonaron y no se contestaron' },
        { k: 'pAdmin', lbl: '% Administrativo', cls: 'r', fmt: fPct },
        { k: 'pBano', lbl: '% Baño', cls: 'r', fmt: fPct },
        { k: 'almDia', lbl: 'Almuerzo/día', cls: 'r', fmt: fHM, titulo: 'Promedio de los días con almuerzo' },
        { k: 'descDia', lbl: 'Break/día', cls: 'r', fmt: fMS, titulo: 'Promedio de los días con break' },
        { k: 'dias', lbl: 'Días', cls: 'r', fmt: fInt },
        { k: 'convProm', lbl: 'Conv. entrante prom.', cls: 'r', fmt: fMS, titulo: 'Conversación entrante por llamada' },
        { k: 'holdProm', lbl: 'Hold prom.', cls: 'r', fmt: fMS, titulo: 'Hold entrante por llamada' },
        { k: 'acwProm', lbl: 'Postview prom.', cls: 'r', fmt: fMS, titulo: 'Postview CRM por llamada entrante' },
        { k: 'pCoach', lbl: '% Coaching', cls: 'r', fmt: fPct },
        { k: 'noConS', lbl: 'Salientes no conectadas', cls: 'r', fmt: fInt },
        { k: 'convSProm', lbl: 'Conv. saliente prom.', cls: 'r', fmt: fMS, titulo: 'Conversación saliente por llamada' },
        { k: 'pConv', lbl: '% Conversación', cls: 'r', fmt: fPct },
        { k: 'pDesc', lbl: '% Descanso', cls: 'r', fmt: fPct },
        { k: 'pAlm', lbl: '% Almuerzo', cls: 'r', fmt: fPct },
        { k: 'pRrss', lbl: '% Redes sociales', cls: 'r', fmt: fPct },
        { k: 'pCrm', lbl: '% CRM y marcado', cls: 'r', fmt: fPct },
        { k: 'pHold', lbl: '% Hold', cls: 'r', fmt: fPct },
        { k: 'ocio', lbl: 'Ocio (h)', cls: 'r', fmt: fHM }, { k: 'admin', lbl: 'Administrativo (h)', cls: 'r', fmt: fHM },
        { k: 'almuerzo', lbl: 'Almuerzo (h)', cls: 'r', fmt: fHM }, { k: 'bano', lbl: 'Baño (h)', cls: 'r', fmt: fHM },
        { k: 'descanso', lbl: 'Descanso (h)', cls: 'r', fmt: fHM }, { k: 'coaching', lbl: 'Coaching (h)', cls: 'r', fmt: fHM },
        { k: 'convE', lbl: 'Conv. entrante (h)', cls: 'r', fmt: fHM }, { k: 'convS', lbl: 'Conv. saliente (h)', cls: 'r', fmt: fHM },
        { k: 'holdE', lbl: 'Hold entrante (h)', cls: 'r', fmt: fHM }, { k: 'holdS', lbl: 'Hold saliente (h)', cls: 'r', fmt: fHM },
        { k: 'marcado', lbl: 'Marcado (h)', cls: 'r', fmt: fHM }, { k: 'postview', lbl: 'Postview CRM (h)', cls: 'r', fmt: fHM },
        { k: 'preview', lbl: 'Preview CRM (h)', cls: 'r', fmt: fHM }, { k: 'otrosCrm', lbl: 'Otros CRM (h)', cls: 'r', fmt: fHM },
        { k: 'rrss1', lbl: 'RRSS chats activos (h)', cls: 'r', fmt: fHM }, { k: 'rrss2', lbl: 'RRSS nuevos + activos (h)', cls: 'r', fmt: fHM },
        { k: 'testear', lbl: 'Testear (h)', cls: 'r', fmt: fHM }, { k: 'pTest', lbl: '% Testear', cls: 'r', fmt: fPct },
        { k: 'perdS', lbl: 'Ringing salientes', cls: 'r', fmt: fInt }
    ];
    const PRESETS_COL = [
        { id: 'uso', lbl: 'Más usadas', ks: ['login', 'llam', 'lph', 'tmo', 'pOcio', 'llamS', 'perdE', 'pAdmin', 'pBano', 'almDia', 'descDia'] },
        { id: 'llam', lbl: 'Llamadas', ks: ['dias', 'login', 'llam', 'llamS', 'noConS', 'perdE', 'perdS', 'lph', 'tmo', 'convProm', 'convSProm', 'holdProm', 'acwProm'] },
        { id: 'horas', lbl: 'Tiempos en horas', ks: ['login', 'convE', 'convS', 'ocio', 'admin', 'almuerzo', 'bano', 'descanso', 'coaching', 'testear', 'rrss1', 'rrss2', 'marcado', 'preview', 'postview', 'otrosCrm', 'holdE', 'holdS'] },
        { id: 'pct', lbl: 'Tiempos en %', ks: ['login', 'pConv', 'pOcio', 'pAdmin', 'pAlm', 'pBano', 'pDesc', 'pCoach', 'pTest', 'pRrss', 'pCrm', 'pHold', 'almDia', 'descDia'] }
    ];
    const pintarTabla = (cols) => tabla(document.getElementById('tAse'), cols, {
        filas, orden: { k: cols.some(c => c.k === 'llam') ? 'llam' : 'login', dir: -1 }, buscar: ['nombre'], exportar: 'Productividad por asesor', hoja: 'Productividad',
        total: { nombre: 'Total del equipo', area: ctx.area, emp: null, ...T }, alClic: f => ficha(f.a, f.nombre, ctx)
    });
    pintarTabla(selectorColumnas(document.getElementById('pCols'), 'prod', COLS, PRESETS_COL, pintarTabla));
}

// =====================================================================
// NOTAS DE CALIDAD
// =====================================================================
export async function calidad(el, ctx) {
    if (!hayParticiones('notas')) { el.innerHTML = sinDatos('notas de calidad'); return; }
    const [a0, a1] = periodoAnterior(ctx.desde, ctx.hasta);
    const [rows, prev] = await Promise.all([Datos.filas('notas', ctx.desde, ctx.hasta, opts(ctx)), Datos.filas('notas', a0, a1, opts(ctx))]);
    if (!ctx.vigente()) return;
    if (!rows.length) { el.innerHTML = sinPeriodo(); return; }
    const ar = ctx.area, gran = ctx.gran === 'mes' ? 'mes' : 'semana';
    const T = Agg.notas(rows), TA = Agg.notas(prev);
    const ks = periodos(ctx.desde, ctx.hasta, gran);
    const filas = porAsesor(rows, Agg.notas).map(f => {
        const pp = porPeriodo(rows.filter(r => r.a === f.a), gran, Agg.notas);
        const o = { ...f };
        ks.forEach(k => { o['p_' + k] = pp.get(k)?.nota ?? null; o['n_' + k] = pp.get(k)?.n ?? 0; });
        return o;
    });
    const cuenta = (est) => filas.filter(f => estado('nota', f.nota, f.area) === est).length;
    const prevFilas = porAsesor(prev, Agg.notas);
    const verdesA = prevFilas.length ? prevFilas.filter(f => estado('nota', f.nota, f.area) === 'ok').length : null;
    el.innerHTML = `
        <div class="grid k4">
            ${kpi({ lbl: 'Nota promedio', icon: 'fa-star', valor: T.nota, anterior: TA.nota, fmt: fNota, est: estado('nota', T.nota, ar), metaTxt: `Verde ≥ ${meta('nota', ar)}`, nota: 'Promedio de las llamadas evaluadas' })}
            ${kpi({ lbl: 'Llamadas evaluadas', icon: 'fa-headphones', valor: T.n, anterior: TA.n || null })}
            ${kpi({ lbl: `En verde (≥ ${meta('nota', ar)})`, icon: 'fa-circle', valor: cuenta('ok'), anterior: verdesA, est: 'ok', nota: `de ${filas.length} asesores` })}
            ${kpi({ lbl: `En amarillo (${meta('notaAmarilla', ar)}–${meta('nota', ar) - 1})`, icon: 'fa-circle', valor: cuenta('warn'), est: 'warn', mejor: -1 })}
            ${kpi({ lbl: `En rojo (< ${meta('notaAmarilla', ar)})`, icon: 'fa-circle', valor: cuenta('bad'), est: 'bad', mejor: -1 })}
        </div>
        ${card('Evolución', `Nota promedio del equipo y asesores en verde por ${gran}`, canvas('gNota'))}
        ${card(`Notas por ${gran}`, 'Nota redondeada; al pasar el cursor, cuántas llamadas se evaluaron', '<div id="tNotas"></div>')}`;
    const mp = porPeriodo(rows, gran, Agg.notas);
    const verdesP = ks.map(k => filas.filter(f => ok(f['p_' + k]) && estado('nota', f['p_' + k], f.area) === 'ok').length);
    grafica(document.getElementById('gNota'), {
        type: 'bar', data: { labels: ks.map(k => etiquetaPeriodo(k, gran)), datasets: [
            { label: 'Asesores en verde', data: verdesP, backgroundColor: 'rgba(47,125,79,.35)', borderColor: COLOR.verde, borderWidth: 1, yAxisID: 'y2', order: 2 },
            { type: 'line', label: 'Nota promedio', data: ks.map(k => mp.get(k)?.nota ?? null), borderColor: COLOR.azul, backgroundColor: COLOR.azul, tension: .3, yAxisID: 'y', order: 1 },
            { type: 'line', label: 'Meta', data: ks.map(() => meta('nota', ar)), borderColor: 'rgba(47,125,79,.5)', borderDash: [3, 4], pointRadius: 0, yAxisID: 'y', order: 0 }
        ] },
        options: { spanGaps: true, interaction: { mode: 'index', intersect: false }, scales: { y: { beginAtZero: false, suggestedMin: 85, max: 100, title: { display: true, text: 'Nota' } }, y2: { position: 'right', beginAtZero: true, grid: { drawOnChartArea: false }, ticks: { precision: 0 }, title: { display: true, text: 'Asesores' } } },
            plugins: { tooltip: { callbacks: { title: it => detallePeriodo(ks[it[0].dataIndex], gran), label: c => c.dataset.yAxisID === 'y2' ? `${c.dataset.label}: ${c.parsed.y}` : `${c.dataset.label}: ${fNota(c.parsed.y)}` } } } }
    });
    tabla(document.getElementById('tNotas'), [
        { k: 'nombre', lbl: 'Asesor', first: true, html: nombreCol, exp: f => f.nombre },
        ...ks.map(k => ({ k: 'p_' + k, lbl: etiquetaPeriodo(k, gran), cls: 'c', calor: true, titulo: detallePeriodo(k, gran),
            est: f => ok(f['p_' + k]) ? estado('nota', f['p_' + k], f.area) : null,
            html: f => ok(f['p_' + k]) ? `<span title="${f['n_' + k]} llamadas evaluadas">${fNota(f['p_' + k])}</span>` : '—', exp: f => ok(f['p_' + k]) ? redondear(f['p_' + k]) : null })),
        { k: 'nota', lbl: 'Promedio', cls: 'c', calor: true, est: f => estado('nota', f.nota, f.area), fmt: fNota, exp: f => ok(f.nota) ? redondear(f.nota) : null },
        { k: 'n', lbl: 'Evaluadas', cls: 'r', fmt: fInt }
    ], { filas, orden: { k: 'nota', dir: -1 }, buscar: ['nombre'], exportar: 'Notas de calidad', hoja: 'Notas', alClic: puede('desempeno') ? f => ficha(f.a, f.nombre, ctx) : null });
}

// =====================================================================
// NPS Y FRC
// =====================================================================
export async function nps(el, ctx) {
    if (!hayParticiones('nps')) { el.innerHTML = sinDatos('NPS'); return; }
    const deArea = npsDeArea(ctx), [a0, a1] = periodoAnterior(ctx.desde, ctx.hasta), o = opts(ctx);
    const [ag, base, prev] = await Promise.all([
        Datos.filas('nps', ctx.desde, ctx.hasta, o),
        deArea ? Datos.filas('npsa', ctx.desde, ctx.hasta, o) : null,
        Datos.filas(deArea ? 'npsa' : 'nps', a0, a1, o)
    ]);
    if (!ctx.vigente()) return;
    const tot = base || ag;
    if (!tot.length) { el.innerHTML = sinPeriodo(); return; }
    const T = Agg.nps(tot), TA = Agg.nps(prev), ar = ctx.area;
    const gran = granTendencia(ctx), ks = periodos(ctx.desde, ctx.hasta, gran), m = porPeriodo(tot, gran, Agg.nps);
    el.innerHTML = `
        ${deArea ? '' : `<div class="alert info"><i class="fas fa-circle-info"></i><div>Los indicadores se calculan con las encuestas de las llamadas de ${ctx.emp === '*' ? 'tus asesores' : 'los asesores de ' + esc(nombreEmpresa(ctx.emp))}.</div></div>`}
        <div class="grid k4">
            ${kpi({ lbl: 'NPS', icon: 'fa-face-smile', valor: T.nps, anterior: TA.nps, fmt: fNps, est: estado('nps', T.nps, ar), metaTxt: metaTexto('nps', ar, fNps), nota: '% promotores − % detractores' })}
            ${kpi({ lbl: 'FRC', icon: 'fa-circle-check', valor: T.frc, anterior: TA.frc, fmt: fPct, est: estado('frc', T.frc, ar), metaTxt: metaTexto('frc', ar, fPct), nota: 'Se resolvió en el primer contacto' })}
            ${kpi({ lbl: 'Respuestas', icon: 'fa-comment-dots', valor: T.resp, anterior: TA.resp || null, nota: `de ${fInt(T.encuestas)} encuestas` })}
            ${kpi({ lbl: 'Tasa de respuesta', icon: 'fa-reply', valor: T.tasa, anterior: TA.tasa, fmt: fPct })}
            ${kpi({ lbl: 'Promotores', icon: 'fa-thumbs-up', valor: T.pProm, anterior: TA.pProm, fmt: fPct, nota: `${fInt(T.p)} respuestas (9 y 10)` })}
            ${kpi({ lbl: 'Neutros', icon: 'fa-face-meh', valor: T.pNeu, anterior: TA.pNeu, fmt: fPct, mejor: -1, nota: `${fInt(T.ne)} respuestas (7 y 8)` })}
            ${kpi({ lbl: 'Detractores', icon: 'fa-thumbs-down', valor: T.pDet, anterior: TA.pDet, fmt: fPct, mejor: -1, nota: `${fInt(T.de)} respuestas (0 a 6)` })}
            ${kpi({ lbl: 'FRC: no se resolvió', icon: 'fa-rotate-left', valor: T.no, anterior: TA.no || null, mejor: -1, nota: `${fInt(T.si)} sí se resolvieron` })}
        </div>
        <div class="grid c2">
            ${card('NPS y FRC', `Por ${gran}`, canvas('gNps'))}
            ${card('Promotores, neutros y detractores', `Por ${gran}`, canvas('gMix'))}
        </div>
        ${card('Detalle por asesor', `El NPS y el FRC de un asesor se colorean con al menos ${meta('minEncuestas')} respuestas`, '<div id="tNps"></div>')}`;
    grafica(document.getElementById('gNps'), {
        type: 'line', data: { labels: ks.map(k => etiquetaPeriodo(k, gran)), datasets: [
            { label: 'NPS', data: ks.map(k => m.get(k)?.nps ?? null), borderColor: COLOR.naranja, backgroundColor: COLOR.naranja, tension: .3, yAxisID: 'y' },
            { label: 'FRC', data: ks.map(k => m.get(k)?.frc ?? null), borderColor: COLOR.teal, backgroundColor: COLOR.teal, tension: .3, yAxisID: 'y2' },
            ...lineaMeta('nps', ar, ks.length, { nombre: 'de NPS', color: 'rgba(217,145,11,.8)', eje: 'y' }),
            ...lineaMeta('frc', ar, ks.length, { nombre: 'de FRC', color: 'rgba(0,128,198,.8)', eje: 'y2' })
        ] },
        options: { spanGaps: true, interaction: { mode: 'index', intersect: false }, scales: { y: { suggestedMin: 30, suggestedMax: 90, title: { display: true, text: 'NPS' } }, y2: { position: 'right', ...ejePct({ min: 0.4 }), grid: { drawOnChartArea: false } } },
            plugins: { tooltip: { callbacks: { title: it => detallePeriodo(ks[it[0].dataIndex], gran), label: c => c.dataset.label === 'FRC' ? `FRC: ${fPct(c.parsed.y)}` : `NPS: ${fNps(c.parsed.y)}` } } } }
    });
    grafica(document.getElementById('gMix'), {
        type: 'bar', data: { labels: ks.map(k => etiquetaPeriodo(k, gran)), datasets: [
            { label: 'Promotores', data: ks.map(k => m.get(k)?.pProm ?? null), backgroundColor: '#2F7D4F' },
            { label: 'Neutros', data: ks.map(k => m.get(k)?.pNeu ?? null), backgroundColor: '#F2B93B' },
            { label: 'Detractores', data: ks.map(k => m.get(k)?.pDet ?? null), backgroundColor: '#B3261E' }
        ] },
        options: { datasets: { bar: { maxBarThickness: 90 } }, scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, ...ejePct() } }, plugins: { tooltip: { callbacks: { label: c => `${c.dataset.label}: ${fPct(c.parsed.y)}` } } } }
    });
    const filas = porAsesor(ag, Agg.nps);
    tabla(document.getElementById('tNps'), [
        { k: 'nombre', lbl: 'Asesor', first: true, html: nombreCol, exp: f => f.nombre },
        { k: 'resp', lbl: 'Respuestas', cls: 'r', fmt: fInt },
        { k: 'p', lbl: 'Promotores', cls: 'r', fmt: fInt }, { k: 'ne', lbl: 'Neutros', cls: 'r', fmt: fInt }, { k: 'de', lbl: 'Detractores', cls: 'r', fmt: fInt },
        { k: 'nps', lbl: 'NPS', cls: 'r', fmt: fNps, est: f => npsEval(f, f.area) },
        { k: 'si', lbl: 'FRC sí', cls: 'r', fmt: fInt }, { k: 'no', lbl: 'FRC no', cls: 'r', fmt: fInt },
        { k: 'frc', lbl: 'FRC', cls: 'r', fmt: fPct, est: f => frcEval(f, f.area) },
        { k: 'tasa', lbl: 'Tasa de respuesta', cls: 'r', fmt: fPct },
        { k: 'encuestas', lbl: 'Encuestas', cls: 'r', fmt: fInt }
    ], { filas, orden: { k: 'resp', dir: -1 }, buscar: ['nombre'], exportar: 'NPS y FRC por asesor', hoja: 'NPS por asesor', total: { nombre: 'Total de los asesores', ...Agg.nps(ag) }, alClic: puede('desempeno') ? f => ficha(f.a, f.nombre, ctx) : null });
}

// =====================================================================
// DESEMPEÑO POR ASESOR
// =====================================================================
/** Indicadores del cuadro de desempeño: [clave, etiqueta, formato, origen] */
const IND = [
    { k: 'llam', lbl: 'Llamadas', fmt: fInt, de: 'prod' },
    { k: 'lph', lbl: 'Llamadas por hora', fmt: v => fDec(v, 2), de: 'prod', meta: 'lph' },
    { k: 'tmo', lbl: 'TMO', fmt: fMS, de: 'prod', meta: 'tmo', menor: true },
    { k: 'pOcio', lbl: '% Ocio', fmt: fPct, de: 'prod', meta: 'pOcio', menor: true },
    { k: 'nota', lbl: 'Nota de calidad', fmt: fNota, de: 'notas', meta: 'nota' },
    { k: 'nps', lbl: 'NPS', fmt: fNps, de: 'nps', meta: 'nps' },
    { k: 'frc', lbl: 'FRC', fmt: fPct, de: 'nps', meta: 'frc' },
    { k: 'frcReal', lbl: 'FRC real', fmt: fPct, de: 'llam', meta: 'frcReal' },
    { k: 'pTip', lbl: '% Tipificadas', fmt: fPct, de: 'llam', meta: 'tipificacion' },
    { k: 'puntualidad', lbl: 'Puntualidad', fmt: fPct, de: 'adh', meta: 'puntualidad' }
];
const combinar = (prod, notas, npsR, llam = [], adh = []) => {
    const m = new Map();
    const base = (r) => m.get(r.a) || m.set(r.a, { a: r.a, nombre: r.nombre, area: r.area, emp: r.emp }).get(r.a);
    for (const [a, v] of agrupar(prod, r => r.a)) Object.assign(base(v[0]), Agg.prod(v), { a });
    for (const [a, v] of agrupar(notas, r => r.a)) { const x = Agg.notas(v); Object.assign(base(v[0]), { nota: x.nota, nEval: x.n }); }
    for (const [a, v] of agrupar(npsR, r => r.a)) { const x = Agg.nps(v); Object.assign(base(v[0]), { nps: x.nps, frc: x.frc, resp: x.resp, si: x.si, no: x.no }); }
    for (const [a, v] of agrupar(llam, r => r.a)) { const x = Agg.llam(v); Object.assign(base(v[0]), { frcReal: x.frcReal, ev: x.ev, pTip: x.pTip, at: x.at, recl: x.recl }); }
    const tol = meta('tolerancia') ?? 5;
    for (const [a, v] of agrupar(adh, r => r.a)) { const x = Agg.adh(v, tol); if (x.trabajados) Object.assign(base(v[0]), { puntualidad: x.puntualidad, tardes: x.tardes }); }
    return [...m.values()];
};
const evaluar = (f) => {
    const est = {
        lph: estado('lph', f.lph, f.area), tmo: estado('tmo', f.tmo, f.area), pOcio: estado('pOcio', f.pOcio, f.area),
        nota: estado('nota', f.nota, f.area), nps: npsEval(f, f.area), frc: frcEval(f, f.area),
        frcReal: f.ev >= 30 ? estado('frcReal', f.frcReal, f.area) : null, pTip: f.at >= 30 ? estado('tipificacion', f.pTip, f.area) : null,
        puntualidad: estado('puntualidad', f.puntualidad, f.area)
    };
    const ev = Object.values(est).filter(Boolean);
    return { est, cumpl: ev.length ? ev.filter(e => e === 'ok').length / ev.length : null, nEv: ev.length };
};
export async function desempeno(el, ctx) {
    const o = opts(ctx);
    const [prod, notas, npsR, llam, adh] = await Promise.all([Datos.filas('prod', ctx.desde, ctx.hasta, o), Datos.filas('notas', ctx.desde, ctx.hasta, o), Datos.filas('nps', ctx.desde, ctx.hasta, o),
        Datos.filas('llam', ctx.desde, ctx.hasta, o), Datos.filas('adh', ctx.desde, ctx.hasta, o)]);
    if (!ctx.vigente()) return;
    if (!prod.length && !notas.length && !npsR.length) { el.innerHTML = hayParticiones('prod') || hayParticiones('notas') ? sinPeriodo() : sinDatos('desempeño'); return; }
    const filas = combinar(prod, notas, npsR, llam, adh).map(f => ({ ...f, ...evaluar(f) }));
    const conEv = filas.filter(f => ok(f.cumpl));
    const prom = conEv.length ? conEv.reduce((s, f) => s + f.cumpl, 0) / conEv.length : null;
    el.innerHTML = `
        <div class="grid k4">
            ${kpi({ lbl: 'Asesores evaluados', icon: 'fa-users', valor: filas.length })}
            ${kpi({ lbl: 'Cumplimiento promedio', icon: 'fa-bullseye', valor: prom, fmt: fPct, est: prom >= .8 ? 'ok' : prom >= .6 ? 'warn' : prom !== null ? 'bad' : null, nota: 'Indicadores en meta ÷ indicadores evaluados' })}
            ${kpi({ lbl: 'Con todo en meta', icon: 'fa-trophy', valor: conEv.filter(f => f.cumpl === 1).length, est: 'ok' })}
            ${kpi({ lbl: 'Con menos de la mitad en meta', icon: 'fa-triangle-exclamation', valor: conEv.filter(f => f.cumpl < .5).length, est: 'bad', mejor: -1 })}
        </div>
        ${card('Cuadro de desempeño', 'Cada indicador se compara con su meta (en Metas). Haz clic en un asesor para ver su ficha.', '<div id="tDes"></div>')}`;
    const ests = (k) => (f) => f.est[k];
    tabla(document.getElementById('tDes'), [
        { k: 'nombre', lbl: 'Asesor', first: true, html: nombreCol, exp: f => f.nombre },
        { k: 'llam', lbl: 'Llamadas', cls: 'r', fmt: fInt },
        { k: 'lph', lbl: 'Llam./hora', cls: 'r', fmt: v => fDec(v, 2), est: ests('lph') },
        { k: 'tmo', lbl: 'TMO', cls: 'r', fmt: fMS, est: ests('tmo') },
        { k: 'pOcio', lbl: '% Ocio', cls: 'r', fmt: fPct, est: ests('pOcio') },
        { k: 'nota', lbl: 'Nota', cls: 'c', calor: true, fmt: fNota, est: ests('nota'), exp: f => ok(f.nota) ? redondear(f.nota) : null },
        { k: 'nEval', lbl: 'Evaluadas', cls: 'r', fmt: fInt },
        { k: 'nps', lbl: 'NPS', cls: 'r', fmt: fNps, est: ests('nps') },
        { k: 'resp', lbl: 'Respuestas', cls: 'r', fmt: fInt },
        { k: 'frc', lbl: 'FRC', cls: 'r', fmt: fPct, est: ests('frc') },
        { k: 'frcReal', lbl: 'FRC real', cls: 'r', fmt: fPct, est: ests('frcReal'), titulo: 'Sin recontacto del mismo número en 7 días' },
        { k: 'pTip', lbl: '% Tipif.', cls: 'r', fmt: fPct, est: ests('pTip'), titulo: 'Llamadas tipificadas por el asesor' },
        { k: 'puntualidad', lbl: 'Puntualidad', cls: 'r', fmt: fPct, est: ests('puntualidad') },
        { k: 'cumpl', lbl: 'Cumplimiento', cls: 'r', html: f => ok(f.cumpl) ? `${chipEst(f.cumpl >= .8 ? 'ok' : f.cumpl >= .6 ? 'warn' : 'bad', fPct(f.cumpl, 0))} <small class="muted">${Math.round(f.cumpl * f.nEv)}/${f.nEv}</small>` : '—', exp: f => ok(f.cumpl) ? { t: 'n', v: Math.round(f.cumpl * 1000) / 1000, z: '0%' } : null }
    ], { filas, orden: { k: 'cumpl', dir: -1 }, buscar: ['nombre'], exportar: 'Desempeño por asesor', hoja: 'Desempeño', alClic: f => ficha(f.a, f.nombre, ctx) });
}

// ---------------------------------------------------------------------
// Ficha de un asesor (ventana)
// ---------------------------------------------------------------------
export async function ficha(a, nombre, ctx) {
    const v = modal({ titulo: nombre, sub: `Del ${fFecha(ctx.desde)} al ${fFecha(ctx.hasta)}`, ancho: 'wide', cuerpo: '<div class="skeleton" style="height:420px"></div>' });
    const o = { area: '*', emp: '*' };
    const [prod, notas, npsR] = await Promise.all([
        puede('productividad') || puede('desempeno') ? Datos.filas('prod', ctx.desde, ctx.hasta, o) : [],
        puede('notas') || puede('desempeno') ? Datos.filas('notas', ctx.desde, ctx.hasta, o) : [],
        puede('nps') || puede('desempeno') ? Datos.filas('nps', ctx.desde, ctx.hasta, o) : []
    ]);
    const mio = (rows) => rows.filter(r => r.a === a);
    const P = mio(prod), N = mio(notas), Q = mio(npsR);
    const yo = combinar(P, N, Q)[0];
    if (!yo) { v.el.querySelector('.modal-b').innerHTML = vacio('Sin datos', 'Este asesor no tiene datos en el periodo.'); return; }
    const area = yo.area, ev = evaluar(yo);
    const deArea = (rows) => rows.filter(r => r.area === area);
    const AP = Agg.prod(deArea(prod)), AN = Agg.notas(deArea(notas)), AQ = Agg.nps(deArea(npsR));
    const promArea = { llam: deArea(prod).length ? AP.llam / new Set(deArea(prod).map(r => r.a)).size : null, lph: AP.lph, tmo: AP.tmo, pOcio: AP.pOcio, nota: AN.nota, nps: AQ.nps, frc: AQ.frc };
    const gran = diasEntre(ctx.desde, ctx.hasta) > 120 ? 'mes' : 'semana';
    const ks = periodos(ctx.desde, ctx.hasta, gran);
    const serie = (rowsMias, rowsArea, fn, campo) => ({ mio: porPeriodo(rowsMias, gran, fn), area: porPeriodo(rowsArea, gran, fn), campo });
    const SER = {
        lph: serie(P, deArea(prod), Agg.prod, 'lph'), tmo: serie(P, deArea(prod), Agg.prod, 'tmo'), pOcio: serie(P, deArea(prod), Agg.prod, 'pOcio'),
        llam: serie(P, [], Agg.prod, 'llam'), nota: serie(N, deArea(notas), Agg.notas, 'nota'), nps: serie(Q, deArea(npsR), Agg.nps, 'nps'), frc: serie(Q, deArea(npsR), Agg.nps, 'frc')
    };
    const tiles = IND.map(i => {
        const val = yo[i.k], est = i.k === 'llam' ? null : ev.est[i.k];
        const sub = i.k === 'nota' ? `${fInt(yo.nEval)} evaluadas` : i.k === 'nps' ? `${fInt(yo.resp)} respuestas` : '';
        return `<div class="it" style="border-left:3px solid ${est === 'ok' ? '#2F7D4F' : est === 'warn' ? '#D9910B' : est === 'bad' ? '#B3261E' : '#e3e8ef'}">
            <div class="l">${esc(i.lbl)}</div><div class="v">${esc(i.fmt(val))}</div>
            <div class="s">${ok(promArea[i.k]) ? `Área: ${esc(i.fmt(promArea[i.k]))}` : ''}${i.meta && ok(meta(i.meta, area)) ? ` · Meta ${i.menor ? '≤' : '≥'} ${esc(i.k === 'nota' ? String(meta('nota', area)) : i.fmt(meta(i.meta, area)))}` : ''}${sub ? ` · ${esc(sub)}` : ''}</div></div>`;
    }).join('');
    const fuertes = IND.filter(i => ev.est[i.k] === 'ok').map(i => i.lbl), mejorar = IND.filter(i => ev.est[i.k] === 'bad' || ev.est[i.k] === 'warn').map(i => `${i.lbl} (${i.fmt(yo[i.k])})`);
    const filasSem = ks.map(k => {
        const p = SER.lph.mio.get(k), n = SER.nota.mio.get(k), q = SER.nps.mio.get(k);
        return { k, periodo: detallePeriodo(k, gran), llam: p?.llam ?? null, lph: p?.lph ?? null, tmo: p?.tmo ?? null, pOcio: p?.pOcio ?? null, nota: n?.nota ?? null, nEval: n?.n ?? null, nps: q?.nps ?? null, resp: q?.resp ?? null, frc: q?.frc ?? null };
    }).filter(f => [f.llam, f.nota, f.resp].some(ok));
    const colsSem = [
        { k: 'k', lbl: gran === 'mes' ? 'Mes' : 'Semana', first: true, html: f => `<span class="name">${esc(etiquetaPeriodo(f.k, gran))}<small>${esc(f.periodo)}</small></span>`, exp: f => f.periodo },
        { k: 'llam', lbl: 'Llamadas', cls: 'r', fmt: fInt }, { k: 'lph', lbl: 'Llam./hora', cls: 'r', fmt: v => fDec(v, 2), est: f => estado('lph', f.lph, area) },
        { k: 'tmo', lbl: 'TMO', cls: 'r', fmt: fMS, est: f => estado('tmo', f.tmo, area) }, { k: 'pOcio', lbl: '% Ocio', cls: 'r', fmt: fPct, est: f => estado('pOcio', f.pOcio, area) },
        { k: 'nota', lbl: 'Nota', cls: 'c', calor: true, fmt: fNota, est: f => estado('nota', f.nota, area), exp: f => ok(f.nota) ? redondear(f.nota) : null }, { k: 'nEval', lbl: 'Evaluadas', cls: 'r', fmt: fInt },
        { k: 'nps', lbl: 'NPS', cls: 'r', fmt: fNps, est: f => npsEval(f, area) }, { k: 'resp', lbl: 'Respuestas', cls: 'r', fmt: fInt }, { k: 'frc', lbl: 'FRC', cls: 'r', fmt: fPct }
    ];
    const body = v.el.querySelector('.modal-b');
    body.innerHTML = `
        <div class="prof" style="margin-bottom:16px"><div class="avatar">${esc(iniciales(yo.nombre))}</div>
            <div><h2>${esc(yo.nombre)}</h2><div class="muted">${esc(nombreArea(area))}${yo.emp ? ' · ' + esc(nombreEmpresa(yo.emp)) : ''}${ok(ev.cumpl) ? ` · ${chipEst(ev.cumpl >= .8 ? 'ok' : ev.cumpl >= .6 ? 'warn' : 'bad', `Cumplimiento ${fPct(ev.cumpl, 0)}`)}` : ''}</div></div>
            ${puedeExportar() ? '<button class="btn sm" id="fxExp" style="margin-left:auto"><i class="fas fa-file-excel" style="color:#1d7a45"></i> Exportar ficha</button>' : ''}</div>
        <div class="kv" style="margin-bottom:18px">${tiles}</div>
        <div id="fxHor"></div>
        <div class="tabs"><button class="on" data-t="t1">Tendencia</button><button data-t="t2">${gran === 'mes' ? 'Mes a mes' : 'Semana a semana'}</button><button data-t="t3">Fortalezas y oportunidades</button></div>
        <div data-p="t1"><div class="toolbar"><select class="select sm" id="fxInd">${IND.filter(i => i.k !== 'llam').map(i => `<option value="${i.k}">${esc(i.lbl)}</option>`).join('')}</select><span class="muted">Comparado con el promedio del área</span></div>${canvas('fxG')}</div>
        <div data-p="t2" class="hidden"><div id="fxT"></div></div>
        <div data-p="t3" class="hidden"><div class="grid c2">
            <div class="card"><div class="card-b"><h3 style="margin:0 0 10px;font-size:calc(14px * var(--tx, 1))"><i class="fas fa-circle-check" style="color:#2F7D4F"></i> En meta</h3>${fuertes.length ? `<ul style="margin:0;padding-left:18px">${fuertes.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<span class="muted">Ningún indicador en meta en este periodo.</span>'}</div></div>
            <div class="card"><div class="card-b"><h3 style="margin:0 0 10px;font-size:calc(14px * var(--tx, 1))"><i class="fas fa-arrow-trend-up" style="color:#B3261E"></i> Por mejorar</h3>${mejorar.length ? `<ul style="margin:0;padding-left:18px">${mejorar.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<span class="muted">Todos los indicadores evaluados están en meta.</span>'}</div></div>
        </div><p class="muted" style="font-size:calc(12px * var(--tx, 1));margin-top:12px">Se evalúan solo los indicadores que tienen meta. El NPS y el FRC requieren al menos ${meta('minEncuestas')} respuestas.</p></div>`;
    // Horario asignado (versión vigente al final del periodo)
    horariosAsignados().then(snaps => {
        const h = horarioEn(snaps, ctx.hasta), dias = h?.asesores?.[a], box = body.querySelector('#fxHor');
        if (!dias || !box) return;
        box.innerHTML = `<div class="card" style="margin-bottom:16px"><div class="card-h"><div><h3>Horario asignado</h3><div class="sub">Vigente desde el ${esc(fFecha(h.desde))} · ${fDec(horasSemana(dias), 1)} horas por semana</div></div></div>
            <div class="card-b"><div class="tbl-wrap"><table class="tbl"><thead><tr>${DIAS_C.map(d => `<th>${d}</th>`).join('')}</tr></thead><tbody><tr>${dias.map(d => `<td>${celdaTurno(d)}</td>`).join('')}</tr></tbody></table></div></div></div>`;
    });
    let g = null;
    const dibujar = (k) => {
        const i = IND.find(x => x.k === k), s = SER[k];
        if (g) g.destroy();
        const pct = i.fmt === fPct, conv = (val) => ok(val) ? (k === 'tmo' ? val / 60 : val) : null;
        g = grafica(body.querySelector('#fxG'), {
            type: 'line', data: { labels: ks.map(x => etiquetaPeriodo(x, gran)), datasets: [
                { label: yo.nombre, data: ks.map(x => conv(s.mio.get(x)?.[s.campo])), borderColor: COLOR.azul, backgroundColor: COLOR.azul, tension: .3 },
                { label: 'Promedio del área', data: ks.map(x => conv(s.area.get(x)?.[s.campo])), borderColor: COLOR.gris, backgroundColor: COLOR.gris, borderDash: [5, 4], tension: .3 },
                ...(i.meta && ok(meta(i.meta, area)) ? [{ label: 'Meta', data: ks.map(() => conv(meta(i.meta, area))), borderColor: 'rgba(47,125,79,.55)', borderDash: [2, 4], pointRadius: 0 }] : [])
            ] },
            options: { spanGaps: true, interaction: { mode: 'index', intersect: false }, scales: { y: pct ? ejePct({ min: undefined, suggestedMin: 0 }) : { title: { display: k === 'tmo', text: 'minutos' } } },
                plugins: { tooltip: { callbacks: { title: it => detallePeriodo(ks[it[0].dataIndex], gran), label: c => `${c.dataset.label}: ${k === 'tmo' ? fMS(c.parsed.y * 60) : i.fmt(c.parsed.y)}` } } } }
        });
    };
    dibujar('lph' in yo && ok(yo.lph) ? 'lph' : 'nota');
    body.querySelector('#fxInd').value = ok(yo.lph) ? 'lph' : 'nota';
    body.querySelector('#fxInd').onchange = (e) => dibujar(e.target.value);
    body.querySelectorAll('.tabs button').forEach(b => b.onclick = () => {
        body.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x === b));
        body.querySelectorAll('[data-p]').forEach(p => p.classList.toggle('hidden', p.dataset.p !== b.dataset.t));
    });
    tabla(body.querySelector('#fxT'), colsSem, { filas: filasSem, orden: { k: 'k', dir: 1 } });
    const xb = body.querySelector('#fxExp');
    if (xb) xb.onclick = () => exportarExcel(`Ficha ${yo.nombre}`, [
        { nombre: 'Resumen', cols: [{ k: 'ind', lbl: 'Indicador' }, { k: 'val', lbl: 'Asesor' }, { k: 'area', lbl: 'Promedio del área' }, { k: 'meta', lbl: 'Meta' }, { k: 'est', lbl: 'Estado' }],
            filas: IND.map(i => ({ ind: i.lbl, val: i.fmt(yo[i.k]), area: i.fmt(promArea[i.k]), meta: i.meta && ok(meta(i.meta, area)) ? (i.k === 'nota' ? String(meta('nota', area)) : i.fmt(meta(i.meta, area))) : '', est: { ok: 'En meta', warn: 'Cerca de la meta', bad: 'Fuera de meta' }[ev.est[i.k]] || '' })) },
        { nombre: gran === 'mes' ? 'Por mes' : 'Por semana', cols: colsSem, filas: filasSem }
    ]);
}

// =====================================================================
// CRUCES: diccionario de motivos
// =====================================================================
let DIC = null;
let DIC_LL = { campanas: [], grupos: [] };   // campañas y grupos del reporte de llamadas por agente
export const cargarMotivos = async () => {
    if (DIC) return DIC;
    try { const sn = await getDoc(doc(db, 'config', 'dic')), d = sn.exists() ? sn.data() : {}; DIC = d.motivos || []; DIC_LL = { campanas: d.campanas || [], grupos: d.grupos || [] }; } catch { DIC = []; }
    return DIC;
};
export const campanaDe = (i) => i >= 0 ? (DIC_LL.campanas[i] || '') : '';
/** Campañas y grupos de Neotel guardados (número → nombre), para los filtros. */
export const listaCampanas = () => DIC_LL.campanas.map((c, i) => [i, c]);
export const listaGrupos = () => DIC_LL.grupos.map((g, i) => [i, grupoDe(i)]);
/** Grupo de Neotel sin el número («28 - LLamadas Salientes» → «Llamadas salientes»). */
export const grupoDe = (i) => {
    const t = i >= 0 ? String(DIC_LL.grupos[i] || '').replace(/^\d+\s*-\s*/, '').trim() : '';
    // «28 - LLamadas Salientes» → «Llamadas Salientes»; «5 - COLA SERVICIO TECNICO» → «Cola Servicio Tecnico»
    return t.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/ (De|Del|La|Y|En) /g, (m) => m.toLowerCase());
};
export const motivoDe = (i) => i >= 0 ? (DIC?.[i] || `Motivo ${i}`) : 'Sin tipificar';
const esSistema = (i) => i >= 0 && /^RESOLUCIONES DE SISTEMA/i.test(DIC?.[i] || '');
const categoriaDe = (i) => i >= 0 ? motivoDe(i).split(' › ')[0] : 'Sin tipificar';
const hm = (min) => ok(min) && min >= 0 ? `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}` : '—';
const hms = (s) => ok(s) ? `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s % 3600 / 60)).padStart(2, '0')}` : '—';
const fCorta = (f) => `${f.slice(8, 10)}/${f.slice(5, 7)}`;
const notaCruces = (txt) => `<p class="muted" style="font-size:calc(12.5px * var(--tx, 1));margin:4px 0 14px">${txt}</p>`;

// =====================================================================
// TIPIFICACIONES Y RECLAMOS
// =====================================================================
export async function tipificaciones(el, ctx) {
    if (!hayParticiones('llam') && !hayParticiones('tipa')) { el.innerHTML = sinDatos('tipificaciones (sincroniza Llamadas por agente y Tipificaciones)'); return; }
    const porArea = todasEmpresas() && ctx.emp === '*';
    const [a0, a1] = periodoAnterior(ctx.desde, ctx.hasta), o = opts(ctx);
    const [, tipa, tipaA, llam] = await Promise.all([cargarMotivos(),
        porArea ? Datos.filas('tipa', ctx.desde, ctx.hasta, o) : [], porArea ? Datos.filas('tipa', a0, a1, o) : [], Datos.filas('llam', ctx.desde, ctx.hasta, o)]);
    if (!ctx.vigente()) return;
    if (!tipa.length && !llam.length) { el.innerHTML = sinPeriodo(); return; }
    const LL = Agg.llam(llam), ar = ctx.area;
    const T = Agg.tipa(tipa), TA = Agg.tipa(tipaA);
    const nSis = tipa.filter(r => esSistema(r.mot)).reduce((s, r) => s + r.n, 0), nSin = tipa.filter(r => r.mot < 0).reduce((s, r) => s + r.n, 0);
    const pTip = porArea ? (T.n ? (T.n - nSis - nSin) / T.n : null) : LL.pTip;
    const pTipA = porArea && TA.n ? (TA.n - tipaA.filter(r => r.mot < 0 || esSistema(r.mot)).reduce((s, r) => s + r.n, 0)) / TA.n : null;
    const porMot = [...agrupar(tipa, r => r.mot)].map(([mot, v]) => ({ mot, motivo: motivoDe(mot), categoria: categoriaDe(mot), ...Agg.tipa(v) }));
    const reales = porMot.filter(m => m.mot >= 0 && !esSistema(m.mot)).sort((a, b) => b.n - a.n);
    const ases = porAsesor(llam, Agg.llam);
    el.innerHTML = `
        <div class="grid k4">
            ${kpi({ lbl: 'Llamadas atendidas', icon: 'fa-phone', valor: porArea ? T.n : LL.at, anterior: porArea ? TA.n || null : null })}
            ${kpi({ lbl: '% Tipificadas por el asesor', icon: 'fa-tags', valor: pTip, anterior: pTipA, fmt: fPct, est: estado('tipificacion', pTip, ar), metaTxt: metaTexto('tipificacion', ar, fPct), nota: porArea ? `${fInt(nSis)} cierres automáticos · ${fInt(nSin)} sin tipificar` : 'Sin contar cierres automáticos del sistema' })}
            ${kpi({ lbl: 'Reclamos', icon: 'fa-triangle-exclamation', valor: porArea ? T.recl : LL.recl, anterior: porArea ? TA.recl || null : null, mejor: -1, nota: `${fPct(porArea ? T.pRecl : LL.pRecl)} de las atendidas` })}
            ${kpi({ lbl: 'Motivo principal', icon: 'fa-ranking-star', valor: reales[0] ? reales[0].n : null, nota: reales[0] ? reales[0].motivo.split(' › ').slice(-1)[0] : '—' })}
        </div>
        ${porArea ? `<div class="grid c2">
            ${card('Motivos más frecuentes', 'Llamadas atendidas por motivo (sin cierres automáticos)', `<div class="chart-box lg" style="height:500px"><canvas id="gMot"></canvas></div>`)}
            ${card('Tendencia', `Reclamos y % tipificadas por ${ctx.gran === 'dia' ? 'día' : ctx.gran}`, canvas('gTip', 'lg'))}
        </div>
        ${card('Por motivo', 'Cada motivo cruzado con recontactos, encuesta y nota de Sento de esas mismas llamadas', '<div id="tMot"></div>')}` :
        notaCruces('Los motivos por cola suman llamadas de todas las empresas; con tu acceso se muestran solo los datos por asesor.')}
        ${card('Por asesor', 'Haz clic en un asesor para ver su ficha', '<div id="tAse"></div>')}`;
    if (porArea) {
        const top = reales.slice(0, 15);
        grafica(document.getElementById('gMot'), {
            type: 'bar', data: { labels: top.map(m => m.motivo.split(' › ').slice(1).join(' › ') || m.motivo), datasets: [{ label: 'Llamadas', data: top.map(m => m.n), backgroundColor: top.map(m => /^reclamo/i.test(m.categoria) ? COLOR.rojo : COLOR.azul) }] },
            options: { indexAxis: 'y', plugins: { legend: { display: false }, tooltip: { callbacks: { title: it => top[it[0].dataIndex].motivo } } }, scales: { x: { beginAtZero: true }, y: { grid: { display: false }, ticks: { autoSkip: false, font: { size: 13, weight: '500' }, callback: function (v) { const t = this.getLabelForValue(v); return t.length > 40 ? t.slice(0, 38) + '…' : t; } } } } }
        });
        const ks = periodos(ctx.desde, ctx.hasta, ctx.gran), g = agrupar(tipa, r => clavePeriodo(r.fecha, ctx.gran));
        const serie = ks.map(k => { const v = g.get(k) || []; const n = v.reduce((s, r) => s + r.n, 0), bad = v.filter(r => r.mot < 0 || esSistema(r.mot)).reduce((s, r) => s + r.n, 0); return { recl: v.reduce((s, r) => s + r.recl, 0), p: n ? (n - bad) / n : null }; });
        grafica(document.getElementById('gTip'), {
            type: 'bar', data: { labels: ks.map(k => etiquetaPeriodo(k, ctx.gran)), datasets: [
                { type: 'bar', label: 'Reclamos', data: serie.map(x => x.recl), backgroundColor: COLOR.rojo, yAxisID: 'y2', order: 2 },
                { type: 'line', label: '% Tipificadas', data: serie.map(x => x.p), borderColor: COLOR.azul, backgroundColor: COLOR.azul, tension: .3, yAxisID: 'y', order: 1 },
                ...lineaMeta('tipificacion', ctx.area, ks.length, { nombre: 'de tipificadas', color: 'rgba(27,63,134,.75)', eje: 'y' })
            ] },
            options: { spanGaps: true, interaction: { mode: 'index', intersect: false }, scales: { y: ejePct(), y2: { position: 'right', beginAtZero: true, grid: { drawOnChartArea: false } } },
                plugins: { tooltip: { callbacks: { title: it => detallePeriodo(ks[it[0].dataIndex], ctx.gran), label: c => c.dataset.yAxisID === 'y' ? `% Tipificadas: ${fPct(c.parsed.y)}` : `Reclamos: ${fInt(c.parsed.y)}` } } } }
        });
        tabla(document.getElementById('tMot'), [
            { k: 'categoria', lbl: 'Categoría' },
            { k: 'motivo', lbl: 'Motivo', html: f => `<span style="white-space:normal">${esc(f.motivo.split(' › ').slice(1).join(' › ') || f.motivo)}</span>`, exp: f => f.motivo },
            { k: 'n', lbl: 'Llamadas', cls: 'r', fmt: fInt },
            { k: 'part', lbl: '% del total', cls: 'r', fmt: fPct },
            { k: 'frcReal', lbl: 'FRC real', cls: 'r', fmt: fPct, est: f => f.ev >= 20 ? estado('frcReal', f.frcReal, ar) : null, titulo: 'Sin recontacto del mismo número en 7 días' },
            { k: 'nps', lbl: 'NPS', cls: 'r', fmt: fNps, est: f => f.resp >= 10 ? estado('nps', f.nps, ar) : null },
            { k: 'resp', lbl: 'Encuestas', cls: 'r', fmt: fInt },
            { k: 'frc', lbl: 'FRC encuesta', cls: 'r', fmt: fPct },
            { k: 'nota', lbl: 'Nota Sento', cls: 'r', fmt: fNota, est: f => f.notaN >= 5 ? estado('nota', f.nota, ar) : null },
            { k: 'recl', lbl: 'Reclamos', cls: 'r', fmt: fInt }
        ], { filas: porMot.map(m => ({ ...m, part: T.n ? m.n / T.n : null })), orden: { k: 'n', dir: -1 }, buscar: ['motivo'], exportar: 'Tipificaciones por motivo', hoja: 'Motivos', total: { categoria: 'Total', motivo: '', ...T, part: 1 } });
    }
    tabla(document.getElementById('tAse'), [
        { k: 'nombre', lbl: 'Asesor', first: true, html: nombreCol, exp: f => f.nombre },
        { k: 'at', lbl: 'Atendidas', cls: 'r', fmt: fInt },
        { k: 'tip', lbl: 'Tipificadas', cls: 'r', fmt: fInt },
        { k: 'pTip', lbl: '% Tipificadas', cls: 'r', fmt: fPct, est: f => estado('tipificacion', f.pTip, f.area) },
        { k: 'recl', lbl: 'Reclamos', cls: 'r', fmt: fInt },
        { k: 'pRecl', lbl: '% Reclamos', cls: 'r', fmt: fPct },
        { k: 'perd', lbl: 'Sonaron sin contestar', cls: 'r', fmt: fInt },
        { k: 'durProm', lbl: 'Duración prom.', cls: 'r', fmt: fMS }
    ], { filas: ases, orden: { k: 'at', dir: -1 }, buscar: ['nombre'], exportar: 'Tipificación por asesor', hoja: 'Asesores', total: { nombre: 'Total', ...LL }, alClic: f => ficha(f.a, f.nombre, ctx) });
}

// =====================================================================
// RECONTACTOS (FRC REAL)
// =====================================================================
export async function recontactos(el, ctx) {
    if (!hayParticiones('llam')) { el.innerHTML = sinDatos('recontactos (sincroniza Llamadas por agente)'); return; }
    const porArea = todasEmpresas() && ctx.emp === '*', o = opts(ctx);
    const [a0, a1] = periodoAnterior(ctx.desde, ctx.hasta);
    const [, llam, llamA, tipa, enc] = await Promise.all([cargarMotivos(), Datos.filas('llam', ctx.desde, ctx.hasta, o), Datos.filas('llam', a0, a1, o),
        porArea ? Datos.filas('tipa', ctx.desde, ctx.hasta, o) : [], Datos.filas(npsDeArea(ctx) ? 'npsa' : 'nps', ctx.desde, ctx.hasta, o).catch(() => [])]);
    if (!ctx.vigente()) return;
    if (!llam.length) { el.innerHTML = sinPeriodo(); return; }
    const LL = Agg.llam(llam), LA = Agg.llam(llamA), Q = Agg.nps(enc), ar = ctx.area;
    const pend = LL.at - LL.ev;
    const npsAse = new Map([...agrupar(enc.filter(r => r.a), r => r.a)].map(([a, v]) => [a, Agg.nps(v)]));
    const ases = porAsesor(llam, Agg.llam).map(f => ({ ...f, frcEnc: npsAse.get(f.a)?.frc ?? null }));
    el.innerHTML = `
        ${notaCruces(`<b>Recontacto:</b> el mismo número vuelve a llamar entre 2 minutos y 7 días después de colgar. No se cuentan números con más de 50 llamadas en la base (conmutadores y tiendas).${pend > 0 ? ` ${fInt(pend)} llamadas de los últimos 7 días todavía no se pueden evaluar completas.` : ''}`)}
        <div class="grid k4">
            ${kpi({ lbl: 'FRC real', icon: 'fa-circle-check', valor: LL.frcReal, anterior: LA.frcReal, fmt: fPct, est: estado('frcReal', LL.frcReal, ar), metaTxt: metaTexto('frcReal', ar, fPct), nota: 'Llamadas sin recontacto en 7 días' })}
            ${kpi({ lbl: 'Recontactos', icon: 'fa-rotate-left', valor: LL.rec, anterior: LA.rec || null, mejor: -1, nota: `de ${fInt(LL.ev)} llamadas evaluadas` })}
            ${kpi({ lbl: 'FRC de la encuesta', icon: 'fa-face-smile', valor: Q.frc, fmt: fPct, est: estado('frc', Q.frc, ar), nota: `${fInt(Q.si + Q.no)} respuestas a la PRE2` })}
            ${kpi({ lbl: 'Diferencia', icon: 'fa-scale-unbalanced', valor: ok(Q.frc) && ok(LL.frcReal) ? (Q.frc - LL.frcReal) * 100 : null, fmt: v => `${fDec(v, 1)} pts`, nota: 'Encuesta − FRC real' })}
        </div>
        <div class="grid c2">
            ${card('Tendencia', `FRC real y FRC de la encuesta por ${ctx.gran === 'dia' ? 'día' : ctx.gran}`, canvas('gRec', 'lg'))}
            ${porArea ? card('Motivos con más recontactos', 'Motivos con al menos 30 llamadas evaluadas', `<div class="chart-box lg" style="height:360px"><canvas id="gRM"></canvas></div>`) : ''}
        </div>
        ${porArea ? card('Por motivo', 'Qué temas hacen que el cliente vuelva a llamar', '<div id="tRM"></div>') : ''}
        ${card('Por asesor', 'Recontactos de las llamadas que atendió cada asesor', '<div id="tRA"></div>')}`;
    const ks = periodos(ctx.desde, ctx.hasta, ctx.gran), m = porPeriodo(llam, ctx.gran, Agg.llam), me = porPeriodo(enc, ctx.gran, Agg.nps);
    grafica(document.getElementById('gRec'), {
        type: 'line', data: { labels: ks.map(k => etiquetaPeriodo(k, ctx.gran)), datasets: [
            { label: 'FRC real', data: ks.map(k => m.get(k)?.frcReal ?? null), borderColor: COLOR.azul, backgroundColor: COLOR.azulSuave, fill: true, tension: .3 },
            { label: 'FRC encuesta', data: ks.map(k => me.get(k)?.frc ?? null), borderColor: COLOR.verde, backgroundColor: COLOR.verde, tension: .3 },
            ...lineaMeta('frcReal', ctx.area, ks.length, { nombre: 'de FRC real', color: 'rgba(27,63,134,.75)' }),
            ...lineaMeta('frc', ctx.area, ks.length, { nombre: 'de FRC encuesta', color: 'rgba(47,125,79,.8)' })
        ] },
        options: { spanGaps: true, interaction: { mode: 'index', intersect: false }, scales: { y: ejePct({ min: .4 }) },
            plugins: { tooltip: { callbacks: { title: it => detallePeriodo(ks[it[0].dataIndex], ctx.gran), label: tipLabel(v => fPct(v)) } } } }
    });
    if (porArea) {
        const porMot = [...agrupar(tipa, r => r.mot)].map(([mot, v]) => ({ mot, motivo: motivoDe(mot), categoria: categoriaDe(mot), ...Agg.tipa(v) }));
        const top = porMot.filter(x => x.ev >= 30).sort((a, b) => b.pRec - a.pRec).slice(0, 12);
        grafica(document.getElementById('gRM'), {
            type: 'bar', data: { labels: top.map(x => x.motivo.split(' › ').slice(-1)[0]), datasets: [{ label: '% Recontacto', data: top.map(x => x.pRec), backgroundColor: COLOR.naranja }] },
            options: { indexAxis: 'y', plugins: { legend: { display: false }, tooltip: { callbacks: { title: it => top[it[0].dataIndex].motivo, label: c => `${fPct(c.parsed.x)} de ${fInt(top[c.dataIndex].ev)} llamadas` } } },
                scales: { x: ejePct({ max: undefined }), y: { grid: { display: false }, ticks: { autoSkip: false, font: { size: 13, weight: '500' } } } } }
        });
        tabla(document.getElementById('tRM'), [
            { k: 'categoria', lbl: 'Categoría' },
            { k: 'motivo', lbl: 'Motivo', html: f => `<span style="white-space:normal">${esc(f.motivo.split(' › ').slice(1).join(' › ') || f.motivo)}</span>`, exp: f => f.motivo },
            { k: 'ev', lbl: 'Evaluadas', cls: 'r', fmt: fInt },
            { k: 'rec', lbl: 'Recontactos', cls: 'r', fmt: fInt },
            { k: 'pRec', lbl: '% Recontacto', cls: 'r', fmt: fPct },
            { k: 'frcReal', lbl: 'FRC real', cls: 'r', fmt: fPct, est: f => f.ev >= 20 ? estado('frcReal', f.frcReal, ar) : null },
            { k: 'frc', lbl: 'FRC encuesta', cls: 'r', fmt: fPct }
        ], { filas: porMot, orden: { k: 'rec', dir: -1 }, buscar: ['motivo'], exportar: 'Recontactos por motivo', hoja: 'Motivos' });
    }
    tabla(document.getElementById('tRA'), [
        { k: 'nombre', lbl: 'Asesor', first: true, html: nombreCol, exp: f => f.nombre },
        { k: 'at', lbl: 'Atendidas', cls: 'r', fmt: fInt },
        { k: 'ev', lbl: 'Evaluadas', cls: 'r', fmt: fInt },
        { k: 'rec', lbl: 'Recontactos', cls: 'r', fmt: fInt },
        { k: 'frcReal', lbl: 'FRC real', cls: 'r', fmt: fPct, est: f => f.ev >= 30 ? estado('frcReal', f.frcReal, f.area) : null },
        { k: 'frcEnc', lbl: 'FRC encuesta', cls: 'r', fmt: fPct }
    ], { filas: ases, orden: { k: 'frcReal', dir: 1 }, buscar: ['nombre'], exportar: 'Recontactos por asesor', hoja: 'Asesores', total: { nombre: 'Total', ...LL, frcEnc: Q.frc }, alClic: f => ficha(f.a, f.nombre, ctx) });
}

// =====================================================================
// ADHERENCIA AL HORARIO
// =====================================================================
export async function adherencia(el, ctx) {
    if (!hayParticiones('adh')) { el.innerHTML = sinDatos('adherencia (sincroniza el Horario de personal y los Logs)'); return; }
    const [a0, a1] = periodoAnterior(ctx.desde, ctx.hasta), o = opts(ctx);
    let [rows, prev] = await Promise.all([Datos.filas('adh', ctx.desde, ctx.hasta, o), Datos.filas('adh', a0, a1, o)]);
    if (!ctx.vigente()) return;
    if (!rows.length) { el.innerHTML = sinPeriodo(); return; }
    const tol = meta('tolerancia') ?? 5, ar = ctx.area;
    // Solo asesores que están en el horario (los demás no tienen contra qué compararse)
    const conHorario = new Set(rows.filter(r => r.prog).map(r => r.a));
    rows = rows.filter(r => conHorario.has(r.a)); prev = prev.filter(r => r.prog || conHorario.has(r.a));
    if (!rows.length) { el.innerHTML = sinPeriodo(); return; }
    const A = Agg.adh(rows, tol), AA = Agg.adh(prev, tol);
    const ases = porAsesor(rows, v => Agg.adh(v, tol));
    const dias = [...new Set(rows.map(r => r.fecha))].sort();
    el.innerHTML = `
        ${notaCruces(`Se compara la primera conexión y la última desconexión de los Logs con el horario vigente de cada fecha. Entrada tarde: más de ${tol} minutos después de la hora programada. Los permisos y ausencias justificadas no vienen en las bases.`)}
        <div class="grid k4">
            ${kpi({ lbl: '% Días puntuales', icon: 'fa-user-clock', valor: A.puntualidad, anterior: AA.puntualidad, fmt: fPct, est: estado('puntualidad', A.puntualidad, ar), metaTxt: metaTexto('puntualidad', ar, fPct), nota: `${fInt(A.trabajados)} días trabajados` })}
            ${kpi({ lbl: 'Entradas tarde', icon: 'fa-hourglass-half', valor: A.tardes, anterior: AA.tardes || null, mejor: -1, nota: `${fInt(A.minTarde)} minutos en total` })}
            ${kpi({ lbl: 'Salidas antes de hora', icon: 'fa-door-open', valor: A.antes, anterior: AA.antes || null, mejor: -1, nota: `${fInt(A.minAntes)} minutos en total` })}
            ${kpi({ lbl: 'Días programados sin conexión', icon: 'fa-user-xmark', valor: A.aus, anterior: AA.aus || null, mejor: -1, nota: `${fInt(A.dias)} días programados` })}
        </div>
        ${card('Por asesor', 'Haz clic en un asesor para ver cada día', '<div id="tAdh"></div>')}
        <div id="horAsig"></div>
        ${dias.length <= 31 ? card('Entrada día por día', `Minutos tarde (tolerancia ${tol} min). Gris: programado sin conexión.`, '<div class="tbl-wrap" id="hAdh"></div>') : notaCruces('Elige un rango de hasta 31 días para ver el cuadro día por día.')}`;
    // Horario asignado de cada asesor (la versión vigente al final del periodo)
    horariosAsignados().then(snaps => {
        const box = document.getElementById('horAsig'); if (!box || !snaps?.length || !ctx.vigente()) return;
        const h = horarioEn(snaps, ctx.hasta), cambios = snaps.filter(x => x.desde > ctx.desde && x.desde <= ctx.hasta);
        const filas = ases.filter(f => h.asesores[f.a]).map(f => ({ a: f.a, nombre: f.nombre, dias: h.asesores[f.a], horas: horasSemana(h.asesores[f.a]) }));
        if (!filas.length) return;
        box.innerHTML = card('Horario asignado', `Según el «Horario de personal» vigente desde el ${fFecha(h.desde)}${cambios.length ? ` (cambió en este periodo: ${cambios.map(x => fFecha(x.desde)).join(', ')})` : ''}`, '<div id="tHor"></div>');
        tabla(document.getElementById('tHor'), [
            { k: 'nombre', lbl: 'Asesor', first: true, html: nombreCol, exp: f => f.nombre },
            ...DIAS_C.map((d, i) => ({ k: 'd' + i, lbl: d, html: f => celdaTurno(f.dias[i]), exp: f => textoTurno(f.dias[i]), sort: f => f.dias[i] ? f.dias[i][0] : 9999 })),
            { k: 'horas', lbl: 'Horas/semana', cls: 'r', fmt: v => fDec(v, 1) }
        ], { filas, orden: { k: 'nombre', dir: 1 }, buscar: ['nombre'], exportar: 'Horario asignado', hoja: 'Horario', alClic: f => ficha(f.a, f.nombre, ctx) });
    });
    tabla(document.getElementById('tAdh'), [
        { k: 'nombre', lbl: 'Asesor', first: true, html: nombreCol, exp: f => f.nombre },
        { k: 'dias', lbl: 'Programados', cls: 'r', fmt: fInt },
        { k: 'trabajados', lbl: 'Trabajados', cls: 'r', fmt: fInt },
        { k: 'tardes', lbl: 'Tardes', cls: 'r', fmt: fInt },
        { k: 'minTarde', lbl: 'Min. tarde', cls: 'r', fmt: fInt },
        { k: 'antes', lbl: 'Salidas antes', cls: 'r', fmt: fInt },
        { k: 'minAntes', lbl: 'Min. antes', cls: 'r', fmt: fInt },
        { k: 'aus', lbl: 'Sin conexión', cls: 'r', fmt: fInt },
        { k: 'extra', lbl: 'Días extra', cls: 'r', fmt: fInt, titulo: 'Días con conexión que no estaban en el horario' },
        { k: 'login', lbl: 'Conectado', cls: 'r', fmt: fHM },
        { k: 'progS', lbl: 'Programado', cls: 'r', fmt: fHM, titulo: 'Horas programadas sin almuerzo' },
        { k: 'pConect', lbl: '% Conectado', cls: 'r', fmt: fPct },
        { k: 'puntualidad', lbl: 'Puntualidad', cls: 'r', fmt: fPct, est: f => estado('puntualidad', f.puntualidad, f.area) }
    ], { filas: ases, orden: { k: 'puntualidad', dir: 1 }, buscar: ['nombre'], exportar: 'Adherencia por asesor', hoja: 'Adherencia', total: { nombre: 'Total', ...A },
        alClic: f => detalleAdh(f, rows.filter(r => r.a === f.a), tol) });
    const h = document.getElementById('hAdh');
    if (h) {
        const celda = (r) => {
            if (!r) return '<td class="hm na"></td>';
            if (!r.prog) return `<td class="hm na" title="Sin horario${r.login ? ' · conectado ' + hms(r.login) : ''}">${r.login ? '•' : ''}</td>`;
            if (r.aus) return '<td class="hm na" title="Programado sin conexión" style="background:#cbd5e1">A</td>';
            const t = r.tarde, est = t <= tol ? 'ok' : t <= 15 ? 'warn' : 'bad';
            return `<td class="hm ${est}" title="Programado ${hm(r.entP)}–${hm(r.salP)} · Real ${hm(r.ent)}–${hm(r.sal)}">${t > tol ? t : ''}</td>`;
        };
        const idx = new Map(rows.map(r => [`${r.a}|${r.fecha}`, r]));
        const lista = [...ases].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
        h.innerHTML = `<table class="tbl"><thead><tr><th>Asesor</th>${dias.map(d => `<th class="c">${fCorta(d)}<br><small>${DIAS_L[diaSemana(d)]?.slice(0, 3) || ''}</small></th>`).join('')}</tr></thead>
            <tbody>${lista.map(a => `<tr><td class="name">${esc(a.nombre)}</td>${dias.map(d => celda(idx.get(`${a.a}|${d}`))).join('')}</tr>`).join('')}</tbody></table>`;
    }
}
function detalleAdh(f, rows, tol) {
    rows.sort((a, b) => a.fecha.localeCompare(b.fecha));
    modal({
        titulo: f.nombre, sub: 'Adherencia día por día', ancho: '980px',
        cuerpo: `<div class="tbl-wrap" style="max-height:60vh"><table class="tbl"><thead><tr><th>Fecha</th><th>Programado</th><th>Real</th><th class="r">Tarde</th><th class="r">Antes</th><th class="r">Conectado</th><th class="r">Admin.</th><th class="r">Baño</th><th class="r">Almuerzo</th><th class="r">Break</th><th class="r">Coaching</th></tr></thead><tbody>
            ${rows.map(r => `<tr><td>${esc(fFecha(r.fecha))}</td><td>${r.prog ? `${hm(r.entP)}–${hm(r.salP)}` : '<span class="muted">Sin horario</span>'}</td>
                <td>${r.aus ? chipEst('bad', 'Sin conexión') : `${hm(r.ent)}–${hm(r.sal)}`}</td>
                <td class="r">${r.tarde > tol ? chipEst(r.tarde > 15 ? 'bad' : 'warn', r.tarde + ' min') : (r.tarde >= 0 ? '0' : '—')}</td>
                <td class="r">${r.antes > tol ? chipEst('warn', r.antes + ' min') : (r.antes >= 0 ? '0' : '—')}</td>
                <td class="r">${hms(r.login)}</td><td class="r">${fMS(r.admin)}</td><td class="r">${fMS(r.bano)}</td><td class="r">${fMS(r.alm)}</td><td class="r">${fMS(r.desc)}</td><td class="r">${fMS(r.coach)}</td></tr>`).join('')}
        </tbody></table></div>`
    });
}

// =====================================================================
// DETALLE POR LLAMADA
// =====================================================================
export const SUB_TXT = ['Atendida', 'Sonó sin contestar', 'Abandonada en cola', 'Abandonada', 'Marcando'];
export const COLA_TXT = { 2: 'Oficinas Centrales', 3: 'Transporte', 4: 'E-Commerce', 5: 'Servicio Técnico', 6: 'Teki', 11: 'Viajes MAX' };
const FILTROS_DET = [
    ['todas', 'Todas'], ['ent', 'Entrantes'], ['at', 'Entrantes atendidas'], ['noat', 'Entrantes no atendidas'], ['ring', 'Ringing (sonó sin contestar)'],
    ['sal', 'Salientes'], ['salc', 'Salientes conectadas'], ['salnc', 'Salientes no conectadas'], ['recl', 'Con reclamo'], ['rec', 'Con recontacto'],
    ['enc', 'Con encuesta'], ['det', 'Detractores (1-6)'], ['nofrc', 'No resuelto (PRE2)'], ['nota', 'Con nota Sento'], ['notabaja', 'Nota Sento menor a la meta']
];
export async function detalle(el, ctx) {
    if (!hayParticiones('det')) { el.innerHTML = sinDatos('llamadas (sincroniza Llamadas por agente)'); return; }
    let desde = ctx.desde; const hasta = ctx.hasta;
    const limite = new Date(hasta + 'T12:00:00Z'); limite.setUTCDate(limite.getUTCDate() - 30);
    const recorte = desde < limite.toISOString().slice(0, 10);
    if (recorte) desde = limite.toISOString().slice(0, 10);
    const [, rows] = await Promise.all([cargarMotivos(), Datos.filas('det', desde, hasta, opts(ctx))]);
    if (!ctx.vigente()) return;
    if (!rows.length) { el.innerHTML = sinPeriodo(); return; }
    const metaNota = meta('nota', ctx.area) ?? 95;
    for (const r of rows) { r.p1 = r.nps >= 0 ? Math.floor(r.nps / 10) : 0; r.p2 = r.nps >= 0 ? r.nps % 10 : 0; r.fh = `${r.fecha} ${String(Math.floor(r.t / 3600)).padStart(2, '0')}:${String(Math.floor(r.t % 3600 / 60)).padStart(2, '0')}:${String(r.t % 60).padStart(2, '0')}`; r.motivo = motivoDe(r.mot); }
    const cumple = {
        todas: () => true, ent: r => r.dir !== 1, at: r => r.dir !== 1 && r.sub === 0, noat: r => r.dir !== 1 && r.sub !== 0, ring: r => r.dir !== 1 && r.sub === 1,
        sal: r => r.dir === 1, salc: r => r.dir === 1 && r.sub === 0, salnc: r => r.dir === 1 && r.sub !== 0, recl: r => r.recl, rec: r => r.rec === 1, enc: r => r.p1 || r.p2,
        det: r => r.p1 && r.p1 < 7, nofrc: r => r.p2 === 2, nota: r => r.nota >= 0, notabaja: r => r.nota >= 0 && r.nota < metaNota
    };
    // Una llamada puede tener varios tramos (sonó con un asesor y la tomó otro): se cuentan llamadas únicas
    const at = rows.filter(r => r.dir !== 1 && r.sub === 0), unicas = (fn) => new Set(rows.filter(fn).map(r => r.id)).size;
    const nSal = rows.filter(r => r.dir === 1).length, nSalC = rows.filter(r => r.dir === 1 && r.sub === 0).length;
    const campVis = [...new Set(rows.map(r => r.camp).filter(c => c >= 0))].sort((x, y) => campanaDe(x).localeCompare(campanaDe(y)));
    // Entrantes contadas igual que el reporte de colas de Neotel (el del Resumen y Llamadas y servicio): solo las que entran por una cola;
    // cada asesor que atiende cuenta como una atendida (una transferida cuenta dos veces) y se suman las que nadie atendió
    const enCola = rows.filter(r => r.dir !== 1 && r.cola > 0), atNeo = enCola.filter(r => r.sub === 0);
    const idsAt = new Set(atNeo.map(r => r.id)), sinAt = new Set(enCola.filter(r => !idsAt.has(r.id)).map(r => r.id)).size;
    el.innerHTML = `
        ${recorte ? notaCruces(`El detalle se muestra para un máximo de 31 días: del ${esc(fFecha(desde))} al ${esc(fFecha(hasta))}.`) : ''}
        <div class="grid k4">
            ${kpi({ lbl: 'Llamadas entrantes', icon: 'fa-phone', valor: atNeo.length + sinAt, nota: `${fInt(atNeo.length)} atendidas · ${fInt(rows.filter(r => r.dir !== 1 && r.sub === 1).length)} ringing · ${fInt(unicas(r => r.dir !== 1))} llamadas distintas` })}
            ${kpi({ lbl: 'Llamadas salientes', icon: 'fa-phone-volume', valor: nSal, nota: `${fInt(nSalC)} conectadas` })}
            ${kpi({ lbl: 'Con tipificación', icon: 'fa-tags', valor: at.filter(r => r.mot >= 0 && !esSistema(r.mot)).length, nota: `${fInt(at.filter(r => r.recl).length)} reclamos` })}
            ${kpi({ lbl: 'Con encuesta', icon: 'fa-face-smile', valor: unicas(r => r.p1 || r.p2), nota: `${fInt(unicas(r => r.p1 && r.p1 < 7))} detractores` })}
            ${kpi({ lbl: 'Con nota de Sento', icon: 'fa-star-half-stroke', valor: unicas(r => r.nota >= 0), nota: `${fInt(at.filter(r => r.rec === 1).length)} con recontacto` })}
        </div>
        <div class="card"><div class="card-b">
            <div class="toolbar">
                <div class="search"><i class="fas fa-magnifying-glass"></i><input class="input sm" id="dq" placeholder="Teléfono, ID de llamada o asesor" style="min-width:260px"></div>
                <select class="select sm" id="df">${FILTROS_DET.map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select>
                ${campVis.length > 1 ? `<select class="select sm" id="dc"><option value="">Todas las campañas</option>${campVis.map(i => `<option value="${i}">${esc(campanaDe(i))}</option>`).join('')}</select>` : ''}
                <div class="grow"></div><span class="muted" id="dn"></span>
            </div>
            <div id="tDet"></div>
        </div></div>`;
    const cols = [
        { k: 'fh', lbl: 'Fecha', html: f => `${fCorta(f.fecha)} <small class="muted">${hms(f.t)}</small>`, exp: f => f.fh },
        { k: 'id', lbl: 'ID llamada' },
        { k: 'ani', lbl: 'Teléfono' },
        { k: 'nombre', lbl: 'Asesor', html: f => esc(f.nombre || '—'), exp: f => f.nombre },
        // Sin cola (salientes, transferidas): se muestra el grupo de Neotel del reporte nuevo
        { k: 'cola', lbl: 'Cola o grupo', html: f => f.cola ? esc(COLA_TXT[f.cola] || `Cola ${f.cola}`) : f.grp >= 0 ? `<span class="muted">${esc(grupoDe(f.grp))}</span>` : '—', exp: f => f.cola ? COLA_TXT[f.cola] || f.cola : grupoDe(f.grp) },
        { k: 'dir', lbl: 'Tipo', html: f => f.dir === 1 ? 'Saliente' : 'Entrante', exp: f => f.dir === 1 ? 'Saliente' : 'Entrante' },
        ...(campVis.length ? [{ k: 'camp', lbl: 'Campaña', html: f => esc(campanaDe(f.camp) || '—'), exp: f => campanaDe(f.camp) }] : []),
        { k: 'sub', lbl: 'Estado', html: f => f.dir === 1 ? (f.sub === 0 ? 'Conectada' : chipEst('warn', 'No conectada')) : f.sub === 0 ? 'Atendida' : chipEst('bad', SUB_TXT[f.sub] || '—'),
            exp: f => f.dir === 1 ? (f.sub === 0 ? 'Conectada' : 'No conectada') : SUB_TXT[f.sub] },
        { k: 'dur', lbl: 'Duración', cls: 'r', fmt: fMS },
        { k: 'motivo', lbl: 'Motivo', html: f => `<span style="white-space:normal">${esc(f.mot >= 0 ? f.motivo.split(' › ').slice(-1)[0] : '—')}</span>${f.recl ? ' ' + chipEst('bad', 'Reclamo') : ''}`, exp: f => f.mot >= 0 ? f.motivo : '' },
        { k: 'p1', lbl: 'NPS', cls: 'c', html: f => f.p1 ? chipEst(f.p1 >= 9 ? 'ok' : f.p1 >= 7 ? 'warn' : 'bad', String(f.p1)) : '—', exp: f => f.p1 || null },
        { k: 'p2', lbl: 'Resuelto', cls: 'c', html: f => f.p2 === 1 ? 'Sí' : f.p2 === 2 ? chipEst('bad', 'No') : '—', exp: f => f.p2 === 1 ? 'Sí' : f.p2 === 2 ? 'No' : '' },
        { k: 'nota', lbl: 'Nota', cls: 'c', html: f => f.nota >= 0 ? chipEst(estado('nota', f.nota, f.area), String(f.nota)) : '—', exp: f => f.nota >= 0 ? f.nota : null },
        { k: 'rec', lbl: 'Recontacto', cls: 'c', html: f => f.rec === 1 ? chipEst('warn', 'Sí') : f.rec === 0 ? 'No' : '<span class="muted">—</span>', exp: f => f.rec === 1 ? 'Sí' : f.rec === 0 ? 'No' : '' }
    ];
    const pintar = () => {
        const q = $q('#dq').value.trim().toLowerCase(), fx = cumple[$q('#df').value], cp = $q('#dc')?.value ?? '';
        const d = q.replace(/\D/g, '');
        const vis = rows.filter(r => fx(r) && (cp === '' || r.camp === Number(cp)) && (!q || (d && (r.ani.includes(d) || r.id.includes(d))) || (r.nombre || '').toLowerCase().includes(q)));
        $q('#dn').textContent = `${fInt(vis.length)} llamadas`;
        tabla(document.getElementById('tDet'), cols, { filas: vis, orden: { k: 'fh', dir: -1 }, exportar: 'Detalle de llamadas', hoja: 'Llamadas', filasMax: 300, alClic: f => fichaLlamada(f, rows) });
    };
    const $q = (s) => el.querySelector(s);
    let tm = null;
    $q('#dq').oninput = () => { clearTimeout(tm); tm = setTimeout(pintar, 250); };
    $q('#df').onchange = pintar;
    if ($q('#dc')) $q('#dc').onchange = pintar;
    pintar();
}
function fichaLlamada(f, rows) {
    const hist = f.ani && f.ani.length >= 8 ? rows.filter(r => r.ani === f.ani).sort((a, b) => (a.fecha + a.t).localeCompare(b.fecha + b.t) || a.t - b.t) : [];
    const it = (l, v) => `<div class="it"><span>${l}</span><b>${v}</b></div>`;
    modal({
        titulo: `Llamada ${f.id}`, sub: `${fFecha(f.fecha)} · ${hms(f.t)} · ${f.dir === 1 ? 'Saliente' : 'Entrante'} · ${f.cola ? COLA_TXT[f.cola] || 'Cola ' + f.cola : grupoDe(f.grp) || 'Sin cola'}`, ancho: '900px',
        cuerpo: `<div class="kv">
            ${it('Teléfono', esc(f.ani || '—'))}${it('Asesor', esc(f.nombre || '—'))}${it('Estado', esc(f.dir === 1 ? (f.sub === 0 ? 'Conectada' : 'No conectada') : SUB_TXT[f.sub] || '—'))}${it('Duración con el asesor', fMS(f.dur))}
            ${f.camp >= 0 ? it('Campaña', esc(campanaDe(f.camp))) : ''}${!f.cola && f.grp >= 0 ? it('Grupo en Neotel', esc(grupoDe(f.grp))) : ''}
            ${it('Motivo', `<span style="font-size:calc(13px * var(--tx, 1))">${esc(f.mot >= 0 ? f.motivo : 'Sin tipificar')}</span>`)}${it('Reclamo', f.recl ? 'Sí' : 'No')}
            ${it('NPS (PRE1)', f.p1 || '—')}${it('¿Se resolvió? (PRE2)', f.p2 === 1 ? 'Sí' : f.p2 === 2 ? 'No' : '—')}${it('Nota Sento', f.nota >= 0 ? f.nota : '—')}
            ${it('Volvió a llamar en 7 días', f.rec === 1 ? 'Sí' : f.rec === 0 ? 'No' : 'Aún no se sabe')}</div>
            ${hist.length > 1 ? `<h4 style="margin:18px 0 8px">Llamadas de este número en el periodo (${hist.length})</h4>
            <div class="tbl-wrap" style="max-height:40vh"><table class="tbl"><thead><tr><th>Fecha</th><th>Asesor</th><th>Estado</th><th>Motivo</th><th class="c">NPS</th><th class="c">Nota</th></tr></thead><tbody>
            ${hist.map(r => `<tr style="${r.id === f.id ? 'background:#eef4ff' : ''}"><td>${fCorta(r.fecha)} ${hms(r.t)}</td><td>${esc(r.nombre || '—')}</td><td>${esc(SUB_TXT[r.sub] || '')}</td><td style="white-space:normal">${esc(r.mot >= 0 ? motivoDe(r.mot).split(' › ').slice(-1)[0] : '—')}</td><td class="c">${r.p1 || '—'}</td><td class="c">${r.nota >= 0 ? r.nota : '—'}</td></tr>`).join('')}
            </tbody></table></div>` : ''}`
    });
}

// =====================================================================
// LLAMADAS POR AGENTE (base «Llamadas por agente»: entrantes, ringing, dialing y salientes)
// =====================================================================
export async function llamadasAgente(el, ctx) {
    if (!hayParticiones('llam')) { el.innerHTML = sinDatos('llamadas por agente (sincroniza Llamadas por agente)'); return; }
    const [a0, a1] = periodoAnterior(ctx.desde, ctx.hasta), o = opts(ctx);
    const [rows, prev] = await Promise.all([Datos.filas('llam', ctx.desde, ctx.hasta, o), Datos.filas('llam', a0, a1, o)]);
    if (!ctx.vigente()) return;
    if (!rows.length) { el.innerHTML = sinPeriodo(); return; }
    const A = Agg.llam(rows), P = Agg.llam(prev);
    const sinSal = !rows.some(r => r.salC !== undefined);
    const ases = porAsesor(rows, Agg.llam).filter(f => f.total > 0);
    el.innerHTML = `
        ${sinSal ? '<div class="alert warn"><i class="fas fa-rotate"></i><div>Para ver salientes y dialing, vuelve a sincronizar en <a href="#/fuentes">Fuentes de datos</a>.</div></div>' : ''}
        <div class="grid k4">
            ${kpi({ lbl: 'Entrantes atendidas', icon: 'fa-phone', valor: A.at, anterior: P.at || null, nota: `Duración promedio ${fMS(A.durProm)}` })}
            ${kpi({ lbl: 'Ringing (sonó sin contestar)', icon: 'fa-bell', valor: A.perd, anterior: P.perd || null, mejor: -1, nota: `${fPct(A.pRing)} de las que le sonaron al asesor` })}
            ${kpi({ lbl: 'Salientes conectadas', icon: 'fa-phone-volume', valor: A.salC, anterior: P.salC || null, nota: `${fPct(A.pCont)} de ${fInt(A.salT)} marcadas · ${fMS(A.durSProm)} promedio${A.salRT ? ` · ${fInt(A.salRC)} de RRSS` : ''}` })}
            ${kpi({ lbl: 'Salientes no conectadas', icon: 'fa-phone-slash', valor: A.salNC, anterior: P.salNC || null, mejor: -1, nota: `${fInt(A.salInt)} a extensiones o números cortos${A.dial ? ` · ${fInt(A.dial)} en dialing` : ''}` })}
        </div>
        <div class="grid c2">
            ${card('Entrantes por asesor', 'Atendidas y ringing (le sonó y no contestó)', `<div class="chart-box" style="height:${Math.max(320, Math.min(ases.length, 30) * 32 + 70)}px"><canvas id="gLaE"></canvas></div>`)}
            ${card('Salientes por asesor', A.salRT ? 'Conectadas por campaña (Distelsa y RRSS) y no conectadas' : 'Conectadas y no conectadas', `<div class="chart-box" style="height:${Math.max(320, Math.min(ases.length, 30) * 32 + 70)}px"><canvas id="gLaS"></canvas></div>`)}
        </div>
        ${card('Ringing por periodo', `Llamadas que le sonaron a un asesor y no contestó, por ${ctx.gran === 'dia' ? 'día' : ctx.gran}`, canvas('gLaR'))}
        ${card('Detalle por asesor', 'Haz clic en un asesor para ver su ficha', '<div id="tLa"></div>', '<button class="btn sm" id="laCols"></button>')}`;
    const top = (k) => [...ases].sort((a, b) => b[k] - a[k]).slice(0, 30);
    const barras = (id, lista, sets) => grafica(document.getElementById(id), {
        type: 'bar', data: { labels: nombresCortos(lista.map(f => f.nombre)), datasets: sets.map(([k, l, c]) => ({ label: l, data: lista.map(f => f[k] || 0), backgroundColor: c })) },
        options: { indexAxis: 'y', scales: { x: { stacked: true, beginAtZero: true }, y: { stacked: true, grid: { display: false }, ticks: { autoSkip: false, font: LETRA_EJE } } },
            interaction: { mode: 'index', intersect: false }, plugins: { tooltip: { callbacks: { title: it => lista[it[0].dataIndex].nombre } } } }
    });
    barras('gLaE', top('at'), [['at', 'Atendidas', COLOR.azul], ['perd', 'Ringing', COLOR.rojo]]);
    barras('gLaS', top('salT'), A.salRT ? [['salDC', 'Conectadas Distelsa', COLOR.verde], ['salRC', 'Conectadas RRSS', COLOR.morado || '#6E4BBD'], ['salNC', 'No conectadas', '#9aa8bd']]
        : [['salC', 'Conectadas', COLOR.verde], ['salNC', 'No conectadas', '#9aa8bd']]);
    const ks = periodos(ctx.desde, ctx.hasta, ctx.gran), m = porPeriodo(rows, ctx.gran, Agg.llam);
    grafica(document.getElementById('gLaR'), {
        type: 'bar', data: { labels: ks.map(k => etiquetaPeriodo(k, ctx.gran)), datasets: [
            { type: 'bar', label: 'Ringing', data: ks.map(k => m.get(k)?.perd ?? null), backgroundColor: COLOR.rojo, borderRadius: 4, yAxisID: 'y', order: 2 },
            { type: 'line', label: '% Ringing', data: ks.map(k => m.get(k)?.pRing ?? null), borderColor: COLOR.azulOsc, backgroundColor: COLOR.azulOsc, yAxisID: 'y2', tension: .3, pointRadius: 3, order: 1, etiquetas: false,
                fmtEtiqueta: v => `${(Math.round(v * 1000) / 10).toLocaleString('es-GT')}%` }
        ] },
        options: { interaction: { mode: 'index', intersect: false }, scales: { y: { beginAtZero: true }, y2: { position: 'right', ...ejePct({ max: undefined }), grid: { drawOnChartArea: false } } },
            plugins: { tooltip: { callbacks: { title: it => detallePeriodo(ks[it[0].dataIndex], ctx.gran), label: c => c.dataset.yAxisID === 'y2' ? `% Ringing: ${fPct(c.parsed.y)}` : `Ringing: ${fInt(c.parsed.y)}` } } } }
    });
    const COLS = [
        { k: 'nombre', lbl: 'Asesor', first: true, html: nombreCol, exp: f => f.nombre },
        { k: 'at', lbl: 'Entrantes atendidas', cls: 'r', fmt: fInt },
        { k: 'perd', lbl: 'Ringing', cls: 'r', fmt: fInt, titulo: 'Le sonó y no contestó' },
        { k: 'pRing', lbl: '% Ringing', cls: 'r', fmt: fPct, titulo: 'Ringing ÷ (atendidas + ringing)' },
        { k: 'salC', lbl: 'Salientes conectadas', cls: 'r', fmt: fInt },
        { k: 'salNC', lbl: 'Salientes no conectadas', cls: 'r', fmt: fInt },
        { k: 'pCont', lbl: '% Contactabilidad', cls: 'r', fmt: fPct, titulo: 'Salientes conectadas ÷ salientes marcadas (sin extensiones)' },
        { k: 'durProm', lbl: 'Duración entrante', cls: 'r', fmt: fMS },
        { k: 'durSProm', lbl: 'Duración saliente', cls: 'r', fmt: fMS },
        { k: 'salT', lbl: 'Salientes marcadas', cls: 'r', fmt: fInt },
        { k: 'salInt', lbl: 'A extensiones o números cortos', cls: 'r', fmt: fInt },
        { k: 'salDC', lbl: 'Conectadas campaña Distelsa', cls: 'r', fmt: fInt, titulo: 'Salientes conectadas de la campaña DISTELSA' },
        { k: 'salRC', lbl: 'Conectadas campaña RRSS', cls: 'r', fmt: fInt, titulo: 'Salientes conectadas de la campaña SALIENTE DISTELSA RRSS' },
        { k: 'salRT', lbl: 'Marcadas campaña RRSS', cls: 'r', fmt: fInt },
        { k: 'pContR', lbl: '% Contactabilidad RRSS', cls: 'r', fmt: fPct, titulo: 'Conectadas RRSS ÷ marcadas RRSS' },
        { k: 'dial', lbl: 'Dialing', cls: 'r', fmt: fInt },
        { k: 'total', lbl: 'Total de registros', cls: 'r', fmt: fInt }
    ];
    const PRE = [
        { id: 'uso', lbl: 'Más usadas', ks: ['at', 'perd', 'pRing', 'salC', 'salNC', 'pCont', 'durProm'] },
        { id: 'ent', lbl: 'Entrantes', ks: ['at', 'perd', 'pRing', 'dial', 'durProm'] },
        { id: 'sal', lbl: 'Salientes', ks: ['salT', 'salC', 'salNC', 'pCont', 'durSProm', 'salInt'] },
        { id: 'camp', lbl: 'Salientes por campaña', ks: ['salC', 'salDC', 'salRC', 'salRT', 'pContR'] }
    ];
    const pintar = (cols) => tabla(document.getElementById('tLa'), cols, { filas: ases, orden: { k: 'at', dir: -1 }, buscar: ['nombre'], exportar: 'Llamadas por agente', hoja: 'Llamadas',
        total: { nombre: 'Total', ...A }, alClic: f => ficha(f.a, f.nombre, ctx) });
    pintar(selectorColumnas(document.getElementById('laCols'), 'llamAgente', COLS, PRE, pintar));
}


// ---------------------------------------------------------------------
// Inicio: cómo vamos y a dónde ir según lo que se quiere saber
// ---------------------------------------------------------------------
const PREGUNTAS = [
    { ir: 'llamadas', g: 'El servicio', icon: 'fa-phone-volume', q: '¿Cómo va el servicio?', d: 'Llamadas entrantes, atendidas, abandono y nivel de servicio por hora y por cola.', hoy: true },
    { ir: 'resumen', g: 'El servicio', icon: 'fa-chart-pie', q: '¿Cómo vamos en general?', d: 'Un tablero con lo principal de todo: servicio, productividad, calidad y NPS.' },
    { ir: 'desempeno', g: 'Los asesores', icon: 'fa-user-check', q: '¿Cómo va un asesor?', d: 'Todos sus indicadores juntos. Busca al asesor y da clic en su nombre para ver su ficha.' },
    { ir: 'adherencia', g: 'Los asesores', icon: 'fa-user-clock', q: '¿Quién llegó tarde o faltó?', d: 'Entradas, salidas, ausencias y tiempo conectado contra el horario asignado.' },
    { ir: 'vacaciones', g: 'Los asesores', icon: 'fa-umbrella-beach', q: '¿Quién sale de vacaciones y por qué esa semana?', d: 'Plan del año con el calendario, el servicio proyectado y el porqué de cada fecha.' },
    { ir: 'calidad', g: 'Los asesores', icon: 'fa-star-half-stroke', q: '¿Qué tal la calidad?', d: 'Notas de Sento por asesor y por semana, con la meta.' },
    { ir: 'nps', g: 'Los asesores', icon: 'fa-face-smile', q: '¿Qué dicen los clientes en la encuesta?', d: 'NPS y FRC por asesor y por área.' },
    { ir: 'productividad', g: 'Los asesores', icon: 'fa-stopwatch', q: '¿Cuánto produce cada asesor?', d: 'Llamadas por hora, duración de las llamadas y tiempos de conexión.' },
    { ir: 'llamadasAgente', g: 'Los asesores', icon: 'fa-headset', q: '¿Cuántas llamadas hace y recibe cada asesor?', d: 'Entrantes, ringing, salientes y salientes por campaña.' },
    { ir: 'tipificaciones', g: 'Los clientes', icon: 'fa-tags', q: '¿Por qué llaman los clientes?', d: 'Motivos más frecuentes, reclamos y cuánto se tipifica.' },
    { ir: 'recontactos', g: 'Los clientes', icon: 'fa-rotate-left', q: '¿Quién vuelve a llamar?', d: 'Clientes que llamaron otra vez en los 7 días siguientes (FRC real).' },
    { ir: 'detalle', g: 'Los clientes', icon: 'fa-magnifying-glass', q: 'Buscar una llamada o un teléfono', d: 'Cada llamada con su asesor, motivo, encuesta y nota.' },
    { ir: 'custom', g: 'Herramientas', icon: 'fa-table-cells', q: 'Armar mi propio reporte', d: 'Elige datos, filas y valores; cruza bases y guarda tus vistas.' },
    { ir: 'fuentes', g: 'Herramientas', icon: 'fa-rotate', q: 'Actualizar los datos', d: 'Sincroniza las bases de Excel de la carpeta «Archivos 2026».' }
];
export async function inicio(el) {
    const visible = (id) => { const m = MODULOS.find(x => x.id === id); return m && puedeVerModulo(m); };
    const ult = Datos.ultimaFecha();
    const h = new Date().getHours(), saludo = h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
    const nombre = (S.perfil?.nombre || '').split(' ')[0];
    const tarjetas = PREGUNTAS.filter(p => visible(p.ir));
    el.innerHTML = `
        <div class="ini-hola"><h2>${saludo}${nombre ? `, ${esc(nombre)}` : ''}</h2>
            <p class="muted">${ult ? `Datos hasta el <b>${esc(fFecha(ult))}</b>.` : 'Todavía no hay datos sincronizados.'} ¿Qué quieres revisar?</p></div>
        <div id="iniFoto"></div>
        ${[...new Set(tarjetas.map(p => p.g))].map(g => `<h3 class="ini-sec">${esc(g)}</h3><div class="ini-grid">${tarjetas.filter(p => p.g === g).map(p => `<a class="ini-card" href="#/${p.ir}" data-ir="${p.ir}" ${p.hoy ? 'data-hoy="1"' : ''}>
            <span class="ini-ic"><i class="fas ${p.icon}"></i></span><span class="ini-tx"><b>${esc(p.q)}</b><span>${esc(p.d)}</span></span><i class="fas fa-chevron-right ini-ir"></i></a>`).join('')}</div>`).join('')}`;
    // La tarjeta del servicio abre el último día con datos
    el.querySelectorAll('.ini-card[data-hoy]').forEach(a => a.onclick = (e) => { if (!ult || !window.metricasIr) return; e.preventDefault(); window.metricasIr(a.dataset.ir, { modo: 'dia', dia: ult }); });
    // Cómo vamos: último día y semana en curso (si el rol ve el servicio por cola)
    if (!ult || !visible('llamadas')) return;
    const d = new Date(ult + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); const lunes = d.toISOString().slice(0, 10);
    const area = S.filtros?.area || '*';
    const [dia, sem] = await Promise.all([Datos.filas('colas', ult, ult, { area }), Datos.filas('colas', lunes, ult, { area })]);
    const D = Agg.colas(dia), W = Agg.colas(sem), box = el.querySelector('#iniFoto');
    if (!box || !D.tot) return;
    const ar = area === '*' ? null : area;
    box.innerHTML = `<div class="card"><div class="card-h"><div><h3>Así vamos</h3><div class="sub">${esc(fFecha(ult))} y semana desde el ${esc(fFecha(lunes))} · ${esc(area === '*' ? (S.filtros?.areas?.length > 1 ? 'áreas elegidas' : 'todas las áreas') : nombreArea(area))}</div></div></div>
        <div class="card-b"><div class="grid k4">
            ${kpi({ lbl: 'Llamadas del día', icon: 'fa-phone', valor: D.tot, nota: `${fInt(D.at)} atendidas · ${fInt(D.aband)} abandonadas` })}
            ${kpi({ lbl: '% Atención del día', icon: 'fa-headset', valor: D.atencion, fmt: fPct, est: estado('atencion', D.atencion, ar), metaTxt: metaTexto('atencion', ar, fPct) })}
            ${kpi({ lbl: '% Servicio (15 s) del día', icon: 'fa-gauge-high', valor: D.servicio, fmt: fPct, est: estado('servicio', D.servicio, ar), metaTxt: metaTexto('servicio', ar, fPct) })}
            ${kpi({ lbl: '% Servicio (15 s) de la semana', icon: 'fa-calendar-week', valor: W.servicio, fmt: fPct, est: estado('servicio', W.servicio, ar), nota: `${fInt(W.tot)} llamadas en la semana` })}
        </div></div></div>`;
}
