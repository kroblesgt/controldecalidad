// Accesos ST · portal del administrador
const API = '/api/accesos';
const APPS = ['intranet', 'calidad', 'metricas', 'cobros'];
const NOMBRE = { intranet: 'Intranet', calidad: 'Calidad', metricas: 'Métricas', cobros: 'Cobros' };
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const fecha = (iso) => { if (!iso) return ''; const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('es-GT', { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }); };
const fechaHora = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('es-GT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };

const E = { sesion: null, correo: '', datos: null, pagina: 'personas' };

// ------------------------------------------------------------------ utilidades
function aviso(txt, tipo = '') {
    const d = document.createElement('div'); d.className = `aviso ${tipo}`; d.textContent = txt;
    $('#avisos').append(d); setTimeout(() => d.remove(), tipo === 'mal' ? 9000 : 5000);
}
async function api(accion, datos = {}) {
    const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(E.sesion ? { Authorization: `Bearer ${E.sesion}` } : {}) }, body: JSON.stringify({ accion, ...datos }) });
    const j = await r.json().catch(() => ({ error: 'La respuesta del servidor no se pudo leer.' }));
    if (r.status === 401 && accion !== 'entrar') { salir(); throw new Error(j.error || 'Tu sesión venció.'); }
    if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
    return j;
}
async function ocupado(btn, fn) { const t = btn?.innerHTML; if (btn) { btn.disabled = true; } try { return await fn(); } finally { if (btn) { btn.disabled = false; btn.innerHTML = t; } } }
function claveSugerida() {
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz'; const num = '23456789';
    const r = crypto.getRandomValues(new Uint8Array(10));
    let s = Array.from(r.slice(0, 7), b => abc[b % abc.length]).join('') + Array.from(r.slice(7), b => num[b % num.length]).join('');
    return s;
}
function ventana({ titulo, texto = '', campos = [], aceptar = 'Aceptar', peligro = false }) {
    return new Promise(res => {
        const v = document.createElement('div'); v.className = 'ventana';
        v.innerHTML = `<form><h3>${esc(titulo)}</h3>${texto ? `<p>${texto}</p>` : ''}${campos.map((c, i) => `<label>${esc(c.etiqueta)}${c.opciones ? `<select data-i="${i}">${c.opciones.map(o => `<option value="${esc(o.v)}" ${o.v === c.valor ? 'selected' : ''}>${esc(o.t)}</option>`).join('')}</select>` : `<input data-i="${i}" type="${c.tipo || 'text'}" value="${esc(c.valor || '')}" ${c.requerido ? 'required' : ''} placeholder="${esc(c.ayuda || '')}">`}</label>`).join('')}
            <div class="acciones"><button type="button" class="btn" data-no>Cancelar</button><button class="btn ${peligro ? 'peligro' : 'primario'}">${esc(aceptar)}</button></div></form>`;
        document.body.append(v);
        const cerrar = (val) => { v.remove(); res(val); };
        v.querySelector('[data-no]').onclick = () => cerrar(null);
        v.addEventListener('keydown', e => { if (e.key === 'Escape') cerrar(null); });
        v.querySelector('form').onsubmit = (e) => { e.preventDefault(); cerrar($$('[data-i]', v).map(x => x.value.trim())); };
        (v.querySelector('input,select,button.primario,button.peligro'))?.focus();
    });
}

// ------------------------------------------------------------------ sesión
function guardarSesion(s) { E.sesion = s.sesion; E.correo = s.correo; try { sessionStorage.setItem('accesos_st', JSON.stringify({ ...s, exp: Date.now() + s.horas * 3600e3 - 60e3 })); } catch {} }
function leerSesion() { try { const s = JSON.parse(sessionStorage.getItem('accesos_st') || 'null'); if (s && s.exp > Date.now()) { E.sesion = s.sesion; E.correo = s.correo; return true; } } catch {} return false; }
function salir() { E.sesion = null; try { sessionStorage.removeItem('accesos_st'); } catch {} $('#vPortal').hidden = true; $('#vEntrar').hidden = false; cerrarPanel(); }

$('#fEntrar').onsubmit = async (e) => {
    e.preventDefault(); $('#eError').textContent = '';
    await ocupado($('#eBtn'), async () => {
        $('#eBtn').textContent = 'Comprobando…';
        try { guardarSesion(await api('entrar', { correo: $('#eCorreo').value, clave: $('#eClave').value })); $('#eClave').value = ''; abrirPortal(); }
        catch (err) { $('#eError').textContent = err.message; }
    });
};
$('#bSalir').onclick = salir;

