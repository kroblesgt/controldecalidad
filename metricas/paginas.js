// =====================================================================
// Métricas Call Center · páginas de análisis
// Resumen, Llamadas y servicio, Productividad, Notas de calidad, NPS y FRC, Desempeño por asesor.
// =====================================================================
import {
    S, esc, ok, iniciales, redondear, fInt, fDec, fPct, fMS, fHM, fNota, fNps, fFecha,
    periodos, clavePeriodo, etiquetaPeriodo, detallePeriodo, periodoAnterior, diasEntre, diaSemana, DIAS_L,
    puede, todasEmpresas, areasVisibles, nombreArea, nombreEmpresa, esAdmin, puedeSincronizar, puedeExportar,
    meta, estado, metaTexto, Agg, agrupar, Datos, kpi, vacio, tabla, exportarExcel, modal,
    grafica, COLOR, SERIE, ejePct
} from './core.js';

// ---------------------------------------------------------------------
// Piezas comunes
// ---------------------------------------------------------------------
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
        kpi({ lbl: '% Servicio (15 s)', icon: 'fa-gauge-high', valor: C.servicio, anterior: CA.servicio, fmt: fPct, est: estado('servicio', C.servicio, ar), metaTxt: metaTexto('servicio', ar, fPct) }),
        kpi({ lbl: '% Servicio (20 s)', icon: 'fa-gauge', valor: C20.servicio20, anterior: C20A.servicio20, fmt: fPct, est: estado('servicio20', C20.servicio20, ar), metaTxt: metaTexto('servicio20', ar, fPct) }),
        kpi({ lbl: '% Abandono', icon: 'fa-phone-slash', valor: C.abandono, anterior: CA.abandono, fmt: fPct, mejor: -1, est: estado('abandono', C.abandono, ar), metaTxt: metaTexto('abandono', ar, fPct) }));
    if (vp) tarjetas.push(
        kpi({ lbl: 'Llamadas por hora', icon: 'fa-headset', valor: P.lph, anterior: PA.lph, fmt: v => fDec(v, 1), est: estado('lph', P.lph, ar), metaTxt: metaTexto('lph', ar, v => fDec(v, 1)), nota: `${fInt(new Set(prod.map(r => r.a)).size)} asesores` }),
        kpi({ lbl: 'TMO', icon: 'fa-stopwatch', valor: P.tmo, anterior: PA.tmo, fmt: fMS, mejor: -1, est: estado('tmo', P.tmo, ar), metaTxt: metaTexto('tmo', ar, fMS) }));
    if (vn) tarjetas.push(kpi({ lbl: 'Nota de calidad', icon: 'fa-star', valor: N.nota, anterior: NA.nota, fmt: fNota, est: estado('nota', N.nota, ar), metaTxt: `Verde ≥ ${meta('nota', ar)}`, nota: `${fInt(N.n)} llamadas evaluadas` }));
    if (vs) tarjetas.push(
        kpi({ lbl: 'NPS', icon: 'fa-face-smile', valor: Q.nps, anterior: QA.nps, fmt: fNps, est: estado('nps', Q.nps, ar), metaTxt: metaTexto('nps', ar, fNps), nota: `${fInt(Q.resp)} respuestas` }),
        kpi({ lbl: 'FRC', icon: 'fa-circle-check', valor: Q.frc, anterior: QA.frc, fmt: fPct, est: estado('frc', Q.frc, ar), metaTxt: metaTexto('frc', ar, fPct) }));
    const g2 = granTendencia(ctx);
    const multiArea = ctx.area === '*' && areasVisibles().length > 1;
    el.innerHTML = `
        <div class="grid k4">${tarjetas.join('')}</div>
        <div class="grid ${vm && (vn || vs) ? 'c32' : ''}">
            ${vm ? card('Llamadas y nivel de servicio', `Por ${ctx.gran === 'dia' ? 'día' : ctx.gran}`, colas.length ? canvas('gLlam') : sinPeriodo()) : ''}
            ${vn || vs ? card('Calidad y satisfacción', `Por ${g2}`, notas.length || nps.length ? canvas('gCal') : sinPeriodo()) : ''}
        </div>
        ${multiArea ? card('Comparativo por área', 'Mismo periodo; la comparación con el periodo anterior está en las tarjetas', '<div id="tArea"></div>') : ''}
        ${!vm && vp ? card('Llamadas por hora del equipo', `Por ${ctx.gran === 'dia' ? 'día' : ctx.gran}`, prod.length ? canvas('gProd') : sinPeriodo()) : ''}`;
    if (vm && colas.length) {
        const ks = periodos(ctx.desde, ctx.hasta, ctx.gran), m = porPeriodo(colas, ctx.gran, Agg.colas);
        grafica(document.getElementById('gLlam'), {
            type: 'bar',
            data: {
                labels: ks.map(k => etiquetaPeriodo(k, ctx.gran)), datasets: [
                    { label: 'Atendidas', data: ks.map(k => m.get(k)?.at ?? null), backgroundColor: COLOR.azul, stack: 's', order: 2 },
                    { label: 'Abandonadas', data: ks.map(k => m.get(k)?.aband ?? null), backgroundColor: '#f6a5a5', stack: 's', order: 2 },
                    { type: 'line', label: '% Servicio (15 s)', data: ks.map(k => m.get(k)?.servicio ?? null), borderColor: COLOR.verde, backgroundColor: COLOR.verde, yAxisID: 'y2', tension: .3, pointRadius: 2, order: 1 }
                ]
            },
            options: { interaction: { mode: 'index', intersect: false }, scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, beginAtZero: true }, y2: { position: 'right', ...ejePct(), grid: { drawOnChartArea: false } } },
                plugins: { tooltip: { callbacks: { label: c => c.dataset.yAxisID === 'y2' ? `${c.dataset.label}: ${fPct(c.parsed.y)}` : `${c.dataset.label}: ${fInt(c.parsed.y)}` } } } }
        });
    }
    if ((vn || vs) && (notas.length || nps.length)) {
        const ks = periodos(ctx.desde, ctx.hasta, g2), mn = porPeriodo(notas, g2, Agg.notas), mq = porPeriodo(nps, g2, Agg.nps);
        const ds = [];
        if (vn) ds.push({ label: 'Nota de calidad', data: ks.map(k => mn.get(k)?.nota ?? null), borderColor: COLOR.azul, backgroundColor: COLOR.azul, tension: .3, yAxisID: 'y' });
        if (vs) ds.push({ label: 'NPS', data: ks.map(k => mq.get(k)?.nps ?? null), borderColor: COLOR.naranja, backgroundColor: COLOR.naranja, tension: .3, yAxisID: 'y' },
            { label: 'FRC', data: ks.map(k => mq.get(k)?.frc ?? null), borderColor: COLOR.teal, backgroundColor: COLOR.teal, borderDash: [5, 4], tension: .3, yAxisID: 'y2' });
        grafica(document.getElementById('gCal'), {
            type: 'line', data: { labels: ks.map(k => etiquetaPeriodo(k, g2)), datasets: ds },
            options: { spanGaps: true, interaction: { mode: 'index', intersect: false }, scales: { y: { suggestedMin: 40, suggestedMax: 100 }, y2: { position: 'right', ...ejePct({ min: 0.4 }), grid: { drawOnChartArea: false }, display: vs } },
                plugins: { tooltip: { callbacks: { label: c => c.dataset.label === 'FRC' ? `FRC: ${fPct(c.parsed.y)}` : `${c.dataset.label}: ${redondear(c.parsed.y)}` } } } }
        });
    }
    if (!vm && vp && prod.length) {
        const ks = periodos(ctx.desde, ctx.hasta, ctx.gran), m = porPeriodo(prod, ctx.gran, Agg.prod);
        grafica(document.getElementById('gProd'), { type: 'line', data: { labels: ks.map(k => etiquetaPeriodo(k, ctx.gran)), datasets: [{ label: 'Llamadas por hora', data: ks.map(k => m.get(k)?.lph ?? null), borderColor: COLOR.azul, backgroundColor: COLOR.azulSuave, fill: true, tension: .3 }] },
            options: { spanGaps: true, plugins: { legend: { display: false }, tooltip: { callbacks: { label: tipLabel(v => fDec(v, 2)) } } } } });
    }
    if (multiArea) {
        const filas = areasVisibles().map(a => {
            const c = Agg.colas(colas.filter(r => r.area === a)), c2 = Agg.c20(c20.filter(r => r.area === a)), p = Agg.prod(prod.filter(r => r.area === a));
            const n = Agg.notas(notas.filter(r => r.area === a)), q = Agg.nps(nps.filter(r => r.area === a));
            return { area: a, nombre: nombreArea(a), tot: c.tot || null, servicio: c.servicio, servicio20: c2.servicio20, abandono: c.abandono, lph: p.lph, tmo: p.tmo, nota: n.nota, nps: q.nps, frc: q.frc, asesores: new Set(prod.filter(r => r.area === a).map(r => r.a)).size || null };
        }).filter(f => f.tot || f.lph || f.nota || f.nps);
        const cols = [
            { k: 'nombre', lbl: 'Área', first: true, html: f => `<span class="name">${esc(f.nombre)}</span>` },
            ...(vm ? [{ k: 'tot', lbl: 'Entrantes', cls: 'r', fmt: fInt }, { k: 'servicio', lbl: '% Servicio 15 s', cls: 'r', fmt: fPct, est: f => estado('servicio', f.servicio, f.area) },
                { k: 'servicio20', lbl: '% Servicio 20 s', cls: 'r', fmt: fPct, est: f => estado('servicio20', f.servicio20, f.area) }, { k: 'abandono', lbl: '% Abandono', cls: 'r', fmt: fPct, est: f => estado('abandono', f.abandono, f.area) }] : []),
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
    const [rows, prev, r20, r20p] = await Promise.all([Datos.filas('colas', ctx.desde, ctx.hasta, o), Datos.filas('colas', a0, a1, o), Datos.filas('c20', ctx.desde, ctx.hasta, o), Datos.filas('c20', a0, a1, o)]);
    if (!ctx.vigente()) return;
    if (!rows.length) { el.innerHTML = sinPeriodo(); return; }
    const C = Agg.colas(rows), CA = Agg.colas(prev), C2 = Agg.c20(r20), C2A = Agg.c20(r20p), ar = ctx.area;
    el.innerHTML = `
        <div class="grid k4">
            ${kpi({ lbl: 'Entrantes', icon: 'fa-phone', valor: C.tot, anterior: CA.tot || null })}
            ${kpi({ lbl: 'Atendidas', icon: 'fa-phone-volume', valor: C.at, anterior: CA.at || null, nota: `${fInt(C.aband)} abandonadas` })}
            ${kpi({ lbl: '% Atención', icon: 'fa-headset', valor: C.atencion, anterior: CA.atencion, fmt: fPct, est: estado('atencion', C.atencion, ar), metaTxt: metaTexto('atencion', ar, fPct) })}
            ${kpi({ lbl: '% Servicio (15 s)', icon: 'fa-gauge-high', valor: C.servicio, anterior: CA.servicio, fmt: fPct, est: estado('servicio', C.servicio, ar), metaTxt: metaTexto('servicio', ar, fPct) })}
            ${kpi({ lbl: '% Servicio (20 s)', icon: 'fa-gauge', valor: C2.servicio20, anterior: C2A.servicio20, fmt: fPct, est: estado('servicio20', C2.servicio20, ar), metaTxt: metaTexto('servicio20', ar, fPct) })}
            ${kpi({ lbl: '% Abandono', icon: 'fa-phone-slash', valor: C.abandono, anterior: CA.abandono, fmt: fPct, mejor: -1, est: estado('abandono', C.abandono, ar), metaTxt: metaTexto('abandono', ar, fPct) })}
            ${kpi({ lbl: 'Espera promedio', icon: 'fa-hourglass-half', valor: C.asa, anterior: CA.asa, fmt: fMS, mejor: -1, nota: 'Tiempo en cola de las atendidas' })}
            ${kpi({ lbl: 'Conversación promedio', icon: 'fa-comments', valor: C.convProm, anterior: CA.convProm, fmt: fMS, mejor: -1 })}
        </div>
        ${card('Tendencia', `Atendidas, abandonadas y nivel de servicio por ${ctx.gran === 'dia' ? 'día' : ctx.gran}`, canvas('gTend', 'lg'))}
        <div class="grid c2">
            ${card('Perfil por hora', 'Llamadas promedio por día en cada hora y su nivel de servicio', canvas('gHora'))}
            ${card('Servicio por día de la semana y hora', '% de servicio (15 s); al pasar el cursor, llamadas promedio', '<div id="hm" style="overflow:auto"></div>')}
        </div>
        ${card('Detalle por periodo', '', '<div id="tPer"></div>')}
        ${ctx.area === '*' && areasVisibles().length > 1 ? card('Detalle por área', '', '<div id="tArea"></div>') : ''}`;
    // Tendencia
    const ks = periodos(ctx.desde, ctx.hasta, ctx.gran), m = porPeriodo(rows, ctx.gran, Agg.colas), m20 = porPeriodo(r20, ctx.gran, Agg.c20);
    const metaS = meta('servicio', ar);
    grafica(document.getElementById('gTend'), {
        type: 'bar',
        data: {
            labels: ks.map(k => etiquetaPeriodo(k, ctx.gran)), datasets: [
                { label: 'Atendidas', data: ks.map(k => m.get(k)?.at ?? null), backgroundColor: COLOR.azul, stack: 's', order: 3 },
                { label: 'Abandonadas', data: ks.map(k => m.get(k)?.aband ?? null), backgroundColor: '#f6a5a5', stack: 's', order: 3 },
                { type: 'line', label: '% Servicio (15 s)', data: ks.map(k => m.get(k)?.servicio ?? null), borderColor: COLOR.verde, backgroundColor: COLOR.verde, yAxisID: 'y2', tension: .3, pointRadius: 2, order: 1 },
                { type: 'line', label: '% Servicio (20 s)', data: ks.map(k => m20.get(k)?.servicio20 ?? null), borderColor: COLOR.teal, backgroundColor: COLOR.teal, borderDash: [5, 4], yAxisID: 'y2', tension: .3, pointRadius: 0, order: 1 },
                { type: 'line', label: '% Abandono', data: ks.map(k => m.get(k)?.abandono ?? null), borderColor: COLOR.rojo, backgroundColor: COLOR.rojo, yAxisID: 'y2', tension: .3, pointRadius: 2, order: 1 },
                ...(ok(metaS) ? [{ type: 'line', label: 'Meta de servicio', data: ks.map(() => metaS), borderColor: 'rgba(22,163,74,.45)', borderDash: [2, 4], pointRadius: 0, yAxisID: 'y2', order: 0 }] : [])
            ]
        },
        options: { interaction: { mode: 'index', intersect: false }, scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, beginAtZero: true, title: { display: true, text: 'Llamadas' } }, y2: { position: 'right', ...ejePct(), grid: { drawOnChartArea: false } } },
            plugins: { tooltip: { callbacks: { title: it => detallePeriodo(ks[it[0].dataIndex], ctx.gran), label: c => c.dataset.yAxisID === 'y2' ? `${c.dataset.label}: ${fPct(c.parsed.y)}` : `${c.dataset.label}: ${fInt(c.parsed.y)}` } } } }
    });
    // Perfil por hora
    const nDias = new Set(rows.map(r => r.fecha)).size || 1;
    const horas = [...new Set(rows.map(r => r.hora))].sort((a, b) => a - b);
    const mh = new Map([...agrupar(rows, r => r.hora)].map(([h, v]) => [h, Agg.colas(v)]));
    grafica(document.getElementById('gHora'), {
        type: 'bar',
        data: { labels: horas.map(h => `${h}:00`), datasets: [
            { label: 'Llamadas por día', data: horas.map(h => mh.get(h).tot / nDias), backgroundColor: 'rgba(37,99,235,.75)', order: 2 },
            { type: 'line', label: '% Servicio (15 s)', data: horas.map(h => mh.get(h).servicio), borderColor: COLOR.verde, backgroundColor: COLOR.verde, yAxisID: 'y2', tension: .3, order: 1 }
        ] },
        options: { interaction: { mode: 'index', intersect: false }, scales: { x: { grid: { display: false } }, y: { beginAtZero: true }, y2: { position: 'right', ...ejePct(), grid: { drawOnChartArea: false } } },
            plugins: { tooltip: { callbacks: { label: c => c.dataset.yAxisID === 'y2' ? `${c.dataset.label}: ${fPct(c.parsed.y)}` : `${c.dataset.label}: ${fDec(c.parsed.y, 1)}` } } } }
    });
    // Mapa de calor día × hora
    const hmap = agrupar(rows, r => `${diaSemana(r.fecha)}|${r.hora}`);
    const diasCon = (d) => new Set(rows.filter(r => diaSemana(r.fecha) === d).map(r => r.fecha)).size || 1;
    const dias = [0, 1, 2, 3, 4, 5, 6].filter(d => rows.some(r => diaSemana(r.fecha) === d));
    document.getElementById('hm').innerHTML = `<table class="tbl" style="min-width:100%"><thead><tr><th>Día</th>${horas.map(h => `<th class="c">${h}</th>`).join('')}</tr></thead><tbody>
        ${dias.map(d => `<tr><td class="name">${DIAS_L[d]}</td>${horas.map(h => {
            const v = hmap.get(`${d}|${h}`); if (!v) return '<td class="hm na">—</td>';
            const a = Agg.colas(v), est = estado('servicio', a.servicio, ar) || 'na';
            return `<td class="hm ${est}" title="${esc(`${DIAS_L[d]} ${h}:00 · ${fDec(a.tot / diasCon(d), 1)} llamadas por día · ${fInt(a.aband)} abandonadas en total`)}">${a.tot ? Math.round(a.servicio * 100) : '—'}</td>`;
        }).join('')}</tr>`).join('')}</tbody></table>`;
    // Tabla por periodo
    const filasP = ks.filter(k => m.has(k)).map(k => ({ k, periodo: detallePeriodo(k, ctx.gran), ...m.get(k), servicio20: m20.get(k)?.servicio20 ?? null }));
    const colsP = [
        { k: 'k', lbl: 'Periodo', first: true, html: f => `<span class="name">${esc(etiquetaPeriodo(f.k, ctx.gran))}<small>${esc(f.periodo)}</small></span>`, exp: f => f.periodo },
        { k: 'tot', lbl: 'Entrantes', cls: 'r', fmt: fInt }, { k: 'at', lbl: 'Atendidas', cls: 'r', fmt: fInt }, { k: 'aband', lbl: 'Abandonadas', cls: 'r', fmt: fInt },
        { k: 'atencion', lbl: '% Atención', cls: 'r', fmt: fPct, est: f => estado('atencion', f.atencion, ar) },
        { k: 'servicio', lbl: '% Servicio 15 s', cls: 'r', fmt: fPct, est: f => estado('servicio', f.servicio, ar) },
        { k: 'servicio20', lbl: '% Servicio 20 s', cls: 'r', fmt: fPct, est: f => estado('servicio20', f.servicio20, ar) },
        { k: 'abandono', lbl: '% Abandono', cls: 'r', fmt: fPct, est: f => estado('abandono', f.abandono, ar) },
        { k: 'asa', lbl: 'Espera prom.', cls: 'r', fmt: fMS }, { k: 'convProm', lbl: 'Conversación prom.', cls: 'r', fmt: fMS }
    ];
    tabla(document.getElementById('tPer'), colsP, { filas: filasP, orden: { k: 'k', dir: 1 }, total: { k: 'Total', periodo: `${fFecha(ctx.desde)} al ${fFecha(ctx.hasta)}`, ...C, servicio20: C2.servicio20 }, exportar: 'Llamadas por periodo', hoja: 'Por periodo' });
    const tA = document.getElementById('tArea');
    if (tA) {
        const filasA = areasVisibles().map(a => ({ area: a, nombre: nombreArea(a), ...Agg.colas(rows.filter(r => r.area === a)), servicio20: Agg.c20(r20.filter(r => r.area === a)).servicio20 })).filter(f => f.tot);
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
            ${card('Llamadas por asesor', 'Entrantes y salientes conectadas en el periodo', `<div class="chart-box lg" style="height:${Math.max(300, Math.min(filas.length, 40) * 22 + 40)}px"><canvas id="gAse"></canvas></div>`)}
            ${card('Tendencia del equipo', `Llamadas por hora y TMO por ${ctx.gran === 'dia' ? 'día' : ctx.gran}`, canvas('gTend', 'lg'))}
        </div>
        ${card('Detalle por asesor', 'Haz clic en un asesor para ver su ficha de desempeño', '<div id="tAse"></div>')}`;
    const orden = [...filas].sort((a, b) => b.llam - a.llam).slice(0, 40);
    grafica(document.getElementById('gAse'), {
        type: 'bar', data: { labels: orden.map(f => f.nombre), datasets: [{ label: 'Entrantes', data: orden.map(f => f.llamE), backgroundColor: COLOR.azul }, { label: 'Salientes', data: orden.map(f => f.llamS), backgroundColor: '#93c5fd' }] },
        options: { indexAxis: 'y', scales: { x: { stacked: true, beginAtZero: true }, y: { stacked: true, grid: { display: false }, ticks: { autoSkip: false, font: { size: 11 } } } } }
    });
    const ks = periodos(ctx.desde, ctx.hasta, ctx.gran), m = porPeriodo(rows, ctx.gran, Agg.prod);
    grafica(document.getElementById('gTend'), {
        type: 'line', data: { labels: ks.map(k => etiquetaPeriodo(k, ctx.gran)), datasets: [
            { label: 'Llamadas por hora', data: ks.map(k => m.get(k)?.lph ?? null), borderColor: COLOR.azul, backgroundColor: COLOR.azulSuave, fill: true, tension: .3, yAxisID: 'y' },
            { label: 'TMO (min)', data: ks.map(k => ok(m.get(k)?.tmo) ? m.get(k).tmo / 60 : null), borderColor: COLOR.naranja, backgroundColor: COLOR.naranja, tension: .3, yAxisID: 'y2' }
        ] },
        options: { spanGaps: true, interaction: { mode: 'index', intersect: false }, scales: { y: { beginAtZero: true, title: { display: true, text: 'Llamadas por hora' } }, y2: { position: 'right', beginAtZero: true, grid: { drawOnChartArea: false }, title: { display: true, text: 'TMO (min)' } } },
            plugins: { tooltip: { callbacks: { title: it => detallePeriodo(ks[it[0].dataIndex], ctx.gran), label: c => c.dataset.yAxisID === 'y2' ? `TMO: ${fMS(c.parsed.y * 60)}` : `Llamadas por hora: ${fDec(c.parsed.y, 2)}` } } } }
    });
    tabla(document.getElementById('tAse'), [
        { k: 'nombre', lbl: 'Asesor', first: true, html: nombreCol, exp: f => f.nombre },
        { k: 'dias', lbl: 'Días', cls: 'r', fmt: fInt },
        { k: 'login', lbl: 'Login', cls: 'r', fmt: fHM, titulo: 'Horas de login en el periodo' },
        { k: 'llam', lbl: 'Entrantes', cls: 'r', fmt: fInt, titulo: 'Llamadas entrantes conectadas' },
        { k: 'llamS', lbl: 'Salientes', cls: 'r', fmt: fInt, titulo: 'Llamadas salientes conectadas' },
        { k: 'perdE', lbl: 'Perdidas', cls: 'r', fmt: fInt, titulo: 'Entrantes que sonaron y no se contestaron (ringing)' },
        { k: 'lph', lbl: 'Llam./hora', cls: 'r', fmt: v => fDec(v, 2), est: f => estado('lph', f.lph, f.area), titulo: 'Llamadas ÷ (login − almuerzo − coaching)' },
        { k: 'tmo', lbl: 'TMO', cls: 'r', fmt: fMS, est: f => estado('tmo', f.tmo, f.area), titulo: 'Promedio de los días' },
        { k: 'convProm', lbl: 'Conversación', cls: 'r', fmt: fMS, titulo: 'Conversación entrante por llamada' },
        { k: 'holdProm', lbl: 'Hold', cls: 'r', fmt: fMS, titulo: 'Hold entrante por llamada' },
        { k: 'acwProm', lbl: 'Postview', cls: 'r', fmt: fMS, titulo: 'Postview CRM por llamada entrante' },
        { k: 'pOcio', lbl: '% Ocio', cls: 'r', fmt: fPct, est: f => estado('pOcio', f.pOcio, f.area) },
        { k: 'pAdmin', lbl: '% Admin.', cls: 'r', fmt: fPct },
        { k: 'pBano', lbl: '% Baño', cls: 'r', fmt: fPct },
        { k: 'pCoach', lbl: '% Coaching', cls: 'r', fmt: fPct },
        { k: 'almDia', lbl: 'Almuerzo/día', cls: 'r', fmt: fHM, titulo: 'Promedio de los días con almuerzo' },
        { k: 'descDia', lbl: 'Break/día', cls: 'r', fmt: fMS, titulo: 'Promedio de los días con break' }
    ], {
        filas, orden: { k: 'llam', dir: -1 }, buscar: ['nombre'], exportar: 'Productividad por asesor', hoja: 'Productividad',
        total: { nombre: 'Total del equipo', area: ctx.area, emp: null, ...T }, alClic: f => ficha(f.a, f.nombre, ctx)
    });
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
            { label: 'Asesores en verde', data: verdesP, backgroundColor: 'rgba(22,163,74,.35)', borderColor: COLOR.verde, borderWidth: 1, yAxisID: 'y2', order: 2 },
            { type: 'line', label: 'Nota promedio', data: ks.map(k => mp.get(k)?.nota ?? null), borderColor: COLOR.azul, backgroundColor: COLOR.azul, tension: .3, yAxisID: 'y', order: 1 },
            { type: 'line', label: 'Meta', data: ks.map(() => meta('nota', ar)), borderColor: 'rgba(22,163,74,.5)', borderDash: [3, 4], pointRadius: 0, yAxisID: 'y', order: 0 }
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
            { label: 'FRC', data: ks.map(k => m.get(k)?.frc ?? null), borderColor: COLOR.teal, backgroundColor: COLOR.teal, tension: .3, yAxisID: 'y2' }
        ] },
        options: { spanGaps: true, interaction: { mode: 'index', intersect: false }, scales: { y: { suggestedMin: 30, suggestedMax: 90, title: { display: true, text: 'NPS' } }, y2: { position: 'right', ...ejePct({ min: 0.4 }), grid: { drawOnChartArea: false } } },
            plugins: { tooltip: { callbacks: { title: it => detallePeriodo(ks[it[0].dataIndex], gran), label: c => c.dataset.label === 'FRC' ? `FRC: ${fPct(c.parsed.y)}` : `NPS: ${fNps(c.parsed.y)}` } } } }
    });
    grafica(document.getElementById('gMix'), {
        type: 'bar', data: { labels: ks.map(k => etiquetaPeriodo(k, gran)), datasets: [
            { label: 'Promotores', data: ks.map(k => m.get(k)?.pProm ?? null), backgroundColor: '#22c55e' },
            { label: 'Neutros', data: ks.map(k => m.get(k)?.pNeu ?? null), backgroundColor: '#facc15' },
            { label: 'Detractores', data: ks.map(k => m.get(k)?.pDet ?? null), backgroundColor: '#ef4444' }
        ] },
        options: { scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, ...ejePct() } }, plugins: { tooltip: { callbacks: { label: c => `${c.dataset.label}: ${fPct(c.parsed.y)}` } } } }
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
    { k: 'frc', lbl: 'FRC', fmt: fPct, de: 'nps', meta: 'frc' }
];
const combinar = (prod, notas, npsR) => {
    const m = new Map();
    const base = (r) => m.get(r.a) || m.set(r.a, { a: r.a, nombre: r.nombre, area: r.area, emp: r.emp }).get(r.a);
    for (const [a, v] of agrupar(prod, r => r.a)) Object.assign(base(v[0]), Agg.prod(v), { a });
    for (const [a, v] of agrupar(notas, r => r.a)) { const x = Agg.notas(v); Object.assign(base(v[0]), { nota: x.nota, nEval: x.n }); }
    for (const [a, v] of agrupar(npsR, r => r.a)) { const x = Agg.nps(v); Object.assign(base(v[0]), { nps: x.nps, frc: x.frc, resp: x.resp, si: x.si, no: x.no }); }
    return [...m.values()];
};
const evaluar = (f) => {
    const est = {
        lph: estado('lph', f.lph, f.area), tmo: estado('tmo', f.tmo, f.area), pOcio: estado('pOcio', f.pOcio, f.area),
        nota: estado('nota', f.nota, f.area), nps: npsEval(f, f.area), frc: frcEval(f, f.area)
    };
    const ev = Object.values(est).filter(Boolean);
    return { est, cumpl: ev.length ? ev.filter(e => e === 'ok').length / ev.length : null, nEv: ev.length };
};
export async function desempeno(el, ctx) {
    const o = opts(ctx);
    const [prod, notas, npsR] = await Promise.all([Datos.filas('prod', ctx.desde, ctx.hasta, o), Datos.filas('notas', ctx.desde, ctx.hasta, o), Datos.filas('nps', ctx.desde, ctx.hasta, o)]);
    if (!ctx.vigente()) return;
    if (!prod.length && !notas.length && !npsR.length) { el.innerHTML = hayParticiones('prod') || hayParticiones('notas') ? sinPeriodo() : sinDatos('desempeño'); return; }
    const filas = combinar(prod, notas, npsR).map(f => ({ ...f, ...evaluar(f) }));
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
        return `<div class="it" style="border-left:3px solid ${est === 'ok' ? '#15803d' : est === 'warn' ? '#e0a034' : est === 'bad' ? '#c62828' : '#e3e8ef'}">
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
        <div class="tabs"><button class="on" data-t="t1">Tendencia</button><button data-t="t2">${gran === 'mes' ? 'Mes a mes' : 'Semana a semana'}</button><button data-t="t3">Fortalezas y oportunidades</button></div>
        <div data-p="t1"><div class="toolbar"><select class="select sm" id="fxInd">${IND.filter(i => i.k !== 'llam').map(i => `<option value="${i.k}">${esc(i.lbl)}</option>`).join('')}</select><span class="muted">Comparado con el promedio del área</span></div>${canvas('fxG')}</div>
        <div data-p="t2" class="hidden"><div id="fxT"></div></div>
        <div data-p="t3" class="hidden"><div class="grid c2">
            <div class="card"><div class="card-b"><h3 style="margin:0 0 10px;font-size:14px"><i class="fas fa-circle-check" style="color:#15803d"></i> En meta</h3>${fuertes.length ? `<ul style="margin:0;padding-left:18px">${fuertes.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<span class="muted">Ningún indicador en meta en este periodo.</span>'}</div></div>
            <div class="card"><div class="card-b"><h3 style="margin:0 0 10px;font-size:14px"><i class="fas fa-arrow-trend-up" style="color:#c62828"></i> Por mejorar</h3>${mejorar.length ? `<ul style="margin:0;padding-left:18px">${mejorar.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<span class="muted">Todos los indicadores evaluados están en meta.</span>'}</div></div>
        </div><p class="muted" style="font-size:12px;margin-top:12px">Se evalúan solo los indicadores que tienen meta. El NPS y el FRC requieren al menos ${meta('minEncuestas')} respuestas.</p></div>`;
    let g = null;
    const dibujar = (k) => {
        const i = IND.find(x => x.k === k), s = SER[k];
        if (g) g.destroy();
        const pct = i.fmt === fPct, conv = (val) => ok(val) ? (k === 'tmo' ? val / 60 : val) : null;
        g = grafica(body.querySelector('#fxG'), {
            type: 'line', data: { labels: ks.map(x => etiquetaPeriodo(x, gran)), datasets: [
                { label: yo.nombre, data: ks.map(x => conv(s.mio.get(x)?.[s.campo])), borderColor: COLOR.azul, backgroundColor: COLOR.azul, tension: .3 },
                { label: 'Promedio del área', data: ks.map(x => conv(s.area.get(x)?.[s.campo])), borderColor: COLOR.gris, backgroundColor: COLOR.gris, borderDash: [5, 4], tension: .3 },
                ...(i.meta && ok(meta(i.meta, area)) ? [{ label: 'Meta', data: ks.map(() => conv(meta(i.meta, area))), borderColor: 'rgba(22,163,74,.55)', borderDash: [2, 4], pointRadius: 0 }] : [])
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
