// =====================================================================
// Métricas Call Center · arranque, acceso y estructura de la app
// =====================================================================
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, createUserWithEmailAndPassword, sendPasswordResetEmail } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { doc, getDoc, writeBatch } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import {
    S, auth, db, CONFIGURADO, EMU, $, esc, iniciales, lsGet, lsSet, toast, modal, cargando, vacio, mensajeAuth,
    MODULOS, puedeVerModulo, esAdmin, puedeSincronizar, areasVisibles, empresasVisibles, nombreArea, nombreEmpresa,
    PRESETS, rangoPreset, fFecha, Datos, limpiarGraficas, limpiarCache, ESCALAS, escalaTexto, aplicarEscala
} from './core.js';
import * as P from './paginas.js';
import * as A from './admin.js';
import { custom } from './custom.js';
import { VERSION_DATOS } from './fuentes.js';

const PAGINAS = {
    resumen: P.resumen, llamadas: P.llamadas, productividad: P.productividad, calidad: P.calidad, nps: P.nps, desempeno: P.desempeno,
    llamadasAgente: P.llamadasAgente, tipificaciones: P.tipificaciones, recontactos: P.recontactos, adherencia: P.adherencia, detalle: P.detalle, custom,
    fuentes: A.fuentes, asesores: A.asesores, usuarios: (el) => A.usuarios(el, 'u'), metas: A.metas
};
const ANALISIS = new Set(['resumen', 'llamadas', 'productividad', 'calidad', 'nps', 'desempeno', 'llamadasAgente', 'tipificaciones', 'recontactos', 'adherencia', 'detalle', 'custom']);
const app = document.getElementById('app');
let creandoAdmin = false;

// ---------------------------------------------------------------------
// Pantallas de acceso
// ---------------------------------------------------------------------
const marca = (contenido) => `<div class="auth-wrap">
    <div class="auth-brand">
        <div class="logo"><span class="mark"><i class="fas fa-chart-column"></i></span> Métricas · Call Center</div>
        <div><h1>Todos los indicadores del call center en un solo lugar.</h1>
            <p>Llamadas y nivel de servicio, productividad, notas de calidad, NPS y FRC, y el desempeño de cada asesor, con los datos de tus reportes de Excel.</p></div>
        <div class="auth-feats">
            <div class="auth-feat"><i class="fas fa-phone-volume"></i> Servicio y abandono por hora</div>
            <div class="auth-feat"><i class="fas fa-stopwatch"></i> Productividad y TMO</div>
            <div class="auth-feat"><i class="fas fa-star-half-stroke"></i> Notas de calidad Sento</div>
            <div class="auth-feat"><i class="fas fa-face-smile"></i> NPS y FRC</div>
        </div>
    </div>
    <div class="auth-form"><div class="auth-card">${contenido}</div></div></div>`;

function pantallaSinConfig() {
    app.innerHTML = marca(`<h2>Casi lista</h2><p class="sub">La app todavía no está conectada a su proyecto de Firebase.</p>
        <div class="alert info"><i class="fas fa-circle-info"></i><div>Falta agregar la configuración del proyecto (el bloque <b>firebaseConfig</b>). En cuanto se publique, aquí aparecerá la pantalla para crear la cuenta de administrador.</div></div>`);
}

function pantallaSinReglas() {
    app.innerHTML = marca(`<h2>Falta un paso en Firebase</h2><p class="sub">Firebase todavía no permite que la app lea sus datos.</p>
        <div class="alert warn"><i class="fas fa-shield-halved"></i><div>Publica las reglas de seguridad: en la consola de Firebase, <b>Firestore Database → Reglas</b>, pega completo el texto de «Reglas Firestore - Métricas» y pulsa <b>Publicar</b>.</div></div>
        <button class="btn primary block" id="rr"><i class="fas fa-rotate"></i> Ya las publiqué, volver a intentar</button>`);
    $('#rr').onclick = () => pantallaLogin();
}