async function abrirPortal() {
    $('#vEntrar').hidden = true; $('#vPortal').hidden = false; $('#yoCorreo').textContent = E.correo;
    $('#tPersonas').innerHTML = '<tr><td class="cargando">Leyendo las cuatro apps…</td></tr>';
    await recargar();
}
async function recargar() {
    try { E.datos = await api('estado'); pintar(); }
    catch (err) { aviso(err.message, 'mal'); }
}

// ------------------------------------------------------------------ datos derivados
const cuentaDe = (p, key) => { const v = p?.cuentas?.[key]; if (!v || !E.datos.apps[key]?.ok) return null; return E.datos.apps[key].cuentas.find(c => c.id === v.id) || null; };
const rolNombre = (key, rol) => { if (key === 'metricas') return E.datos.apps.metricas.roles?.find(r => r.id === rol)?.nombre || rol; if (key === 'intranet' && rol === 'admin') return 'Administrador'; return rol; };
function unidas() { const s = new Set(); for (const p of E.datos.personas) for (const [k, v] of Object.entries(p.cuentas || {})) s.add(`${k}:${v.id}`); return s; }
function sinUnir() {
    const u = unidas(); const res = [];
    for (const key of APPS) { const a = E.datos.apps[key]; if (!a?.ok) continue; for (const c of a.cuentas) if (!u.has(`${key}:${c.id}`)) res.push({ key, c }); }
    return res;
}
function fichas(txt) { return norm(String(txt || '').replace(/@.*$/, '').replace(/[._-]+/g, ' ')).split(' ').filter(t => t.length >= 3); }
// Qué tan probable es que una cuenta sea de una persona (0 = nada).
function parecido(c, p) {
    if (c.correo && c.correo === p.correo) return 10;
    const fc = new Set([...fichas(c.nombre), ...fichas(c.usuario), ...fichas(c.correo)]);
    const fp = new Set([...fichas(p.nombre), ...fichas(p.correo)]);
    let n = 0; for (const t of fc) if (fp.has(t)) n++;
    // krobles ↔ Keven Robles (inicial + apellido)
    const nom = fichas(p.nombre); const usr = norm(String(c.usuario || c.correo || '').replace(/@.*$/, '')).replace(/ /g, '');
    if (nom.length >= 2 && usr && nom.slice(1).some(ap => usr === nom[0][0] + ap || usr === nom[0] + ap || usr === nom[0] + '.' + ap)) n += 2;
    const pl = String(p.correo || '').split('@')[0].replace(/[._-]/g, ''); if (usr && pl && usr.replace(/[._-]/g, '') === pl) n += 3;
    return n;
}
const sugerir = (c) => E.datos.personas.map(p => ({ p, s: parecido(c, p) })).filter(x => x.s >= 2).sort((a, b) => b.s - a.s);

// ------------------------------------------------------------------ pintar
function pintar() {
    const d = E.datos;
    $('#conexion').innerHTML = APPS.map(k => d.apps[k].ok ? `<span class="app"><i class="fa-solid fa-circle"></i>${NOMBRE[k]}: ${d.apps[k].cuentas.length} cuentas</span>` : `<span class="app mal" title="${esc(d.apps[k].error)}"><i class="fa-solid fa-circle"></i>${NOMBRE[k]}: ${esc(d.apps[k].error)}</span>`).join('');
    $('#nPersonas').textContent = d.personas.filter(p => p.estado !== 'baja').length || '';
    const pend = sinUnir().filter(x => x.c.activo).length;
    $('#nRevisar').textContent = pend || '';
    pintarPersonas(); if (E.pagina === 'revisar') pintarRevisar(); if (E.pagina === 'bitacora') pintarBitacora();
}

function celda(p, key) {
    if (!E.datos.apps[key]?.ok) return '<span class="vacio">?</span>';
    if (!p.cuentas?.[key]) return '<span class="vacio">—</span>';
    const c = cuentaDe(p, key);
    if (!c) return '<span class="chip warn" title="La cuenta unida ya no existe en la app">No encontrada</span>';
    if (!c.activo) return `<span class="chip apagado" title="${esc(c.usuario)}">Sin acceso</span>`;
    return `<span class="chip ok" title="${esc(c.usuario)}">${esc(rolNombre(key, c.rol))}</span>`;
}
function ultimoIngreso(p) { const f = APPS.map(k => cuentaDe(p, k)?.ultimoAcceso).filter(Boolean).sort().pop(); return f ? fecha(f) : ''; }

