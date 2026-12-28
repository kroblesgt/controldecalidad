// =====================================================================
// Accesos ST: un solo lugar para dar, cambiar y quitar acceso a
// Intranet, Calidad, Métricas y Cobros.
//
// Cada app vive en su propio proyecto de Firebase. Esta función usa una
// cuenta de servicio de cada proyecto (variables de entorno en Vercel,
// nunca en el código) para crear cuentas con el mismo correo y la misma
// clave en todas, asignar el rol de cada app y desactivarlas.
//
// Variables de entorno (Vercel → Settings → Environment Variables):
//   FB_SA_INTRANET, FB_SA_CALIDAD, FB_SA_METRICAS, FB_SA_COBROS
//       → el JSON completo de la clave de cuenta de servicio de cada proyecto
//   PORTAL_ADMINS → correos que administran el portal, separados por coma
//       (si no existe, solo keven.roblesgt@gmail.com)
//
// Para entrar al portal, el administrador escribe su correo y su clave; la
// función la comprueba contra las apps donde tiene cuenta y le entrega una
// sesión firmada de 8 horas (sin crear cuentas extra en ninguna app).
//
// El directorio de personas y la bitácora se guardan en el proyecto de
// Métricas (colecciones acc_personas y acc_bitacora). Las reglas de
// Métricas no tienen ninguna regla para ellas, así que solo esta función
// puede leerlas o escribirlas.
// =====================================================================
const admin = require('firebase-admin');
const crypto = require('crypto');

const APPS = {
    intranet: { nombre: 'Intranet', env: 'FB_SA_INTRANET', projectId: 'coberturast-ab44c', apiKey: 'AIzaSyBsFKRDAYoCjGlr-np2Cqtjb-SIOLznPzY' },
    calidad: { nombre: 'Calidad', env: 'FB_SA_CALIDAD', projectId: 'control-de-calidad-d3bb7', apiKey: 'AIzaSyCLmJuFHDIKMMAfshOdDPnDEuY1KCULa2U' },
    metricas: { nombre: 'Métricas', env: 'FB_SA_METRICAS', projectId: 'metricas-call-center', apiKey: 'AIzaSyAMbW0Fdmxd-3931je_WuQmSV80ONQrPm8' },
    cobros: { nombre: 'Cobros', env: 'FB_SA_COBROS', projectId: 'gestiondecobrosst', apiKey: 'AIzaSyDehDeskqPXyZ5Clat2otLHKdB_nrIAWzk' },
};
const LISTA_APPS = Object.keys(APPS);
const EMU = !!process.env.FIREBASE_AUTH_EMULATOR_HOST;
const COBROS_ROLES_ADMIN = ['ADMIN', 'ADMINISTRADOR'];
const COBROS_ID = /^[A-Za-z0-9._-]{2,64}$/;
const CORREO = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

class Fallo extends Error { constructor(status, msg) { super(msg); this.status = status; } }

// ------------------------------------------------------------- conexión
const _apps = {};
function app(key) {
    if (_apps[key]) return _apps[key];
    const cfg = APPS[key];
    let opciones = { projectId: cfg.projectId };
    if (!EMU) {
        const crudo = process.env[cfg.env];
        if (!crudo) throw new Fallo(503, `Falta la clave de ${cfg.nombre} en Vercel (${cfg.env}).`);
        let cuenta;
        try { cuenta = JSON.parse(crudo.trim().startsWith('{') ? crudo : Buffer.from(crudo, 'base64').toString('utf8')); }
        catch { throw new Fallo(503, `La clave de ${cfg.nombre} (${cfg.env}) no es un JSON válido.`); }
        if (cuenta.project_id && cuenta.project_id !== cfg.projectId) throw new Fallo(503, `La clave pegada en ${cfg.env} es del proyecto ${cuenta.project_id}, no de ${cfg.projectId}.`);
        opciones = { credential: admin.credential.cert(cuenta), projectId: cfg.projectId };
    }
    const a = admin.apps.find(x => x && x.name === key) || admin.initializeApp(opciones, key);
    _apps[key] = { auth: a.auth(), db: a.firestore() };
    return _apps[key];
}
const meta = () => app('metricas').db;
const ahora = () => new Date().toISOString();
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const correoDe = (s) => String(s || '').trim().toLowerCase();
const personaId = (correo) => correoDe(correo).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 120);
const unico = (arr) => [...new Set(arr.filter(Boolean))];

// Misma forma de guardar claves que usa la Intranet ("h:<salt>:<sha256(salt+clave)>"),
// para que el usuario de siempre también entre con la clave nueva durante la transición.
const hashIntranet = (clave) => { const salt = crypto.randomBytes(8).toString('hex'); return `h:${salt}:${crypto.createHash('sha256').update(salt + clave).digest('hex')}`; };

async function listarAuth(auth) {
    const todos = []; let token;
    do { const r = await auth.listUsers(1000, token); todos.push(...r.users); token = r.pageToken; } while (token);
    return todos;
}
const resumenAuth = (u) => u ? { uid: u.uid, correo: correoDe(u.email), desactivada: !!u.disabled, ultimoIngreso: u.metadata?.lastSignInTime ? new Date(u.metadata.lastSignInTime).toISOString() : null, creada: u.metadata?.creationTime ? new Date(u.metadata.creationTime).toISOString() : null } : null;