async function pantallaLogin() {
    let primerUso = false;
    try { primerUso = !(await getDoc(doc(db, 'config', 'bootstrap'))).exists(); }
    catch (e) { console.warn(e); if (e?.code === 'permission-denied') return pantallaSinReglas(); }
    if (primerUso) return pantallaPrimerUso();
    app.innerHTML = marca(`<h2>Iniciar sesión</h2><p class="sub">Entra con tu correo y contraseña.</p>
        <div id="lerr"></div>
        <form id="lform"><div class="field"><label>Correo</label><input class="input" id="le" type="email" autocomplete="username" required></div>
        <div class="field"><label>Contraseña</label><input class="input" id="lp" type="password" autocomplete="current-password" required></div>
        <button class="btn primary block" id="lb" type="submit">Entrar</button></form>
        <div style="margin-top:14px;text-align:center"><button class="link-btn" id="lolv">¿Olvidaste tu contraseña?</button></div>
        ${EMU ? '<p class="muted" style="font-size:12px;margin-top:20px;text-align:center">Modo de prueba (emuladores locales)</p>' : ''}`);
    $('#lform').onsubmit = async (e) => {
        e.preventDefault();
        const b = $('#lb'); b.disabled = true; b.innerHTML = '<i class="fas fa-circle-notch spin"></i> Entrando…';
        try { await signInWithEmailAndPassword(auth, $('#le').value.trim(), $('#lp').value); }
        catch (err) {
            const msg = ['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found', 'auth/invalid-email'].includes(err.code) ? 'Correo o contraseña incorrectos.' : mensajeAuth(err);
            $('#lerr').innerHTML = `<div class="alert error"><i class="fas fa-circle-exclamation"></i><div>${esc(msg)}</div></div>`;
            b.disabled = false; b.textContent = 'Entrar';
        }
    };
    $('#lolv').onclick = async () => {
        const email = $('#le').value.trim();
        if (!email) { $('#lerr').innerHTML = '<div class="alert info"><i class="fas fa-circle-info"></i><div>Escribe tu correo y vuelve a hacer clic en «¿Olvidaste tu contraseña?».</div></div>'; return; }
        try { await sendPasswordResetEmail(auth, email); } catch (e) { console.warn(e); }
        $('#lerr').innerHTML = `<div class="alert ok"><i class="fas fa-envelope"></i><div>Si ${esc(email)} tiene cuenta, le llegará un correo para elegir una contraseña nueva.</div></div>`;
    };
}

function pantallaPrimerUso() {
    app.innerHTML = marca(`<h2>Configuración inicial</h2><p class="sub">Crea la cuenta de administrador. Solo se puede hacer una vez; después, los demás usuarios se crean desde la app.</p>
        <div id="perr"></div>
        <form id="pform"><div class="field"><label>Tu nombre</label><input class="input" id="pn" required></div>
        <div class="field"><label>Correo</label><input class="input" id="pe" type="email" autocomplete="username" required></div>
        <div class="field"><label>Contraseña</label><input class="input" id="pp" type="password" autocomplete="new-password" minlength="8" required><span class="hint">Mínimo 8 caracteres.</span></div>
        <button class="btn primary block" id="pb" type="submit">Crear administrador</button></form>`);
    $('#pform').onsubmit = async (e) => {
        e.preventDefault();
        const b = $('#pb'); b.disabled = true; b.innerHTML = '<i class="fas fa-circle-notch spin"></i> Creando…';
        creandoAdmin = true;
        try {
            const nombre = $('#pn').value.trim(), email = $('#pe').value.trim().toLowerCase();
            const cred = await createUserWithEmailAndPassword(auth, email, $('#pp').value);
            const batch = writeBatch(db);
            batch.set(doc(db, 'usuarios', cred.user.uid), { nombre, email, rol: 'admin', activo: true, areas: [], empresas: [], creado: new Date().toISOString() });
            batch.set(doc(db, 'config', 'bootstrap'), { uid: cred.user.uid, fecha: new Date().toISOString() });
            await batch.commit();
            try { await A.sembrarInicio(); } catch (e2) { console.warn('Se completará al cargar la sesión', e2); }
            creandoAdmin = false;
            await cargarSesion(cred.user);
            toast('¡Listo! Ya eres administrador. Empieza vinculando los archivos de Excel.', 'ok', 7000);
        } catch (err) {
            console.error(err);
            // Si la cuenta se creó pero no quedó registrada como administrador, se cierra esa sesión
            if (auth.currentUser) { await signOut(auth).catch(() => {}); await new Promise(r => setTimeout(r, 400)); }
            creandoAdmin = false;
            $('#perr').innerHTML = `<div class="alert error"><i class="fas fa-circle-exclamation"></i><div>${esc(mensajeAuth(err))}</div></div>`;
            b.disabled = false; b.textContent = 'Crear administrador';
        }
    };
}