function pintarPersonas() {
    const t = norm($('#fTexto').value), emp = $('#fEmpresa').value, est = $('#fEstado').value;
    const lista = E.datos.personas.filter(p => (!emp || p.empresa === emp) && (!est || (p.estado || 'activo') === est)
        && (!t || norm([p.nombre, p.correo, ...APPS.map(k => cuentaDe(p, k)?.usuario)].join(' ')).includes(t)))
        .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    if (!E.datos.personas.length) {
        $('#tPersonas').innerHTML = `<tr><td><div class="vacio-grande"><h3>Todavía no hay nadie en el directorio</h3><p>Empieza en «Por revisar»: une las cuentas que ya existen en cada app, o crea a una persona nueva.</p><button class="btn primario" onclick="document.querySelector('[data-p=revisar]').click()">Ir a Por revisar</button></div></td></tr>`;
        return;
    }
    $('#tPersonas').innerHTML = `<thead><tr><th>Persona</th><th>Empresa</th>${APPS.map(k => `<th>${NOMBRE[k]}</th>`).join('')}<th>Último ingreso</th></tr></thead><tbody>${lista.map(p => `
        <tr class="fila ${p.estado === 'baja' ? 'baja' : ''}" data-id="${esc(p.id)}" tabindex="0">
            <td class="persona"><b>${esc(p.nombre)}</b><small>${esc(p.correo)}</small></td>
            <td class="empresa">${esc(p.empresa)}${p.estado === 'baja' ? `<br><span class="chip bad">Baja ${esc(fecha(p.bajaFecha))}</span>` : ''}</td>
            ${APPS.map(k => `<td>${celda(p, k)}</td>`).join('')}
            <td class="empresa">${esc(ultimoIngreso(p))}</td></tr>`).join('') || `<tr><td colspan="7" class="cargando">Nadie coincide con el filtro.</td></tr>`}</tbody>`;
    $$('#tPersonas tr.fila').forEach(tr => { const abrir = () => abrirPersona(E.datos.personas.find(p => p.id === tr.dataset.id)); tr.onclick = abrir; tr.onkeydown = e => { if (e.key === 'Enter') abrir(); }; });
}
['#fTexto', '#fEmpresa', '#fEstado'].forEach(s => $(s).addEventListener('input', pintarPersonas));
$('#bRecargar').onclick = (e) => ocupado(e.currentTarget, recargar);
$('#bNueva').onclick = () => abrirPersona(null);

$$('.pestanas button').forEach(b => b.onclick = () => {
    $$('.pestanas button').forEach(x => x.classList.toggle('activa', x === b));
    E.pagina = b.dataset.p;
    $('#pPersonas').hidden = E.pagina !== 'personas'; $('#pRevisar').hidden = E.pagina !== 'revisar'; $('#pBitacora').hidden = E.pagina !== 'bitacora';
    if (E.pagina === 'revisar') pintarRevisar(); if (E.pagina === 'bitacora') pintarBitacora();
});

