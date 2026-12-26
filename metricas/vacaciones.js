// =====================================================================
// Métricas Call Center · Vacaciones
// Plan anual de vacaciones del equipo: calendario, demanda y servicio proyectado por semana,
// el porqué de cada semana y los saldos. Lo ve quien tiene el permiso «vacaciones»; solo el administrador
// carga el plan desde Excel y mueve fechas.
// =====================================================================
import { S, esc, fInt, fPct, kpi, vacio, tabla, grafica, COLOR, db, esAdmin, toast, modal, confirmar, $, mensajeAuth } from './core.js';
import { XlsxStream, norm, fechaIso } from './fuentes.js';
import { doc, getDoc, setDoc } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const MESL = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const META = 0.80, PISO = 0.75, SEPARACION = 56;   // días mínimos entre dos bloques de la misma persona
const DOC = () => doc(db, 'vacaciones', 'plan');

const dia = (iso) => new Date(iso + 'T12:00:00Z');
const isoDe = (d) => d.toISOString().slice(0, 10);
const sumar = (iso, n) => { const d = dia(iso); d.setUTCDate(d.getUTCDate() + n); return isoDe(d); };
const fCorta = (iso) => { if (!iso) return '—'; const d = dia(iso); return `${d.getUTCDate()} ${MES[d.getUTCMonth()]}`; };
const fLarga = (iso) => { if (!iso) return '—'; const d = dia(iso); return `${d.getUTCDate()} de ${MESL[d.getUTCMonth()]}`; };
const rango = (del, al) => { const a = dia(del), b = dia(al); return a.getUTCMonth() === b.getUTCMonth() ? `${a.getUTCDate()} al ${b.getUTCDate()} de ${MESL[b.getUTCMonth()]}` : `${fLarga(del)} al ${fLarga(al)}`; };
const pct = (v) => v === null || v === undefined || !isFinite(v) ? '—' : Math.round(v * 100) + '%';
/** Se compara el porcentaje redondeado, igual que como se muestra (74.8% se ve y cuenta como 75%). */
const r100 = (v) => Math.round(v * 100) / 100;
const estSL = (v) => v === null || v === undefined ? null : r100(v) >= META ? 'ok' : r100(v) >= PISO ? 'warn' : 'bad';

// ---------------------------------------------------------------------
// Cálculo: quién sale cada semana y cómo queda el servicio proyectado
// ---------------------------------------------------------------------
/** Agrega a cada semana quiénes salen y su servicio proyectado con el plan actual. */
function calcular(P) {
    const porSemana = new Map(P.semanas.map(s => [s.lunes, { ...s, personas: [], cola: 0 }]));
    for (const b of P.bloques) {
        const s = porSemana.get(b.del); if (!s) continue;
        s.personas.push(b); if (b.cola !== false) s.cola++;
    }
    for (const s of porSemana.values()) {
        const nombresCola = s.personas.filter(b => b.cola !== false).map(b => b.asesor).sort().join('|');
        // Mientras la semana tenga las mismas personas del Excel se usa el valor del modelo; si se movió algo, se estima con la baja por persona
        if (s.slSin === null || s.slSin === undefined) s.slCon = null;
        else if (s.colaOrig !== undefined && nombresCola === s.colaOrig && s.slConOrig !== null) s.slCon = s.slConOrig;
        else s.slCon = Math.max(0, s.slSin - (s.imp || 0) * s.cola);
    }
    return [...porSemana.values()];
}
/** Avisos de reglas para una persona en una semana (para mover un bloque). */
function avisos(P, sem, b, lunes) {
    const s = sem.find(x => x.lunes === lunes); if (!s) return ['Semana fuera del plan'];
    const out = [];
    if (s.bloqueo) out.push(s.bloqueo);
    const otros = s.personas.filter(x => x !== b);
    const cola = otros.filter(x => x.cola !== false).length + (b.cola !== false ? 1 : 0);
    if (b.cola !== false && cola > (s.max || 0)) out.push(`Esta semana admite ${s.max || 0} persona${s.max === 1 ? '' : 's'} de la cola`);
    if (otros.length + 1 > 2) out.push('Ya hay dos personas de vacaciones esa semana');
    const propios = P.bloques.filter(x => x !== b && x.asesor === b.asesor);
    const cerca = propios.find(x => Math.abs((dia(x.del) - dia(lunes)) / 864e5) < SEPARACION);
    if (cerca) out.push(`Queda a menos de 8 semanas de su bloque del ${fLarga(cerca.del)}`);
    return out;
}

