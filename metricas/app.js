// =====================================================================
// Métricas Call Center · arranque, acceso y estructura de la app
// =====================================================================
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, createUserWithEmailAndPassword, sendPasswordResetEmail } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { doc, getDoc, writeBatch } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import {
    S, auth, db, CONFIGURADO, EMU, $, esc, iniciales, lsGet, lsSet, toast, modal, cargando, vacio, mensajeAuth,
    MODULOS, puedeVerModulo, esAdmin, areasVisibles, empresasVisibles, nombreArea, nombreEmpresa,
    PRESETS, rangoPreset, fFecha, Datos, limpiarGraficas, limpiarCache
} from './core.js';
import * as P from './paginas.js';
import * as A from './admin.js';

const PAGINAS = {
    resumen: P.resumen, llamadas: P.llamadas, productividad: P.productividad, calidad: P.calidad, nps: P.nps, desempeno: P.desempeno,
    tipificaciones: P.tipificaciones, recontactos: P.recontactos, adherencia: P.adherencia, detalle: P.detalle,
    fuentes: A.fuentes, asesores: A.asesores, usuarios: (el) => A.usuarios(el, 'u'), metas: A.metas
};
const ANALISIS = new Set(['resumen', 'llamadas', 'productividad', 'calidad', 'nps', 'desempeno', 'tipificaciones', 'recontactos', 'adherencia', 'detalle']);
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
        if (S.perfil.rol === 'admin' && (S.config.version || 1) < 2) { try { await A.migrar(); S.config.version = 2; } catch (e) { console.warn('Migración', e); } }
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
    const f = { preset: g.preset || 'mes', gran: g.gran || 'dia', area: g.area || '*', emp: g.emp || '*', desde: g.desde, hasta: g.hasta };
    const r = rangoPreset(f.preset);
    if (r) [f.desde, f.hasta] = r;
    if (!f.desde || !f.hasta) [f.desde, f.hasta] = rangoPreset('mes');
    if (f.area !== '*' && !areasVisibles().includes(f.area)) f.area = '*';
    if (f.emp !== '*' && !empresasVisibles().includes(f.emp)) f.emp = '*';
    if (areasVisibles().length === 1) f.area = areasVisibles()[0];
    return f;
}
const guardarFiltros = () => lsSet(`metricas.filtros.${S.user.uid}`, S.filtros);

// ---------------------------------------------------------------------
// Estructura: menú lateral, barra superior y filtros
// ---------------------------------------------------------------------
function armarEstructura() {
    const grupos = [...new Set(MODULOS.map(m => m.grupo))];
    const nombreRol = esAdmin() ? 'Administrador' : S.rol?.nombre || S.perfil.rol;
    app.innerHTML = `<div class="shell" id="shell">
        <aside class="sidebar">
            <div class="sb-brand"><span class="mark"><i class="fas fa-chart-column"></i></span><div>Métricas<small>Call Center</small></div></div>
            ${grupos.map(g => {
                const mods = MODULOS.filter(m => m.grupo === g && puedeVerModulo(m));
                return mods.length ? `<div class="sb-section">${esc(g)}</div><nav class="sb-nav">${mods.map(m => `<a class="sb-link" href="#/${m.id}" data-r="${m.id}"><i class="fas ${m.icon}"></i>${esc(m.nombre)}</a>`).join('')}</nav>` : '';
            }).join('')}
            <div class="sb-foot"><div class="sb-user"><div class="avatar">${esc(iniciales(S.perfil.nombre))}</div>
                <div class="who"><b>${esc(S.perfil.nombre)}</b><span>${esc(nombreRol)}</span></div>
                <button class="btn ghost sm" id="cuenta" title="Mi cuenta"><i class="fas fa-ellipsis-vertical"></i></button></div></div>
        </aside>
        <div class="main">
            <header class="topbar">
                <button class="btn ghost sm mobile-menu" id="menu"><i class="fas fa-bars"></i></button>
                <div><h1 id="titulo"></h1><div class="crumb" id="crumb"></div></div>
                <div class="filters" id="filtros"></div>
            </header>
            <main class="content" id="contenido"></main>
        </div></div>`;
    $('#menu').onclick = () => $('#shell').classList.toggle('menu-open');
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

function pintarFiltros(mod) {
    const box = $('#filtros');
    if (!ANALISIS.has(mod.id)) { box.innerHTML = ''; return; }
    const f = S.filtros, areas = areasVisibles(), emps = empresasVisibles();
    const verEmp = emps.length > 1 && mod.id !== 'llamadas';
    box.innerHTML = `
        <select class="select sm" id="fPre" title="Periodo">${PRESETS.map(p => `<option value="${p.id}" ${f.preset === p.id ? 'selected' : ''}>${esc(p.lbl)}</option>`).join('')}</select>
        <span class="range"><input type="date" id="fDe" value="${f.desde}" max="${f.hasta}"><span class="muted">a</span><input type="date" id="fHa" value="${f.hasta}" min="${f.desde}"></span>
        <span class="seg" id="fGr">${[['dia', 'Día'], ['semana', 'Semana'], ['mes', 'Mes']].map(([v, l]) => `<button data-v="${v}" class="${f.gran === v ? 'on' : ''}">${l}</button>`).join('')}</span>
        ${areas.length > 1 ? `<select class="select sm" id="fAr" title="Área"><option value="*">Todas las áreas</option>${areas.map(a => `<option value="${a}" ${f.area === a ? 'selected' : ''}>${esc(nombreArea(a))}</option>`).join('')}</select>` : ''}
        ${verEmp ? `<select class="select sm" id="fEm" title="Empresa"><option value="*">Todas las empresas</option>${emps.map(e => `<option value="${e}" ${f.emp === e ? 'selected' : ''}>${esc(nombreEmpresa(e))}</option>`).join('')}</select>` : ''}`;
    const aplicar = () => { guardarFiltros(); mostrar(); };
    $('#fPre').onchange = (e) => { f.preset = e.target.value; const r = rangoPreset(f.preset); if (r) [f.desde, f.hasta] = r; pintarFiltros(mod); aplicar(); };
    const fecha = () => {
        const d = $('#fDe').value, h = $('#fHa').value;
        if (!d || !h) return;
        [f.desde, f.hasta] = d <= h ? [d, h] : [h, d]; f.preset = 'custom'; pintarFiltros(mod); aplicar();
    };
    $('#fDe').onchange = fecha; $('#fHa').onchange = fecha;
    $('#fGr').querySelectorAll('button').forEach(b => b.onclick = () => { f.gran = b.dataset.v; pintarFiltros(mod); aplicar(); });
    if ($('#fAr')) $('#fAr').onchange = (e) => { f.area = e.target.value; aplicar(); };
    if ($('#fEm')) $('#fEm').onchange = (e) => { f.emp = e.target.value; aplicar(); };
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
    $('#crumb').textContent = ANALISIS.has(mod.id) ? `Del ${fFecha(S.filtros.desde)} al ${fFecha(S.filtros.hasta)}${ult ? ` · datos hasta el ${fFecha(ult)}` : ''}` : '';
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