// =====================================================================
// LECTURA: las cuentas de cada app, ya normalizadas
// =====================================================================
const leer = {
    async intranet() {
        const { auth, db } = app('intranet');
        const [us, roles, ambs, authUs] = await Promise.all([db.collection('usuarios').get(), db.collection('roles_config').get(), db.collection('ambientes').get(), listarAuth(auth)]);
        const porUid = new Map(authUs.map(u => [u.uid, u]));
        const cuentas = us.docs.map(d => {
            const x = d.data(); const au = x.authUid ? porUid.get(x.authUid) : null;
            const ambsU = Array.isArray(x.ambs) && x.ambs.length ? x.ambs : [x.a || ''];
            return {
                id: d.id, usuario: String(x.u || '').trim(), correo: correoDe(x.correo || (au && au.email) || (String(x.u || '').includes('@') ? x.u : '')),
                nombre: String(x.nombre || x.u || '').trim(), rol: x.r || '', activo: x.r !== 'pendiente' && !(au && au.disabled),
                auth: resumenAuth(au), ambs: ambsU.map(a => a || ''),
                ultimoAcceso: x.ultimoAcceso ? new Date(x.ultimoAcceso).toISOString() : (x.lastActive ? new Date(x.lastActive).toISOString() : null),
                esAdmin: x.r === 'admin',
            };
        });
        return {
            cuentas,
            roles: unico(roles.docs.map(d => d.data().nombre)).sort((a, b) => a.localeCompare(b, 'es')),
            ambientes: [{ id: '', nombre: 'Principal' }, ...ambs.docs.map(d => ({ id: d.id, nombre: d.data().nombre || d.id }))],
        };
    },
    async calidad() {
        const { auth, db } = app('calidad');
        const [us, roles, authUs, est] = await Promise.all([db.collection('usuarios').get(), db.collection('roles').get(), listarAuth(auth), db.doc('configuracion/estados_agentes').get()]);
        const porCorreo = new Map(authUs.map(u => [correoDe(u.email), u]));
        const estados = est.exists ? est.data() : {};
        const cuentas = [];
        for (const d of us.docs) {
            const x = d.data(); const correo = correoDe(x.correo || (d.id.includes('@') ? d.id : ''));
            if (!correo) continue; // asesores históricos sin acceso: solo sirven para las notas
            const au = porCorreo.get(correo);
            const est = String(estados[x.nombre] || '').toLowerCase();
            cuentas.push({
                id: d.id, usuario: correo, correo, nombre: x.nombre || '', rol: x.rol || '', activo: !!au && !au.disabled,
                auth: resumenAuth(au), areas: Array.isArray(x.areas) ? x.areas : (x.area ? [x.area] : []), empresas: Array.isArray(x.empresas) ? x.empresas : [],
                estadoNotas: est && /inactiv|baja/.test(est) ? estados[x.nombre] : '', ultimoAcceso: au ? resumenAuth(au).ultimoIngreso : null,
            });
        }
        return {
            cuentas, roles: roles.docs.map(d => d.id).sort((a, b) => a.localeCompare(b, 'es')),
            areas: unico(cuentas.flatMap(c => c.areas)).sort(), empresas: unico(cuentas.flatMap(c => c.empresas)).sort(),
        };
    },
    async metricas() {
        const { auth, db } = app('metricas');
        const [us, roles, authUs] = await Promise.all([db.collection('usuarios').get(), db.collection('roles').get(), listarAuth(auth)]);
        const porUid = new Map(authUs.map(u => [u.uid, u]));
        const cuentas = us.docs.map(d => {
            const x = d.data(); const au = porUid.get(d.id);
            return {
                id: d.id, usuario: correoDe(x.email), correo: correoDe(x.email || (au && au.email)), nombre: x.nombre || '', rol: x.rol || '',
                activo: x.activo !== false && !!au && !au.disabled, auth: resumenAuth(au), ultimoAcceso: au ? resumenAuth(au).ultimoIngreso : null,
            };
        });
        return { cuentas, roles: [{ id: 'admin', nombre: 'Administrador' }, ...roles.docs.map(d => ({ id: d.id, nombre: d.data().nombre || d.id }))] };
    },
    async cobros() {
        const { auth, db } = app('cobros');
        const [us, roles, authUs] = await Promise.all([db.collection('Usuarios').get(), db.collection('Roles').get(), listarAuth(auth)]);
        const porUid = new Map(authUs.map(u => [u.uid, u]));
        const cuentas = us.docs.map(d => {
            const x = d.data(); const au = porUid.get(d.id);
            const correoReal = correoDe(x.correo || (au && !String(au.email || '').endsWith('@cobros-st.local') ? au.email : ''));
            return {
                id: d.id, usuario: d.id, correo: correoReal, nombre: x.nombre || '', rol: String(x.rol || '').toUpperCase(),
                activo: !!au && !au.disabled, auth: resumenAuth(au), campanas: Array.isArray(x['campaña']) ? x['campaña'] : [],
                ultimoAcceso: au ? resumenAuth(au).ultimoIngreso : null, esAdmin: COBROS_ROLES_ADMIN.includes(String(x.rol || '').toUpperCase()),
            };
        });
        return {
            cuentas, roles: unico(['ADMIN', ...roles.docs.map(d => d.id.toUpperCase())]),
            campanas: unico(cuentas.flatMap(c => c.campanas)).sort(),
        };
    },
};

