// =====================================================================
// Métricas Call Center · núcleo
// Firebase, estado, permisos, fechas, formatos, datos (particiones), metas,
// y piezas de interfaz compartidas (avisos, ventanas, tablas, gráficas, Excel).
// =====================================================================
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, connectAuthEmulator } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore, connectFirestoreEmulator, doc, getDoc } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { AREAS_BASE, EMPRESAS, PROD_CAMPOS } from './fuentes.js';

// ---------------------------------------------------------------------
// Configuración de Firebase (proyecto nuevo de Métricas)
// Pegar aquí el bloque firebaseConfig de la consola de Firebase.
// ---------------------------------------------------------------------
export const FIREBASE_CONFIG = {
    apiKey: 'AIzaSyAMbW0Fdmxd-3931je_WuQmSV80ONQrPm8',
    authDomain: 'metricas-call-center.firebaseapp.com',
    projectId: 'metricas-call-center',
    storageBucket: 'metricas-call-center.firebasestorage.app',
    messagingSenderId: '463345222960',
    appId: '1:463345222960:web:384293f6bb0062680334f5'
};

const params = new URLSearchParams(location.search);
/** ?emu → usa los emuladores locales de Firebase (pruebas). */
export const EMU = params.has('emu') && ['localhost', '127.0.0.1'].includes(location.hostname);
const cfg = EMU ? { apiKey: 'demo-key', authDomain: 'demo-metricas.firebaseapp.com', projectId: 'demo-metricas', appId: 'demo-app' } : FIREBASE_CONFIG;
export const CONFIGURADO = !!cfg;
export let app = null, auth = null, db = null, authSec = null;
if (cfg) {
    app = initializeApp(cfg);
    auth = getAuth(app);
    db = getFirestore(app);
    // Segunda instancia: el administrador crea cuentas sin cerrar su propia sesión.
    authSec = getAuth(initializeApp(cfg, 'secundaria'));
    if (EMU) {
        const host = params.get('emu') || '127.0.0.1';
        connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
        connectAuthEmulator(authSec, `http://${host}:9099`, { disableWarnings: true });
        connectFirestoreEmulator(db, host, 8080);
    }
}

// ---------------------------------------------------------------------
// Estado
// ---------------------------------------------------------------------
export const S = {
    user: null,        // usuario de Firebase Auth
    perfil: null,      // usuarios/{uid}
    rol: null,         // roles/{rol}
    config: null,      // config/general
    manifest: null,    // config/manifest
    filtros: null,
    ruta: 'resumen'
};

// ---------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const pad = (n) => String(n).padStart(2, '0');
export const ok = (v) => v !== null && v !== undefined && isFinite(v);
export const iniciales = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() || '').join('');
export const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const lsGet = (k, d = null) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
export const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } };
/** Redondeo "de toda la vida" (94.5 → 95). */
export const redondear = (v) => Math.floor(v + 0.5);

// ---------------------------------------------------------------------
// Formatos
// ---------------------------------------------------------------------
export const fInt = (v) => ok(v) ? Math.round(v).toLocaleString('es-GT') : '—';
export const fDec = (v, d = 1) => (d = typeof d === 'number' ? d : 1, ok(v)) ? v.toLocaleString('es-GT', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—';
export const fPct = (v, d = 1) => (d = typeof d === 'number' ? d : 1, ok(v)) ? (v * 100).toLocaleString('es-GT', { minimumFractionDigits: d, maximumFractionDigits: d }) + '%' : '—';
export const fMS = (s) => { if (!ok(s)) return '—'; s = Math.round(s); return `${Math.floor(s / 60)}:${pad(s % 60)}`; };
export const fHM = (s) => { if (!ok(s)) return '—'; s = Math.round(s / 60); return `${Math.floor(s / 60)}:${pad(s % 60)}`; };
export const fNota = (v) => ok(v) ? String(redondear(v)) : '—';
export const fNps = (v) => ok(v) ? String(redondear(v)) : '—';

// ---------------------------------------------------------------------
// Fechas (cadenas "AAAA-MM-DD"; semanas de lunes a domingo, numeración ISO)
// ---------------------------------------------------------------------
const D = (iso) => new Date(iso + 'T12:00:00Z');
export const hoyIso = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
export const sumarDias = (iso, n) => { const d = D(iso); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const diaSemana = (iso) => (D(iso).getUTCDay() + 6) % 7;   // 0 = lunes
export const lunesDe = (iso) => sumarDias(iso, -diaSemana(iso));
export const diasEntre = (a, b) => Math.round((D(b) - D(a)) / 86400000);
export const semanaIso = (iso) => {
    const d = D(iso); d.setUTCDate(d.getUTCDate() - diaSemana(iso) + 3);          // jueves de esa semana
    const y = d.getUTCFullYear(), j = D(`${y}-01-04`);
    j.setUTCDate(j.getUTCDate() - diaSemana(`${y}-01-04`) + 3);                  // jueves de la semana 1
    return { y, w: 1 + Math.round((d - j) / (7 * 86400000)) };
};
export const mesesEntre = (a, b) => {
    const out = []; let y = Number(a.slice(0, 4)), m = Number(a.slice(5, 7));
    const yb = Number(b.slice(0, 4)), mb = Number(b.slice(5, 7));
    while (y < yb || (y === yb && m <= mb)) { out.push(`${y}-${pad(m)}`); m++; if (m > 12) { m = 1; y++; } }
    return out;
};
export const DIAS = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];
export const DIAS_L = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
export const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
export const fFecha = (iso) => iso ? `${Number(iso.slice(8, 10))} ${MESES[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}` : '—';
export const fFechaCorta = (iso) => `${DIAS[diaSemana(iso)]} ${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}`;
/** Clave del periodo (día, semana = su lunes, mes) y su etiqueta. */
export const clavePeriodo = (iso, gran) => gran === 'semana' ? lunesDe(iso) : gran === 'mes' ? iso.slice(0, 7) : iso;
export const etiquetaPeriodo = (k, gran) => {
    if (!/^\d{4}-\d{2}/.test(k)) return String(k);
    if (gran === 'semana') { const s = semanaIso(k); return `Sem ${s.w}`; }
    if (gran === 'mes') return `${MESES[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}`;
    return fFechaCorta(k);
};
export const detallePeriodo = (k, gran) => {
    if (gran === 'semana') return `${fFecha(k)} al ${fFecha(sumarDias(k, 6))}`;
    if (gran === 'mes') return `${MESES[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}`;
    return `${DIAS_L[diaSemana(k)]} ${fFecha(k)}`;
};
/** Todas las claves de periodo entre dos fechas. */
export const periodos = (desde, hasta, gran) => {
    const out = []; let d = desde;
    while (d <= hasta) { const k = clavePeriodo(d, gran); if (out[out.length - 1] !== k) out.push(k); d = sumarDias(d, 1); }
    return out;
};
export const PRESETS = [
    { id: 'hoy', lbl: 'Hoy' },
    { id: 'ayer', lbl: 'Ayer' },
    { id: 'semana', lbl: 'Esta semana' },
    { id: 'semana_ant', lbl: 'Semana pasada' },
    { id: 'u7', lbl: 'Últimos 7 días' },
    { id: 'mes', lbl: 'Este mes' },
    { id: 'mes_ant', lbl: 'Mes pasado' },
    { id: 'u30', lbl: 'Últimos 30 días' },
    { id: 'u90', lbl: 'Últimos 90 días' },
    { id: 'anio', lbl: 'Este año' },
    { id: 'custom', lbl: 'Personalizado' }
];
export const rangoPreset = (id, hoy = hoyIso()) => {
    const lun = lunesDe(hoy);
    switch (id) {
        case 'hoy': return [hoy, hoy];
        case 'ayer': return [sumarDias(hoy, -1), sumarDias(hoy, -1)];
        case 'semana': return [lun, hoy];
        case 'semana_ant': return [sumarDias(lun, -7), sumarDias(lun, -1)];
        case 'u7': return [sumarDias(hoy, -6), hoy];
        case 'mes': return [hoy.slice(0, 8) + '01', hoy];
        case 'mes_ant': { const p = sumarDias(hoy.slice(0, 8) + '01', -1); return [p.slice(0, 8) + '01', p]; }
        case 'u30': return [sumarDias(hoy, -29), hoy];
        case 'u90': return [sumarDias(hoy, -89), hoy];
        case 'anio': return [hoy.slice(0, 4) + '-01-01', hoy];
        default: return null;
    }
};
/** Periodo anterior de la misma duración (para comparar). Si el filtro fijó con qué se compara (semana, mes o año anterior), usa eso. */
let comparacion = null;
export const fijarComparacion = (desde, hasta, ant) => { comparacion = ant ? { desde, hasta, ant } : null; };
export const periodoAnterior = (desde, hasta) => {
    if (comparacion && comparacion.desde === desde && comparacion.hasta === hasta) return [...comparacion.ant];
    const n = diasEntre(desde, hasta) + 1; return [sumarDias(desde, -n), sumarDias(desde, -1)];
};
export const MESES_L = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
export const finDeMes = (ym) => { const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)); return sumarDias(m === 12 ? `${y + 1}-01-01` : `${y}-${pad(m + 1)}-01`, -1); };
export const mesSiguiente = (ym, n = 1) => { let y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)) + n; while (m > 12) { m -= 12; y++; } while (m < 1) { m += 12; y--; } return `${y}-${pad(m)}`; };
/** Semanas del año (lunes a domingo, numeración ISO: la semana 1 es la que tiene el 4 de enero). */
export function semanasDelAnio(y) {
    const out = []; let l = lunesDe(`${y}-01-04`);
    while (semanaIso(l).y === Number(y)) { out.push({ lunes: l, n: semanaIso(l).w }); l = sumarDias(l, 7); }
    return out;
}
const corta = (iso) => `${Number(iso.slice(8, 10))} ${MESES[Number(iso.slice(5, 7)) - 1]}`;
export const etiquetaSemana = (lunes) => `Semana ${semanaIso(lunes).w} · ${corta(lunes)} al ${corta(sumarDias(lunes, 6))}`;
/**
 * Fechas de un filtro { modo: dia | semana | mes | anio | rango, dia, semana (su lunes), mes (AAAA-MM), anio, desde, hasta }.
 * tope: último día con datos; un periodo en curso llega hasta ahí y se compara con los mismos días del periodo anterior.
 * Las gráficas se agrupan solas: por día hasta un mes, por mes en el año, y en un rango según su largo.
 */