// ---------------------------------------------------------------------
// Lectura del Excel del plan
// ---------------------------------------------------------------------
async function leerPlan(file) {
    const libro = await XlsxStream.open(file);
    const hoja = (nombre) => libro.sheetNames.find(n => norm(n) === norm(nombre));
    const filas = async (nombre) => { const out = []; const h = hoja(nombre); if (!h) throw new Error(`Al Excel le falta la hoja «${nombre}».`); await libro.rows(h, (r) => { out.push(r || []); }); return out; };
    const tablaDe = (F, pide) => {
        const iH = F.findIndex(r => pide.every(p => r.map(norm).includes(norm(p))));
        if (iH === -1) throw new Error(`No encontré los encabezados ${pide.map(p => `«${p}»`).join(', ')}.`);
        const H = F[iH].map(norm);
        return { col: (n) => H.indexOf(norm(n)), datos: F.slice(iH + 1).filter(r => r.some(v => v !== null && v !== undefined && v !== '')) };
    };
    const n = (v) => v === null || v === undefined || v === '' ? null : Number(v);
    // Plan
    const tp = tablaDe(await filas('Plan'), ['Asesor', 'Del', 'Al']);
    const C = (k) => tp.col(k);
    const bloques = tp.datos.filter(r => r[C('Asesor')] && fechaIso(r[C('Del')])).map(r => ({
        asesor: String(r[C('Asesor')]).trim(), emp: String(r[C('Empresa')] ?? '').trim(), n: n(r[C('Bloque')]),
        del: fechaIso(r[C('Del')]), al: fechaIso(r[C('Al')]), vuelve: fechaIso(r[C('Se reincorpora')]),
        dias: n(r[C('Días hábiles')]) ?? 5, estado: String(r[C('Estado')] ?? 'Propuesta').trim() || 'Propuesta',
        porque: String(r[C('Por qué esta semana')] ?? '').trim(), cola: C('Atiende la cola') === -1 ? true : norm(r[C('Atiende la cola')]) !== 'no'
    }));
    if (!bloques.length) throw new Error('La hoja «Plan» no tiene bloques de vacaciones.');
    // Semanas
    const ts = tablaDe(await filas('Semanas'), ['Semana (lunes)', 'Llamadas de referencia']);
    const W = (k) => ts.col(k);
    const semanas = ts.datos.filter(r => fechaIso(r[W('Semana (lunes)')])).map(r => {
        const lunes = fechaIso(r[W('Semana (lunes)')]);
        return {
            lunes, ref: String(r[W('Semana de referencia 2026')] ?? '').trim(), llamadas: n(r[W('Llamadas de referencia')]),
            demanda: String(r[W('Demanda')] ?? '').trim(), max: n(r[W('Máximo de personas de vacaciones')]) ?? 0,
            slSin: n(r[W('Servicio proyectado sin vacaciones')]), slConOrig: n(r[W('Servicio proyectado con el plan')]), imp: n(r[W('Baja por persona fuera')]),
            bloqueo: String(r[W('Motivo si no se programan vacaciones')] ?? '').trim() || null
        };
    });
    for (const s of semanas) s.colaOrig = bloques.filter(b => b.del === s.lunes && b.cola !== false).map(b => b.asesor).sort().join('|');
    // Saldos
    const td = tablaDe(await filas('Saldos'), ['Asesor', 'Saldo al 1/1/2027']);
    const D = (k) => td.col(k);
    const saldos = td.datos.filter(r => r[D('Asesor')]).map(r => ({
        asesor: String(r[D('Asesor')]).trim(), emp: String(r[D('Empresa')] ?? '').trim(), ingreso: fechaIso(r[D('Fecha de ingreso')]),
        gozados: n(r[D('Días gozados al 31/12/2026')]), saldoIni: n(r[D('Saldo al 1/1/2027')]), pend: n(r[D('Días pendientes de años ya cumplidos')]), gana: n(r[D('Días que gana en 2027')]) ?? 15
    }));
    // Criterios (hoja Resumen: título en la columna A, explicación en la C; filas con solo título = sección)
    const criterios = [];
    try {
        let sec = '', dentro = false;
        for (const r of await filas('Resumen')) {
            const t = String(r[0] ?? '').trim(), d = String(r[2] ?? '').trim();
            if (!dentro) { if (norm(t) === norm('Por qué queda coordinado así')) { dentro = true; sec = t; } continue; }
            if (t && !d) sec = t; else if (t && d) criterios.push({ sec, t, d });
        }
    } catch { /* sin hoja Resumen: solo no se muestran los criterios */ }
    const anio = Number(semanas[0]?.lunes?.slice(0, 4)) || new Date().getFullYear() + 1;
    return { anio, bloques, semanas, saldos, criterios, archivo: file.name };
}