// ------------------------------------------------------------------ por revisar
function filaCuenta({ key, c }, sug) {
    const mejor = sug[0];
    const opciones = E.datos.personas.slice().sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')).map(p => `<option value="${esc(p.id)}" ${mejor && mejor.p.id === p.id ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('');
    return `<tr data-app="${key}" data-id="${esc(c.id)}">
        <td><span class="app-tag">${NOMBRE[key]}</span></td>
        <td class="persona"><b>${esc(c.nombre || c.usuario)}</b><small>${esc(c.usuario)}${c.correo && c.correo !== c.usuario ? ' · ' + esc(c.correo) : ''}</small></td>
        <td>${c.activo ? `<span class="chip ok">${esc(rolNombre(key, c.rol) || 'sin rol')}</span>` : `<span class="chip apagado">${esc(rolNombre(key, c.rol) || 'Sin acceso')}</span>`}</td>
        <td class="empresa">${esc(fecha(c.ultimoAcceso)) || '<span class="vacio">nunca</span>'}</td>
        <td><div class="sugerencia">${E.datos.personas.length ? `<select data-persona><option value="">Elegir persona…</option>${opciones}</select><button class="btn chico" data-unir>Unir</button>` : ''}<button class="btn chico" data-crear>${c.correo ? 'Crear persona' : 'Crear persona…'}</button>${c.activo && !c.esAdmin ? '<button class="btn chico peligro" data-apagar title="Para usuarios duplicados o de gente que ya no está">Quitar acceso</button>' : ''}</div>${mejor ? `<small class="nota">Parece ser ${esc(mejor.p.nombre)}</small>` : ''}</td></tr>`;
}
function pintarRevisar() {
    const lista = sinUnir();
    const activas = lista.filter(x => x.c.activo), apagadas = lista.filter(x => !x.c.activo);
    const conCorreo = activas.filter(x => x.c.correo).length;
    const correos = new Map(); for (const x of lista) if (x.c.correo) correos.set(x.c.correo, (correos.get(x.c.correo) || 0) + 1);
    // Posibles duplicados: personas distintas que se parecen entre sí.
    const dups = [];
    const ps = E.datos.personas;
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
        const a = ps[i], b = ps[j];
        const comoCuenta = (x) => ({ nombre: x.nombre, usuario: x.correo, correo: x.correo });
        if (Math.max(parecido(comoCuenta(a), b), parecido(comoCuenta(b), a)) >= 3) dups.push([a, b]);
    }
    const tabla = (arr) => `<div class="tabla-caja"><table class="tabla"><thead><tr><th>App</th><th>Cuenta</th><th>Rol</th><th>Último ingreso</th><th>Unir con</th></tr></thead><tbody>${arr.map(x => filaCuenta(x, sugerir(x.c))).join('')}</tbody></table></div>`;
    $('#pRevisar').innerHTML = `
        ${conCorreo ? `<div class="bloque"><h3>Unir automáticamente por correo</h3><p>${conCorreo} cuenta(s) activas ya tienen correo. Las que comparten el mismo correo en varias apps quedan como una sola persona (${[...correos.values()].filter(n => n > 1).length} correos aparecen en más de una app). No cambia nada dentro de las apps.</p><button class="btn primario" id="bUnirCorreo"><i class="fa-solid fa-link"></i> Unir por correo</button></div>` : ''}
        ${dups.length ? `<div class="bloque"><h3>Personas que podrían ser la misma</h3><p>Si son la misma persona, júntalas en una sola ficha y elige con qué correo va a entrar a todo.</p>${dups.map(([a, b], i) => `<p class="sugerencia"><button class="btn chico" data-abrir="${esc(a.id)}">${esc(a.nombre)} · ${esc(a.correo)}</button> y <button class="btn chico" data-abrir="${esc(b.id)}">${esc(b.nombre)} · ${esc(b.correo)}</button><button class="btn chico primario" data-juntar="${i}"><i class="fa-solid fa-object-group"></i> Juntar</button></p>`).join('')}</div>` : ''}
        <div class="bloque"><h3>Cuentas activas sin unir (${activas.length})</h3><p>Cuentas que entran hoy a una app y todavía no son de nadie en el directorio. Únelas a su persona; si alguien tiene dos (por ejemplo keven.robles y krobles@…), une las dos a la misma persona y quítale el acceso a la que sobra desde su ficha.</p>${activas.length ? tabla(activas) : '<p class="nota">No hay nada pendiente.</p>'}</div>
        ${apagadas.length ? `<details class="bloque"><summary><b>Cuentas desactivadas o pendientes sin unir (${apagadas.length})</b></summary><p class="nota">No pueden entrar. Únelas solo si quieres verlas en la ficha de la persona.</p>${tabla(apagadas)}</details>` : ''}`;
    $('#bUnirCorreo')?.addEventListener('click', (e) => ocupado(e.currentTarget, async () => { try { const r = await api('unirPorCorreo'); aviso(`${r.creadas} persona(s) nuevas y ${r.unidas} cuenta(s) unidas.`, 'ok'); await recargar(); } catch (err) { aviso(err.message, 'mal'); } }));
    $$('#pRevisar [data-abrir]').forEach(b => b.onclick = () => abrirPersona(E.datos.personas.find(p => p.id === b.dataset.abrir)));
    $$('#pRevisar [data-juntar]').forEach(b => b.onclick = async () => {
        const [a, c] = dups[+b.dataset.juntar];
        const r = await ventana({ titulo: 'Juntar en una sola persona', texto: `Las cuentas de las dos fichas quedan en una. Si las dos tienen cuenta en la misma app, la que sobra queda en «Por revisar» para que le quites el acceso.`, aceptar: 'Juntar',
            campos: [{ etiqueta: 'Correo con el que va a entrar a todo', valor: a.id, opciones: [{ v: a.id, t: a.correo }, { v: c.id, t: c.correo }] }] });
        if (!r) return;
        const queda = r[0], otra = queda === a.id ? c.id : a.id;
        try { const x = await api('fusionar', { quedaId: queda, otraId: otra }); aviso(x.sueltas.length ? `Juntadas. Quedan sin unir: ${x.sueltas.join(', ')}.` : 'Juntadas en una sola persona.', 'ok'); await recargar(); }
        catch (err) { aviso(err.message, 'mal'); }
    });
    $$('#pRevisar tr[data-app]').forEach(tr => {
        const key = tr.dataset.app, id = tr.dataset.id; const c = E.datos.apps[key].cuentas.find(x => x.id === id);
        tr.querySelector('[data-unir]')?.addEventListener('click', (e) => ocupado(e.currentTarget, async () => {
            const pid = tr.querySelector('[data-persona]').value; if (!pid) return aviso('Elige a la persona.');
            await unir(key, id, { personaId: pid });
        }));
        tr.querySelector('[data-apagar]')?.addEventListener('click', async (e) => {
            if (!await ventana({ titulo: `Quitar acceso a ${c.usuario}`, texto: `${NOMBRE[key]}: la cuenta queda desactivada y ya no puede entrar. No se borra nada.`, aceptar: 'Quitar acceso', peligro: true })) return;
            await ocupado(e.target, async () => { try { await api('apagarCuenta', { app: key, cuentaId: id }); aviso('Acceso quitado.', 'ok'); } catch (err) { aviso(err.message, 'mal'); } await recargar(); });
        });
        tr.querySelector('[data-crear]').onclick = async (e) => {
            const r = await ventana({ titulo: 'Crear persona con esta cuenta', texto: `${NOMBRE[key]}: <b>${esc(c.usuario)}</b>`, aceptar: 'Crear', campos: [
                { etiqueta: 'Nombre', valor: c.nombre && c.nombre !== c.usuario ? c.nombre : '', requerido: true, ayuda: 'Nombre y apellido' },
                { etiqueta: 'Correo con el que entrará a todo', valor: c.correo, tipo: 'email', requerido: true, ayuda: 'correo de Distelsa o de Pronto' },
                { etiqueta: 'Empresa', valor: (c.correo || '').endsWith('@prontobpo.cc') ? 'Pronto BPO' : 'Distelsa', opciones: [{ v: 'Distelsa', t: 'Distelsa' }, { v: 'Pronto BPO', t: 'Pronto BPO' }, { v: 'Otra', t: 'Otra' }] }] });
            if (!r) return;
            await ocupado(e.target, () => unir(key, id, { nombre: r[0], correo: r[1], empresa: r[2] }));
        };
    });
}
async function unir(key, cuentaId, extra) {
    try { await api('vincular', { app: key, cuentaId, ...extra }); aviso('Cuenta unida.', 'ok'); }
    catch (err) {
        if (/Confirma para reemplazarla/.test(err.message) && await ventana({ titulo: '¿Reemplazar la cuenta unida?', texto: esc(err.message.replace(' Confirma para reemplazarla.', '')) + '. La otra queda sin unir (no se borra).', aceptar: 'Reemplazar' })) {
            try { await api('vincular', { app: key, cuentaId, ...extra, reemplazar: true }); aviso('Cuenta unida.', 'ok'); } catch (e2) { aviso(e2.message, 'mal'); }
        } else aviso(err.message, 'mal');
    }
    await recargar();
}