export function rangoFiltro(f, tope) {
    const cap = (fin, ini) => tope && fin > tope && tope >= ini ? tope : fin;
    if (f.modo === 'dia') {
        const d = f.dia, a = sumarDias(d, -1);
        return { desde: d, hasta: d, gran: 'dia', ant: [a, a], etiqueta: `${DIAS_L[diaSemana(d)]} ${fFecha(d)}`, etiquetaAnt: `el ${DIAS_L[diaSemana(a)].toLowerCase()} ${fFecha(a)}` };
    }
    if (f.modo === 'semana') {
        const l = f.semana, h = cap(sumarDias(l, 6), l), parcial = h < sumarDias(l, 6);
        return { desde: l, hasta: h, gran: 'dia', ant: [sumarDias(l, -7), sumarDias(h, -7)], etiqueta: etiquetaSemana(l) + (parcial ? ` (hasta el ${corta(h)})` : ''),
            etiquetaAnt: `la semana ${semanaIso(sumarDias(l, -7)).w}${parcial ? ' (mismos días)' : ''}` };
    }
    if (f.modo === 'mes') {
        const ini = `${f.mes}-01`, fin = finDeMes(f.mes), h = cap(fin, ini), pm = mesSiguiente(f.mes, -1), pIni = `${pm}-01`, pFin = finDeMes(pm);
        const pH = h === fin ? pFin : (sumarDias(pIni, diasEntre(ini, h)) > pFin ? pFin : sumarDias(pIni, diasEntre(ini, h)));
        const nm = (ym) => `${MESES_L[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
        return { desde: ini, hasta: h, gran: 'dia', ant: [pIni, pH], etiqueta: nm(f.mes) + (h < fin ? ` (hasta el ${corta(h)})` : ''), etiquetaAnt: nm(pm) + (h < fin ? ' (mismos días)' : '') };
    }
    if (f.modo === 'anio') {
        const y = Number(f.anio), ini = `${y}-01-01`, fin = `${y}-12-31`, h = cap(fin, ini);
        let pH = `${y - 1}${h.slice(4)}`; if (pH.endsWith('02-29')) pH = `${y - 1}-02-28`;
        return { desde: ini, hasta: h, gran: 'mes', ant: [`${y - 1}-01-01`, pH], etiqueta: `Año ${y}` + (h < fin ? ` (hasta el ${corta(h)})` : ''), etiquetaAnt: `${y - 1}${h < fin ? ' (mismas fechas)' : ''}` };
    }
    const [d, h] = f.desde <= f.hasta ? [f.desde, f.hasta] : [f.hasta, f.desde], n = diasEntre(d, h) + 1;
    return { desde: d, hasta: h, gran: n <= 45 ? 'dia' : n <= 190 ? 'semana' : 'mes', ant: [sumarDias(d, -n), sumarDias(d, -1)],
        etiqueta: `del ${fFecha(d)} al ${fFecha(h)}`, etiquetaAnt: `los ${n} días anteriores` };
}

// ---------------------------------------------------------------------
// Catálogos y permisos
// ---------------------------------------------------------------------
export const MODULOS = [
    { id: 'inicio', nombre: 'Inicio', icon: 'fa-house', grupo: '', permiso: null },
    { id: 'resumen', nombre: 'Resumen', icon: 'fa-chart-pie', grupo: 'Cómo va el servicio', permiso: 'resumen' },
    { id: 'llamadas', nombre: 'Llamadas y servicio', icon: 'fa-phone-volume', grupo: 'Cómo va el servicio', permiso: 'metricas' },
    { id: 'desempeno', nombre: 'Desempeño por asesor', icon: 'fa-user-check', grupo: 'Asesores', permiso: 'desempeno' },
    { id: 'productividad', nombre: 'Productividad', icon: 'fa-stopwatch', grupo: 'Asesores', permiso: 'productividad' },
    { id: 'calidad', nombre: 'Notas de calidad', icon: 'fa-star-half-stroke', grupo: 'Asesores', permiso: 'notas' },
    { id: 'nps', nombre: 'NPS y FRC', icon: 'fa-face-smile', grupo: 'Asesores', permiso: 'nps' },
    { id: 'llamadasAgente', nombre: 'Llamadas por agente', icon: 'fa-headset', grupo: 'Asesores', permiso: 'llamAgente' },
    { id: 'adherencia', nombre: 'Adherencia al horario', icon: 'fa-user-clock', grupo: 'Asesores', permiso: 'adherencia' },
    { id: 'vacaciones', nombre: 'Vacaciones', icon: 'fa-umbrella-beach', grupo: 'Asesores', permiso: 'vacaciones' },
    { id: 'tipificaciones', nombre: 'Tipificaciones y reclamos', icon: 'fa-tags', grupo: 'Clientes y llamadas', permiso: 'tipif' },
    { id: 'recontactos', nombre: 'Recontactos (FRC real)', icon: 'fa-rotate-left', grupo: 'Clientes y llamadas', permiso: 'recontactos' },
    { id: 'detalle', nombre: 'Detalle por llamada', icon: 'fa-magnifying-glass', grupo: 'Clientes y llamadas', permiso: 'detalle' },
    { id: 'custom', nombre: 'Análisis personalizado', icon: 'fa-table-cells', grupo: 'Mis reportes', permiso: 'custom' },
    { id: 'fuentes', nombre: 'Fuentes de datos', icon: 'fa-file-excel', grupo: 'Administración', permiso: 'fuentes' },
    { id: 'asesores', nombre: 'Asesores', icon: 'fa-id-badge', grupo: 'Administración', permiso: 'asesores' },
    { id: 'usuarios', nombre: 'Usuarios y roles', icon: 'fa-users-gear', grupo: 'Administración', permiso: 'usuarios' },
    { id: 'metas', nombre: 'Metas', icon: 'fa-bullseye', grupo: 'Administración', permiso: 'metas' }
];
/** Un permiso por cada módulo del menú, en el mismo orden y con los mismos grupos. */
export const PERMISOS = [
    { id: 'resumen', grupo: 'Cómo va el servicio', nombre: 'Resumen', hint: 'Tablero general; muestra las tarjetas de los módulos que el rol puede ver.' },
    { id: 'metricas', grupo: 'Cómo va el servicio', nombre: 'Llamadas y servicio', hint: 'Datos por cola: entrantes, atendidas, servicio y abandono. Solo para roles que ven todas las empresas.' },
    { id: 'desempeno', grupo: 'Asesores', nombre: 'Desempeño por asesor' },
    { id: 'productividad', grupo: 'Asesores', nombre: 'Productividad' },
    { id: 'notas', grupo: 'Asesores', nombre: 'Notas de calidad' },
    { id: 'nps', grupo: 'Asesores', nombre: 'NPS y FRC' },
    { id: 'llamAgente', grupo: 'Asesores', nombre: 'Llamadas por agente', hint: 'Entrantes, ringing, dialing y salientes por asesor.' },
    { id: 'adherencia', grupo: 'Asesores', nombre: 'Adherencia al horario' },
    { id: 'vacaciones', grupo: 'Asesores', nombre: 'Vacaciones', hint: 'Plan anual de vacaciones con el porqué de cada semana. Solo el administrador carga el plan y mueve fechas.' },
    { id: 'tipif', grupo: 'Clientes y llamadas', nombre: 'Tipificaciones y reclamos', hint: 'Por asesor según su empresa; los motivos por cola solo para roles que ven todas las empresas.' },
    { id: 'recontactos', grupo: 'Clientes y llamadas', nombre: 'Recontactos (FRC real)' },
    { id: 'detalle', grupo: 'Clientes y llamadas', nombre: 'Detalle por llamada', hint: 'Incluye teléfonos de clientes. Solo para roles que ven todas las empresas.' },
    { id: 'custom', grupo: 'Mis reportes', nombre: 'Análisis personalizado', hint: 'Tabla dinámica con vistas guardadas; solo muestra datos de los módulos que el rol ya puede ver.' },
    { id: 'fuentes', grupo: 'Administración', nombre: 'Fuentes de datos', hint: 'Sincronizar las bases de Excel.' },
    { id: 'asesores', grupo: 'Administración', nombre: 'Asesores', hint: 'Catálogo de asesores (área, empresa, vínculos). Necesita también «Fuentes de datos».' },
    { id: 'usuarios', grupo: 'Administración', nombre: 'Usuarios y roles', hint: 'Crear usuarios y editar roles. No puede crear ni cambiar administradores.' },
    { id: 'metas', grupo: 'Administración', nombre: 'Metas', hint: 'Cambiar las metas de los indicadores.' }
];
export const ROLES_BASE = {
    gerencia: { nombre: 'Gerencia', modulos: ['resumen', 'metricas', 'productividad', 'notas', 'nps', 'desempeno', 'llamAgente', 'tipif', 'recontactos', 'adherencia', 'vacaciones', 'detalle', 'custom'], areas: ['*'], empresas: ['*'], exportar: true, sincronizar: false },
    team_leader: { nombre: 'Team Leader', modulos: ['resumen', 'metricas', 'productividad', 'notas', 'nps', 'desempeno', 'llamAgente', 'tipif', 'recontactos', 'adherencia', 'detalle', 'custom'], areas: [], empresas: ['*'], exportar: true, sincronizar: false },
    pronto: { nombre: 'Pronto BPO', modulos: ['resumen', 'productividad', 'notas', 'nps', 'desempeno', 'llamAgente', 'tipif', 'recontactos', 'adherencia', 'custom'], areas: ['*'], empresas: ['pronto'], exportar: true, sincronizar: false }
};
export const areasConfig = () => (S.config?.areas?.length ? S.config.areas : AREAS_BASE);
export const nombreArea = (id) => areasConfig().find(a => a.id === id)?.nombre || (id === '*' ? 'Todas' : id);
export const nombreEmpresa = (id) => id === 'oculto' ? 'Asesores ocultos' : EMPRESAS.find(e => e.id === id)?.nombre || id;
export const esAdmin = () => S.perfil?.rol === 'admin';
/** Nivel de servicio que se muestra: 15 s, 20 s o ambos (filtro de arriba). */
export const verNS = (x) => { const v = S.filtros?.ns || 'ambos'; return v === 'ambos' || v === x; };
export const puede = (m) => esAdmin() || !!S.rol?.modulos?.includes(m);
export const puedeSincronizar = () => esAdmin() || !!S.rol?.sincronizar || !!S.rol?.modulos?.includes('fuentes');
export const puedeExportar = () => esAdmin() || !!S.rol?.exportar;
const lista = (v) => Array.isArray(v) ? v : [];
/** «Ver todo»: todas las áreas y empresas, incluidos los asesores sin área, sin empresa u ocultos (administrador o rol con ese permiso). */
export const verTodo = () => esAdmin() || !!S.rol?.verTodo;
/** Áreas y empresas que el usuario puede ver ('*' = todas). */
export const misAreas = () => verTodo() ? ['*'] : (lista(S.perfil?.areas).length ? S.perfil.areas : lista(S.rol?.areas));
export const misEmpresas = () => verTodo() ? ['*'] : (lista(S.perfil?.empresas).length ? S.perfil.empresas : lista(S.rol?.empresas));
export const todasEmpresas = () => misEmpresas().includes('*');
export const areasVisibles = () => { const m = misAreas(); return m.includes('*') ? areasConfig().map(a => a.id) : areasConfig().map(a => a.id).filter(a => m.includes(a)); };
/** Áreas marcadas en el filtro de arriba (varias con checks); si no hay varias marcadas, todas las visibles. */
export const areasFiltro = () => { const v = areasVisibles(), sel = lista(S.filtros?.areas).filter(a => v.includes(a)); return sel.length > 1 ? sel : v; };
export const empresasVisibles = () => { const m = misEmpresas(); return m.includes('*') ? EMPRESAS.map(e => e.id) : EMPRESAS.map(e => e.id).filter(e => m.includes(e)); };
/** Permisos nuevos (configuración versión 4); mientras el administrador no entra, valen los de antes. */
const ANTES = { resumen: () => ['metricas', 'productividad', 'notas', 'nps', 'desempeno'].some(p => puede(p) && (p !== 'metricas' || todasEmpresas())), llamAgente: () => puede('productividad'), recontactos: () => puede('tipif') };
export const puedeVerModulo = (mod) => {
    const p = mod.permiso;
    if (!p) return true;   // Inicio: todos
    if (p === 'fuentes') return puedeSincronizar();
    if (p === 'asesores') return puede('asesores') && puedeSincronizar();
    if (p === 'metricas' || p === 'detalle') return puede(p) && todasEmpresas();
    if (ANTES[p] && (S.config?.version || 1) < 4 && !S.rol?.modulos?.includes(p)) return ANTES[p]();
    return puede(p);
};

// ---------------------------------------------------------------------
// Metas
// ---------------------------------------------------------------------
export const METAS = [
    { k: 'servicio', lbl: '% Servicio (15 s)', tipo: 'pct', dir: 1, def: 0.80 },
    { k: 'servicio20', lbl: '% Servicio (20 s)', tipo: 'pct', dir: 1, def: 0.80 },
    { k: 'atencion', lbl: '% Atención', tipo: 'pct', dir: 1, def: 0.95 },
    { k: 'abandono', lbl: '% Abandono', tipo: 'pct', dir: -1, def: 0.05 },
    { k: 'lph', lbl: 'Llamadas por hora', tipo: 'dec', dir: 1, def: null },
    { k: 'tmo', lbl: 'TMO', tipo: 'seg', dir: -1, def: 390 },
    { k: 'pOcio', lbl: '% Ocio', tipo: 'pct', dir: -1, def: null },
    { k: 'nota', lbl: 'Nota de calidad (verde)', tipo: 'int', dir: 1, def: 95 },
    { k: 'notaAmarilla', lbl: 'Nota de calidad (amarillo desde)', tipo: 'int', dir: 1, def: 90 },
    { k: 'nps', lbl: 'NPS', tipo: 'int', dir: 1, def: 60 },
    { k: 'frc', lbl: 'FRC', tipo: 'pct', dir: 1, def: 0.80 },
    { k: 'minEncuestas', lbl: 'Encuestas mínimas para evaluar NPS de un asesor', tipo: 'int', dir: 1, def: 5 },
    { k: 'frcReal', lbl: 'FRC real (sin recontacto en 7 días)', tipo: 'pct', dir: 1, def: 0.70 },
    { k: 'tipificacion', lbl: '% Llamadas tipificadas', tipo: 'pct', dir: 1, def: 0.95 },
    { k: 'puntualidad', lbl: '% Días puntuales', tipo: 'pct', dir: 1, def: 0.95 },
    { k: 'tolerancia', lbl: 'Tolerancia de entrada (minutos)', tipo: 'int', dir: -1, def: 5 }
];
export const meta = (k, area = null) => {
    const porArea = area && area !== '*' ? S.config?.metasArea?.[area]?.[k] : undefined;
    if (porArea !== undefined && porArea !== null && porArea !== '') return Number(porArea);
    const g = S.config?.metas?.[k];
    if (g !== undefined && g !== null && g !== '') return Number(g);
    return METAS.find(m => m.k === k)?.def ?? null;
};
/** 'ok' | 'warn' | 'bad' | null según la meta. */
export const estado = (k, v, area = null) => {
    if (!ok(v)) return null;
    if (k === 'nota') { const verde = meta('nota', area), amarilla = meta('notaAmarilla', area); const r = redondear(v); return r >= verde ? 'ok' : r >= amarilla ? 'warn' : 'bad'; }
    const m = meta(k, area); if (!ok(m)) return null;
    const def = METAS.find(x => x.k === k); if (!def) return null;
    if (def.dir > 0) {
        if (v >= m) return 'ok';
        const tol = def.tipo === 'pct' ? 0.03 : k === 'nps' ? 5 : m * 0.05;
        return v >= m - tol ? 'warn' : 'bad';
    }
    if (v <= m) return 'ok';
    const tol = def.tipo === 'pct' ? 0.02 : m * 0.1;
    return v <= m + tol ? 'warn' : 'bad';
};

// ---------------------------------------------------------------------
// Cálculos
// ---------------------------------------------------------------------
const sumar = (rows, campos) => { const t = Object.fromEntries(campos.map(c => [c, 0])); for (const r of rows) for (const c of campos) t[c] += r[c] || 0; return t; };
export const PROD_F = PROD_CAMPOS.map(c => c[0]);
export const Agg = {
    colas(rows) {
        const t = sumar(rows, ['tot', 'at', 'ns', 'abR', 'abC', 'abN', 'conv', 'espera']);
        return { ...t, aband: t.tot - t.at, atencion: t.tot ? t.at / t.tot : null, servicio: t.tot ? t.ns / t.tot : null, abandono: t.tot ? (t.tot - t.at) / t.tot : null, asa: t.at ? t.espera / t.at : null, convProm: t.at ? t.conv / t.at : null };
    },
    c20(rows) { const t = sumar(rows, ['tot', 'at', 'ns']); return { ...t, servicio20: t.tot ? t.ns / t.tot : null }; },
    h20(rows) { const t = sumar(rows, ['tot', 'at', 'ns']); return { ...t, servicio20: t.tot ? t.ns / t.tot : null }; },
    prod(rows) {
        const t = sumar(rows, PROD_F);
        t.dias = rows.length;
        t.dTmo = rows.filter(r => r.tmo > 0).length;
        t.dAlm = rows.filter(r => r.almuerzo > 300).length;
        t.dDesc = rows.filter(r => r.descanso > 60).length;
        const netas = Math.max(0, t.login - t.almuerzo - t.coaching);
        return {
            ...t, netas,
            lph: netas > 0 ? t.llam / (netas / 3600) : null,
            tmo: t.dTmo ? t.tmo / t.dTmo : null,
            convProm: t.llamE ? t.convE / t.llamE : null,
            holdProm: t.llamE ? t.holdE / t.llamE : null,
            acwProm: t.llamE ? t.postview / t.llamE : null,
            pOcio: t.login ? t.ocio / t.login : null,
            pAdmin: t.login ? t.admin / t.login : null,
            pBano: t.login ? t.bano / t.login : null,
            pCoach: t.login ? t.coaching / t.login : null,
            conv: t.convE + t.convS, rrss: (t.rrss1 || 0) + (t.rrss2 || 0), crm: (t.preview || 0) + t.postview + (t.otrosCrm || 0) + t.marcado,
            pConv: t.login ? (t.convE + t.convS) / t.login : null, pAlm: t.login ? t.almuerzo / t.login : null, pDesc: t.login ? t.descanso / t.login : null,
            pTest: t.login ? t.testear / t.login : null, pRrss: t.login ? ((t.rrss1 || 0) + (t.rrss2 || 0)) / t.login : null,
            pCrm: t.login ? ((t.preview || 0) + t.postview + (t.otrosCrm || 0) + t.marcado) / t.login : null, pHold: t.login ? (t.holdE + (t.holdS || 0)) / t.login : null,
            convSProm: t.llamS ? t.convS / t.llamS : null,
            almDia: t.dAlm ? t.almuerzo / t.dAlm : null,
            descDia: t.dDesc ? t.descanso / t.dDesc : null,
            loginDia: t.dias ? t.login / t.dias : null,
            banoDia: t.dias ? t.bano / t.dias : null, ocioDia: t.dias ? t.ocio / t.dias : null, adminDia: t.dias ? t.admin / t.dias : null, coachDia: t.dias ? t.coaching / t.dias : null,
            llamDia: t.dias ? t.llam / t.dias : null
        };
    },
    notas(rows) { const t = sumar(rows, ['suma', 'n']); return { ...t, nota: t.n ? t.suma / t.n : null }; },
    /** Llamadas por asesor (cruce): atendidas, recontactos y tipificación */
    llam(rows) {
        const t = sumar(rows, ['at', 'ev', 'rec', 'tip', 'recl', 'perd', 'dur', 'salC', 'salNC', 'salInt', 'dial', 'durS', 'salRC', 'salRNC']);
        const salT = t.salC + t.salNC, salRT = t.salRC + t.salRNC;
        // Salientes por campaña: RRSS (redes sociales) y el resto (campaña Distelsa)
        return { ...t, salT, salTodas: salT + t.salInt, salRT, salDC: t.salC - t.salRC, salDT: salT - salRT, pContR: salRT ? t.salRC / salRT : null, pCont: salT ? t.salC / salT : null, pRing: (t.at + t.perd) ? t.perd / (t.at + t.perd) : null,
            durSProm: t.salC ? t.durS / t.salC : null, total: t.at + t.perd + t.dial + salT + t.salInt, frcReal: t.ev ? 1 - t.rec / t.ev : null, pRec: t.ev ? t.rec / t.ev : null, pTip: t.at ? t.tip / t.at : null, pRecl: t.at ? t.recl / t.at : null, durProm: t.at ? t.dur / t.at : null };
    },
    /** Motivos por área (cruce) */
    tipa(rows) {
        const t = sumar(rows, ['n', 'ev', 'rec', 'p', 'ne', 'de', 'si', 'no', 'notaS', 'notaN', 'recl']);
        const resp = t.p + t.ne + t.de;
        return { ...t, resp, frcReal: t.ev ? 1 - t.rec / t.ev : null, pRec: t.ev ? t.rec / t.ev : null, nps: resp ? (t.p - t.de) / resp * 100 : null,
            frc: (t.si + t.no) ? t.si / (t.si + t.no) : null, nota: t.notaN ? t.notaS / t.notaN : null, pRecl: t.n ? t.recl / t.n : null };
    },
    /** Adherencia: días programados, puntualidad (con tolerancia), salidas antes, ausencias y tiempo conectado */
    adh(rows, tol = 5) {
        const prog = rows.filter(r => r.prog), con = prog.filter(r => !r.aus && r.ent >= 0);
        const tardes = con.filter(r => r.tarde > tol), antes = con.filter(r => r.antes > tol);
        const login = sumar(prog, ['login']).login, progS = sumar(prog, ['progS']).progS;
        return { dias: prog.length, trabajados: con.length, puntuales: con.length - tardes.length, tardes: tardes.length, minTarde: tardes.reduce((s, r) => s + r.tarde, 0),
            antes: antes.length, minAntes: antes.reduce((s, r) => s + r.antes, 0), aus: prog.filter(r => r.aus).length, extra: rows.filter(r => !r.prog && r.login > 0).length,
            login, progS, puntualidad: con.length ? (con.length - tardes.length) / con.length : null, pConect: progS ? login / progS : null };
    },
    nps(rows) {
        const t = sumar(rows, ['p', 'ne', 'de', 'nr', 'si', 'no']);
        const resp = t.p + t.ne + t.de;
        return { ...t, resp, encuestas: resp + t.nr, nps: resp ? (t.p - t.de) / resp * 100 : null, frc: (t.si + t.no) ? t.si / (t.si + t.no) : null,
            tasa: (resp + t.nr) ? resp / (resp + t.nr) : null, pProm: resp ? t.p / resp : null, pNeu: resp ? t.ne / resp : null, pDet: resp ? t.de / resp : null };
    }
};
export const agrupar = (rows, fn) => { const m = new Map(); for (const r of rows) { const k = fn(r); const a = m.get(k); if (a) a.push(r); else m.set(k, [r]); } return m; };

// ---------------------------------------------------------------------
// Datos: particiones en Firebase (con copia local)
// ---------------------------------------------------------------------
const Cache = {
    db: null,
    abrir() {
        if (this.db) return this.db;
        this.db = new Promise((res) => {
            try {
                const r = indexedDB.open('metricas-cache', 1);
                r.onupgradeneeded = () => r.result.createObjectStore('partes');
                r.onsuccess = () => res(r.result);
                r.onerror = () => res(null);
            } catch { res(null); }
        });
        return this.db;
    },
    async get(id, h) {
        const d = await this.abrir(); if (!d) return null;
        return new Promise((res) => { try { const q = d.transaction('partes').objectStore('partes').get(id); q.onsuccess = () => res(q.result?.h === h ? q.result.json : null); q.onerror = () => res(null); } catch { res(null); } });
    },
    async set(id, h, json) {
        const d = await this.abrir(); if (!d) return;
        try { d.transaction('partes', 'readwrite').objectStore('partes').put({ h, json }, id); } catch { /* sin espacio */ }
    },
    async limpiar() { const d = await this.abrir(); if (!d) return; try { d.transaction('partes', 'readwrite').objectStore('partes').clear(); } catch { /* nada */ } }
};
export const limpiarCache = () => { Datos.mem.clear(); return Cache.limpiar(); };

export const Datos = {
    mem: new Map(),
    /** Particiones del manifiesto que cubren el rango, dentro de lo que el usuario puede ver. */
    partes(ds, desde, hasta, { area = '*', emp = '*', ocultos = false, propias = false } = {}) {
        const parts = S.manifest?.parts || {};
        const meses = new Set(mesesEntre(desde, hasta));
        // «Todas» = las marcadas en el filtro de arriba; el Análisis personalizado trae sus propias áreas (propias)
        const areas = new Set(area === '*' ? (propias ? areasVisibles() : areasFiltro()) : [area].filter(a => areasVisibles().includes(a)));
        const emps = new Set(emp === '*' ? empresasVisibles() : [emp].filter(e => empresasVisibles().includes(e)));
        // Asesores ocultos (team leaders, usuarios de prueba…): sus datos se guardan aparte y solo se leen a pedido de quien ve todo
        if (ocultos && verTodo() && (emp === '*' || emp === 'oculto')) emps.add('oculto');
        return Object.entries(parts).map(([id, p]) => ({ id, ...p }))
            .filter(p => p.ds === ds && meses.has(p.mes) && areas.has(p.area) && (!p.emp || emps.has(p.emp)));
    },
    async parte(p, sinMemoria = false) {
        const m = this.mem.get(p.id);
        if (m && m.h === p.h) return m.obj;
        let json = await Cache.get(p.id, p.h);
        if (!json) {
            const snap = await getDoc(doc(db, p.ds, p.id));
            if (!snap.exists()) return null;
            json = snap.data().json;
            Cache.set(p.id, p.h, json);
        }
        const obj = JSON.parse(json);
        if (!sinMemoria) this.mem.set(p.id, { h: p.h, obj });
        return obj;
    },
    /** Filas del conjunto entre dos fechas, como objetos con fecha, área y empresa. */
    async filas(ds, desde, hasta, opts = {}) {
        const partes = this.partes(ds, desde, hasta, opts);
        const out = [];
        // Ligero (periodos largos del detalle por llamada): de a pocas partes, sin guardarlas en memoria; solo quedan las filas que pasan el filtro
        if (opts.ligero) {
            let hechas = 0;
            for (let i = 0; i < partes.length; i += 4) {
                const grupo = partes.slice(i, i + 4);
                const objs = await Promise.all(grupo.map(p => this.parte(p, true).catch(e => { console.warn('No se pudo leer', p.id, e); return null; })));
                grupo.forEach((p, j) => this.volcar(p, objs[j], desde, hasta, opts, out));
                hechas += grupo.length; opts.progreso?.(hechas, partes.length);
            }
            return out;
        }
        const objs = await Promise.all(partes.map(p => this.parte(p).catch(e => { console.warn('No se pudo leer', p.id, e); return null; })));
        partes.forEach((p, i) => this.volcar(p, objs[i], desde, hasta, opts, out));
        return out;
    },
    /** Pasa las filas de una parte a objetos con fecha, área y empresa. */
    volcar(p, o, desde, hasta, opts, out) {
        {
            if (!o) return;
            const cols = o.cols, porAsesor = cols[0] === 'a';
            for (const f of o.filas) {
                const dia = porAsesor ? f[1] : f[0];
                const fecha = `${p.mes}-${pad(dia)}`;
                if (fecha < desde || fecha > hasta) continue;
                const r = { fecha, area: p.area, emp: p.emp || null };
                cols.forEach((c, j) => { if (c !== 'dia') r[c] = f[j]; });
                if (porAsesor || o.nombres) r.nombre = r.a ? (o.nombres?.[r.a] || r.a) : '';
                // Filtro opcional al leer: con periodos largos (detalle por llamada de un año) solo se guardan las filas que sirven
                if (opts.filtro && !opts.filtro(r)) continue;
                out.push(r);
            }
        }
    },
    /** Última fecha con datos (según el manifiesto). */
    ultimaFecha() {
        const f = Object.values(S.manifest?.fuentes || {}).map(x => x.hasta).filter(Boolean).sort();
        return f[f.length - 1] || null;
    }
};

// ---------------------------------------------------------------------
// Interfaz: avisos y ventanas
// ---------------------------------------------------------------------
export function toast(msg, tipo = 'ok', ms = 3800) {
    const icon = { ok: 'fa-circle-check', error: 'fa-circle-exclamation', warn: 'fa-triangle-exclamation', info: 'fa-circle-info' }[tipo] || 'fa-circle-info';
    const el = document.createElement('div');
    el.className = `toast ${tipo}`;
    el.innerHTML = `<i class="fas ${icon}"></i><span>${esc(msg)}</span>`;
    $('#toasts').appendChild(el);
    setTimeout(() => el.remove(), ms);
}
/** Ventana: { titulo, sub, cuerpo (HTML), botones: [{ txt, cls, accion(cerrar) → false para no cerrar }], ancho:'wide' } */
export function modal({ titulo, sub = '', cuerpo = '', botones = [], ancho = '', alCerrar = null }) {
    const bg = document.createElement('div');
    bg.className = 'modal-bg';
    bg.innerHTML = `<div class="modal ${ancho}" role="dialog" aria-modal="true">
        <div class="modal-h"><div><h3>${esc(titulo)}</h3>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div><button class="btn ghost sm x" data-x title="Cerrar"><i class="fas fa-xmark"></i></button></div>
        <div class="modal-b">${cuerpo}</div>
        ${botones.length ? `<div class="modal-f">${botones.map((b, i) => `<button class="btn ${b.cls || ''}" data-b="${i}">${b.txt}</button>`).join('')}</div>` : ''}
    </div>`;
    const cerrar = () => { bg.remove(); document.removeEventListener('keydown', onKey); if (alCerrar) alCerrar(); };
    const onKey = (e) => { if (e.key === 'Escape') cerrar(); };
    document.addEventListener('keydown', onKey);
    bg.addEventListener('mousedown', (e) => { if (e.target === bg) cerrar(); });
    bg.querySelector('[data-x]').onclick = cerrar;
    botones.forEach((b, i) => {
        bg.querySelector(`[data-b="${i}"]`).onclick = async (e) => {
            const btn = e.currentTarget; btn.disabled = true;
            try { const r = b.accion ? await b.accion(cerrar, bg) : undefined; if (r !== false) cerrar(); }
            finally { btn.disabled = false; }
        };
    });
    document.body.appendChild(bg);
    const f = bg.querySelector('input, select, textarea'); if (f) setTimeout(() => f.focus(), 30);
    return { el: bg, cerrar };
}
export const confirmar = (titulo, msg, txt = 'Confirmar', cls = 'primary') => new Promise(res => {
    modal({ titulo, cuerpo: `<p style="margin:0">${msg}</p>`, botones: [{ txt: 'Cancelar', accion: () => res(false) }, { txt, cls, accion: () => res(true) }], alCerrar: () => res(false) });
});

// ---------------------------------------------------------------------
// Interfaz: indicadores
// ---------------------------------------------------------------------
/** Tarjeta de indicador. delta: valor anterior para comparar; mejor: 1 (subir es bueno) o -1. */
export function kpi({ lbl, icon = '', valor, fmt = fInt, est = null, anterior = null, mejor = 1, nota = '', metaTxt = '' }) {
    let delta = '';
    if (ok(valor) && ok(anterior) && anterior !== 0) {
        // Porcentajes, notas y NPS: diferencia en puntos; cantidades y tiempos: variación relativa
        const dif = valor - anterior, rel = dif / Math.abs(anterior);
        const puntos = fmt === fPct ? dif * 100 : (fmt === fNota || fmt === fNps) ? dif : null;
        const bueno = dif * mejor > 0, igual = puntos !== null ? Math.abs(puntos) < 0.05 : Math.abs(rel) < 0.005;
        const txt = puntos !== null ? `${Math.abs(puntos).toLocaleString('es-GT', { maximumFractionDigits: 1, minimumFractionDigits: fmt === fPct ? 1 : 0 })} pts` : `${Math.abs(rel * 100).toFixed(1)}%`;
        delta = `<span class="delta ${igual ? 'flat' : bueno ? 'up' : 'down'}" title="Periodo anterior: ${esc(fmt(anterior))}"><i class="fas ${igual ? 'fa-minus' : dif > 0 ? 'fa-arrow-up' : 'fa-arrow-down'}"></i>${txt}</span>`;
    }
    const estTxt = { ok: 'En meta', warn: 'Cerca de la meta', bad: 'Fuera de meta' }[est] || '';
    return `<div class="card kpi ${est || ''}">
        <div class="lbl">${icon ? `<i class="fas ${icon}"></i>` : ''}<span>${esc(lbl)}</span></div>
        <div class="val">${esc(fmt(valor))}</div>
        <div class="foot">${delta}${metaTxt ? `<span>${esc(metaTxt)}${estTxt ? ` · <b class="est">${estTxt}</b>` : ''}</span>` : ''}${nota ? `<span>${esc(nota)}</span>` : ''}</div>
    </div>`;
}
export const metaTexto = (k, area, fmt) => { const m = meta(k, area); return ok(m) ? `Meta ${METAS.find(x => x.k === k)?.dir > 0 ? '≥' : '≤'} ${fmt(m)}` : ''; };
/** Mensaje claro para los errores de Firebase Authentication. */
export const mensajeAuth = (e) => ({
    'auth/operation-not-allowed': 'En Firebase falta activar el acceso con correo: Authentication → Método de acceso → Correo electrónico/contraseña → Habilitar.',
    'auth/configuration-not-found': 'En Firebase falta activar Authentication con el acceso por correo electrónico y contraseña.',
    'auth/email-already-in-use': 'Ese correo ya tiene una cuenta.',
    'auth/invalid-email': 'El correo no es válido.',
    'auth/weak-password': 'La contraseña es muy débil: usa al menos 8 caracteres.',
    'auth/network-request-failed': 'No hay conexión con Firebase. Revisa el internet e intenta de nuevo.',
    'auth/too-many-requests': 'Demasiados intentos. Espera unos minutos.',
    'permission-denied': 'Firebase no permitió guardar los datos. Revisa que las reglas de seguridad estén publicadas.'
}[e?.code] || e?.message || String(e));
export const vacio = (titulo, texto, icon = 'fa-chart-simple') => `<div class="empty"><i class="fas ${icon}"></i><h3>${esc(titulo)}</h3><div>${texto}</div></div>`;
export const cargando = (n = 4) => `<div class="grid k4">${'<div class="card kpi"><div class="skeleton" style="height:14px;width:60%"></div><div class="skeleton" style="height:30px;width:45%;margin-top:10px"></div></div>'.repeat(n)}</div><div class="card"><div class="card-b"><div class="skeleton" style="height:280px"></div></div></div>`;

// ---------------------------------------------------------------------
// Interfaz: tablas (ordenables, con búsqueda y exportación)
// ---------------------------------------------------------------------
/**
 * cols: [{ k, lbl, fmt, cls:'r'|'c', first, est(fila)→'ok'|'warn'|'bad', html(fila), exp(fila), sort(fila), titulo }]
 * opciones: { filas, total, orden:{k,dir}, buscar:[campos], exportar:'nombre', alClic(fila), vacio, max }
 */
export function tabla(cont, cols, o = {}) {
    let filas = o.filas || [], orden = o.orden || null, q = '', visibles = filas;
    const pos = new Map(filas.map((f, i) => [f, i]));
    const id = 't' + Math.random().toString(36).slice(2, 8);
    const sinAcentos = (x) => String(x ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    cont.innerHTML = `${(o.buscar || o.exportar || o.extra) ? `<div class="toolbar">
            ${o.buscar ? `<div class="search"><i class="fas fa-magnifying-glass"></i><input class="input sm" placeholder="Buscar…" id="${id}q"></div>` : ''}
            <div class="grow"></div>${o.extra || ''}
            ${o.exportar && puedeExportar() ? `<button class="btn sm" id="${id}x"><i class="fas fa-file-excel" style="color:#1d7a45"></i> Exportar a Excel</button>` : ''}
        </div>` : ''}<div class="tbl-wrap" style="${o.max ? `max-height:${o.max}px` : ''}"><table class="tbl" id="${id}"></table></div>`;
    const tbl = cont.querySelector('#' + id);
    const valorOrden = (c, f) => c.sort ? c.sort(f) : f[c.k];
    const pintar = () => {
        let vis = filas;
        if (q && o.buscar) { const t = sinAcentos(q); vis = vis.filter(f => o.buscar.some(k => sinAcentos(f[k]).includes(t))); }
        if (orden) {
            const c = cols.find(x => x.k === orden.k);
            if (c) vis = [...vis].sort((a, b) => {
                const x = valorOrden(c, a), y = valorOrden(c, b);
                const nx = x === null || x === undefined || (typeof x === 'number' && !isFinite(x)), ny = y === null || y === undefined || (typeof y === 'number' && !isFinite(y));
                if (nx && ny) return 0; if (nx) return 1; if (ny) return -1;
                return (typeof x === 'string' ? x.localeCompare(y, 'es') : x - y) * orden.dir;
            });
        }
        visibles = vis;
        const celda = (c, f) => {
            const est = c.est ? c.est(f) : null;
            const cls = [c.cls, c.first ? 'first' : '', est ? (c.calor ? `hm ${est}` : `cell-${est}`) : (c.calor ? 'hm na' : '')].filter(Boolean).join(' ');
            const v = c.html ? c.html(f) : esc(c.fmt ? c.fmt(f[c.k]) : (f[c.k] ?? '—'));
            return `<td class="${cls}">${v}</td>`;
        };
        tbl.innerHTML = `<thead><tr>${cols.map(c => `<th class="${[c.cls, c.first ? 'first' : ''].filter(Boolean).join(' ')}" data-k="${esc(c.k)}" title="${esc(c.titulo || '')}">${esc(c.lbl)}${orden?.k === c.k ? `<i class="fas ${orden.dir > 0 ? 'fa-arrow-up' : 'fa-arrow-down'} si"></i>` : ''}</th>`).join('')}</tr></thead>
            <tbody>${vis.length ? (o.filasMax ? vis.slice(0, o.filasMax) : vis).map((f) => `<tr data-i="${pos.get(f)}" class="${o.alClic ? 'click' : ''}">${cols.map(c => celda(c, f)).join('')}</tr>`).join('') : `<tr><td colspan="${cols.length}" class="muted" style="text-align:center;padding:28px">${esc(o.vacio || 'Sin datos para este periodo.')}</td></tr>`}
            ${o.filasMax && vis.length > o.filasMax ? `<tr><td colspan="${cols.length}" class="muted" style="text-align:center;padding:14px">Se muestran ${o.filasMax} de ${vis.length.toLocaleString('es-GT')} filas. Usa la búsqueda o exporta a Excel para verlas todas.</td></tr>` : ''}</tbody>
            ${o.total ? `<tfoot><tr>${cols.map(c => celda(c, o.total)).join('')}</tr></tfoot>` : ''}`;
        tbl.querySelectorAll('th[data-k]').forEach(th => th.onclick = () => {
            const k = th.dataset.k;
            orden = orden?.k === k ? { k, dir: -orden.dir } : { k, dir: typeof filas[0]?.[k] === 'string' ? 1 : -1 };
            pintar();
        });
        if (o.alClic) tbl.querySelectorAll('tbody tr[data-i]').forEach(tr => tr.onclick = () => o.alClic(filas[Number(tr.dataset.i)]));
    };
    pintar();
    const qi = cont.querySelector(`#${id}q`); if (qi) qi.oninput = debounce(() => { q = qi.value.trim(); pintar(); }, 150);
    const xb = cont.querySelector(`#${id}x`);
    if (xb) xb.onclick = () => exportarExcel(o.exportar, [{ nombre: o.hoja || 'Datos', cols, filas: o.total ? [...visibles, o.total] : visibles }]);
    return { actualizar: (nuevas, total) => { filas = nuevas; if (total !== undefined) o.total = total; pintar(); } };
}

// ---------------------------------------------------------------------
// Exportar a Excel (SheetJS se carga solo cuando se usa)
// ---------------------------------------------------------------------
let xlsxCargado = null;
const cargarScript = (src) => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('No se pudo cargar ' + src)); document.head.appendChild(s); });
let excelJsCargado = null;
/** ExcelJS (tablas con formato e imágenes): se carga solo al exportar un reporte con gráfica. */
export async function cargarExcelJs() {
    excelJsCargado = excelJsCargado || cargarScript('https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js').catch(e => { excelJsCargado = null; throw e; });
    await excelJsCargado;
    return window.ExcelJS;
}
export async function cargarXlsx() {
    xlsxCargado = xlsxCargado || cargarScript('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js').catch(e => { xlsxCargado = null; throw e; });
    await xlsxCargado;
    return window.XLSX;
}
/**
 * Selector de columnas para una tabla. cols: [{ k, lbl, ... }] en orden de uso (las más usadas primero).
 * presets: [{ id, lbl, ks: [claves] }]; el primero es el de siempre. Guarda la elección en este navegador.
 * Devuelve las columnas elegidas y llama a alCambiar(cols) cuando cambian.
 */