// ---------------------------------------------------------------------
// Página
// ---------------------------------------------------------------------
export async function vacaciones(el) {
    el.innerHTML = `<div class="card"><div class="card-b"><div class="skeleton" style="height:240px"></div></div></div>`;
    let P = null;
    try { const s = await getDoc(DOC()); P = s.exists() ? s.data() : null; }
    catch (e) { el.innerHTML = vacio('No se pudo abrir el plan de vacaciones', esc(mensajeAuth(e)), 'fa-umbrella-beach'); return; }
    let cambios = false;
    const admin = esAdmin();

    const importar = () => {
        const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.xlsx';
        inp.onchange = async () => {
            const f = inp.files?.[0]; if (!f) return;
            try {
                const nuevo = await leerPlan(f);
                if (P && !(await confirmar('Reemplazar el plan', `Se cambiará el plan actual por el de «${esc(f.name)}» (${nuevo.bloques.length} semanas de vacaciones de ${new Set(nuevo.bloques.map(b => b.asesor)).size} asesores). Los movimientos que hiciste aquí se pierden.`, 'Reemplazar'))) return;
                P = { ...nuevo, cargado: new Date().toISOString(), cargadoPor: S.perfil?.nombre || S.perfil?.correo || '' };
                await setDoc(DOC(), P);
                toast('Plan cargado.'); vacaciones(el);
            } catch (e) { toast(e.message || String(e), 'error', 7000); }
        };
        inp.click();
    };
    const guardar = async () => {
        try { P.editado = new Date().toISOString(); P.editadoPor = S.perfil?.nombre || ''; await setDoc(DOC(), P); cambios = false; toast('Cambios guardados.'); pintar(); }
        catch (e) { toast('No se pudo guardar: ' + mensajeAuth(e), 'error', 7000); }
    };

    if (!P) {
        el.innerHTML = `<div class="card"><div class="card-b">${vacio('Todavía no hay un plan de vacaciones', admin
            ? 'Carga el Excel del plan (hojas «Plan», «Semanas», «Saldos» y «Resumen») para ver el calendario, el servicio proyectado y el porqué de cada semana.'
            : 'Cuando el administrador cargue el plan, aquí verás el calendario y el porqué de cada semana.', 'fa-umbrella-beach')}
            ${admin ? `<div style="text-align:center;margin-top:12px"><button class="btn primary" id="vImp"><i class="fas fa-file-arrow-up"></i> Cargar plan desde Excel</button></div>` : ''}</div></div>`;
        if (admin) $('#vImp', el).onclick = importar;
        return;
    }

    const pintar = () => {
        const sem = calcular(P);
        const conVac = sem.filter(s => s.personas.length);
        const asesores = [...new Set(P.bloques.map(b => b.asesor))];
        const sinVac = sem.filter(s => !s.personas.length && s.bloqueo).length;
        const maxVez = Math.max(0, ...sem.map(s => s.personas.length));
        const fuera = conVac.filter(s => s.slCon !== null && r100(s.slCon) < PISO && !s.personas.every(b => /aprobada/i.test(b.estado)));
        const minSL = Math.min(...conVac.filter(s => s.slCon !== null && !s.personas.every(b => /aprobada/i.test(b.estado))).map(s => s.slCon));
        const aprob = P.bloques.filter(b => /aprobada/i.test(b.estado)).length;
        const porSec = {}; (P.criterios || []).forEach(c => (porSec[c.sec || 'Criterios'] = porSec[c.sec || 'Criterios'] || []).push(c));

        el.innerHTML = `
        <div class="card"><div class="card-h"><div><h3>Plan de vacaciones ${esc(P.anio)} · Servicio Técnico</h3>
            <div class="sub">${esc(P.archivo || '')}${P.editado ? ` · último cambio ${esc(fLarga(P.editado.slice(0, 10)))}${P.editadoPor ? ` por ${esc(P.editadoPor)}` : ''}` : P.cargado ? ` · cargado el ${esc(fLarga(P.cargado.slice(0, 10)))}` : ''}</div></div>
            <div class="tools">${admin ? `${cambios ? `<button class="btn primary" id="vGua"><i class="fas fa-floppy-disk"></i> Guardar cambios</button>` : ''}<button class="btn" id="vImp"><i class="fas fa-file-arrow-up"></i> Cargar otro Excel</button>` : ''}</div></div>
            <div class="card-b"><div class="grid k4">
                ${kpi({ lbl: 'Asesores en el plan', icon: 'fa-users', valor: asesores.length })}
                ${kpi({ lbl: 'Semanas de vacaciones', icon: 'fa-umbrella-beach', valor: P.bloques.length, nota: `${fInt(P.bloques.reduce((a, b) => a + (b.dias || 0), 0))} días hábiles · ${aprob} aprobadas` })}
                ${kpi({ lbl: 'Máximo a la vez', icon: 'fa-user-group', valor: maxVez, nota: `${sinVac} semanas sin vacaciones` })}
                ${kpi({ lbl: 'Servicio proyectado más bajo', icon: 'fa-gauge-high', valor: isFinite(minSL) ? minSL : null, fmt: fPct, est: isFinite(minSL) ? estSL(minSL) : null, nota: fuera.length ? `${fuera.length} semana${fuera.length > 1 ? 's' : ''} bajo 75%` : 'Sin semanas bajo 75% (sin contar enero)' })}
            </div></div></div>
        ${Object.keys(porSec).length ? `<div class="card"><div class="card-h"><div><h3>Por qué queda coordinado así</h3><div class="sub">Lo que se tomó en cuenta para elegir cada semana</div></div></div>
            <div class="card-b">${Object.entries(porSec).map(([sec, l]) => `${sec !== 'Por qué queda coordinado así' ? `<h4 class="vac-sec">${esc(sec)}</h4>` : ''}<div class="vac-crit">${l.map(c => `<div class="vac-c"><b>${esc(c.t)}</b><span>${esc(c.d)}</span></div>`).join('')}</div>`).join('')}</div></div>` : ''}
        <div class="card"><div class="card-h"><div><h3>Llamadas de referencia y servicio proyectado por semana</h3><div class="sub">Barras: llamadas de la misma semana del año anterior (gris = semana sin vacaciones). Líneas: servicio a 15 s con todo el equipo y con el plan.</div></div></div>
            <div class="card-b"><div style="height:320px"><canvas id="vGr"></canvas></div></div></div>
        <div class="card"><div class="card-h"><div><h3>Calendario</h3><div class="sub">Cada columna es una semana de lunes a viernes. <span class="vac-ley v"></span> propuesta <span class="vac-ley a"></span> aprobada <span class="vac-ley b"></span> semana sin vacaciones. Pasa el mouse sobre una celda para ver el porqué.</div></div></div>
            <div class="card-b"><div class="vac-cal-wrap" id="vCal"></div></div></div>
        <div class="card"><div class="card-h"><div><h3>Semanas de cada asesor</h3><div class="sub">${admin ? 'Para cambiar una fecha usa «Mover»; los cambios se guardan con «Guardar cambios».' : 'Fechas propuestas y aprobadas.'}</div></div></div>
            <div class="card-b" id="vTab"></div></div>
        <div class="card"><div class="card-h"><div><h3>Semanas del año</h3><div class="sub">Demanda, cuántos pueden salir y por qué algunas semanas quedan libres</div></div></div>
            <div class="card-b" id="vSem"></div></div>
        ${P.saldos?.length ? `<div class="card"><div class="card-h"><div><h3>Saldos</h3><div class="sub">Días al inicio del año, los que gana en el año y los del plan</div></div></div><div class="card-b" id="vSal"></div></div>` : ''}`;

        if (admin) { $('#vImp', el).onclick = importar; const g = $('#vGua', el); if (g) g.onclick = guardar; }

        // Gráfica
        grafica($('#vGr', el), {
            type: 'bar',
            data: {
                labels: sem.map(s => fCorta(s.lunes)),
                datasets: [
                    { type: 'line', label: 'Servicio con el plan', data: sem.map(s => s.slCon), borderColor: COLOR.verde, backgroundColor: COLOR.verde, yAxisID: 'y1', tension: .25, pointRadius: sem.map(s => s.personas.length ? 3.5 : 0), spanGaps: true, order: 0 },
                    { type: 'line', label: 'Servicio con todo el equipo', data: sem.map(s => s.slSin), borderColor: COLOR.teal, borderDash: [5, 4], yAxisID: 'y1', tension: .25, pointRadius: 0, spanGaps: true, order: 1 },
                    { type: 'line', label: 'Meta 80%', data: sem.map(() => META), borderColor: COLOR.rojo, borderWidth: 1.2, borderDash: [2, 3], yAxisID: 'y1', pointRadius: 0, order: 2 },
                    { label: 'Llamadas de referencia', data: sem.map(s => s.llamadas), backgroundColor: sem.map(s => s.bloqueo && !s.personas.length ? 'rgba(122,133,153,.28)' : 'rgba(27,63,134,.42)'), borderRadius: 3, yAxisID: 'y', order: 3 }
                ]
            },
            options: {
                maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
                plugins: { legend: { position: 'bottom' }, tooltip: { callbacks: {
                    label: (c) => c.dataset.yAxisID === 'y1' ? `${c.dataset.label}: ${pct(c.parsed.y)}` : `${c.dataset.label}: ${fInt(c.parsed.y)}`,
                    afterBody: (it) => { const s = sem[it[0].dataIndex]; return s.personas.length ? 'De vacaciones: ' + s.personas.map(b => b.asesor).join(', ') : (s.bloqueo ? s.bloqueo : ''); } } } },
                scales: { y: { beginAtZero: true, title: { display: true, text: 'Llamadas' } }, y1: { position: 'right', min: .5, max: 1, grid: { drawOnChartArea: false }, ticks: { callback: v => Math.round(v * 100) + '%' } }, x: { ticks: { maxRotation: 0, autoSkip: true, autoSkipPadding: 8 } } }
            }
        });

        // Calendario
        const orden = [...new Set(P.bloques.map(b => b.asesor))].sort((a, b) => {
            const ea = P.bloques.find(x => x.asesor === a).emp, eb = P.bloques.find(x => x.asesor === b).emp;
            return ea === eb ? a.localeCompare(b, 'es') : ea.localeCompare(eb, 'es');
        });
        const meses = []; sem.forEach((s, i) => { const m = dia(s.lunes).getUTCMonth(); if (!meses.length || meses[meses.length - 1].m !== m) meses.push({ m, n: 1 }); else meses[meses.length - 1].n++; });
        const celda = (a, s) => {
            const b = s.personas.find(x => x.asesor === a);
            if (b) return `<td class="vc ${/aprobada/i.test(b.estado) ? 'a' : 'v'}" title="${esc(`${a} · ${rango(b.del, b.al)}${b.porque ? '\n' + b.porque : ''}`)}">V</td>`;
            return `<td class="vc ${s.bloqueo ? 'b' : ''}" ${s.bloqueo ? `title="${esc(s.bloqueo)}"` : ''}></td>`;
        };
        $('#vCal', el).innerHTML = `<table class="vac-cal"><thead>
            <tr><th class="nm"></th>${meses.map(x => `<th colspan="${x.n}" class="mes">${MES[x.m]}</th>`).join('')}</tr>
            <tr><th class="nm">Asesor</th>${sem.map(s => `<th class="dd ${s.bloqueo ? 'b' : ''}">${dia(s.lunes).getUTCDate()}</th>`).join('')}</tr></thead>
            <tbody>${orden.map(a => `<tr><td class="nm">${esc(a)}<small>${esc(P.bloques.find(x => x.asesor === a).emp)}</small></td>${sem.map(s => celda(a, s)).join('')}</tr>`).join('')}</tbody>
            <tfoot><tr><td class="nm">De vacaciones</td>${sem.map(s => `<td class="cnt">${s.personas.length || ''}</td>`).join('')}</tr>
            <tr><td class="nm">Servicio proyectado</td>${sem.map(s => `<td class="sl ${estSL(s.slCon) || ''}">${s.slCon === null ? '' : Math.round(s.slCon * 100)}</td>`).join('')}</tr></tfoot></table>`;

        // Tabla de bloques
        const semDe = new Map(sem.map(s => [s.lunes, s]));
        const filas = P.bloques.map(b => ({ ...b, _b: b, sem: semDe.get(b.del) })).sort((x, y) => x.del.localeCompare(y.del) || x.asesor.localeCompare(y.asesor, 'es'));
        tabla($('#vTab', el), [
            { k: 'asesor', lbl: 'Asesor', first: true },
            { k: 'emp', lbl: 'Empresa' },
            { k: 'del', lbl: 'Semana', html: f => esc(rango(f.del, f.al)), sort: f => f.del },
            { k: 'vuelve', lbl: 'Se reincorpora', html: f => esc(f.vuelve ? fLarga(f.vuelve) : '—'), sort: f => f.vuelve || '' },
            { k: 'dem', lbl: 'Demanda', html: f => esc(f.sem?.demanda || '—'), sort: f => f.sem?.llamadas || 0 },
            { k: 'sl', lbl: 'Servicio con el plan', cls: 'r', html: f => pct(f.sem?.slCon), sort: f => f.sem?.slCon ?? -1, est: f => estSL(f.sem?.slCon) },
            { k: 'estado', lbl: 'Estado', html: f => `<span class="chip ${/aprobada/i.test(f.estado) ? 'ok' : 'blue'}">${esc(f.estado)}</span>` },
            { k: 'porque', lbl: 'Por qué esta semana', html: f => `<span class="vac-pq">${esc(f.porque || '')}</span>` },
            ...(admin ? [{ k: 'acc', lbl: '', exp: false, html: f => /aprobada/i.test(f.estado) ? '' : `<button class="btn sm" data-mv="${P.bloques.indexOf(f._b)}"><i class="fas fa-arrows-left-right"></i> Mover</button>` }] : [])
        ], { filas, buscar: ['asesor', 'emp', 'porque'], exportar: `Plan de vacaciones ${P.anio}`, max: 620 });
        if (admin) el.querySelectorAll('[data-mv]').forEach(btn => btn.onclick = () => mover(P.bloques[Number(btn.dataset.mv)], sem));

        // Semanas
        tabla($('#vSem', el), [
            { k: 'lunes', lbl: 'Semana', first: true, html: s => esc(rango(s.lunes, sumar(s.lunes, 4))), sort: s => s.lunes },
            { k: 'ref', lbl: 'Referencia año anterior' },
            { k: 'llamadas', lbl: 'Llamadas', cls: 'r', fmt: fInt },
            { k: 'demanda', lbl: 'Demanda' },
            { k: 'max', lbl: 'Pueden salir (cola)', cls: 'c' },
            { k: 'slSin', lbl: 'Servicio con todo el equipo', cls: 'r', html: s => pct(s.slSin), est: s => estSL(s.slSin) },
            { k: 'slCon', lbl: 'Servicio con el plan', cls: 'r', html: s => pct(s.slCon), est: s => estSL(s.slCon) },
            { k: 'quien', lbl: 'De vacaciones', html: s => esc(s.personas.map(b => b.asesor).join(', ')) },
            { k: 'bloqueo', lbl: 'Por qué no hay vacaciones', html: s => esc(s.bloqueo && !s.personas.length ? s.bloqueo : '') }
        ], { filas: sem, exportar: `Semanas ${P.anio}`, max: 620 });

        // Saldos
        if (P.saldos?.length) {
            const dPlan = (a) => P.bloques.filter(b => b.asesor === a).reduce((x, b) => x + (b.dias || 0), 0);
            tabla($('#vSal', el), [
                { k: 'asesor', lbl: 'Asesor', first: true }, { k: 'emp', lbl: 'Empresa' },
                { k: 'ingreso', lbl: 'Ingreso', html: f => esc(f.ingreso ? fLarga(f.ingreso) + ' ' + f.ingreso.slice(0, 4) : '—'), sort: f => f.ingreso || '' },
                { k: 'saldoIni', lbl: 'Saldo al iniciar el año', cls: 'r', fmt: v => v ?? '—' },
                { k: 'pend', lbl: 'Pendientes de años cumplidos', cls: 'r', fmt: v => v ?? '—', est: f => f.pend >= 10 ? 'warn' : null },
                { k: 'gana', lbl: 'Gana en el año', cls: 'r' },
                { k: 'plan', lbl: 'En el plan', cls: 'r', html: f => String(dPlan(f.asesor)), sort: f => dPlan(f.asesor) },
                { k: 'fin', lbl: 'Saldo al cerrar el año', cls: 'r', html: f => String(Math.round(((f.saldoIni || 0) + (f.gana || 0) - dPlan(f.asesor)) * 100) / 100), sort: f => (f.saldoIni || 0) + (f.gana || 0) - dPlan(f.asesor) }
            ], { filas: P.saldos, exportar: `Saldos vacaciones ${P.anio}`, max: 620 });
        }
    };

    const mover = (b, sem) => {
        const opciones = sem.map(s => {
            const av = avisos(P, sem, b, s.lunes);
            const otros = s.personas.filter(x => x !== b);
            const cola = otros.filter(x => x.cola !== false).length + (b.cola !== false ? 1 : 0);
            const sl = s.lunes === b.del ? s.slCon : s.slSin === null ? null : Math.max(0, s.slSin - (s.imp || 0) * cola);
            return { s, av, sl, otros };
        });
        const sel = (o) => `<option value="${o.s.lunes}" ${o.s.lunes === b.del ? 'selected' : ''}>${esc(rango(o.s.lunes, sumar(o.s.lunes, 4)))} · ${esc(o.s.demanda || '')} · servicio ${pct(o.sl)}${o.av.length ? ' · ⚠' : ''}</option>`;
        const m = modal({
            titulo: `Mover vacaciones de ${b.asesor}`, sub: `Bloque actual: ${rango(b.del, b.al)}`,
            cuerpo: `<label class="lbl-f">Nueva semana</label><select class="input" id="mvS">${opciones.map(sel).join('')}</select>
                <div id="mvI" class="vac-mv"></div>`,
            botones: [{ txt: 'Cancelar' }, { txt: 'Mover', cls: 'primary', accion: () => {
                const v = m.el.querySelector('#mvS').value; if (v === b.del) return;
                const dif = (dia(b.vuelve || b.al) - dia(b.al)) / 864e5;
                b.del = v; b.al = sumar(v, 4); b.vuelve = b.vuelve ? sumar(b.al, dif) : null;
                b.porque = `Movida a mano el ${fLarga(new Date().toISOString().slice(0, 10))}. ` + (b.porque || '').replace(/^Movida a mano el [^.]+\. /, '');
                cambios = true; pintar();
            } }]
        });
        const info = () => {
            const o = opciones.find(x => x.s.lunes === m.el.querySelector('#mvS').value);
            m.el.querySelector('#mvI').innerHTML = `<p><b>${esc(o.s.demanda || '—')}</b> · ${fInt(o.s.llamadas)} llamadas de referencia · servicio con todo el equipo ${pct(o.s.slSin)}, con este cambio ${pct(o.sl)}.</p>
                ${o.otros.length ? `<p>También salen: ${esc(o.otros.map(x => x.asesor).join(', '))}.</p>` : ''}
                ${o.av.length ? `<div class="vac-av">${o.av.map(a => `<div><i class="fas fa-triangle-exclamation"></i> ${esc(a)}</div>`).join('')}</div>` : '<div class="vac-okm"><i class="fas fa-circle-check"></i> Cumple las reglas del plan.</div>'}`;
        };
        m.el.querySelector('#mvS').onchange = info; info();
    };

    pintar();
}
