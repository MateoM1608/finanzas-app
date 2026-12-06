<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { listarMovimientos } from '../../../api/movimientosPersonales.js';
import { listarCategorias } from '../../../api/categoriasPersonales.js';
import { listarMetodosPago } from '../../../api/metodosPagoPersonales.js';
import { extractErrorMessage } from '../../../api/client.js';
import { formatCurrency, formatDate, formatUsd, hoyISO } from '../../../utils/format.js';
import { registro, abrirRegistro } from '../../../stores/registro.js';
import { tituloMovimiento } from '../../../utils/movimientos.js';
import AppModal from '../../AppModal.vue';
import AlertError from '../../AlertError.vue';
import AppIcon from '../../AppIcon.vue';
import ExportarDatos from '../../ExportarDatos.vue';
import MovimientoDetalle from './MovimientoDetalle.vue';
import { iconoDeMovimiento, etiquetaGasto, etiquetaDia, detalleFila, tituloFila } from './movimientosLista.js';
import { useOcultarSaldos } from '../../../composables/useOcultarSaldos.js';
import { useAncla } from '../../../composables/useAncla.js';

/**
 * Pestaña Movimientos del Panel personal: la caja (lo que entró y salió de
 * tus cuentas) por día, de a 30 filas; al llegar al final carga más. La
 * búsqueda, los filtros y los totales los resuelve el backend sobre todo el
 * historial (GET /api/movimientos-personales).
 */
const POR_PAGINA = 30;
const route = useRoute();
const router = useRouter();
const { oculto } = useOcultarSaldos();
const monto = (v) => (oculto.value ? '••••' : formatCurrency(v));

const filas = ref([]);
const total = ref(0);
const totales = ref({ entradas: 0, salidas: 0 });
const siguiente = ref(null);
const cargando = ref(true);
const cargandoMas = ref(false);
const error = ref('');
const categorias = ref([]);
const metodos = ref([]);

const tipo = ref('todos');
const busqueda = ref('');
const filtroCategoria = ref('');
const filtroCuenta = ref('');
const filtroDesde = ref(typeof route.query.desde === 'string' ? route.query.desde : '');
const filtroHasta = ref(typeof route.query.hasta === 'string' ? route.query.hasta : '');
const mostrarFiltros = ref(false);
const buscando = ref(Boolean(busqueda.value));
const exportando = ref(false);
const detalle = ref(null);
const verProgramados = ref(false);

const cantidadFiltros = computed(() => [filtroCategoria.value, filtroCuenta.value, filtroDesde.value || filtroHasta.value].filter(Boolean).length);
const hayFiltro = computed(() => Boolean(busqueda.value.trim()) || cantidadFiltros.value > 0);

function parametros() {
  return {
    tipo: tipo.value,
    q: busqueda.value.trim(),
    categoriaId: filtroCategoria.value,
    metodoPagoId: filtroCuenta.value,
    desde: filtroDesde.value,
    hasta: filtroHasta.value,
    limite: POR_PAGINA,
  };
}

let consulta = 0;
async function cargar({ incluir } = {}) {
  const id = ++consulta;
  error.value = '';
  try {
    const r = await listarMovimientos({ ...parametros(), incluir });
    if (id !== consulta) return null;
    filas.value = r.filas;
    total.value = r.total;
    totales.value = r.totales;
    siguiente.value = r.siguiente;
    return r;
  } catch (e) {
    if (id === consulta) error.value = extractErrorMessage(e);
    return null;
  } finally {
    if (id === consulta) cargando.value = false;
  }
}

async function cargarMas() {
  if (!siguiente.value || cargandoMas.value) return;
  cargandoMas.value = true;
  const id = consulta;
  try {
    const r = await listarMovimientos({ ...parametros(), cursor: siguiente.value });
    if (id !== consulta) return;
    filas.value = [...filas.value, ...r.filas];
    siguiente.value = r.siguiente;
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    cargandoMas.value = false;
  }
}