export function selectorColumnas(boton, clave, cols, presets, alCambiar) {
    const lsK = `metricas.cols.${clave}.${S.user?.uid || ''}`;
    const todas = cols.map(c => c.k);
    let sel = lsGet(lsK, null); if (!Array.isArray(sel) || !sel.length) sel = presets[0].ks;
    sel = sel.filter(k => todas.includes(k));
    const elegidas = () => cols.filter((c, i) => i === 0 || sel.includes(c.k));
    const pintarBoton = () => { boton.innerHTML = `<i class="fas fa-table-columns"></i> Columnas <span class="chip blue">${sel.length}</span>`; };
    pintarBoton();
    boton.onclick = (e) => {
        e.stopPropagation();
        document.querySelectorAll('.colsel').forEach(x => x.remove());
        const pan = document.createElement('div'); pan.className = 'colsel';
        const pintar = () => {
            pan.innerHTML = `<div class="colsel-h"><b>Columnas a mostrar</b><button class="btn ghost sm" data-x aria-label="Cerrar"><i class="fas fa-xmark"></i></button></div>
                <div class="colsel-p">${presets.map(p => `<button class="btn sm" data-p="${p.id}">${esc(p.lbl)}</button>`).join('')}<button class="btn sm" data-p="*">Todas</button></div>
                <p class="muted" style="font-size:calc(12.5px * var(--tx, 1));margin:0 0 6px">Ordenadas de las más usadas a las menos usadas.</p>
                <div class="colsel-l">${cols.slice(1).map(c => `<label class="check"><input type="checkbox" value="${c.k}" ${sel.includes(c.k) ? 'checked' : ''}> ${esc(c.lbl)}</label>`).join('')}</div>`;
            pan.querySelector('[data-x]').onclick = () => pan.remove();
            pan.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { sel = b.dataset.p === '*' ? todas.slice(1) : presets.find(p => p.id === b.dataset.p).ks.filter(k => todas.includes(k)); aplicar(); pintar(); });
            pan.querySelectorAll('input').forEach(i => i.onchange = () => { sel = todas.filter(k => k === i.value ? i.checked : sel.includes(k)); if (!sel.length) { i.checked = true; sel = [i.value]; } aplicar(); });
        };
        const aplicar = () => { lsSet(lsK, sel); pintarBoton(); alCambiar(elegidas()); };
        pintar();
        document.body.appendChild(pan);
        const r = boton.getBoundingClientRect();
        if (window.innerWidth > 760) { pan.style.top = (r.bottom + window.scrollY + 6) + 'px'; pan.style.left = Math.max(12, Math.min(r.right - 340, window.innerWidth - 352)) + 'px'; }
        const fuera = (ev) => { if (!pan.contains(ev.target) && ev.target !== boton) { pan.remove(); document.removeEventListener('click', fuera); } };
        setTimeout(() => document.addEventListener('click', fuera), 0);
    };
    return elegidas();
}