async function estadoCompleto() {
    const res = await Promise.all(LISTA_APPS.map(async k => { try { return [k, { ok: true, ...(await leer[k]()) }]; } catch (e) { return [k, { ok: false, error: e.message }]; } }));
    const apps = Object.fromEntries(res);
    let personas = [], bitacora = [];
    if (apps.metricas.ok) {
        const [p, b] = await Promise.all([meta().collection('acc_personas').get(), meta().collection('acc_bitacora').orderBy('ts', 'desc').limit(300).get()]);
        personas = p.docs.map(d => ({ id: d.id, ...d.data() }));
        bitacora = b.docs.map(d => ({ id: d.id, ...d.data() }));
    }
    return { apps, personas, bitacora, catalogo: Object.fromEntries(LISTA_APPS.map(k => [k, APPS[k].nombre])) };
}

// =====================================================================
// ESCRITURA
// =====================================================================
async function bitacora(por, accion, persona, detalle) {
    await meta().collection('acc_bitacora').add({ ts: ahora(), por, accion, persona: persona ? { id: persona.id, nombre: persona.nombre || '', correo: persona.correo || '' } : null, detalle: detalle || '' });
}
async function leerPersona(id) {
    const s = await meta().doc(`acc_personas/${id}`).get();
    if (!s.exists) throw new Fallo(404, 'Esa persona ya no existe en el directorio.');
    return { id: s.id, ...s.data() };
}

// Cuenta de Firebase Auth de la persona en un proyecto: la vinculada, la de su correo o una nueva.
async function asegurarAuth(key, { uid, correo, clave, nombre, uidNuevo }) {
    const { auth } = app(key);
    let u = null;
    if (uid) { try { u = await auth.getUser(uid); } catch (e) { if (e.code !== 'auth/user-not-found') throw e; } }
    if (!u && correo) { try { u = await auth.getUserByEmail(correo); } catch (e) { if (e.code !== 'auth/user-not-found') throw e; } }
    if (u) {
        const cambios = { disabled: false };
        if (correo && correoDe(u.email) !== correo) cambios.email = correo;
        if (nombre && !u.displayName) cambios.displayName = nombre;
        if (clave) cambios.password = clave;
        try { u = await auth.updateUser(u.uid, cambios); }
        catch (e) { if (e.code === 'auth/email-already-exists') throw new Fallo(409, `${APPS[key].nombre}: el correo ${correo} ya lo usa otra cuenta. Únelas en «Por revisar».`); throw e; }
        return { user: u, creada: false };
    }
    if (!clave) throw new Fallo(400, `${APPS[key].nombre}: para crearle la cuenta escribe una clave inicial.`);
    const datos = { email: correo, password: clave, displayName: nombre || undefined };
    if (uidNuevo) datos.uid = uidNuevo;
    u = await auth.createUser(datos);
    return { user: u, creada: true };
}

async function idCobrosLibre(base) {
    const { auth } = app('cobros');
    let raiz = String(base || '').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 60) || 'usuario';
    if (raiz.length < 2) raiz += '01';
    for (let i = 0; i < 50; i++) {
        const id = i ? `${raiz}${i + 1}` : raiz;
        try { await auth.getUser(id); } catch (e) { if (e.code === 'auth/user-not-found') { const d = await app('cobros').db.doc(`Usuarios/${id}`).get(); if (!d.exists) return id; } else throw e; }
    }
    throw new Fallo(409, 'No encontré un usuario libre en Cobros.');
}

