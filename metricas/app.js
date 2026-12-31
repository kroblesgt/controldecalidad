// =====================================================================
// Métricas Call Center · arranque, acceso y estructura de la app
// =====================================================================
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, createUserWithEmailAndPassword, sendPasswordResetEmail } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { doc, getDoc, writeBatch, onSnapshot } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import {
    S, auth, db, CONFIGURADO, EMU, $, esc, iniciales, lsGet, lsSet, toast, modal, cargando, vacio, mensajeAuth,
    MODULOS, puedeVerModulo, esAdmin, puedeSincronizar, areasVisibles, empresasVisibles, nombreArea, nombreEmpresa,
    PRESETS, rangoPreset, fFecha, Datos, limpiarGraficas, limpiarCache, ESCALAS, escalaTexto, aplicarEscala, rangoFiltro, fijarComparacion, semanasDelAnio, etiquetaSemana, MESES_L, mesSiguiente, semanaIso, lunesDe, sumarDias, hoyIso
} from './core.js';
import * as P from './paginas.js';
import * as A from './admin.js';
import { custom } from './custom.js';
import { vacaciones } from './vacaciones.js';
import { VERSION_DATOS } from './fuentes.js';

const PAGINAS = {
    inicio: P.inicio, resumen: P.resumen, llamadas: P.llamadas, productividad: P.productividad, calidad: P.calidad, nps: P.nps, desempeno: P.desempeno,
    llamadasAgente: P.llamadasAgente, tipificaciones: P.tipificaciones, recontactos: P.recontactos, adherencia: P.adherencia, vacaciones, detalle: P.detalle, custom,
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
        if (S.perfil.rol === 'admin' && (S.config.version || 1) < 4) { try { await A.migrar(S.config.version || 1); S.config.version = 4; const rr = await getDoc(doc(db, 'roles', S.perfil.rol)).catch(() => null); if (rr?.exists?.()) S.rol = rr.data(); } catch (e) { console.warn('Migración', e); } }
        S.manifest = m.exists() ? m.data() : { parts: {}, fuentes: {} };
        S.filtros = filtrosIniciales();
        armarEstructura();
        irA(location.hash.replace(/^#\/?/, '') || 'inicio');
        escucharCambios();
    } catch (e) {
        console.error(e);
        pantallaSinAcceso('No se pudo cargar tu información: ' + esc(e.message));
    }
}

// Periodo: se elige qué ver (día, semana, mes, año o un rango) y luego cuál; la agrupación de las gráficas es automática
const MODOS = [['dia', 'Día'], ['semana', 'Semana'], ['mes', 'Mes'], ['anio', 'Año'], ['rango', 'Rango']];
/** Último día que se puede elegir: el último con datos (o ayer). */
const tope = () => { const u = Datos.ultimaFecha(), h = hoyIso(); return u && u < h ? u : sumarDias(h, -1); };
/** Años con datos (desde el primer mes guardado hasta hoy). */
function aniosDisponibles() {
    const ms = Object.values(S.manifest?.parts || {}).map(p => p.mes).filter(Boolean).sort();
    const y0 = Number((ms[0] || tope()).slice(0, 4)), y1 = Number(hoyIso().slice(0, 4));
    const out = []; for (let y = y1; y >= Math.min(y0, y1); y--) out.push(String(y)); return out;
}
/** Completa lo que falte del filtro partiendo de una fecha de referencia (al cambiar de modo se mantiene la fecha que se veía). */
function completar(f, ref = tope()) {
    const r = ref > tope() ? tope() : ref;
    f.dia = f.dia || r; f.semana = f.semana || lunesDe(r); f.mes = f.mes || r.slice(0, 7); f.anio = f.anio || r.slice(0, 4);
    if (!f.desde || !f.hasta) [f.desde, f.hasta] = [r.slice(0, 8) + '01', r];
    return f;
}
/** Filtros guardados con el formato anterior (Hoy, Ayer, Esta semana…). */
function desdePreset(f, preset, desde, hasta) {
    const r = rangoPreset(preset) || (desde && hasta ? [desde, hasta] : null);
    const m = { hoy: 'dia', ayer: 'dia', semana: 'semana', semana_ant: 'semana', mes: 'mes', mes_ant: 'mes', anio: 'anio' }[preset] || (r ? 'rango' : 'mes');
    f.modo = m;
    if (r) { f.dia = r[0]; f.semana = lunesDe(r[0]); f.mes = r[0].slice(0, 7); f.anio = r[0].slice(0, 4); [f.desde, f.hasta] = r; }
    return f;
}
/** Calcula desde, hasta, agrupación y comparación del filtro. */
function derivar(f) {
    if (!MODOS.some(m => m[0] === f.modo)) f.modo = 'mes';
    completar(f);
    const r = rangoFiltro(f, tope());
    f.desde = r.desde; f.hasta = r.hasta; f.gran = r.gran; f._r = r;
    fijarComparacion(r.desde, r.hasta, r.ant);
    return f;
}
function filtrosIniciales() {
    const g = lsGet(`metricas.filtros.${S.user.uid}`, {});
    let f = { modo: g.modo, dia: g.dia, semana: g.semana, mes: g.mes, anio: g.anio, desde: g.desde, hasta: g.hasta, ns: g.ns || 'ambos', area: g.area || '*', areas: Array.isArray(g.areas) ? g.areas : [], emp: g.emp || '*' };
    if (!f.modo) f = desdePreset(f, g.preset || 'mes', g.desde, g.hasta);
    if (f.area !== '*' && !areasVisibles().includes(f.area)) f.area = '*';
    if (f.emp !== '*' && !empresasVisibles().includes(f.emp)) f.emp = '*';
    f.areas = f.areas.filter(a => areasVisibles().includes(a)); if (f.areas.length < 2) f.areas = [];
    if (areasVisibles().length === 1) f.area = areasVisibles()[0];
    return derivar(f);
}
window.metricasFiltros = (fx) => {
    const f = S.filtros;
    if (fx.modo) Object.assign(f, { modo: fx.modo, dia: fx.dia, semana: fx.semana, mes: fx.mes, anio: fx.anio, desde: fx.desde, hasta: fx.hasta });
    else if (fx.preset || (fx.desde && fx.hasta)) desdePreset(f, fx.preset === 'custom' ? '' : fx.preset, fx.desde, fx.hasta);
    if (fx.area) { f.area = fx.area; f.areas = []; } if (Array.isArray(fx.areas)) { f.areas = fx.areas; if (fx.areas.length > 1) f.area = '*'; } if (fx.emp) f.emp = fx.emp;
    if (f.area !== '*' && !areasVisibles().includes(f.area)) f.area = '*';
    if (f.emp !== '*' && !empresasVisibles().includes(f.emp)) f.emp = '*';
    derivar(f); guardarFiltros(); irA(S.ruta);
};
/** «Todas las áreas», el nombre de una o las marcadas («Oficinas Centrales, Servicio Técnico» o «4 áreas») */
const textoAreas = (f) => f.area !== '*' ? nombreArea(f.area) : f.areas?.length > 1 ? (f.areas.length <= 2 ? f.areas.map(nombreArea).join(', ') : `${f.areas.length} áreas`) : 'Todas las áreas';
const guardarFiltros = () => { const { _r, ...f } = S.filtros; lsSet(`metricas.filtros.${S.user.uid}`, f); };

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
            <nav class="sb-nav sb-top">${MODULOS.filter(m => !m.grupo && puedeVerModulo(m)).map(m => `<a class="sb-link" href="#/${m.id}" data-r="${m.id}"><i class="fas ${m.icon}"></i>${esc(m.nombre)}</a>`).join('')}</nav>
            ${grupos.filter(Boolean).map(g => {
                const mods = MODULOS.filter(m => m.grupo === g && puedeVerModulo(m));
                return mods.length ? `<div class="sb-g" data-g="${esc(g)}"><button class="sb-section sb-gh" type="button" aria-expanded="false"><span>${esc(g)}</span><i class="fas fa-chevron-down"></i></button>
                    <nav class="sb-nav">${mods.map(m => `<a class="sb-link" href="#/${m.id}" data-r="${m.id}"><i class="fas ${m.icon}"></i>${esc(m.nombre)}</a>`).join('')}</nav></div>` : '';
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
    // Grupos del menú: al tocar uno se abre y los demás se cierran
    document.querySelectorAll('.sb-gh').forEach(b => b.onclick = () => abrirGrupo(b.parentElement.dataset.g, b.getAttribute('aria-expanded') !== 'true'));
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
    window.onhashchange = () => { irA(location.hash.replace(/^#\/?/, '')); Version.intentar(); };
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
        mide: ['Entrantes atendidas y ringing (le sonó y no contestó) con su %', 'Salientes conectadas y no conectadas, y % de contactabilidad', 'Salientes por campaña: Distelsa y RRSS (redes sociales)', 'Llamadas a extensiones o números cortos y dialing', 'Duración promedio entrante y saliente; elige las columnas de la tabla'] },
    tipificaciones: { para: 'Entender por qué llaman los clientes y qué tan bien tipifican los asesores.',
        mide: ['Motivos más frecuentes por cola', 'Reclamos y su tendencia', '% de llamadas tipificadas por el asesor (sin cierres automáticos del sistema)', 'Para cada motivo: recontactos, NPS, FRC y nota de Sento de esas llamadas'] },
    recontactos: { para: 'Medir si de verdad se resuelve en el primer contacto, con lo que hace el cliente y no solo con lo que responde en la encuesta.',
        mide: ['FRC real: % de llamadas cuyo número no vuelve a llamar en 7 días', 'Recontactos por motivo (qué temas hacen volver al cliente)', 'Recontactos por asesor', 'Comparación con el FRC de la encuesta'] },
    adherencia: { para: 'Comparar la hora real de conexión de cada asesor con su horario programado.',
        mide: ['% de días puntuales (con la tolerancia de Metas)', 'Entradas tarde y salidas antes, en días y minutos', 'Días programados sin conexión y días extra', 'Horas conectadas contra horas programadas y tiempo en cada estado'] },
    vacaciones: { para: 'Ver el plan de vacaciones del año y entender por qué cada asesor sale en esa semana.',
        mide: ['Calendario semana por semana de todo el equipo', 'Llamadas de la misma semana del año anterior y servicio proyectado con todo el equipo y con el plan', 'Por qué algunas semanas quedan sin vacaciones', 'Saldos de días al inicio y al cierre del año', 'El administrador carga el plan desde Excel y puede mover una semana viendo si cumple las reglas'] },
    custom: { para: 'Armar tus propias tablas y gráficas con cualquier base, como una tabla dinámica de Excel, y guardarlas como vistas.',
        mide: ['Reportes listos de un clic: domingos por hora y cola, consultas por cola y por motivo, y salientes por hora, mes, semana y día', 'Elige los datos, qué va en filas y en columnas y qué valores calcular', 'Filtra por áreas, empresas, asesores, días de la semana y rango de horas; en el detalle por llamada, también por cola, tipificación (Consultas, Reclamo…), campaña, grupo de Neotel y entrantes o salientes', 'Tipificación en tres niveles (tipo, área y motivo) para cruzarla con la cola', 'Cruza varias bases (productividad, calidad, NPS, llamadas, adherencia…) haciendo match por asesor, fecha, semana, mes o área, como un BUSCARV', 'Gráfica de barras, barras apiladas o líneas y tarjetas de totales (modo dashboard)', 'Porcentajes de cada fila o de cada columna; con columnas, el total es la suma de las columnas', 'Comparativo contra el periodo anterior: valor anterior y variación (en puntos para porcentajes, notas y NPS)', 'Guarda la vista con o sin periodo y compártela con los demás usuarios', 'Exporta a Excel la tabla, la gráfica y la base exacta que se usó'] },
    detalle: { para: 'Revisar una llamada o un cliente en particular con toda su información cruzada.',
        mide: ['Buscar por teléfono, ID de llamada o asesor', 'Motivo, reclamo, NPS, respuesta de resolución y nota de Sento de cada llamada', 'Si el cliente volvió a llamar y su historial en el periodo', 'Filtros rápidos: detractores, no resueltos, nota baja, recontactos', 'Campaña de cada llamada (Distelsa o RRSS) y grupo de Neotel cuando no pasa por una cola'],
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
    // En el Análisis personalizado el área, la empresa y los asesores se eligen dentro del reporte
    const propios = mod.id === 'custom';
    const verEmp = emps.length > 1 && mod.id !== 'llamadas' && !propios;
    const grupo = (lbl, html, activo = false) => `<div class="fgrp ${activo ? 'activo' : ''}"><label>${lbl}</label>${html}</div>`;
    const T = tope(), anios = aniosDisponibles(), opt = (v, l, sel) => `<option value="${v}" ${sel ? 'selected' : ''}>${esc(l)}</option>`;
    const selAnio = grupo('Año', `<select class="select sm" id="fAnio">${anios.map(y => opt(y, y, f.anio === y)).join('')}</select>`);
    const semanas = semanasDelAnio(f.anio).filter(w => w.lunes <= T).reverse();
    const meses = Array.from({ length: 12 }, (_, i) => `${f.anio}-${String(i + 1).padStart(2, '0')}`).filter(m => `${m}-01` <= T);
    const paso = f.modo !== 'rango' ? `<div class="fgrp paso-g"><label>&nbsp;</label><span class="seg paso"><button id="fAnt" title="Anterior" aria-label="Anterior"><i class="fas fa-chevron-left"></i></button><button id="fSig" title="Siguiente" aria-label="Siguiente"><i class="fas fa-chevron-right"></i></button></span></div>` : '';
    const elegir = {
        dia: grupo('Fecha', `<span class="range"><input type="date" id="fDia" value="${f.dia}" max="${T}"></span>`),
        semana: selAnio + grupo('Semana', `<select class="select sm" id="fSem">${semanas.map(w => opt(w.lunes, etiquetaSemana(w.lunes), f.semana === w.lunes)).join('') || opt(f.semana, etiquetaSemana(f.semana), true)}</select>`),
        mes: selAnio + grupo('Mes', `<select class="select sm" id="fMes">${meses.map(m => opt(m, MESES_L[Number(m.slice(5, 7)) - 1], f.mes === m)).join('') || opt(f.mes, MESES_L[Number(f.mes.slice(5, 7)) - 1], true)}</select>`),
        anio: selAnio,
        rango: grupo('Desde · Hasta', `<span class="range"><input type="date" id="fDe" value="${f.desde}" max="${f.hasta}"><span class="muted">al</span><input type="date" id="fHa" value="${f.hasta}" min="${f.desde}"></span>`)
    }[f.modo];
    const porDefecto = f.modo === 'mes' && f.mes === T.slice(0, 7);
    box.innerHTML = `
        ${grupo('Ver', `<span class="seg" id="fModo">${MODOS.map(([v, l]) => `<button data-v="${v}" class="${f.modo === v ? 'on' : ''}">${l}</button>`).join('')}</span>`)}
        ${elegir}${paso}
        ${['resumen', 'llamadas'].includes(mod.id) ? grupo('Nivel de servicio', `<span class="seg" id="fNs">${[['15', '15 s'], ['20', '20 s'], ['ambos', 'Ambos']].map(([v, l]) => `<button data-v="${v}" class="${(f.ns || 'ambos') === v ? 'on' : ''}">${l}</button>`).join('')}</span>`) : ''}
        ${areas.length > 1 && !propios ? grupo('Área', `<button class="select sm fsel" id="fAr" type="button">${esc(textoAreas(f))}</button>`, f.area !== '*' || f.areas?.length > 1) : ''}
        ${verEmp ? grupo('Empresa', `<select class="select sm" id="fEm"><option value="*">Todas las empresas</option>${emps.map(e => `<option value="${e}" ${f.emp === e ? 'selected' : ''}>${esc(nombreEmpresa(e))}</option>`).join('')}</select>`, f.emp !== '*') : ''}
        ${!porDefecto || (!propios && (((f.area !== '*' || f.areas?.length) && areas.length > 1) || f.emp !== '*')) ? '<button class="btn ghost sm freset" id="fReset" title="Volver a: este mes, todas las áreas y empresas"><i class="fas fa-rotate-left"></i> Restablecer</button>' : ''}`;
    tg.querySelector('.n').classList.toggle('hidden', !$('#fReset'));
    const aplicar = () => { derivar(f); pintarFiltros(mod); guardarFiltros(); mostrar(); };
    if ($('#fReset')) $('#fReset').onclick = () => { f.modo = 'mes'; f.mes = T.slice(0, 7); f.anio = T.slice(0, 4); if (areas.length > 1) { f.area = '*'; f.areas = []; } f.emp = '*'; aplicar(); };
    // Al cambiar de modo se conserva la fecha que se estaba viendo
    $('#fModo').querySelectorAll('button').forEach(b => b.onclick = () => {
        if (b.dataset.v === f.modo) return;
        const ref = f.hasta > T ? T : f.hasta;
        f.dia = ref; f.semana = lunesDe(ref); f.mes = ref.slice(0, 7); f.anio = ref.slice(0, 4);
        if (b.dataset.v === 'rango') { f.desde = f._r?.desde || ref; f.hasta = ref; }
        f.modo = b.dataset.v;
        if (f.modo === 'semana') f.anio = String(semanaIso(f.semana).y);
        aplicar();
    });
    if ($('#fDia')) $('#fDia').onchange = (e) => { if (e.target.value) { f.dia = e.target.value > T ? T : e.target.value; aplicar(); } };
    if ($('#fSem')) $('#fSem').onchange = (e) => { f.semana = e.target.value; aplicar(); };
    if ($('#fMes')) $('#fMes').onchange = (e) => { f.mes = e.target.value; aplicar(); };
    if ($('#fAnio')) $('#fAnio').onchange = (e) => {
        const y = e.target.value; f.anio = y;
        if (f.modo === 'mes') { const m = `${y}-${f.mes.slice(5, 7)}`; f.mes = `${m}-01` <= T ? m : T.slice(0, 7) < `${y}-01` ? `${y}-01` : T.slice(0, 7); }
        if (f.modo === 'semana') { const n = semanaIso(f.semana).w, ws = semanasDelAnio(y).filter(w => w.lunes <= T); f.semana = (ws.find(w => w.n === n) || ws[ws.length - 1] || semanasDelAnio(y)[0]).lunes; }
        aplicar();
    };
    if ($('#fDe')) {
        const fecha = () => { const d = $('#fDe').value, h = $('#fHa').value; if (!d || !h) return; [f.desde, f.hasta] = d <= h ? [d, h] : [h, d]; aplicar(); };
        $('#fDe').onchange = fecha; $('#fHa').onchange = fecha;
    }
    // Anterior / siguiente
    const mover = (n) => {
        if (f.modo === 'dia') f.dia = sumarDias(f.dia, n);
        if (f.modo === 'semana') f.semana = sumarDias(f.semana, 7 * n);
        if (f.modo === 'mes') f.mes = mesSiguiente(f.mes, n);
        if (f.modo === 'anio') f.anio = String(Number(f.anio) + n);
        f.anio = { dia: f.dia, semana: f.semana, mes: `${f.mes}-01` }[f.modo]?.slice(0, 4) || f.anio;
        if (f.modo === 'semana') f.anio = String(semanaIso(f.semana).y);
        aplicar();
    };
    const sigFuera = { dia: () => sumarDias(f.dia, 1) > T, semana: () => sumarDias(f.semana, 7) > T, mes: () => `${mesSiguiente(f.mes, 1)}-01` > T, anio: () => `${Number(f.anio) + 1}-01-01` > T }[f.modo];
    if ($('#fAnt')) { $('#fAnt').onclick = () => mover(-1); $('#fSig').onclick = () => mover(1); $('#fSig').disabled = !!sigFuera?.(); }
    if ($('#fNs')) $('#fNs').querySelectorAll('button').forEach(b => b.onclick = () => { f.ns = b.dataset.v; aplicar(); });
    // Área: casillas para marcar una, varias o todas; se aplica al cerrar la lista
    if ($('#fAr')) $('#fAr').onclick = (e) => {
        e.stopPropagation();
        document.querySelectorAll('.colsel').forEach(x => x.remove());
        const btn = e.currentTarget, pan = document.createElement('div'); pan.className = 'colsel';
        const marc = new Set(f.area !== '*' ? [f.area] : f.areas.length ? f.areas : areas);
        const pintarL = () => { pan.querySelector('[data-l]').innerHTML = areas.map(a => `<label class="check"><input type="checkbox" value="${a}" ${marc.has(a) ? 'checked' : ''}> ${esc(nombreArea(a))}</label>`).join('');
            pan.querySelectorAll('[data-l] input').forEach(i => i.onchange = () => { if (i.checked) marc.add(i.value); else marc.delete(i.value); }); };
        pan.innerHTML = `<div class="colsel-h"><b>Áreas</b><button class="btn ghost sm" data-x aria-label="Cerrar"><i class="fas fa-xmark"></i></button></div>
            <div class="colsel-p"><button class="btn sm" data-t>Todas</button><button class="btn sm" data-n>Ninguna</button></div><div class="colsel-l" data-l></div>
            <div style="display:flex;justify-content:flex-end;margin-top:8px"><button class="btn primary sm" data-ok>Aplicar</button></div>`;
        pintarL();
        let hecho = false;
        const cerrar = (aplicarla) => {
            if (hecho) return; hecho = true; pan.remove(); document.removeEventListener('click', fuera);
            if (!aplicarla) return;
            const sel = areas.filter(a => marc.has(a));
            if (!sel.length || sel.length === areas.length) { f.area = '*'; f.areas = []; }
            else if (sel.length === 1) { f.area = sel[0]; f.areas = []; }
            else { f.area = '*'; f.areas = sel; }
            aplicar();
        };
        pan.querySelector('[data-t]').onclick = () => { areas.forEach(a => marc.add(a)); pintarL(); };
        pan.querySelector('[data-n]').onclick = () => { marc.clear(); pintarL(); };
        pan.querySelector('[data-x]').onclick = () => cerrar(false);
        pan.querySelector('[data-ok]').onclick = () => cerrar(true);
        document.body.appendChild(pan);
        const r = btn.getBoundingClientRect();
        if (window.innerWidth > 760) { pan.style.top = (r.bottom + window.scrollY + 6) + 'px'; pan.style.left = Math.max(12, Math.min(r.left, window.innerWidth - 352)) + 'px'; }
        const fuera = (ev) => { if (!pan.contains(ev.target) && !btn.contains(ev.target)) cerrar(true); };
        setTimeout(() => document.addEventListener('click', fuera), 0);
    };
    if ($('#fEm')) $('#fEm').onchange = (e) => { f.emp = e.target.value; aplicar(); };
}

// ---------------------------------------------------------------------
// Navegación
// ---------------------------------------------------------------------
let turno = 0;
function abrirGrupo(g, abrir = true) {
    document.querySelectorAll('.sb-g').forEach(x => { const on = abrir && x.dataset.g === g; x.classList.toggle('open', on); x.querySelector('.sb-gh').setAttribute('aria-expanded', on); });
}
/** Ir a un módulo con un periodo ya elegido (lo usa Inicio). */
window.metricasIr = (ruta, fx = {}) => { const f = S.filtros; if (fx.modo) { Object.assign(f, { modo: fx.modo, dia: fx.dia, semana: fx.semana, mes: fx.mes, anio: fx.anio, desde: fx.desde, hasta: fx.hasta }); derivar(f); guardarFiltros(); } location.hash = '#/' + ruta; };
function irA(ruta) {
    const visibles = MODULOS.filter(puedeVerModulo);
    const mod = visibles.find(m => m.id === ruta) || visibles[0];
    if (!mod) { $('#contenido').innerHTML = vacio('Sin módulos', 'Tu rol no tiene módulos asignados. Avisa al administrador.', 'fa-lock'); return; }
    if (location.hash !== '#/' + mod.id) history.replaceState(null, '', '#/' + mod.id);
    S.ruta = mod.id;
    document.querySelectorAll('.sb-link').forEach(a => a.classList.toggle('active', a.dataset.r === mod.id));
    if (mod.grupo) abrirGrupo(mod.grupo); else abrirGrupo(null, false);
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
    const f = derivar(S.filtros), r = f._r;
    $('#crumb').innerHTML = ANALISIS.has(mod.id) ? `Viendo: <b>${esc(r.etiqueta)}</b> · comparado con ${esc(r.etiquetaAnt)}${mod.id === 'custom' ? '' : ` · ${esc(textoAreas(f).toLowerCase())}`}${empresasVisibles().length > 1 && !['llamadas', 'custom'].includes(mod.id) ? ` · ${esc(f.emp === '*' ? 'todas las empresas' : nombreEmpresa(f.emp))}` : ''} · gráficas por ${f.gran === 'dia' ? 'día' : f.gran}${ult ? ` <span class="muted">(datos hasta el ${esc(fFecha(ult))})</span>` : ''}` : '';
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
// Actualización automática (sin tener que presionar F5)
// · Versión nueva de la app: se revisa cada 3 minutos y al volver a la pestaña. Si cambió, la página se recarga sola
//   avisando 10 s antes; filtros, columnas elegidas y tamaño de letra se conservan. Si hay algo a medias (sincronizando,
//   editando en Administración, una ventana abierta o escribiendo), espera a que termine.
// · Datos nuevos: cuando alguien sincroniza o cambia las metas, la página que se está viendo se vuelve a dibujar.
// ---------------------------------------------------------------------
const ARCHIVOS_APP = ['index.html', 'styles.css', 'app.js', 'core.js', 'paginas.js', 'admin.js', 'fuentes.js', 'custom.js', 'vacaciones.js'];
const Version = {
    huella: null, nueva: false, ultima: 0, pospuesta: 0, cuenta: null,
    /** Huella de los archivos publicados (etiquetas del servidor; cambian solo si cambia el contenido). */
    async leer() {
        try {
            const hs = await Promise.all(ARCHIVOS_APP.map(async f => {
                const r = await fetch(new URL(f, import.meta.url), { method: 'HEAD', cache: 'no-store' });
                if (!r.ok) throw new Error(String(r.status));
                return r.headers.get('etag') || r.headers.get('last-modified') || '';
            }));
            return hs.join('|');
        } catch { return null; }   // sin conexión: se vuelve a intentar en la próxima revisión
    },
    async revisar() {
        if (this.nueva) return this.intentar();
        if (Date.now() - this.ultima < 20000) return;
        this.ultima = Date.now();
        const h = await this.leer(); if (!h) return;
        if (!this.huella) { this.huella = h; return; }
        if (h !== this.huella) { this.nueva = true; this.intentar(); }
    },
    ocupado() {
        const a = document.activeElement;
        return !!S.sincronizando || (!!S.ruta && !ANALISIS.has(S.ruta)) || !!document.querySelector('.modal-bg')
            || (!!a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && !/^(checkbox|radio|button)$/.test(a.type || ''));
    },
    intentar() {
        if (!this.nueva || this.cuenta || Date.now() < this.pospuesta) return;
        if (document.hidden && !this.ocupado()) { location.reload(); return; }   // nadie la está viendo: se recarga de una vez
        this.aviso();
    },
    aviso() {
        let el = document.getElementById('avisoVersion');
        if (!el) { el = document.createElement('div'); el.id = 'avisoVersion'; el.className = 'aviso-version'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
        const espera = this.ocupado(); let n = 10;
        const pintar = () => { el.innerHTML = `<i class="fas fa-rotate"></i><span><b>Hay una versión nueva de Métricas.</b> ${espera ? 'Se actualizará cuando termines lo que estás haciendo.' : `Se actualiza en ${n} s.`}</span>
            <button class="btn sm primary" data-a="ya">Actualizar ahora</button><button class="btn sm ghost" data-a="luego">Más tarde</button>`; };
        pintar();
        el.onclick = (e) => {
            const a = e.target.closest('[data-a]')?.dataset.a;
            if (a === 'ya') location.reload();
            if (a === 'luego') { this.pospuesta = Date.now() + 30 * 60000; clearInterval(this.cuenta); this.cuenta = null; el.remove(); }
        };
        if (espera) return;
        this.cuenta = setInterval(() => {
            if (this.ocupado()) { clearInterval(this.cuenta); this.cuenta = null; this.aviso(); return; }   // empezó algo: espera
            if (--n <= 0) { clearInterval(this.cuenta); location.reload(); } else pintar();
        }, 1000);
    }
};
Version.revisar();
setInterval(() => { if (Version.nueva) Version.intentar(); else if (Date.now() - Version.ultima > 180000) Version.revisar(); }, 15000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) Version.revisar(); else Version.intentar(); });
window.addEventListener('focus', () => Version.revisar());

/** Escucha la sincronización y las metas: si cambian, se redibuja la página con lo nuevo. */
let dejarDeEscuchar = null;
function escucharCambios() {
    dejarDeEscuchar?.();
    let vistoGeneral = null;   // la primera lectura es la que ya se cargó al entrar
    const redibujar = (msg) => {
        if (!S.user || !ANALISIS.has(S.ruta)) return;   // en Administración se ve al volver a un módulo de análisis
        if (Version.ocupado()) { setTimeout(() => redibujar(msg), 5000); return; }
        irA(S.ruta); toast(msg, 'info', 6000);
    };
    const subs = [
        onSnapshot(doc(db, 'config', 'manifest'), (sn) => {
            if (!sn.exists() || sn.metadata.hasPendingWrites) return;
            const m = sn.data();
            // Durante una sincronización el manifiesto cambia varias veces; se toma cuando queda el registro final
            if (!m.ultimo?.fecha || m.ultimo.fecha === S.manifest?.ultimo?.fecha) return;
            S.manifest = m;
            const u = Datos.ultimaFecha();
            redibujar(`Llegaron datos nuevos${u ? ` (hasta el ${fFecha(u)})` : ''}: la página se actualizó.`);
        }, () => {}),
        onSnapshot(doc(db, 'config', 'general'), (sn) => {
            if (!sn.exists() || sn.metadata.hasPendingWrites) return;
            const j = JSON.stringify(sn.data()), primera = vistoGeneral === null;
            if (j === vistoGeneral) return;
            vistoGeneral = j; if (primera) return;
            S.config = sn.data();
            redibujar('Se actualizaron las metas o la configuración: la página se actualizó.');
        }, () => {})
    ];
    dejarDeEscuchar = () => { subs.forEach(u => u()); dejarDeEscuchar = null; };
}

// ---------------------------------------------------------------------
// Arranque
// ---------------------------------------------------------------------
if (!CONFIGURADO) pantallaSinConfig();
else onAuthStateChanged(auth, (user) => {
    if (creandoAdmin) return;
    // Sin sesión: se borra la copia local de los datos (por si el equipo es compartido)
    if (!user) { dejarDeEscuchar?.(); S.user = null; S.perfil = null; limpiarCache().catch(() => {}); pantallaLogin(); return; }
    cargarSesion(user);
});