// ------------------------------------------------------------------ bitácora
function pintarBitacora() {
    const b = E.datos.bitacora;
    $('#pBitacora').innerHTML = b.length ? `<div class="tabla-caja"><table class="tabla"><thead><tr><th>Fecha</th><th>Quién</th><th>Acción</th><th>Persona</th><th>Detalle</th></tr></thead><tbody>${b.map(x => `<tr><td class="empresa">${esc(fechaHora(x.ts))}</td><td class="empresa">${esc(x.por)}</td><td><b>${esc(x.accion)}</b></td><td>${x.persona ? `${esc(x.persona.nombre)}<br><small class="nota">${esc(x.persona.correo)}</small>` : ''}</td><td class="empresa">${esc(x.detalle)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="vacio-grande"><h3>Sin movimientos todavía</h3><p>Aquí quedará quién dio, cambió o quitó cada acceso y cuándo.</p></div>';
}

// ------------------------------------------------------------------ ficha de la persona
function cerrarPanel() { $('#panel').hidden = true; $('#velo').hidden = true; }
$('#velo').onclick = cerrarPanel;
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#panel').hidden && !$('.ventana')) cerrarPanel(); });

function marcas(nombre, opciones, elegidas) {
    if (!opciones.length) return '<p class="nota">No hay opciones registradas en la app.</p>';
    return `<div class="marcas">${opciones.map(o => `<label><input type="checkbox" name="${nombre}" value="${esc(o.v)}" ${elegidas.includes(o.v) ? 'checked' : ''}>${esc(o.t)}</label>`).join('')}</div>`;
}
function bloqueApp(key, p) {
    const a = E.datos.apps[key];
    if (!a.ok) return `<section class="app-acceso off"><header><strong>${NOMBRE[key]}</strong><span class="info">No se pudo leer: ${esc(a.error)}</span></header></section>`;
    const c = p ? cuentaDe(p, key) : null;
    const on = !!c && c.activo;
    const info = c ? `${esc(c.usuario)}${c.ultimoAcceso ? ' · entró ' + esc(fecha(c.ultimoAcceso)) : ' · nunca ha entrado'}` : (p?.cuentas?.[key] ? 'La cuenta unida ya no existe' : 'Sin cuenta: se creará con su correo');
    const esAdminFijo = c?.esAdmin && key === 'intranet';
    let rolSel;
    if (esAdminFijo) rolSel = '<p class="nota">Administrador de la Intranet (se maneja por correo, no por rol).</p>';
    else {
        const roles = key === 'metricas' ? a.roles.map(r => ({ v: r.id, t: r.nombre })) : a.roles.map(r => ({ v: r, t: r }));
        const actual = c?.rol || p?.rolPrevio?.[key] || '';
        if (actual && !roles.some(r => r.v === actual)) roles.unshift({ v: actual, t: `${actual} (no existe en la app)` });
        rolSel = `<label>Rol<select name="rol">${actual ? '' : '<option value="">Elegir rol…</option>'}${roles.map(r => `<option value="${esc(r.v)}" ${r.v === actual ? 'selected' : ''}>${esc(r.t)}</option>`).join('')}</select></label>`;
    }
    let extra = '';
    if (key === 'intranet' && !esAdminFijo) extra = `<label>Ambientes</label>${marcas('ambs', a.ambientes.map(x => ({ v: x.id, t: x.nombre })), c?.ambs || [''])}`;
    if (key === 'calidad') extra = `<div><label>Áreas</label>${marcas('areas', a.areas.map(x => ({ v: x, t: x })), c?.areas || [])}</div><div><label>Empresas que puede ver</label>${marcas('empresas', a.empresas.map(x => ({ v: x, t: x })), c?.empresas || [])}</div>${c ? '' : '<p class="nota">El nombre se registra tal cual: en Calidad las notas se ligan al nombre.</p>'}${c?.estadoNotas ? `<p class="nota warn">En Calidad está marcado como «${esc(c.estadoNotas)}» en notas, y así no puede entrar.</p>` : ''}`;
    if (key === 'metricas') extra = '<p class="nota">Las áreas y empresas que ve salen de su rol.</p>';
    if (key === 'cobros') extra = `<label>Campañas</label>${marcas('campanas', a.campanas.map(x => ({ v: x, t: x })), c?.campanas || [])}${c && c.usuario && !c.correo ? `<p class="nota">Hoy entra con el usuario «${esc(c.usuario)}». Al guardar, entrará con su correo.</p>` : ''}`;
    return `<section class="app-acceso ${on ? '' : 'off'}" data-app="${key}">
        <header><span class="interruptor"><input type="checkbox" name="acceso" ${on ? 'checked' : ''} aria-label="Acceso a ${NOMBRE[key]}" ${esAdminFijo ? 'disabled' : ''}><span></span></span><strong>${NOMBRE[key]}</strong><span class="info">${info}</span></header>
        <div class="detalle">${rolSel}${extra}</div></section>`;
}

function abrirPersona(p) {
    const nueva = !p;
    const panel = $('#panel');
    const unidasHtml = p ? APPS.filter(k => p.cuentas?.[k]).map(k => { const c = cuentaDe(p, k); return `<div><span class="app-tag">${NOMBRE[k]}</span>${esc(c?.usuario || p.cuentas[k].id)}<button type="button" class="btn chico" data-separar="${k}" title="Deja la cuenta sin unir; no la borra ni la desactiva">Separar</button></div>`; }).join('') : '';
    panel.innerHTML = `<form id="fPersona" novalidate>
        <div class="panel-cab"><div><h2>${nueva ? 'Nueva persona' : esc(p.nombre)}</h2><p>${nueva ? 'Se le crea su cuenta con el mismo correo y la misma clave en cada app que marques.' : esc(p.correo) + ' · ' + esc(p.empresa)}</p></div><button type="button" class="btn fantasma" data-cerrar aria-label="Cerrar"><i class="fa-solid fa-xmark"></i></button></div>
        <div class="panel-cuerpo">
            ${p?.estado === 'baja' ? `<div class="estado-baja">De baja desde el ${esc(fecha(p.bajaFecha))}${p.bajaMotivo ? ' · ' + esc(p.bajaMotivo) : ''}. Sus cuentas están desactivadas y su historial se conserva.</div>` : ''}
            <div class="grupo"><h4>Datos</h4>
                <div class="dos"><label>Nombre<input name="nombre" value="${esc(p?.nombre || '')}" required placeholder="Nombre y apellido"></label>
                <label>Correo para entrar a todo<input name="correo" type="email" value="${esc(p?.correo || '')}" required placeholder="correo de Distelsa o de Pronto"></label></div>
                <div class="dos"><label>Empresa<select name="empresa">${['Distelsa', 'Pronto BPO', 'Otra'].map(x => `<option ${p?.empresa === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
                <label>Nota<input name="nota" value="${esc(p?.nota || '')}" placeholder="Opcional"></label></div>
                ${!nueva ? '<p class="nota">Si cambias el correo, cambia en todas sus cuentas y desde ahí entra con el nuevo.</p>' : ''}
            </div>
            <div class="grupo"><h4>Acceso por app</h4>${APPS.map(k => bloqueApp(k, p)).join('')}</div>
            <div class="grupo"><h4>${nueva ? 'Clave inicial' : 'Clave'}</h4>
                <div class="dos"><label>${nueva ? 'Clave para todas las apps' : 'Clave nueva (opcional)'}<input name="clave" type="text" autocomplete="new-password" placeholder="${nueva ? 'Mínimo 8, letras y números' : 'Déjala vacía para no cambiarla'}"></label>
                <div style="align-self:end"><button type="button" class="btn" data-generar><i class="fa-solid fa-wand-magic-sparkles"></i> Generar</button></div></div>
                <p class="nota">Es la misma clave en todas sus apps. Después cada quien puede cambiarla en <b>${location.host}/accesos/clave.html</b> y le cambia en todas.</p>
            </div>
            ${unidasHtml ? `<div class="grupo"><h4>Cuentas unidas</h4><div class="cuentas-unidas">${unidasHtml}</div></div>` : ''}
            <p class="error" id="pError" role="alert"></p>
        </div>
        <div class="panel-pie">
            ${!nueva && p.estado !== 'baja' ? '<button type="button" class="btn peligro" data-baja><i class="fa-solid fa-user-slash"></i> Dar de baja</button>' : ''}
            ${!nueva && p.estado === 'baja' ? '<button type="button" class="btn" data-reactivar><i class="fa-solid fa-user-check"></i> Reactivar</button>' : ''}
            <div class="der"><button type="button" class="btn" data-cerrar>Cancelar</button><button class="btn primario" data-guardar>${nueva ? 'Crear y dar accesos' : 'Guardar cambios'}</button></div>
        </div></form>`;
    panel.hidden = false; $('#velo').hidden = false;
    const f = $('#fPersona');
    $$('[data-cerrar]', f).forEach(b => b.onclick = cerrarPanel);
    $$('.app-acceso input[name=acceso]', f).forEach(i => i.onchange = () => i.closest('.app-acceso').classList.toggle('off', !i.checked));
    $('[data-generar]', f).onclick = () => { f.clave.value = claveSugerida(); f.clave.select(); };
    f.correo.addEventListener('change', () => { if (nueva && f.correo.value.trim().toLowerCase().endsWith('@prontobpo.cc')) f.empresa.value = 'Pronto BPO'; });
    (nueva ? f.nombre : f.querySelector('[data-guardar]')).focus();

    $$('[data-separar]', f).forEach(b => b.onclick = async () => {
        const k = b.dataset.separar;
        if (!await ventana({ titulo: `Separar la cuenta de ${NOMBRE[k]}`, texto: 'La cuenta queda sin unir. No se borra ni se desactiva: sigue entrando como hoy.', aceptar: 'Separar' })) return;
        try { await api('desvincular', { personaId: p.id, app: k }); aviso('Cuenta separada.', 'ok'); await recargar(); abrirPersona(E.datos.personas.find(x => x.id === p.id)); } catch (err) { aviso(err.message, 'mal'); }
    });
    $('[data-baja]', f)?.addEventListener('click', async () => {
        const hoy = new Date().toISOString().slice(0, 10);
        const r = await ventana({ titulo: `Dar de baja a ${p.nombre}`, texto: 'Se desactivan todas sus cuentas y se cierran sus sesiones abiertas. Su historial (notas, gestiones, registros) se conserva.', aceptar: 'Dar de baja', peligro: true,
            campos: [{ etiqueta: 'Fecha de baja', tipo: 'date', valor: hoy, requerido: true }, { etiqueta: 'Motivo (solo para la bitácora)', ayuda: 'Opcional' }] });
        if (!r) return;
        try { const x = await api('baja', { id: p.id, fecha: r[0], motivo: r[1] }); aviso(x.errores?.length ? `Baja hecha con avisos: ${x.errores.join(' | ')}` : `${p.nombre} quedó de baja en todas las apps.`, x.errores?.length ? 'mal' : 'ok'); cerrarPanel(); await recargar(); } catch (err) { aviso(err.message, 'mal'); }
    });
    $('[data-reactivar]', f)?.addEventListener('click', async (e) => {
        const r = await ventana({ titulo: `Reactivar a ${p.nombre}`, texto: 'Recupera el acceso con el rol que tenía en cada app. Puedes ponerle una clave nueva.', aceptar: 'Reactivar', campos: [{ etiqueta: 'Clave nueva (opcional)', valor: '', ayuda: 'Déjala vacía para que use la de antes' }] });
        if (!r) return;
        try { const x = await api('reactivar', { id: p.id, clave: r[0] || undefined }); aviso(x.errores?.length ? x.errores.join(' | ') : `${p.nombre} está activa otra vez.`, x.errores?.length ? 'mal' : 'ok'); cerrarPanel(); await recargar(); } catch (err) { aviso(err.message, 'mal'); }
    });

    f.onsubmit = async (e) => {
        e.preventDefault(); $('#pError').textContent = '';
        const accesos = {}; let faltaRol = '', necesitaClave = false;
        for (const sec of $$('.app-acceso[data-app]', f)) {
            const key = sec.dataset.app; const chk = sec.querySelector('input[name=acceso]');
            if (!chk || chk.disabled) continue;
            const c = p ? cuentaDe(p, key) : null;
            if (chk.checked) {
                const rol = sec.querySelector('select[name=rol]')?.value;
                if (!rol) { faltaRol = NOMBRE[key]; continue; }
                const conf = { acceso: true, rol };
                const vals = (n) => $$(`input[name=${n}]:checked`, sec).map(i => i.value);
                if (key === 'intranet') conf.ambs = vals('ambs');
                if (key === 'calidad') { conf.areas = vals('areas'); conf.empresas = vals('empresas'); }
                if (key === 'cobros') conf.campanas = vals('campanas');
                if (!c) necesitaClave = true;
                accesos[key] = conf;
            } else if (c && c.activo) accesos[key] = { acceso: false, quitar: true };
        }
        if (faltaRol) return $('#pError').textContent = `Elige el rol en ${faltaRol}.`;
        if (nueva && !Object.keys(accesos).length) return $('#pError').textContent = 'Marca al menos una app.';
        if (necesitaClave && !f.clave.value.trim()) return $('#pError').textContent = 'Escribe una clave (o genera una): se le va a crear al menos una cuenta nueva.';
        const quita = Object.entries(accesos).filter(([, a]) => a.quitar).map(([k]) => NOMBRE[k]);
        if (quita.length && !await ventana({ titulo: 'Quitar acceso', texto: `${esc(f.nombre.value)} ya no podrá entrar a ${quita.join(', ')}. Su historial se conserva.`, aceptar: 'Quitar acceso', peligro: true })) return;
        const btn = $('[data-guardar]', f);
        await ocupado(btn, async () => {
            btn.textContent = 'Guardando en las apps…';
            try {
                const clave = f.clave.value.trim();
                const r = await api('guardar', { id: p?.id, nombre: f.nombre.value, correo: f.correo.value, empresa: f.empresa.value, nota: f.nota.value, clave: clave || undefined, accesos });
                if (r.errores?.length) { $('#pError').textContent = r.errores.join(' · '); aviso('Se guardó, pero hubo problemas en algunas apps.', 'mal'); }
                else { aviso(clave ? `Listo. Comparte la clave con ${r.persona.nombre} por un medio privado.` : 'Cambios guardados.', 'ok'); cerrarPanel(); }
                await recargar();
                if (r.errores?.length) abrirPersona(E.datos.personas.find(x => x.id === r.persona.id));
            } catch (err) { $('#pError').textContent = err.message; }
        });
    };
}

// ------------------------------------------------------------------ inicio
if (leerSesion()) abrirPortal(); else { $('#vEntrar').hidden = false; $('#eCorreo').focus(); }