// Da o actualiza el acceso de la persona en una app. Devuelve lo que hay que guardar en persona.cuentas[key].
const dar = {
    async intranet(p, conf, clave) {
        const { db } = app('intranet');
        const vinc = p.cuentas?.intranet || {};
        let docId = vinc.id; let previo = null;
        if (docId) { const s = await db.doc(`usuarios/${docId}`).get(); previo = s.exists ? s.data() : null; if (!previo) docId = null; }
        if (previo?.r === 'admin') {
            // Administrador de la Intranet: solo se le actualiza el correo y la clave de su cuenta (la Intranet lo reconoce por correo).
            const { user } = await asegurarAuth('intranet', { uid: previo.authUid, correo: p.correo, clave });
            await db.doc(`usuarios/${docId}`).set({ u: p.correo }, { merge: true });
            return { id: docId, uid: user.uid };
        }
        const { user } = await asegurarAuth('intranet', { uid: previo?.authUid || vinc.uid, correo: p.correo, clave, nombre: p.nombre });
        const ambs = Array.isArray(conf.ambs) && conf.ambs.length ? conf.ambs : (previo?.ambs || ['']);
        if (!conf.rol) throw new Fallo(400, 'Intranet: elige un rol.');
        const datos = { r: conf.rol, ambs, a: ambs[0] || null, correo: p.correo, authUid: user.uid, nombre: p.nombre };
        if (clave) datos.p = hashIntranet(clave);
        if (docId) await db.doc(`usuarios/${docId}`).set(datos, { merge: true });
        else {
            // Si ya tenía un usuario de los de antes con el mismo correo como nombre, se reutiliza.
            docId = user.uid;
            await db.doc(`usuarios/${docId}`).set({ u: p.correo.split('@')[0], createdAt: Date.now(), lastActive: 0, token: null, ...(clave ? {} : { p: '' }), ...datos }, { merge: true });
        }
        return { id: docId, uid: user.uid };
    },
    async calidad(p, conf, clave) {
        const { db } = app('calidad');
        const vinc = p.cuentas?.calidad || {};
        let docId = vinc.id || p.correo; let previo = await db.doc(`usuarios/${docId}`).get();
        if (!previo.exists && docId !== p.correo) { docId = p.correo; previo = await db.doc(`usuarios/${docId}`).get(); }
        const { user } = await asegurarAuth('calidad', { uid: vinc.uid, correo: p.correo, clave, nombre: p.nombre });
        if (!conf.rol) throw new Fallo(400, 'Calidad: elige un rol.');
        const datos = { rol: conf.rol, correo: p.correo };
        // Calidad busca el perfil por el correo con el que se entra: si estaba guardado con otro, se pasa al correo nuevo
        // (las notas se ligan al nombre, no al documento, así que no se pierde nada; es lo mismo que hace la app).
        if (previo.exists && docId !== p.correo) {
            const destino = db.doc(`usuarios/${p.correo}`);
            if ((await destino.get()).exists) throw new Fallo(409, `Calidad: ya hay otro perfil con ${p.correo}. Únelo en «Por revisar».`);
            await destino.set(previo.data()); await db.doc(`usuarios/${docId}`).delete();
            docId = p.correo; previo = await destino.get();
        }
        if (Array.isArray(conf.areas)) datos.areas = conf.areas;
        if (Array.isArray(conf.empresas)) datos.empresas = conf.empresas;
        if (!previo.exists) {
            // Las notas se ligan al nombre: el nombre solo se escribe al crear, nunca se cambia desde aquí.
            const mismoNombre = await db.collection('usuarios').where('nombre', '==', p.nombre).limit(1).get();
            if (!mismoNombre.empty) throw new Fallo(409, `Calidad: ya existe «${p.nombre}» (${mismoNombre.docs[0].id}). Únelo en «Por revisar» en lugar de crear otro.`);
            datos.nombre = p.nombre; if (!datos.areas) datos.areas = []; if (!datos.empresas) datos.empresas = [];
        }
        await db.doc(`usuarios/${docId}`).set(datos, { merge: true });
        return { id: docId, uid: user.uid };
    },
    async metricas(p, conf, clave) {
        const { db } = app('metricas');
        const vinc = p.cuentas?.metricas || {};
        const { user, creada } = await asegurarAuth('metricas', { uid: vinc.uid || vinc.id, correo: p.correo, clave, nombre: p.nombre });
        if (!conf.rol) throw new Fallo(400, 'Métricas: elige un rol.');
        const ref = db.doc(`usuarios/${user.uid}`); const previo = await ref.get();
        const datos = { nombre: p.nombre, email: p.correo, rol: conf.rol, activo: true };
        if (!previo.exists || creada) Object.assign(datos, { areas: [], empresas: [], creado: ahora(), creadoPor: 'accesos' });
        await ref.set(datos, { merge: true });
        return { id: user.uid, uid: user.uid };
    },
    async cobros(p, conf, clave) {
        const { auth, db } = app('cobros');
        const vinc = p.cuentas?.cobros || {};
        const rol = String(conf.rol || '').toUpperCase();
        if (!rol) throw new Fallo(400, 'Cobros: elige un rol.');
        if (!COBROS_ROLES_ADMIN.includes(rol) && !(await db.doc(`Roles/${rol}`).get()).exists) throw new Fallo(400, `Cobros: el rol «${rol}» no existe.`);
        let id = vinc.id;
        if (!id) { try { id = (await auth.getUserByEmail(p.correo)).uid; } catch (e) { if (e.code !== 'auth/user-not-found') throw e; } }
        if (!id) id = await idCobrosLibre(p.correo.split('@')[0]);
        if (!COBROS_ID.test(id)) throw new Fallo(400, `Cobros: el usuario «${id}» no es válido.`);
        await asegurarAuth('cobros', { uid: id, correo: p.correo, clave, nombre: p.nombre, uidNuevo: id });
        const campanas = Array.isArray(conf.campanas) ? conf.campanas.map(String).filter(Boolean).slice(0, 30) : null;
        const previo = await db.doc(`Usuarios/${id}`).get();
        const camp = campanas ?? (previo.exists ? previo.data()['campaña'] || [] : []);
        const claims = { rol, campanas: camp, nombre: p.nombre, loginId: id };
        if (JSON.stringify(claims).length > 900) throw new Fallo(400, 'Cobros: demasiadas campañas para un solo usuario.');
        await auth.setCustomUserClaims(id, claims);
        await db.doc(`Usuarios/${id}`).set({ nombre: p.nombre, rol, 'campaña': camp, correo: p.correo, password: admin.firestore.FieldValue.delete() }, { merge: true });
        return { id, uid: id };
    },
};