export async function exportarExcel(nombre, hojas) {
    try {
        const XLSX = await cargarXlsx(), wb = XLSX.utils.book_new();
        for (const h of hojas) {
            const cols = h.cols.filter(c => c.exp !== false);
            // Números como números: porcentajes con formato %, tiempos como duración de Excel
            const aoa = [cols.map(c => c.lbl), ...h.filas.map(f => cols.map(c => {
                if (typeof c.exp === 'function') return c.exp(f);
                const v = f[c.k];
                if (c.fmt === fPct) return ok(v) ? { t: 'n', v: Math.round(v * 10000) / 10000, z: '0.0%' } : null;
                if (c.fmt === fMS) return ok(v) ? { t: 'n', v: Math.round(v) / 86400, z: '[m]:ss' } : null;
                if (c.fmt === fHM) return ok(v) ? { t: 'n', v: Math.round(v) / 86400, z: '[h]:mm' } : null;
                if (c.fmt === fNota || c.fmt === fNps) return ok(v) ? redondear(v) : null;
                if (typeof v === 'number') return ok(v) ? Math.round(v * 100) / 100 : null;
                return c.fmt ? c.fmt(v) : (v ?? '');
            }))];
            const ws = XLSX.utils.aoa_to_sheet(aoa);
            ws['!cols'] = cols.map((c, i) => ({ wch: Math.min(40, Math.max(10, String(c.lbl).length + 2, ...aoa.slice(1, 60).map(r => (r[i] && typeof r[i] === 'object' ? 8 : String(r[i] ?? '').length + 1)))) }));
            XLSX.utils.book_append_sheet(wb, ws, String(h.nombre).slice(0, 31));
        }
        const f = S.filtros ? ` ${S.filtros.desde} a ${S.filtros.hasta}` : '';
        XLSX.writeFile(wb, `${nombre}${f}.xlsx`);
        toast('Archivo de Excel descargado.');
    } catch (e) { console.error(e); toast('No se pudo exportar: ' + e.message, 'error'); }
}