// Al cambiar el tipo o un filtro se vuelve a la primera página; la búsqueda
// espera a que se deje de escribir.
let espera = null;
watch([tipo, filtroCategoria, filtroCuenta, filtroDesde, filtroHasta], () => cargar());
watch(busqueda, () => {
  clearTimeout(espera);
  espera = setTimeout(() => cargar(), 300);
});
watch(() => registro.version, () => cargar());
// Un enlace con fechas (/movimientos?desde=&hasta=) con el panel ya abierto.
watch(
  () => [route.query.desde, route.query.hasta],
  ([desde, hasta]) => {
    if (typeof desde !== 'string' && typeof hasta !== 'string') return;
    tipo.value = 'todos';
    filtroDesde.value = typeof desde === 'string' ? desde : '';
    filtroHasta.value = typeof hasta === 'string' ? hasta : '';
  },
);

// Cargar más al acercarse al final de la lista.
const centinela = ref(null);
let observador = null;
onMounted(async () => {
  // Con un enlace a un movimiento (#gasto-<id>), useAncla carga hasta él.
  if (!/^#(gasto|ingreso)-/.test(route.hash || '')) cargar();
  listarCategorias().then((c) => (categorias.value = c)).catch(() => {});
  listarMetodosPago().then((m) => (metodos.value = m)).catch(() => {});
  observador = new IntersectionObserver((entradas) => entradas.some((e) => e.isIntersecting) && cargarMas(), { rootMargin: '600px 0px' });
  if (centinela.value) observador.observe(centinela.value);
});
onBeforeUnmount(() => observador?.disconnect());
watch(centinela, (el, anterior) => {
  if (anterior) observador?.unobserve(anterior);
  if (el) observador?.observe(el);
});

// "Ir" desde Para pagar o una notificación: /personal#gasto-<id> (o #ingreso-<id>).
// Se quitan los filtros y la primera página llega hasta ese movimiento.
useAncla(async (hash) => {
  const m = /^#(gasto|ingreso)-(.+)$/.exec(hash);
  if (!m) return null;
  tipo.value = 'todos';
  busqueda.value = '';
  filtroCategoria.value = '';
  filtroCuenta.value = '';
  filtroDesde.value = '';
  filtroHasta.value = '';
  await nextTick();
  const r = await cargar({ incluir: `${m[1]}:${m[2]}` });
  verProgramados.value = true;
  // El encabezado y los avisos terminan de cargar después y empujan la
  // lista: se vuelve a centrar la fila cuando todo quedó quieto.
  if (r?.ancla) setTimeout(() => document.getElementById(r.ancla)?.scrollIntoView({ block: 'center' }), 1200);
  return r?.ancla ?? null;
}, () => true);

// Lo que tiene fecha futura (gastos programados, ingresos esperados) va
// aparte arriba, plegado: la lista empieza por hoy.
const hoy = hoyISO();
const programados = computed(() => filas.value.filter((f) => String(f.mov.fecha).slice(0, 10) > hoy));
const grupos = computed(() => {
  const res = [];
  for (const fila of filas.value) {
    const dia = String(fila.mov.fecha).slice(0, 10);
    if (dia > hoy) continue;
    let g = res[res.length - 1];
    if (!g || g.dia !== dia) {
      g = { dia, etiqueta: etiquetaDia(dia), filas: [], neto: 0 };
      res.push(g);
    }
    g.filas.push(fila);
    if (fila.tipo === 'ingreso') g.neto += fila.mov.estado === 'recibido' ? fila.mov.monto : 0;
    else if (fila.tipo === 'gasto') g.neto -= fila.mov.estado === 'pagado' ? fila.mov.monto : 0;
  }
  return res;
});

const RANGOS = [
  { id: 'mes', texto: 'Este mes' },
  { id: 'mesAnterior', texto: 'Mes anterior' },
  { id: '30dias', texto: 'Últimos 30 días' },
  { id: 'todo', texto: 'Todo' },
];
const isoDe = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function aplicarRango(id) {
  const h = new Date();
  if (id === 'mes') [filtroDesde.value, filtroHasta.value] = [isoDe(new Date(h.getFullYear(), h.getMonth(), 1)), isoDe(new Date(h.getFullYear(), h.getMonth() + 1, 0))];
  else if (id === 'mesAnterior') [filtroDesde.value, filtroHasta.value] = [isoDe(new Date(h.getFullYear(), h.getMonth() - 1, 1)), isoDe(new Date(h.getFullYear(), h.getMonth(), 0))];
  else if (id === '30dias') [filtroDesde.value, filtroHasta.value] = [isoDe(new Date(h.getFullYear(), h.getMonth(), h.getDate() - 29)), isoDe(h)];
  else [filtroDesde.value, filtroHasta.value] = ['', ''];
}
function limpiarFiltros() {
  busqueda.value = '';
  filtroCategoria.value = '';
  filtroCuenta.value = '';
  aplicarRango('todo');
  // Que un enlace con fechas no vuelva a filtrar al recargar.
  if (route.query.desde || route.query.hasta) router.replace({ query: { ...route.query, desde: undefined, hasta: undefined } });
}
function cerrarBusqueda() {
  busqueda.value = '';
  buscando.value = false;
}
const campoBusqueda = ref(null);
async function abrirBusqueda() {
  buscando.value = true;
  await nextTick();
  campoBusqueda.value?.focus();
}

/** Rango del filtro, para que Análisis pueda pedir "los movimientos de este ciclo". */
function filtrarRango(desde, hasta) {
  filtroDesde.value = desde ?? '';
  filtroHasta.value = hasta ?? '';
}
defineExpose({ filtrarRango, abrirBusqueda });
</script>

<template>
  <div>
    <!-- Buscar, filtrar y tipo -->
    <div class="flex items-center gap-2">
      <div v-if="buscando" class="relative min-w-0 flex-1">
        <AppIcon name="search" class="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-tertiary" />
        <label class="sr-only" for="mov-buscar">Buscar movimientos</label>
        <input
          id="mov-buscar"
          ref="campoBusqueda"
          v-model="busqueda"
          type="search"
          class="field !pl-10 !pr-10"
          placeholder="Mercado, Nequi, 45000…"
          autocomplete="off"
          @keydown.esc="cerrarBusqueda"
        />
        <button type="button" class="btn-icon absolute right-1 top-1/2 -translate-y-1/2 !p-1.5" aria-label="Cerrar búsqueda" @click="cerrarBusqueda">
          <AppIcon name="x" class="h-4 w-4" />
        </button>
      </div>
      <div v-else class="flex min-w-0 flex-1 gap-1.5 overflow-x-auto no-scrollbar" role="tablist" aria-label="Tipo de movimiento">
        <button
          v-for="t in [
            { id: 'todos', texto: 'Todos' },
            { id: 'gastos', texto: 'Gastos' },
            { id: 'ingresos', texto: 'Ingresos' },
            { id: 'compras', texto: 'A cuotas' },
          ]"
          :key="t.id"
          type="button"
          role="tab"
          class="chip"
          :class="{ 'chip-active': tipo === t.id }"
          :aria-selected="tipo === t.id"
          @click="tipo = t.id"
        >
          {{ t.texto }}
        </button>
      </div>
      <button v-if="!buscando" type="button" class="btn-icon-boxed" aria-label="Buscar" @click="abrirBusqueda">
        <AppIcon name="search" class="h-[18px] w-[18px]" />
      </button>
      <button
        type="button"
        class="btn-icon-boxed relative"
        :aria-label="cantidadFiltros ? `Filtros (${cantidadFiltros} ${cantidadFiltros === 1 ? 'activo' : 'activos'})` : 'Filtros'"
        @click="mostrarFiltros = true"
      >
        <AppIcon name="sliders" class="h-[18px] w-[18px]" />
        <span v-if="cantidadFiltros" class="absolute -right-1 -top-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-accent px-1 text-[11px] font-bold text-accent-on">{{ cantidadFiltros }}</span>
      </button>
    </div>

    <!-- Totales del filtro -->
    <div class="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-1 text-[13px]">
      <p v-if="!cargando && tipo !== 'compras'" class="text-ink-tertiary">
        <span v-if="tipo !== 'gastos'">Entró <span class="font-semibold text-positive">+{{ monto(totales.entradas) }}</span></span>
        <span v-if="tipo === 'todos'" class="mx-1.5" aria-hidden="true">·</span>
        <span v-if="tipo !== 'ingresos'">Salió <span class="font-semibold text-ink-secondary">−{{ monto(totales.salidas) }}</span></span>
      </p>
      <p v-if="hayFiltro" class="flex items-center gap-2 text-ink-tertiary">
        <span>{{ total }} {{ total === 1 ? 'movimiento' : 'movimientos' }}</span>
        <span v-if="filtroDesde || filtroHasta" class="badge-neutral">{{ filtroDesde ? formatDate(filtroDesde) : 'Inicio' }} – {{ filtroHasta ? formatDate(filtroHasta) : 'hoy' }}</span>
        <button type="button" class="font-semibold text-accent hover:underline" @click="limpiarFiltros">Quitar filtros</button>
      </p>
    </div>

    <AlertError v-if="!detalle" class="mt-3" :message="error" />

    <div v-if="cargando" class="mt-3 space-y-1" aria-busy="true">
      <div v-for="n in 8" :key="n" class="flex items-center gap-3 px-1 py-2.5">
        <div class="h-10 w-10 shrink-0 animate-pulse rounded-full bg-surface-sunken" />
        <div class="flex-1 space-y-1.5">
          <div class="h-3.5 w-2/5 animate-pulse rounded bg-surface-sunken" />
          <div class="h-3 w-1/3 animate-pulse rounded bg-surface-sunken" />
        </div>
        <div class="h-3.5 w-16 animate-pulse rounded bg-surface-sunken" />
      </div>
    </div>

    <template v-else>
      <div v-if="!filas.length" class="empty py-12">
        <AppIcon :name="tipo === 'compras' ? 'calendar' : 'receipt'" class="mx-auto mb-2 h-6 w-6" />
        <template v-if="hayFiltro">Nada coincide con la búsqueda o los filtros.</template>
        <template v-else-if="tipo === 'compras'">No tienes compras a cuotas.</template>
        <template v-else>Aún no tienes movimientos.</template>
        <div v-if="!hayFiltro && tipo !== 'compras'" class="mt-4">
          <button type="button" class="btn-secondary btn-sm" @click="abrirRegistro(tipo === 'ingresos' ? 'ingreso' : 'gasto')">
            <AppIcon name="plus" class="h-3.5 w-3.5" /> Registrar
          </button>
        </div>
      </div>

      <!-- Programados (fecha futura), plegados -->
      <section v-if="programados.length" class="mt-2">
        <button
          type="button"
          class="flex w-full items-center justify-between gap-3 rounded-xl px-1 py-2.5 text-left"
          :aria-expanded="verProgramados"
          @click="verProgramados = !verProgramados"
        >
          <span class="flex items-center gap-2 text-[13px] font-bold text-ink-primary">
            <AppIcon name="clock" class="h-4 w-4 text-ink-tertiary" />
            Programados
            <span class="badge-neutral">{{ programados.length }}</span>
          </span>
          <AppIcon name="chevronDown" class="h-4 w-4 text-ink-tertiary transition-transform" :class="{ 'rotate-180': verProgramados }" />
        </button>
        <ul v-if="verProgramados" class="divide-y divide-border/70">
          <li v-for="fila in programados" :id="`${fila.tipo}-${fila.mov.id}`" :key="`${fila.tipo}-${fila.mov.id}`">
            <button type="button" class="fila-mov" @click="detalle = fila">
              <span class="icono-mov" :class="fila.tipo === 'ingreso' ? 'bg-positive/10 text-positive' : 'bg-surface-sunken text-ink-secondary'">
                <AppIcon :name="iconoDeMovimiento(fila.tipo, fila.mov)" class="h-[18px] w-[18px]" />
              </span>
              <span class="min-w-0 flex-1">
                <span class="block truncate text-[15px] font-semibold text-ink-primary">{{ tituloFila(fila, tituloMovimiento) }}</span>
                <span class="block truncate text-[13px] text-ink-tertiary">{{ etiquetaDia(String(fila.mov.fecha).slice(0, 10)) }} · {{ detalleFila(fila) }}</span>
              </span>
              <span class="shrink-0 text-right">
                <span class="block text-[15px] font-bold" :class="fila.tipo === 'ingreso' ? 'text-positive' : 'text-ink-primary'">{{ fila.tipo === 'ingreso' ? '+' : '−' }}{{ monto(fila.mov.monto) }}</span>
                <span v-if="fila.mov.estado === 'pendiente'" class="badge-warning mt-0.5 inline-block">Pendiente</span>
              </span>
            </button>
          </li>
        </ul>
      </section>

      <!-- Por día -->
      <section v-for="grupo in grupos" :key="grupo.dia" :aria-label="grupo.etiqueta" class="mt-1">
        <h3 class="flex items-baseline justify-between gap-3 px-1 pb-1 pt-4">
          <span class="text-[13px] font-bold text-ink-primary">{{ grupo.etiqueta }}</span>
          <span v-if="grupo.neto" class="text-xs font-semibold text-ink-tertiary">{{ grupo.neto > 0 ? '+' : '−' }}{{ monto(Math.abs(grupo.neto)) }}</span>
        </h3>
        <ul class="divide-y divide-border/70">
          <li v-for="fila in grupo.filas" :id="`${fila.tipo}-${fila.mov.id}`" :key="`${fila.tipo}-${fila.mov.id}`">
            <!-- Compra a cuotas: una fila con su avance -->
            <button v-if="fila.tipo === 'grupo'" type="button" class="fila-mov !items-start" @click="detalle = fila">
              <span class="icono-mov bg-surface-sunken text-ink-secondary">
                <AppIcon :name="iconoDeMovimiento(fila.tipo, fila.mov)" class="h-[18px] w-[18px]" />
              </span>
              <span class="min-w-0 flex-1">
                <span class="flex items-baseline justify-between gap-3">
                  <span class="truncate text-[15px] font-semibold text-ink-primary">{{ fila.mov.descripcion }}</span>
                  <span class="shrink-0 text-[15px] font-bold text-ink-primary">−{{ monto(fila.mov.monto) }}</span>
                </span>
                <span class="mt-0.5 flex items-center justify-between gap-3 text-[13px] text-ink-tertiary">
                  <span class="truncate">{{ detalleFila(fila) }}</span>
                  <span v-if="fila.mov.completa" class="badge-positive shrink-0">Pagado</span>
                  <span v-else class="shrink-0">Faltan {{ monto(fila.mov.pendiente) }}</span>
                </span>
                <span class="mt-2 block h-1.5 overflow-hidden rounded-full bg-surface-sunken" role="progressbar" :aria-valuenow="fila.mov.porcentaje" aria-valuemin="0" aria-valuemax="100" :aria-label="`${fila.mov.porcentaje} % pagado`">
                  <span class="block h-full rounded-full" :class="fila.mov.completa ? 'bg-positive' : 'bg-accent'" :style="{ width: `${fila.mov.porcentaje}%` }" />
                </span>
              </span>
            </button>
            <button v-else type="button" class="fila-mov" @click="detalle = fila">
              <span class="icono-mov" :class="fila.tipo === 'ingreso' ? 'bg-positive/10 text-positive' : 'bg-surface-sunken text-ink-secondary'">
                <AppIcon :name="iconoDeMovimiento(fila.tipo, fila.mov)" class="h-[18px] w-[18px]" />
              </span>
              <span class="min-w-0 flex-1">
                <span class="block truncate text-[15px] font-semibold text-ink-primary">{{ tituloFila(fila, tituloMovimiento) }}</span>
                <span class="block truncate text-[13px] text-ink-tertiary">{{ detalleFila(fila) }}</span>
              </span>
              <span class="shrink-0 text-right">
                <span class="block text-[15px] font-bold" :class="fila.tipo === 'ingreso' ? 'text-positive' : 'text-ink-primary'">
                  {{ fila.tipo === 'ingreso' ? '+' : '−' }}{{ monto(fila.mov.monto) }}
                </span>
                <span v-if="fila.mov.montoUsd" class="block text-xs text-ink-tertiary">{{ formatUsd(fila.mov.montoUsd) }}</span>
                <span v-if="fila.tipo === 'gasto' && etiquetaGasto(fila.mov).texto !== 'Pagado'" class="mt-0.5 inline-block" :class="etiquetaGasto(fila.mov).clase">{{ etiquetaGasto(fila.mov).texto }}</span>
                <span v-else-if="fila.tipo === 'ingreso' && fila.mov.estado === 'pendiente'" class="badge-warning mt-0.5 inline-block">Pendiente</span>
              </span>
            </button>
          </li>
        </ul>
      </section>

      <div ref="centinela" class="h-px" aria-hidden="true" />
      <div v-if="cargandoMas" class="flex items-center justify-center gap-2 py-5 text-[13px] text-ink-tertiary" role="status">
        <span class="h-4 w-4 animate-spin rounded-full border-2 border-accent border-t-transparent" /> Cargando más movimientos…
      </div>
      <div v-else-if="siguiente" class="py-4 text-center">
        <button type="button" class="btn-ghost btn-sm" @click="cargarMas">Ver más</button>
      </div>
      <p v-else-if="filas.length > POR_PAGINA" class="py-5 text-center text-[13px] text-ink-tertiary">Eso es todo.</p>

      <div class="mt-2 flex justify-center">
        <button type="button" class="btn-ghost btn-sm" @click="exportando = true">
          <AppIcon name="arrowUpRight" class="h-4 w-4" /> Exportar a Excel o CSV
        </button>
      </div>
    </template>

    <!-- Filtros -->
    <AppModal v-if="mostrarFiltros" title="Filtrar movimientos" @close="mostrarFiltros = false">
      <div class="space-y-5">
        <div>
          <p class="label">Período</p>
          <div class="flex flex-wrap gap-2">
            <button v-for="r in RANGOS" :key="r.id" type="button" class="btn-secondary btn-sm" @click="aplicarRango(r.id)">{{ r.texto }}</button>
          </div>
          <div class="mt-3 grid grid-cols-2 gap-3">
            <div>
              <label class="label" for="mov-desde">Desde</label>
              <input id="mov-desde" v-model="filtroDesde" type="date" class="field" />
            </div>
            <div>
              <label class="label" for="mov-hasta">Hasta</label>
              <input id="mov-hasta" v-model="filtroHasta" type="date" class="field" />
            </div>
          </div>
        </div>
        <div>
          <label class="label" for="mov-categoria">Categoría</label>
          <select id="mov-categoria" v-model="filtroCategoria" class="field">
            <option value="">Todas</option>
            <option value="sin">Sin categoría</option>
            <option v-for="c in categorias" :key="c.id" :value="c.id">{{ c.nombre }}</option>
          </select>
        </div>
        <div>
          <label class="label" for="mov-cuenta">Cuenta o tarjeta</label>
          <select id="mov-cuenta" v-model="filtroCuenta" class="field">
            <option value="">Todas</option>
            <option value="sin">Sin cuenta</option>
            <option v-for="m in metodos" :key="m.id" :value="m.id">{{ m.nombre }}</option>
          </select>
        </div>
        <div class="flex justify-between gap-2 pt-1">
          <button type="button" class="btn-ghost" @click="limpiarFiltros">Quitar filtros</button>
          <button type="button" class="btn-primary" @click="mostrarFiltros = false">Ver {{ total }}</button>
        </div>
      </div>
    </AppModal>

    <MovimientoDetalle v-if="detalle" :fila="detalle" :categorias="categorias" :metodos="metodos" @cerrar="detalle = null" @cambio="cargar()" />

    <AppModal v-if="exportando" title="Exportar" @close="exportando = false">
      <ExportarDatos :desde-inicial="filtroDesde" :hasta-inicial="filtroHasta" />
    </AppModal>
  </div>
</template>

<style scoped>
.fila-mov {
  @apply flex w-full items-center gap-3 rounded-xl px-1 py-2.5 text-left transition-colors hover:bg-surface-hover focus-visible:bg-surface-hover focus-visible:outline-none;
}
.icono-mov {
  @apply grid h-10 w-10 shrink-0 place-items-center rounded-full;
}
</style>