// Quita el acceso a una app sin borrar nada: la cuenta queda desactivada y su historial intacto.
async function quitar(key, p) {
    const v = p.cuentas?.[key]; if (!v) return null;
    const { auth, db } = app(key);
    const uid = v.uid || (key === 'metricas' || key === 'cobros' ? v.id : null);
    let rolPrevio = null;
    if (key === 'intranet' && v.id) {
        const s = await db.doc(`usuarios/${v.id}`).get();
        if (s.exists) { if (s.data().r === 'admin') throw new Fallo(400, 'No se puede quitar el acceso del administrador de la Intranet.'); rolPrevio = s.data().r; if (rolPrevio !== 'pendiente') await s.ref.update({ r: 'pendiente', token: null }); }
    }
    if (key === 'metricas' && v.id) { const s = await db.doc(`usuarios/${v.id}`).get(); if (s.exists) { rolPrevio = s.data().rol; await s.ref.update({ activo: false }); } }
    if (key === 'calidad' && v.id) { const s = await db.doc(`usuarios/${v.id}`).get(); if (s.exists) rolPrevio = s.data().rol; }
    if (key === 'cobros' && v.id) { const s = await db.doc(`Usuarios/${v.id}`).get(); if (s.exists) rolPrevio = s.data().rol; }
    if (uid) {
        try { await auth.updateUser(uid, { disabled: true }); await auth.revokeRefreshTokens(uid); }
        catch (e) { if (e.code !== 'auth/user-not-found') throw e; }
    }
    return rolPrevio;
}

function validarPersona(d) {
    const nombre = String(d.nombre || '').replace(/\s+/g, ' ').trim();
    const correo = correoDe(d.correo);
    if (!nombre) throw new Fallo(400, 'Escribe el nombre.');
    if (!CORREO.test(correo)) throw new Fallo(400, 'Escribe un correo válido.');
    const empresa = ['Distelsa', 'Pronto BPO', 'Otra'].includes(d.empresa) ? d.empresa : (correo.endsWith('@prontobpo.cc') ? 'Pronto BPO' : 'Distelsa');
    return { nombre, correo, empresa, nota: String(d.nota || '').slice(0, 300) };
}
function validarClave(c) {
    if (!c) return null;
    c = String(c);
    if (c.length < 8) throw new Fallo(400, 'La clave debe tener al menos 8 caracteres.');
    if (!/[A-Za-z]/.test(c) || !/[0-9]/.test(c)) throw new Fallo(400, 'La clave debe combinar letras y números.');
    return c;
}

async function guardarPersona(por, d) {
    const datos = validarPersona(d);
    const clave = validarClave(d.clave);
    const accesos = d.accesos || {};
    let p;
    if (d.id) { p = await leerPersona(d.id); if (p.correo !== datos.correo) { const otra = await meta().collection('acc_personas').where('correo', '==', datos.correo).limit(1).get(); if (!otra.empty && otra.docs[0].id !== p.id) throw new Fallo(409, `El correo ${datos.correo} ya es de ${otra.docs[0].data().nombre}.`); } }
    else {
        const id = personaId(datos.correo);
        const s = await meta().doc(`acc_personas/${id}`).get();
        if (s.exists) throw new Fallo(409, `${datos.correo} ya está en el directorio como ${s.data().nombre}.`);
        p = { id, cuentas: {}, estado: 'activo', creado: ahora(), creadoPor: por };
    }
    Object.assign(p, datos);
    if (p.estado === 'baja' && Object.values(accesos).some(a => a && a.acceso)) p.estado = 'activo';
    const hechos = [], errores = [];
    for (const key of LISTA_APPS) {
        const conf = accesos[key]; if (!conf) continue;
        try {
            if (conf.acceso) { const v = await dar[key](p, conf, clave); p.cuentas = { ...p.cuentas, [key]: v }; hechos.push(`${APPS[key].nombre}: ${conf.rol}`); }
            else if (p.cuentas?.[key] && conf.quitar) { const r = await quitar(key, p); p.rolPrevio = { ...(p.rolPrevio || {}), [key]: r }; hechos.push(`${APPS[key].nombre}: sin acceso`); }
        } catch (e) { errores.push(e.message || String(e)); }
    }
    if (clave) hechos.push('clave asignada');
    p.actualizado = ahora();
    const { id, ...guardar } = p;
    await meta().doc(`acc_personas/${id}`).set(guardar);
    await bitacora(por, d.id ? 'Editar' : 'Alta', p, hechos.join(' · ') + (errores.length ? ` · con errores: ${errores.join(' | ')}` : ''));
    return { persona: p, errores };
}

async function baja(por, d) {
    const p = await leerPersona(d.id);
    if (ADMINS().includes(p.correo)) throw new Fallo(400, 'No puedes dar de baja al administrador del portal.');
    const errores = []; const rolPrevio = { ...(p.rolPrevio || {}) };
    for (const key of LISTA_APPS) { if (!p.cuentas?.[key]) continue; try { rolPrevio[key] = await quitar(key, p); } catch (e) { errores.push(e.message); } }
    const cambios = { estado: 'baja', bajaFecha: d.fecha || ahora().slice(0, 10), bajaMotivo: String(d.motivo || '').slice(0, 200), rolPrevio, actualizado: ahora() };
    await meta().doc(`acc_personas/${p.id}`).set(cambios, { merge: true });
    await bitacora(por, 'Baja', p, `Desde ${cambios.bajaFecha}${cambios.bajaMotivo ? ' · ' + cambios.bajaMotivo : ''}${errores.length ? ' · con errores: ' + errores.join(' | ') : ''}`);
    return { errores };
}