// ---------------------------------------------------------------------
// Gráficas (Chart.js)
// ---------------------------------------------------------------------
export const COLOR = { azul: '#1B3F86', azulSuave: 'rgba(27,63,134,.14)', verde: '#2F7D4F', rojo: '#B3261E', naranja: '#D9910B', morado: '#6E4BBD', teal: '#0080C6', gris: '#94a3b8', ambar: '#D9910B', azulOsc: '#12285A' };
export const SERIE = ['#1B3F86', '#0080C6', '#D9910B', '#8B3A62', '#2F7D4F', '#c2417a', '#5B9BD5', '#b08a14', '#5b6b82'];
const graficas = new Set();
/**
 * Tamaño de letra que elige cada persona (se guarda en este navegador). Agranda textos y números de la app y de las gráficas
 * sin cambiar el acomodo, para quien usa el navegador con zoom reducido y quiere seguir viendo todo en pantalla.
 */
export const ESCALAS = [{ v: 1, lbl: 'Letra normal' }, { v: 1.2, lbl: 'Letra grande' }, { v: 1.4, lbl: 'Letra muy grande' }];
export let escalaTexto = (() => { const v = Number(lsGet('metricas.letra', 1)); return ESCALAS.some(e => e.v === v) ? v : 1; })();
/** Letra de los nombres en los ejes (asesores, motivos, días). */
export const LETRA_EJE = { size: 14, weight: '500' };
function fuentesGraficas() {
    if (!window.Chart) return;
    const t = (n) => Math.round(n * escalaTexto * 10) / 10;
    Chart.defaults.font.size = t(14);
    Chart.defaults.plugins.legend.labels.font = { size: t(14), weight: '600' };
    Chart.defaults.plugins.legend.labels.padding = t(18);
    Chart.defaults.plugins.legend.labels.boxWidth = t(12);
    Chart.defaults.plugins.legend.labels.boxHeight = t(12);
    Chart.defaults.plugins.tooltip.titleFont = { size: t(14) };
    Chart.defaults.plugins.tooltip.bodyFont = { size: t(14) };
    Chart.defaults.layout = { padding: { top: t(18) } };
    LETRA_EJE.size = t(14);
}
export function aplicarEscala(v) {
    escalaTexto = ESCALAS.some(e => e.v === v) ? v : 1;
    lsSet('metricas.letra', escalaTexto);
    document.documentElement.style.setProperty('--tx', String(escalaTexto));
    fuentesGraficas();
}
document.documentElement.style.setProperty('--tx', String(escalaTexto));
if (window.Chart) {
    Chart.defaults.font.family = '"Barlow", "Segoe UI", system-ui, sans-serif';
    fuentesGraficas();
    Chart.defaults.color = '#5B6577';
    Chart.defaults.plugins.tooltip.backgroundColor = '#12285A';
    Chart.defaults.plugins.tooltip.padding = 10;
    Chart.defaults.maintainAspectRatio = false;
    Chart.defaults.scale.grid.color = '#e9edf3';
    // Las líneas de meta ya dicen su valor en la leyenda: no se repiten en el recuadro al pasar el cursor
    Chart.defaults.plugins.tooltip.filter = (it) => !/^meta/i.test(it.dataset?.label || '');
    // Meta de cada barra: una raya punteada sobre cada barra del indicador (dataset.meta), para que no se confunda con la de otro
    Chart.register({
        id: 'metaBarra',
        afterDatasetsDraw(chart) {
            const { ctx } = chart, horiz = chart.options.indexAxis === 'y';
            chart.data.datasets.forEach((d, i) => {
                if (typeof d.meta !== 'number' || !chart.isDatasetVisible(i)) return;
                const mt = chart.getDatasetMeta(i); if (mt.type !== 'bar') return;
                const esc = chart.scales[horiz ? mt.xAxisID : mt.yAxisID]; if (!esc) return;
                const p = esc.getPixelForValue(d.meta);
                ctx.save(); ctx.strokeStyle = d.colorMeta || '#12285A'; ctx.lineWidth = 2.5; ctx.setLineDash([6, 4]);
                for (const el of mt.data) {
                    if (el.skip) continue;
                    const { x, y, width, height } = el.getProps(['x', 'y', 'width', 'height'], true), h = (horiz ? height : width) / 2 + 4;
                    ctx.beginPath();
                    if (horiz) { ctx.moveTo(p, y - h); ctx.lineTo(p, y + h); } else { ctx.moveTo(x - h, p); ctx.lineTo(x + h, p); }
                    ctx.stroke();
                }
                ctx.restore();
            });
        }
    });
    // Valores sobre las gráficas: números en barras y en líneas con puntos
    Chart.register({
        id: 'valores',
        afterDatasetsDraw(chart) {
            const { ctx } = chart, horiz = chart.options.indexAxis === 'y';
            let nLinea = 0;
            chart.data.datasets.forEach((ds, i) => {
                const m = chart.getDatasetMeta(i);
                const abajo = m.type === 'line' && !/^meta/i.test(ds.label || '') && !m.hidden && (nLinea++ % 2 === 1);   // líneas alternas: etiqueta abajo del punto
                if (m.hidden || ds.etiquetas === false || /^meta/i.test(ds.label || '')) return;
                const tipo = m.type, n = (ds.data || []).length;
                if (tipo !== 'bar' && tipo !== 'line') return;
                if (tipo === 'line' && (n > 31 || ds.pointRadius === 0)) return;
                if (tipo === 'bar' && n > 40) return;
                const eje = chart.scales[horiz ? m.xAxisID : m.yAxisID];
                const pct = eje?.options?.max > 0 && eje?.options?.max <= 1.1 && !(eje?.options?.min < 0);
                // NPS y notas van redondeados (como en los reportes)
                const entero = /^(nps|nota)/i.test(ds.label || '');
                const fmt = ds.fmtEtiqueta || ((v) => pct ? Math.round(v * 100) + '%' : (entero || Number.isInteger(v) || Math.abs(v) >= 100) ? Math.round(v).toLocaleString('es-GT') : (Math.round(v * 10) / 10).toLocaleString('es-GT'));
                const apilado = tipo === 'bar' && !!chart.options.scales?.[horiz ? 'x' : 'y']?.stacked;
                // Texto oscuro sobre colores claros (amarillo, gris), blanco sobre los demás
                const claro = (c) => { const h = String(c || '').replace('#', ''); if (h.length !== 6) return false; const [r, g, b] = [0, 2, 4].map(k => parseInt(h.slice(k, k + 2), 16)); return (r * 299 + g * 587 + b * 114) / 1000 > 165; };
                ctx.save();
                const tam = (n <= 10 ? 14 : n <= 20 ? 13 : 12) * escalaTexto;
                ctx.font = `700 ${tam + 1}px "Barlow Semi Condensed", "Barlow", "Segoe UI", sans-serif`;
                ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineJoin = 'round';
                let finAnterior = { x: -Infinity, y: 0 };   // líneas: si el número choca con el anterior de la misma línea, no se pone (queda en el recuadro al pasar el cursor)
                m.data.forEach((el, j) => {
                    const v = ds.data[j];
                    if (v === null || v === undefined || isNaN(v) || (tipo === 'bar' && v === 0)) return;
                    const txt = fmt(v); let x = el.x, y = el.y;
                    if (tipo === 'line' && !horiz) {
                        const tw = ctx.measureText(txt).width;
                        if (x - tw / 2 < finAnterior.x + 3 && Math.abs(y - finAnterior.y) < tam + 6) return;
                        finAnterior = { x: x + tw / 2, y };
                    }
                    if (apilado) {
                        // Barras apiladas: el número va dentro de su segmento, solo si cabe
                        const largo = horiz ? Math.abs(el.x - el.base) : Math.abs(el.base - el.y), grueso = horiz ? el.height : el.width;
                        const tw = ctx.measureText(txt).width;
                        if ((horiz ? largo < tw + 8 : largo < tam + 6) || (!horiz && grueso && tw > grueso - 4)) return;
                        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
                        ctx.fillStyle = claro(Array.isArray(ds.backgroundColor) ? ds.backgroundColor[j] : ds.backgroundColor) ? '#172033' : '#fff';
                        ctx.fillText(txt, horiz ? (el.x + el.base) / 2 : x, horiz ? y : (el.y + el.base) / 2); return;
                    }
                    if (tipo === 'bar' && ds.etiquetaBase && !horiz) {
                        // Número dentro de la barra, junto a la base: no choca con las etiquetas de las líneas de arriba
                        if (el.width && ctx.measureText(txt).width > el.width + 8) return;
                        const alto = Math.abs(el.base - el.y);
                        ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
                        ctx.fillStyle = ds.colorEtiqueta || '#33415a';
                        const yy = alto >= tam + 10 ? el.base - 5 : el.y - 4;
                        ctx.strokeText(txt, x, yy); ctx.fillText(txt, x, yy); return;
                    }
                    if (tipo === 'bar') {
                        if (horiz) { ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; x += 4; }
                        else { if (el.width && ctx.measureText(txt).width > el.width + 8) return; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; y -= 4; }
                    } else if (abajo) { ctx.textAlign = 'center'; ctx.textBaseline = 'top'; y += 6; }
                    else { ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; y -= 6; }
                    ctx.fillStyle = tipo === 'line' ? (ds.borderColor || '#33415a') : '#33415a';
                    if (ds.fondoEtiqueta) {
                        // Recuadro blanco detrás del número: las líneas de meta no lo tapan
                        const tw = ctx.measureText(txt).width, alto = tam + 4, y0 = ctx.textBaseline === 'top' ? y - 2 : y - alto + 1;
                        const c = ctx.fillStyle; ctx.fillStyle = 'rgba(255,255,255,.92)';
                        ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x - tw / 2 - 4, y0, tw + 8, alto + 1, 4) : ctx.rect(x - tw / 2 - 4, y0, tw + 8, alto + 1); ctx.fill();
                        ctx.fillStyle = c; ctx.fillText(txt, x, y); return;
                    }
                    ctx.strokeText(txt, x, y); ctx.fillText(txt, x, y);
                });
                ctx.restore();
            });
        }
    });
}
/**
 * Línea punteada de la meta de un indicador (vacía si no tiene meta). n: cantidad de puntos de la gráfica.
 * op: { nombre, color, eje, conv (para graficar en otra escala, p. ej. minutos), fmt }
 */