function pantallaSinAcceso(texto) {
    app.innerHTML = marca(`<h2>Sin acceso</h2><div class="alert warn"><i class="fas fa-lock"></i><div>${texto}</div></div>
        <button class="btn block" id="sal">Cerrar sesión</button>`);
    $('#sal').onclick = () => signOut(auth);
}

// ---------------------------------------------------------------------
// Sesión
// ---------------------------------------------------------------------
async function cargarSesion(user) {
    app.innerHTML = '<div class="loading-page"><div><i class="fas fa-circle-notch spin"></i> Cargando tu información…</div></div>';
    try {
        const p = await getDoc(doc(db, 'usuarios', user.uid));
        if (!p.exists()) return pantallaSinAcceso('Tu cuenta existe, pero todavía no tiene acceso a Métricas. Pídele al administrador que te dé un rol.');
        if (p.data().activo === false) return pantallaSinAcceso('Tu cuenta está desactivada. Si crees que es un error, avisa al administrador.');
        S.user = user; S.perfil = p.data();
        S.rol = null;
        if (S.perfil.rol !== 'admin') {
            const r = await getDoc(doc(db, 'roles', S.perfil.rol));
            if (!r.exists()) return pantallaSinAcceso('Tu rol ya no existe. Pídele al administrador que te asigne otro.');
            S.rol = r.data();
        }
        let [c, m] = await Promise.all([getDoc(doc(db, 'config', 'general')), getDoc(doc(db, 'config', 'manifest'))]);
        if (S.perfil.rol === 'admin' && (!c.exists() || !m.exists())) {
            await A.sembrarInicio();
            [c, m] = await Promise.all([getDoc(doc(db, 'config', 'general')), getDoc(doc(db, 'config', 'manifest'))]);
        }
        S.config = c.exists() ? c.data() : {};
        if (S.perfil.rol === 'admin' && (S.config.version || 1) < 3) { try { await A.migrar(); S.config.version = 3; } catch (e) { console.warn('Migración', e); } }
        S.manifest = m.exists() ? m.data() : { parts: {}, fuentes: {} };
        S.filtros = filtrosIniciales();
        armarEstructura();
        irA(location.hash.replace(/^#\/?/, '') || 'resumen');
    } catch (e) {
        console.error(e);
        pantallaSinAcceso('No se pudo cargar tu información: ' + esc(e.message));
    }
}

function filtrosIniciales() {
    const g = lsGet(`metricas.filtros.${S.user.uid}`, {});
    const f = { preset: g.preset || 'mes', gran: g.gran || 'dia', ns: g.ns || 'ambos', area: g.area || '*', emp: g.emp || '*', desde: g.desde, hasta: g.hasta };
    const r = rangoPreset(f.preset);
    if (r) [f.desde, f.hasta] = r;
    if (!f.desde || !f.hasta) [f.desde, f.hasta] = rangoPreset('mes');
    if (f.area !== '*' && !areasVisibles().includes(f.area)) f.area = '*';
    if (f.emp !== '*' && !empresasVisibles().includes(f.emp)) f.emp = '*';
    if (areasVisibles().length === 1) f.area = areasVisibles()[0];
    return f;
}
window.metricasFiltros = (fx) => { Object.assign(S.filtros, fx); if (fx.preset && fx.preset !== 'custom') { const r = rangoPreset(fx.preset); if (r) [S.filtros.desde, S.filtros.hasta] = r; } if (S.filtros.area !== '*' && !areasVisibles().includes(S.filtros.area)) S.filtros.area = '*'; if (S.filtros.emp !== '*' && !empresasVisibles().includes(S.filtros.emp)) S.filtros.emp = '*'; guardarFiltros(); irA(S.ruta); };
const guardarFiltros = () => lsSet(`metricas.filtros.${S.user.uid}`, S.filtros);

// ---------------------------------------------------------------------
// Estructura: menú lateral, barra superior y filtros
// ---------------------------------------------------------------------
function armarEstructura() {
    const grupos = [...new Set(MODULOS.map(m => m.grupo))];
    const nombreRol = esAdmin() ? 'Administrador' : S.rol?.nombre || S.perfil.rol;
    app.innerHTML = `<div class="shell" id="shell">
        <div class="sb-fondo" id="sbFondo"></div>
        <aside class="sidebar">
            <div class="sb-brand"><span class="mark"><i class="fas fa-chart-column"></i></span><div>Métricas<small>Call Center</small></div></div>
            ${grupos.map(g => {
                const mods = MODULOS.filter(m => m.grupo === g && puedeVerModulo(m));
                return mods.length ? `<div class="sb-section">${esc(g)}</div><nav class="sb-nav">${mods.map(m => `<a class="sb-link" href="#/${m.id}" data-r="${m.id}"><i class="fas ${m.icon}"></i>${esc(m.nombre)}</a>`).join('')}</nav>` : '';
            }).join('')}
            <div class="sb-foot">
                <div class="sb-letra"><span>Tamaño de letra</span><div class="seg" id="sbLetra">${ESCALAS.map((e, i) => `<button data-v="${e.v}" class="${e.v === escalaTexto ? 'on' : ''}" title="${e.lbl}" aria-label="${e.lbl}" style="font-size:${13 + i * 3}px">A</button>`).join('')}</div></div>
                <div class="sb-user"><div class="avatar">${esc(iniciales(S.perfil.nombre))}</div>
                <div class="who"><b>${esc(S.perfil.nombre)}</b><span>${esc(nombreRol)}</span></div>
                <button class="btn ghost sm" id="cuenta" title="Mi cuenta"><i class="fas fa-ellipsis-vertical"></i></button></div></div>
        </aside>
        <div class="main">
            <header class="topbar">
                <button class="btn ghost sm mobile-menu" id="menu"><i class="fas fa-bars"></i></button>
                <div class="tb-titulo"><h1 id="titulo"></h1><div class="crumb" id="crumb"></div></div>
                <button class="btn sm f-toggle" id="fToggle" aria-label="Filtros"><i class="fas fa-sliders"></i> Filtros<span class="n hidden"></span></button>
                <div class="filters" id="filtros"></div>
            </header>
            <main class="content"><div id="ayuda"></div><div id="contenido" class="content-in"></div></main>
        </div></div>`;
    $('#menu').onclick = () => $('#shell').classList.toggle('menu-open');
    document.querySelectorAll('#sbLetra button').forEach(b => b.onclick = () => {
        aplicarEscala(Number(b.dataset.v));
        document.querySelectorAll('#sbLetra button').forEach(x => x.classList.toggle('on', x === b));
        mostrar();   // vuelve a dibujar la página con el tamaño nuevo
    });
    $('#sbFondo').onclick = () => $('#shell').classList.remove('menu-open');
    $('#fToggle').onclick = () => document.querySelector('.topbar').classList.toggle('filtros-abiertos');
    $('#cuenta').onclick = () => {
        const m = modal({
            titulo: S.perfil.nombre, sub: `${S.perfil.email} · ${nombreRol}`,
            cuerpo: `<p style="margin-top:0">Ves: <b>${esc(areasVisibles().map(nombreArea).join(', '))}</b> · <b>${esc(empresasVisibles().map(nombreEmpresa).join(', '))}</b>.</p>
                <div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn" id="cpass"><i class="fas fa-key"></i> Cambiar mi contraseña</button><button class="btn danger" id="csal"><i class="fas fa-right-from-bracket"></i> Cerrar sesión</button></div>`
        });
        m.el.querySelector('#cpass').onclick = async () => { try { await sendPasswordResetEmail(auth, S.perfil.email); toast(`Te enviamos un correo a ${S.perfil.email} para cambiar la contraseña.`); } catch (e) { toast(e.message, 'error'); } };
        m.el.querySelector('#csal').onclick = () => { m.cerrar(); signOut(auth); };
    };
    window.onhashchange = () => irA(location.hash.replace(/^#\/?/, ''));
}

// ---------------------------------------------------------------------
// Ayuda de cada módulo: para qué sirve y qué se puede medir
// ---------------------------------------------------------------------
const AYUDA = {
    resumen: { para: 'Ver de un vistazo cómo va el call center en el periodo elegido y compararlo con el periodo anterior.',
        mide: ['Llamadas entrantes, % de servicio (15 y 20 s) y % de abandono', 'Llamadas por hora y TMO del equipo', 'Nota de calidad de Sento, NPS y FRC', 'Comparativo entre áreas'] },
    llamadas: { para: 'Saber si se está contestando a tiempo y en qué horas y días se satura la cola.',
        mide: ['Entrantes, atendidas y abandonadas', '% de servicio (contestadas en 15 y 20 s) y % de atención', 'Tiempo promedio de espera (ASA)', 'Perfil por hora y mapa día × hora para planificar horarios y almuerzos'] },
    productividad: { para: 'Ver cuánto trabaja cada asesor durante su conexión y en qué se va el tiempo.',
        mide: ['Llamadas por hora (sobre horas netas: login − almuerzo − coaching)', 'TMO, conversación, hold y postview por llamada', '% de ocio, administrativo, baño y coaching', 'Horas de login, almuerzo y break por día'] },
    calidad: { para: 'Seguir la nota de Sento de cada asesor semana a semana y detectar a quién reforzar.',
        mide: ['Nota promedio por asesor y por semana (verde, amarillo, rojo según la meta)', 'Cantidad de llamadas evaluadas', 'Evolución de la nota del equipo'] },
    nps: { para: 'Conocer qué tan satisfecho queda el cliente y si siente que se le resolvió.',
        mide: ['NPS: % promotores (9-10) − % detractores (1-6)', 'FRC de la encuesta: % que responde que sí se resolvió (PRE2)', 'Tasa de respuesta y resultados por asesor'] },
    desempeno: { para: 'Juntar en un solo cuadro todos los indicadores de cada asesor y ver quién cumple sus metas.',
        mide: ['Llamadas por hora, TMO y % ocio', 'Nota de calidad, NPS y FRC', 'FRC real, % de llamadas tipificadas y puntualidad', 'Cumplimiento: indicadores en meta ÷ indicadores evaluados; ficha individual con fortalezas y oportunidades'] },
    llamadasAgente: { para: 'Ver todas las llamadas de cada asesor según la base «Llamadas por agente»: las que atendió, las que le sonaron y no contestó, y las que marcó.',
        mide: ['Entrantes atendidas y ringing (le sonó y no contestó) con su %', 'Salientes conectadas y no conectadas, y % de contactabilidad', 'Llamadas a extensiones o números cortos y dialing', 'Duración promedio entrante y saliente; elige las columnas de la tabla'] },
    tipificaciones: { para: 'Entender por qué llaman los clientes y qué tan bien tipifican los asesores.',
        mide: ['Motivos más frecuentes por cola', 'Reclamos y su tendencia', '% de llamadas tipificadas por el asesor (sin cierres automáticos del sistema)', 'Para cada motivo: recontactos, NPS, FRC y nota de Sento de esas llamadas'] },
    recontactos: { para: 'Medir si de verdad se resuelve en el primer contacto, con lo que hace el cliente y no solo con lo que responde en la encuesta.',
        mide: ['FRC real: % de llamadas cuyo número no vuelve a llamar en 7 días', 'Recontactos por motivo (qué temas hacen volver al cliente)', 'Recontactos por asesor', 'Comparación con el FRC de la encuesta'] },
    adherencia: { para: 'Comparar la hora real de conexión de cada asesor con su horario programado.',
        mide: ['% de días puntuales (con la tolerancia de Metas)', 'Entradas tarde y salidas antes, en días y minutos', 'Días programados sin conexión y días extra', 'Horas conectadas contra horas programadas y tiempo en cada estado'] },
    custom: { para: 'Armar tus propias tablas y gráficas con cualquier base, como una tabla dinámica de Excel, y guardarlas como vistas.',
        mide: ['Elige los datos, qué va en filas y en columnas y qué valores calcular', 'Gráfica de barras o líneas y tarjetas de totales (modo dashboard)', 'Porcentajes: participación de cada fila sobre el total, o de cada columna dentro de la fila', 'Comparativo contra el periodo anterior: valor anterior y variación (en puntos para porcentajes, notas y NPS)', 'Guarda la vista con o sin periodo y compártela con los demás usuarios', 'Exporta la tabla a Excel'] },
    detalle: { para: 'Revisar una llamada o un cliente en particular con toda su información cruzada.',
        mide: ['Buscar por teléfono, ID de llamada o asesor', 'Motivo, reclamo, NPS, respuesta de resolución y nota de Sento de cada llamada', 'Si el cliente volvió a llamar y su historial en el periodo', 'Filtros rápidos: detractores, no resueltos, nota baja, recontactos'],
        nota: 'Las entrantes y atendidas se cuentan igual que en el Resumen (reporte de colas de Neotel): una llamada transferida cuenta por cada asesor que la atendió y no se incluyen las que no pasan por una cola. «Llamadas distintas» cuenta cada llamada una sola vez.' }
};
function pintarAyuda(mod) {
    const box = $('#ayuda'), a = AYUDA[mod.id];
    // Datos generados con un cálculo anterior: se pide volver a sincronizar
    const viejo = puedeSincronizar() && Object.keys(S.manifest?.fuentes || {}).length && (S.manifest?.ultimo?.version || 0) < VERSION_DATOS;
    const aviso = viejo ? `<div class="alert warn" style="margin-bottom:14px"><i class="fas fa-rotate"></i><div>Se corrigieron cálculos de la app. Ve a <a href="#/fuentes">Fuentes de datos</a> y pulsa <b>Sincronizar todo</b> para actualizar los datos.</div></div>` : '';
    if (!a) { box.innerHTML = aviso; return; }
    const cerrada = lsGet('metricas.ayuda.' + mod.id, window.innerWidth <= 760);
    box.innerHTML = aviso + `<details class="ayuda" ${cerrada ? '' : 'open'}><summary><i class="fas fa-circle-info"></i> ¿Para qué sirve este módulo?</summary>
        <div class="ayuda-b"><p>${esc(a.para)}</p><div class="ayuda-t">Qué puedes medir</div><ul>${a.mide.map(x => `<li>${esc(x)}</li>`).join('')}</ul>${a.nota ? `<p class="muted" style="margin-top:8px">${esc(a.nota)}</p>` : ''}</div></details>`;
    box.querySelector('details').ontoggle = (e) => lsSet('metricas.ayuda.' + mod.id, !e.target.open);
}

function pintarFiltros(mod) {
    const box = $('#filtros');
    const tg = $('#fToggle');
    if (!ANALISIS.has(mod.id)) { box.innerHTML = ''; tg.style.visibility = 'hidden'; document.querySelector('.topbar').classList.remove('filtros-abiertos'); return; }
    tg.style.visibility = '';
    const f = S.filtros, areas = areasVisibles(), emps = empresasVisibles();
    const verEmp = emps.length > 1 && mod.id !== 'llamadas';
    const grupo = (lbl, html, activo = false) => `<div class="fgrp ${activo ? 'activo' : ''}"><label>${lbl}</label>${html}</div>`;
    const presetsFijos = PRESETS.filter(p => p.id !== 'custom');
    box.innerHTML = `
        ${grupo('Periodo', `<select class="select sm" id="fPre">${presetsFijos.map(p => `<option value="${p.id}" ${f.preset === p.id ? 'selected' : ''}>${esc(p.lbl)}</option>`).join('')}${f.preset === 'custom' ? '<option value="custom" selected>Fechas elegidas</option>' : ''}</select>`)}
        ${grupo('Desde · Hasta', `<span class="range"><input type="date" id="fDe" value="${f.desde}" max="${f.hasta}"><span class="muted">al</span><input type="date" id="fHa" value="${f.hasta}" min="${f.desde}"></span>`)}
        ${grupo('Agrupar gráficas por', `<span class="seg" id="fGr">${[['dia', 'Día'], ['semana', 'Semana'], ['mes', 'Mes']].map(([v, l]) => `<button data-v="${v}" class="${f.gran === v ? 'on' : ''}">${l}</button>`).join('')}</span>`)}
        ${['resumen', 'llamadas'].includes(mod.id) ? grupo('Nivel de servicio', `<span class="seg" id="fNs">${[['15', '15 s'], ['20', '20 s'], ['ambos', 'Ambos']].map(([v, l]) => `<button data-v="${v}" class="${(f.ns || 'ambos') === v ? 'on' : ''}">${l}</button>`).join('')}</span>`) : ''}
        ${areas.length > 1 ? grupo('Área', `<select class="select sm" id="fAr"><option value="*">Todas las áreas</option>${areas.map(a => `<option value="${a}" ${f.area === a ? 'selected' : ''}>${esc(nombreArea(a))}</option>`).join('')}</select>`, f.area !== '*') : ''}
        ${verEmp ? grupo('Empresa', `<select class="select sm" id="fEm"><option value="*">Todas las empresas</option>${emps.map(e => `<option value="${e}" ${f.emp === e ? 'selected' : ''}>${esc(nombreEmpresa(e))}</option>`).join('')}</select>`, f.emp !== '*') : ''}
        ${f.preset !== 'mes' || f.gran !== 'dia' || (f.area !== '*' && areas.length > 1) || f.emp !== '*' ? '<button class="btn ghost sm freset" id="fReset" title="Volver a: este mes, por día, todas las áreas y empresas"><i class="fas fa-rotate-left"></i> Restablecer</button>' : ''}`;
    tg.querySelector('.n').classList.toggle('hidden', !$('#fReset'));
    if ($('#fReset')) $('#fReset').onclick = () => { f.preset = 'mes'; [f.desde, f.hasta] = rangoPreset('mes'); f.gran = 'dia'; if (areas.length > 1) f.area = '*'; f.emp = '*'; pintarFiltros(mod); guardarFiltros(); mostrar(); };
    const aplicar = () => { guardarFiltros(); mostrar(); };
    $('#fPre').onchange = (e) => { f.preset = e.target.value; const r = rangoPreset(f.preset); if (r) [f.desde, f.hasta] = r; pintarFiltros(mod); aplicar(); };
    const fecha = () => {
        const d = $('#fDe').value, h = $('#fHa').value;
        if (!d || !h) return;
        [f.desde, f.hasta] = d <= h ? [d, h] : [h, d]; f.preset = 'custom'; pintarFiltros(mod); aplicar();
    };
    $('#fDe').onchange = fecha; $('#fHa').onchange = fecha;
    $('#fGr').querySelectorAll('button').forEach(b => b.onclick = () => { f.gran = b.dataset.v; pintarFiltros(mod); aplicar(); });
    if ($('#fNs')) $('#fNs').querySelectorAll('button').forEach(b => b.onclick = () => { f.ns = b.dataset.v; pintarFiltros(mod); aplicar(); });
    if ($('#fAr')) $('#fAr').onchange = (e) => { f.area = e.target.value; pintarFiltros(mod); aplicar(); };
    if ($('#fEm')) $('#fEm').onchange = (e) => { f.emp = e.target.value; pintarFiltros(mod); aplicar(); };
}

// ---------------------------------------------------------------------
// Navegación
// ---------------------------------------------------------------------
let turno = 0;
function irA(ruta) {
    const visibles = MODULOS.filter(puedeVerModulo);
    const mod = visibles.find(m => m.id === ruta) || visibles[0];
    if (!mod) { $('#contenido').innerHTML = vacio('Sin módulos', 'Tu rol no tiene módulos asignados. Avisa al administrador.', 'fa-lock'); return; }
    if (location.hash !== '#/' + mod.id) history.replaceState(null, '', '#/' + mod.id);
    S.ruta = mod.id;
    document.querySelectorAll('.sb-link').forEach(a => a.classList.toggle('active', a.dataset.r === mod.id));
    $('#shell')?.classList.remove('menu-open');
    $('#titulo').textContent = mod.nombre;
    document.title = `${mod.nombre} · Métricas`;
    pintarFiltros(mod);
    mostrar();
}
async function mostrar() {
    const mod = MODULOS.find(m => m.id === S.ruta);
    const t = ++turno, el = $('#contenido');
    limpiarGraficas();
    const ult = Datos.ultimaFecha();
    const f = S.filtros, pr = PRESETS.find(p => p.id === f.preset);
    $('#crumb').innerHTML = ANALISIS.has(mod.id) ? `Viendo: <b>${esc(f.preset !== 'custom' && pr ? pr.lbl + ' · ' : '')}del ${esc(fFecha(f.desde))} al ${esc(fFecha(f.hasta))}</b> · ${esc(f.area === '*' ? 'todas las áreas' : nombreArea(f.area))}${empresasVisibles().length > 1 && mod.id !== 'llamadas' ? ` · ${esc(f.emp === '*' ? 'todas las empresas' : nombreEmpresa(f.emp))}` : ''} · gráficas por ${f.gran === 'dia' ? 'día' : f.gran}${ult ? ` <span class="muted">(datos hasta el ${esc(fFecha(ult))})</span>` : ''}` : '';
    pintarAyuda(mod);
    el.innerHTML = ANALISIS.has(mod.id) ? cargando() : '<div class="card"><div class="card-b"><div class="skeleton" style="height:300px"></div></div></div>';
    const ctx = { ...S.filtros, vigente: () => t === turno };
    try { await PAGINAS[mod.id](el, ctx); }
    catch (e) {
        console.error(e);
        if (t !== turno) return;
        const permiso = e?.code === 'permission-denied';
        el.innerHTML = vacio(permiso ? 'Sin permiso para ver estos datos' : 'Algo salió mal', esc(permiso ? 'Tu rol no puede leer esta información.' : (e.message || String(e))), permiso ? 'fa-lock' : 'fa-triangle-exclamation');
    }
}

// ---------------------------------------------------------------------
// Arranque
// ---------------------------------------------------------------------
if (!CONFIGURADO) pantallaSinConfig();
else onAuthStateChanged(auth, (user) => {
    if (creandoAdmin) return;
    // Sin sesión: se borra la copia local de los datos (por si el equipo es compartido)
    if (!user) { S.user = null; S.perfil = null; limpiarCache().catch(() => {}); pantallaLogin(); return; }
    cargarSesion(user);
});