async function reactivar(por, d) {
    const p = await leerPersona(d.id);
    const accesos = {};
    for (const key of LISTA_APPS) if (p.cuentas?.[key]) accesos[key] = { acceso: true, rol: p.rolPrevio?.[key] || null };
    const faltan = Object.entries(accesos).filter(([, a]) => !a.rol).map(([k]) => APPS[k].nombre);
    if (faltan.length) throw new Fallo(400, `No sé qué rol tenía en ${faltan.join(', ')}. Ábrela y elige el rol en cada app.`);
    const r = await guardarPersona(por, { ...p, accesos, clave: d.clave });
    await meta().doc(`acc_personas/${p.id}`).set({ estado: 'activo', bajaFecha: admin.firestore.FieldValue.delete(), bajaMotivo: admin.firestore.FieldValue.delete() }, { merge: true });
    await bitacora(por, 'Reactivar', p, '');
    return r;
}

async function ponerClave(p, clave) {
    const errores = [], hechas = [];
    for (const key of LISTA_APPS) {
        const v = p.cuentas?.[key]; if (!v) continue;
        try {
            const uid = v.uid || (key === 'metricas' || key === 'cobros' ? v.id : null);
            if (uid) await app(key).auth.updateUser(uid, { password: clave });
            else if (key === 'intranet') {
                // Cuenta de la Intranet de las de antes (solo usuario): se le crea su acceso con correo.
                const { user } = await asegurarAuth('intranet', { correo: p.correo, clave, nombre: p.nombre });
                await app('intranet').db.doc(`usuarios/${v.id}`).set({ authUid: user.uid, correo: p.correo }, { merge: true });
                await meta().doc(`acc_personas/${p.id}`).set({ cuentas: { intranet: { id: v.id, uid: user.uid } } }, { merge: true });
            } else { const u = await app(key).auth.getUserByEmail(p.correo); await app(key).auth.updateUser(u.uid, { password: clave }); }
            if (key === 'intranet' && v.id) { const s = await app('intranet').db.doc(`usuarios/${v.id}`).get(); if (s.exists && s.data().r !== 'admin') await s.ref.update({ p: hashIntranet(clave) }); }
            hechas.push(APPS[key].nombre);
        } catch (e) { errores.push(`${APPS[key].nombre}: ${e.code === 'auth/user-not-found' ? 'no tiene cuenta con ese correo' : e.message}`); }
    }
    return { hechas, errores };
}

async function vincular(por, d) {
    const key = d.app; if (!APPS[key]) throw new Fallo(400, 'App desconocida.');
    const leida = await leer[key]();
    const c = leida.cuentas.find(x => x.id === d.cuentaId);
    if (!c) throw new Fallo(404, 'Esa cuenta ya no existe en la app.');
    let p;
    if (d.personaId) p = await leerPersona(d.personaId);
    else {
        const datos = validarPersona({ nombre: d.nombre || c.nombre || c.usuario, correo: d.correo || c.correo, empresa: d.empresa });
        const id = personaId(datos.correo);
        const s = await meta().doc(`acc_personas/${id}`).get();
        p = s.exists ? { id, ...s.data() } : { id, ...datos, cuentas: {}, estado: 'activo', creado: ahora(), creadoPor: por };
    }
    const todas = await meta().collection('acc_personas').get();
    const duena = todas.docs.find(x => x.id !== p.id && x.data().cuentas?.[key]?.id === c.id);
    if (duena) throw new Fallo(409, `Esa cuenta ya está unida a ${duena.data().nombre}.`);
    const otra = p.cuentas?.[key];
    if (otra && otra.id !== c.id && !d.reemplazar) throw new Fallo(409, `${p.nombre} ya tiene otra cuenta en ${APPS[key].nombre} (${otra.id}). Confirma para reemplazarla.`);
    p.cuentas = { ...(p.cuentas || {}), [key]: { id: c.id, uid: c.auth?.uid || (key === 'metricas' || key === 'cobros' ? c.id : null) } };
    p.actualizado = ahora();
    const { id, ...guardar } = p;
    await meta().doc(`acc_personas/${id}`).set(guardar);
    await bitacora(por, 'Unir cuenta', p, `${APPS[key].nombre}: ${c.usuario || c.id}`);
    return { persona: p };
}

async function desvincular(por, d) {
    const p = await leerPersona(d.personaId); const key = d.app;
    if (!p.cuentas?.[key]) return { persona: p };
    const anterior = p.cuentas[key].id;
    delete p.cuentas[key];
    await meta().doc(`acc_personas/${p.id}`).update({ [`cuentas.${key}`]: admin.firestore.FieldValue.delete(), actualizado: ahora() });
    await bitacora(por, 'Separar cuenta', p, `${APPS[key].nombre}: ${anterior}`);
    return { persona: p };
}

// Junta dos fichas de la misma persona en una sola. Las cuentas de la otra pasan a la que queda;
// si las dos tenían cuenta en la misma app, la de la otra queda sin unir para revisarla.
async function fusionar(por, d) {
    if (!d.quedaId || !d.otraId || d.quedaId === d.otraId) throw new Fallo(400, 'Elige dos personas distintas.');
    const queda = await leerPersona(d.quedaId), otra = await leerPersona(d.otraId);
    const sueltas = [];
    for (const [key, v] of Object.entries(otra.cuentas || {})) {
        if (queda.cuentas?.[key]) sueltas.push(`${APPS[key].nombre} (${v.id})`);
        else queda.cuentas = { ...(queda.cuentas || {}), [key]: v };
    }
    queda.rolPrevio = { ...(otra.rolPrevio || {}), ...(queda.rolPrevio || {}) };
    queda.actualizado = ahora();
    const { id, ...g } = queda;
    await meta().doc(`acc_personas/${id}`).set(g);
    await meta().doc(`acc_personas/${otra.id}`).delete();
    await bitacora(por, 'Juntar fichas', queda, `Se juntó ${otra.nombre} <${otra.correo}>${sueltas.length ? ' · quedan sin unir: ' + sueltas.join(', ') : ''}`);
    return { persona: queda, sueltas };
}