export function lineaMeta(k, area, n, op = {}) {
    const m = meta(k, area); if (!ok(m) || !n) return [];
    const def = METAS.find(x => x.k === k);
    const txt = op.fmt ? op.fmt(m) : def?.tipo === 'pct' ? `${Math.round(m * 1000) / 10}%` : def?.tipo === 'seg' ? fMS(m) : String(m);
    return [{ type: 'line', label: `Meta ${op.nombre || def?.lbl || ''} (${def?.dir < 0 ? '≤ ' : '≥ '}${txt})`, data: Array(n).fill(op.conv ? op.conv(m) : m),
        borderColor: op.color || 'rgba(47,125,79,.75)', backgroundColor: 'transparent', borderDash: [7, 5], borderWidth: 2, pointRadius: 0, pointHoverRadius: 0, pointHitRadius: 0,
        fill: false, tension: 0, etiquetas: false, order: 0, ...(op.eje ? { yAxisID: op.eje } : {}) }];
}
/** Nombre corto para las gráficas: primer nombre y primer apellido («Christian Vinicio Valdez Ramirez» → «Christian Valdez»,
 *  «Guillermo Wilder Estuardo Morales Armas» → «Guillermo Morales»). */
export function nombreCorto(n) {
    // «De León», «de la Cruz»: las partículas se juntan con la palabra que sigue
    const w = [];
    for (const p of String(n ?? '').trim().split(/\s+/).filter(Boolean)) {
        const ult = w[w.length - 1];
        if (ult && /^(de|del|la|las|los|y|da|di|van|von)$/i.test(ult.split(' ').slice(-1)[0]) && /^(de|del|la|las|los|y|da|di|van|von)$/i.test(ult.split(' ')[0])) w[w.length - 1] = `${ult} ${p}`;
        else w.push(p);
    }
    // Con tres palabras no se sabe si la segunda es nombre o apellido: va completo
    return w.length >= 4 ? `${w[0]} ${w[w.length - 2]}` : w.join(' ');
}
/** Nombres cortos para una lista; si dos quedan iguales, esos se dejan completos. */
export function nombresCortos(lista) {
    const c = lista.map(nombreCorto), n = new Map();
    c.forEach(x => n.set(x, (n.get(x) || 0) + 1));
    return c.map((x, i) => n.get(x) > 1 ? String(lista[i]) : x);
}
export function grafica(canvas, config) {
    if (!window.Chart || !canvas) return null;
    // Con un solo periodo (un día, una semana) una línea es un punto suelto: se dibuja como barra y la meta como una raya
    const lbl = config.data?.labels;
    if (Array.isArray(lbl) && lbl.length === 1 && !['pie', 'doughnut'].includes(config.type)) {
        let cambio = false;
        for (const d of config.data.datasets || []) {
            if (/^meta/i.test(d.label || '')) {
                const r = (c) => Math.max(20, (c.chart.chartArea?.width || 400) * .44);
                Object.assign(d, { type: 'line', showLine: false, pointStyle: 'line', pointRadius: r, pointHoverRadius: r, pointHitRadius: 0, pointBorderWidth: 2.5, pointBorderColor: d.borderColor, borderDash: [] });
            } else if ((d.type || config.type) === 'line') {
                Object.assign(d, { type: 'bar', backgroundColor: d.borderColor || d.backgroundColor, borderDash: [], fill: false, borderRadius: 4, maxBarThickness: 110 });
                cambio = true;
            }
        }
        if (cambio || config.type === 'bar') {
            const ejeCat = config.options?.indexAxis === 'y' ? 'y' : 'x';
            config.options = config.options || {}; config.options.scales = config.options.scales || {};
            config.options.scales[ejeCat] = { ...(config.options.scales[ejeCat] || {}), offset: true };
        }
    }
    // Letras fijadas en una gráfica (ejes y títulos de ejes): también siguen el tamaño de letra elegido
    if (escalaTexto !== 1) for (const sc of Object.values(config.options?.scales || {})) {
        for (const parte of [sc.ticks, sc.title]) if (parte?.font && parte.font !== LETRA_EJE && typeof parte.font.size === 'number') parte.font = { ...parte.font, size: parte.font.size * escalaTexto };
    }
    const c = new Chart(canvas, config);
    graficas.add(c);
    return c;
}
export function limpiarGraficas() { graficas.forEach(c => { try { c.destroy(); } catch { /* ya destruida */ } }); graficas.clear(); }
/** Eje de porcentaje (valores en 0–1). */
export const ejePct = (extra = {}) => ({ min: 0, max: 1, ticks: { callback: v => Math.round(v * 100) + '%' }, ...extra });
export const tooltipPct = (ctx) => `${ctx.dataset.label}: ${fPct(ctx.parsed.y)}`;
