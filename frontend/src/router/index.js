import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';

const routes = [
  {
    path: '/login',
    name: 'login',
    component: () => import('../views/LoginView.vue'),
    meta: { guest: true },
  },
  {
    path: '/recuperar',
    name: 'recuperar',
    component: () => import('../views/RecuperarView.vue'),
    meta: { guest: true },
  },
  {
    path: '/registro',
    name: 'register',
    component: () => import('../views/RegisterView.vue'),
    meta: { guest: true },
  },
  {
    path: '/onboarding',
    name: 'onboarding',
    component: () => import('../views/OnboardingView.vue'),
    meta: { requiresAuth: true },
  },
  {
    // Ya no hay una pantalla de Inicio: se entra a Personal. El resto de la
    // app sigue usando el nombre 'inicio'. Un enlace con #ancla (avisos) va
    // a Movimientos, como /personal#….
    path: '/',
    name: 'inicio',
    redirect: (to) => ({ name: 'personal', query: to.query, hash: to.hash }),
  },
  {
    // Movimientos y Análisis son pestañas del Panel personal. Los enlaces
    // viejos (#gasto-<id>, ?desde=&hasta=, ?vista=) llevan a la pestaña.
    path: '/movimientos',
    name: 'movimientos',
    redirect: (to) => ({ name: 'personal', query: to.query, hash: to.hash }),
  },
  {
    path: '/analisis',
    name: 'analisis',
    redirect: (to) => {
      if (to.query.vista === 'ahorros') return { name: 'ahorros' };
      if (to.query.vista === 'proximos') return { name: 'proyeccion' };
      if (to.query.vista === 'limites') return { name: 'configuracion-personal', query: { tab: 'limites' } };
      return { name: 'personal', query: { tab: 'analisis' } };
    },
  },
  {
    path: '/personal/ahorros',
    name: 'ahorros',
    component: () => import('../views/AhorrosView.vue'),
    meta: { requiresAuth: true, requiresHogar: true },
  },
  {
    path: '/personal/proyeccion',
    name: 'proyeccion',
    component: () => import('../views/ProyeccionView.vue'),
    meta: { requiresAuth: true, requiresHogar: true },
  },
  {
    // Página base de lo personal: Disponible, "Para pagar" y una entrada a
    // Análisis, Tarjetas, Patrimonio y Configuración. Los enlaces viejos a un
    // movimiento (/personal#gasto-<id>, de avisos y notificaciones) van a
    // Movimientos.
    path: '/personal',
    name: 'personal',
    component: () => import('../views/PersonalView.vue'),
    meta: { requiresAuth: true, requiresHogar: true },
  },
  {
    path: '/personal/configuracion',
    name: 'configuracion-personal',
    component: () => import('../views/ConfiguracionPersonalView.vue'),
    meta: { requiresAuth: true, requiresHogar: true },
  },
  {
    path: '/personal/tarjetas',
    name: 'tarjetas',
    component: () => import('../views/TarjetasView.vue'),
    meta: { requiresAuth: true, requiresHogar: true },
  },
  {
    // Configuración del hogar: vive dentro de Hogar (?tab=miembros, conceptos…).
    path: '/hogar/configuracion',
    name: 'configuracion-hogar',
    component: () => import('../views/ConfiguracionHogarView.vue'),
    meta: { requiresAuth: true, requiresHogar: true },
  },
  {
    // Cuenta: perfil, seguridad y exportar (?tab=seguridad, exportar).
    path: '/cuenta',
    name: 'cuenta',
    component: () => import('../views/CuentaView.vue'),
    meta: { requiresAuth: true, requiresHogar: true },
  },
  {
    // Antes todo estaba en /settings: los enlaces viejos (notificaciones,
    // marcadores) llevan a donde quedó cada pestaña.
    path: '/settings',
    name: 'settings',
    redirect: (to) => {
      const tab = to.query.tab;
      if (tab === 'cuenta') return { name: 'cuenta', query: { tab: 'seguridad' } };
      if (tab === 'exportar') return { name: 'cuenta', query: { tab: 'exportar' } };
      return { name: 'configuracion-hogar', query: tab ? { tab } : {} };
    },
  },
  {
    path: '/hogar',
    name: 'panel-hogar',
    component: () => import('../views/PanelHogarView.vue'),
    meta: { requiresAuth: true, requiresHogar: true },
  },
  {
    // Cada parte del hogar en su página (/hogar/cuentas#cuenta-<id>, /hogar/gastos?registrar=variable…).
    path: '/hogar/:seccion(cuentas|gastos|topes|metas|informe|actividad)',
    name: 'hogar-seccion',
    component: () => import('../views/HogarSeccionView.vue'),
    meta: { requiresAuth: true, requiresHogar: true },
  },
  {
    // Patrimonio: préstamos e inversiones (?vista=inversiones).
    path: '/patrimonio',
    name: 'patrimonio',
    component: () => import('../views/PrestamosView.vue'),
    meta: { requiresAuth: true, requiresHogar: true },
  },
  { path: '/prestamos', redirect: '/patrimonio' },
  {
    path: '/notificaciones',
    name: 'notificaciones',
    component: () => import('../views/NotificacionesView.vue'),
    meta: { requiresAuth: true, requiresHogar: true },
  },
  {
    path: '/cuadres',
    name: 'cuadres',
    component: () => import('../views/CuadresView.vue'),
    meta: { requiresAuth: true, requiresHogar: true },
  },
  // Enlaces viejos de antes de los cuadres abiertos.
  { path: '/cortes', redirect: '/cuadres' },
];

export const router = createRouter({
  history: createWebHistory(),
  routes,
});

router.beforeEach(async (to) => {
  const auth = useAuthStore();

  if (!auth.ready) {
    await auth.fetchMe();
  }

  if (to.meta.guest && auth.isAuthenticated) {
    return auth.hasHogar ? { name: 'inicio' } : { name: 'onboarding' };
  }

  if (to.meta.requiresAuth && !auth.isAuthenticated) {
    return { name: 'login' };
  }

  if (to.meta.requiresHogar && auth.isAuthenticated && !auth.hasHogar) {
    return { name: 'onboarding' };
  }

  if (to.name === 'onboarding' && auth.hasHogar) {
    return { name: 'inicio' };
  }

  // Enlaces de antes de separar Hogar en páginas (avisos y notificaciones).
  if (to.name === 'panel-hogar') {
    if (to.hash.startsWith('#cuenta-')) return { name: 'hogar-seccion', params: { seccion: 'cuentas' }, hash: to.hash };
    if (to.hash.startsWith('#gasto-hogar-') || to.hash.startsWith('#compra-hogar-')) {
      return { name: 'hogar-seccion', params: { seccion: 'gastos' }, hash: to.hash };
    }
    if (to.query.registrar === 'variable') return { name: 'hogar-seccion', params: { seccion: 'gastos' }, query: { registrar: 'variable' } };
  }

  return true;
});