// Desactiva una cuenta suelta (por ejemplo un usuario duplicado) sin tocar a nadie del directorio.
async function apagarCuenta(por, d) {
    const key = d.app; if (!APPS[key]) throw new Fallo(400, 'App desconocida.');
    const c = (await leer[key]()).cuentas.find(x => x.id === d.cuentaId);
    if (!c) throw new Fallo(404, 'Esa cuenta ya no existe en la app.');
    if (c.esAdmin) throw new Fallo(400, 'Esa es una cuenta de administrador: no se desactiva desde aquí.');
    if (c.correo && ADMINS().includes(c.correo)) throw new Fallo(400, 'Esa es la cuenta del administrador del portal.');
    await quitar(key, { cuentas: { [key]: { id: c.id, uid: c.auth?.uid || null } } });
    await bitacora(por, 'Quitar acceso a cuenta suelta', null, `${APPS[key].nombre}: ${c.usuario || c.id}${c.nombre ? ' (' + c.nombre + ')' : ''}`);
    return { ok: true };
}

// Une en bloque las cuentas que tienen el mismo correo en varias apps.
async function unirPorCorreo(por) {
    const est = await estadoCompleto();
    const yaUnidas = new Set(est.personas.flatMap(p => Object.entries(p.cuentas || {}).map(([k, v]) => `${k}:${v.id}`)));
    const porCorreo = new Map();
    for (const key of LISTA_APPS) {
        if (!est.apps[key].ok) continue;
        for (const c of est.apps[key].cuentas) {
            if (!c.correo || yaUnidas.has(`${key}:${c.id}`)) continue;
            if (!porCorreo.has(c.correo)) porCorreo.set(c.correo, []);
            porCorreo.get(c.correo).push({ key, c });
        }
    }
    const personasPorCorreo = new Map(est.personas.map(p => [p.correo, p]));
    let creadas = 0, unidas = 0;
    for (const [correo, lista] of porCorreo) {
        const nombre = (lista.find(x => x.key === 'calidad') || lista.find(x => x.key === 'metricas') || lista.find(x => x.key === 'cobros') || lista[0]).c.nombre || correo.split('@')[0];
        let p = personasPorCorreo.get(correo);
        if (!p) { p = { id: personaId(correo), nombre, correo, empresa: correo.endsWith('@prontobpo.cc') ? 'Pronto BPO' : 'Distelsa', cuentas: {}, estado: 'activo', creado: ahora(), creadoPor: por }; creadas++; }
        for (const { key, c } of lista) {
            if (p.cuentas?.[key]) continue; // ya tiene otra en esa app: queda para revisión manual
            p.cuentas = { ...(p.cuentas || {}), [key]: { id: c.id, uid: c.auth?.uid || (key === 'metricas' || key === 'cobros' ? c.id : null) } }; unidas++;
        }
        p.actualizado = ahora();
        const { id, ...g } = p;
        await meta().doc(`acc_personas/${id}`).set(g);
    }
    await bitacora(por, 'Unir por correo', null, `${creadas} persona(s) nuevas, ${unidas} cuenta(s) unidas`);
    return { creadas, unidas };
}

// --------------------------------------------- cambio de clave por la propia persona
async function verificarClave(key, correo, clave) {
    if (EMU) {
        // El emulador de pruebas envía todo inicio de sesión por REST a un solo proyecto; aquí se compara con el hash falso que guarda.
        try { const u = await app(key).auth.getUserByEmail(correo); return !u.disabled && String(u.passwordHash || '').endsWith(`:password=${clave}`) ? 'ok' : 'no'; } catch { return 'no'; }
    }
    const base = EMU ? `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com` : 'https://identitytoolkit.googleapis.com';
    const r = await fetch(`${base}/v1/accounts:signInWithPassword?key=${APPS[key].apiKey}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: correo, password: clave, returnSecureToken: false }),
    }).catch(() => null);
    if (!r) return 'red';
    if (r.ok) return 'ok';
    const j = await r.json().catch(() => ({}));
    const m = j?.error?.message || '';
    if (/TOO_MANY_ATTEMPTS/.test(m)) return 'bloqueo';
    return 'no';
}
async function cambiarMiClave(d) {
    const correo = correoDe(d.correo); const actual = String(d.actual || '');
    const nueva = validarClave(d.nueva);
    if (!CORREO.test(correo) || !actual) throw new Fallo(400, 'Escribe tu correo y tu clave actual.');
    const s = await meta().collection('acc_personas').where('correo', '==', correo).limit(1).get();
    const generico = 'El correo o la clave actual no coinciden.';
    if (s.empty) throw new Fallo(401, generico);
    const p = { id: s.docs[0].id, ...s.docs[0].data() };
    if (p.estado === 'baja') throw new Fallo(401, generico);
    let valida = false;
    for (const key of LISTA_APPS) {
        if (!p.cuentas?.[key] || (key === 'intranet' && !p.cuentas.intranet.uid)) continue;
        const r = await verificarClave(key, correo, actual);
        if (r === 'bloqueo') throw new Fallo(429, 'Demasiados intentos. Espera unos minutos.');
        if (r === 'ok') { valida = true; break; }
    }
    if (!valida) throw new Fallo(401, generico);
    const r = await ponerClave(p, nueva);
    await bitacora(correo, 'Cambio de clave', p, `Hecho por la persona en: ${r.hechas.join(', ')}${r.errores.length ? ' · errores: ' + r.errores.join(' | ') : ''}`);
    return r;
}

// =====================================================================
// ENTRADA HTTP
// =====================================================================
const ADMINS = () => (process.env.PORTAL_ADMINS || 'keven.roblesgt@gmail.com').split(',').map(correoDe).filter(Boolean);
const HORAS_SESION = 8;
// La firma de la sesión usa la clave privada de la cuenta de servicio de Métricas: no hace falta otro secreto.
function secreto() {
    if (EMU) return 'emulador-accesos';
    app('metricas');
    const crudo = process.env[APPS.metricas.env];
    const c = JSON.parse(crudo.trim().startsWith('{') ? crudo : Buffer.from(crudo, 'base64').toString('utf8'));
    return crypto.createHash('sha256').update('accesos-st|' + c.private_key).digest();
}
const firmar = (txt) => crypto.createHmac('sha256', secreto()).update(txt).digest('base64url');
function emitirSesion(correo) {
    const cuerpo = Buffer.from(JSON.stringify({ c: correo, exp: Date.now() + HORAS_SESION * 3600e3 })).toString('base64url');
    return `${cuerpo}.${firmar(cuerpo)}`;
}
async function entrar(d) {
    const correo = correoDe(d.correo); const clave = String(d.clave || '');
    const generico = 'Correo o clave incorrectos.';
    if (!CORREO.test(correo) || !clave) throw new Fallo(400, 'Escribe tu correo y tu clave.');
    if (!ADMINS().includes(correo)) throw new Fallo(401, generico);
    for (const key of LISTA_APPS) {
        const r = await verificarClave(key, correo, clave);
        if (r === 'bloqueo') throw new Fallo(429, 'Demasiados intentos. Espera unos minutos.');
        if (r === 'ok') { await bitacora(correo, 'Ingreso al portal', null, `Validado con ${APPS[key].nombre}`); return { sesion: emitirSesion(correo), correo, horas: HORAS_SESION }; }
    }
    throw new Fallo(401, generico);
}
async function quienEs(req) {
    const h = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : '';
    if (!token || !token.includes('.')) throw new Fallo(401, 'Inicia sesión.');
    const [cuerpo, firma] = token.split('.');
    const esperada = firmar(cuerpo);
    if (!firma || firma.length !== esperada.length || !crypto.timingSafeEqual(Buffer.from(firma), Buffer.from(esperada))) throw new Fallo(401, 'Tu sesión no es válida. Vuelve a entrar.');
    let datos; try { datos = JSON.parse(Buffer.from(cuerpo, 'base64url').toString('utf8')); } catch { throw new Fallo(401, 'Tu sesión no es válida. Vuelve a entrar.'); }
    if (!datos.exp || datos.exp < Date.now()) throw new Fallo(401, 'Tu sesión venció. Vuelve a entrar.');
    if (!ADMINS().includes(datos.c)) throw new Fallo(403, 'Tu cuenta ya no administra este portal.');
    return datos.c;
}

async function manejar(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') { res.statusCode = 405; return res.end(JSON.stringify({ error: 'Usa POST.' })); }
    let d = req.body;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch { d = {}; } }
    if (!d || typeof d !== 'object') d = {};
    const responder = (status, obj) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(obj)); };
    try {
        if (d.accion === 'miClave') return responder(200, await cambiarMiClave(d));
        if (d.accion === 'entrar') return responder(200, await entrar(d));
        const por = await quienEs(req);
        switch (d.accion) {
            case 'estado': return responder(200, await estadoCompleto());
            case 'guardar': return responder(200, await guardarPersona(por, d));
            case 'baja': return responder(200, await baja(por, d));
            case 'reactivar': return responder(200, await reactivar(por, d));
            case 'clave': {
                const p = await leerPersona(d.id); const clave = validarClave(d.clave);
                if (!clave) throw new Fallo(400, 'Escribe la clave nueva.');
                const r = await ponerClave(p, clave);
                await bitacora(por, 'Restablecer clave', p, `En: ${r.hechas.join(', ')}${r.errores.length ? ' · errores: ' + r.errores.join(' | ') : ''}`);
                return responder(200, r);
            }
            case 'vincular': return responder(200, await vincular(por, d));
            case 'desvincular': return responder(200, await desvincular(por, d));
            case 'unirPorCorreo': return responder(200, await unirPorCorreo(por));
            case 'fusionar': return responder(200, await fusionar(por, d));
            case 'apagarCuenta': return responder(200, await apagarCuenta(por, d));
            case 'quien': return responder(200, { correo: por });
            default: throw new Fallo(400, 'Acción desconocida.');
        }
    } catch (e) {
        const status = e instanceof Fallo ? e.status : 500;
        if (status === 500) console.error(e);
        return responder(status, { error: status === 500 ? `Error inesperado: ${e.message}` : e.message });
    }
}

module.exports = manejar;
module.exports._interno = { estadoCompleto, APPS };
