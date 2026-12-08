<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, extractErrorMessage } from '../../../api/client.js';
import { listarCategoriasHogar } from '../../../api/categoriasHogar.js';
import { listarMiembros } from '../../../api/hogares.js';
import { formatCurrency, formatDate, hoyISO } from '../../../utils/format.js';
import { useAuthStore } from '../../../stores/auth.js';
import { iconoCategoria } from '../../../utils/movimientos.js';
import { useAncla } from '../../../composables/useAncla.js';
import { useOcultarSaldos } from '../../../composables/useOcultarSaldos.js';
import { etiquetaDia } from '../../personal/panel/movimientosLista.js';
import AppModal from '../../AppModal.vue';
import AlertError from '../../AlertError.vue';
import AppIcon from '../../AppIcon.vue';
import PanelVariablesSection from '../PanelVariablesSection.vue';
import { obtenerGastoVariable } from '../../../api/gastosVariables.js';
import { obtenerCuotaCuenta } from '../../../api/cuentasHogar.js';

/**
 * Pestaña Gastos del Panel del hogar: todo lo que gastó el hogar —gastos
 * variables, compras a cuotas y cuentas fijas pagadas— por día, de a 30
 * filas (GET /api/movimientos-hogar). Cada fila dice quién pagó y tu parte.
 * Agregar, editar, borrar y "Lo pagué" usan los formularios de siempre
 * (PanelVariablesSection en modo solo formulario).
 */
const POR_PAGINA = 30;
const route = useRoute();
const auth = useAuthStore();
const yo = computed(() => auth.usuario?.id);
const { oculto } = useOcultarSaldos();
const monto = (v) => (oculto.value ? '••••' : formatCurrency(v));

const filas = ref([]);
const total = ref(0);
const totales = ref({ gastado: 0, miParte: 0 });
const siguiente = ref(null);
const cargando = ref(true);
const cargandoMas = ref(false);
const error = ref('');
const categorias = ref([]);
const miembros = ref([]);

const tipo = ref('todos');
const busqueda = ref('');
const buscando = ref(false);
const filtroCategoria = ref('');
const filtroPagador = ref('');
const filtroDesde = ref('');
const filtroHasta = ref('');
const mostrarFiltros = ref(false);
const detalle = ref(null);
const formulario = ref(null);

const cantidadFiltros = computed(() => [filtroCategoria.value, filtroPagador.value, filtroDesde.value || filtroHasta.value].filter(Boolean).length);
const hayFiltro = computed(() => Boolean(busqueda.value.trim()) || cantidadFiltros.value > 0);

function parametros() {
  const p = { tipo: tipo.value, q: busqueda.value.trim(), categoriaId: filtroCategoria.value, pagoUsuarioId: filtroPagador.value, desde: filtroDesde.value, hasta: filtroHasta.value, limite: POR_PAGINA };
  return Object.fromEntries(Object.entries(p).filter(([, v]) => v !== '' && v != null));
}
const pedir = (extra = {}) => api.get('/api/movimientos-hogar', { params: { ...parametros(), ...extra } }).then((r) => r.data);

let consulta = 0;
async function cargar({ incluir } = {}) {
  const id = ++consulta;
  error.value = '';
  try {
    const r = await pedir(incluir ? { incluir } : {});
    if (id !== consulta) return null;
    filas.value = r.filas;
    total.value = r.total;
    totales.value = r.totales;
    siguiente.value = r.siguiente;
    // El detalle abierto se refresca con lo recién guardado.
    if (detalle.value) detalle.value = r.filas.find((f) => f.tipo === detalle.value.tipo && f.id === detalle.value.id) ?? null;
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
    const r = await pedir({ cursor: siguiente.value });
    if (id !== consulta) return;
    filas.value = [...filas.value, ...r.filas];
    siguiente.value = r.siguiente;
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    cargandoMas.value = false;
  }
}

let espera = null;
watch([tipo, filtroCategoria, filtroPagador, filtroDesde, filtroHasta], () => cargar());
watch(busqueda, () => {
  clearTimeout(espera);
  espera = setTimeout(() => cargar(), 300);
});

const centinela = ref(null);
let observador = null;
onMounted(() => {
  if (!/^#(gasto|compra)-hogar-|^#cuenta-hogar-/.test(route.hash || '')) cargar();
  listarCategoriasHogar().then((c) => (categorias.value = c)).catch(() => {});
  listarMiembros().then((m) => (miembros.value = m)).catch(() => {});
  observador = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && cargarMas(), { rootMargin: '600px 0px' });
  if (centinela.value) observador.observe(centinela.value);
});
onBeforeUnmount(() => observador?.disconnect());
watch(centinela, (el, ant) => {
  if (ant) observador?.unobserve(ant);
  if (el) observador?.observe(el);
});

// Enlaces de avisos y notificaciones: /hogar#gasto-hogar-<id> o #compra-hogar-<id>.
useAncla(async (hash) => {
  const m = /^#(gasto|compra|cuenta)-hogar-(.+)$/.exec(hash);
  if (!m) return null;
  tipo.value = 'todos';
  busqueda.value = '';
  filtroCategoria.value = '';
  filtroPagador.value = '';
  filtroDesde.value = '';
  filtroHasta.value = '';
  await nextTick();
  const r = await cargar({ incluir: `${m[1]}:${m[2]}` });
  if (r?.ancla) setTimeout(() => document.getElementById(r.ancla)?.scrollIntoView({ block: 'center' }), 1200);
  return r?.ancla ?? null;
}, () => true);

/** Tras guardar algo en los formularios: recargar la lista (y avisar al panel). */
const emit = defineEmits(['cambio']);
function onCambio() {
  cargar();
  emit('cambio');
}

const hoy = hoyISO();
const grupos = computed(() => {
  const res = [];
  for (const fila of filas.value) {
    const d = String(fila.fecha).slice(0, 10);
    let g = res[res.length - 1];
    if (!g || g.dia !== d) {
      g = { dia: d, etiqueta: d > hoy ? `${etiquetaDia(d)} · programado` : etiquetaDia(d), filas: [] };
      res.push(g);
    }
    g.filas.push(fila);
  }
  return res;
});

const ESTADOS = {
  pagado: { texto: 'Sin cuadrar', clase: 'badge-warning' },
  en_cuadre: { texto: 'En cuadre', clase: 'badge-neutral' },
  en_tarjeta: { texto: 'En la tarjeta', clase: 'badge-accent' },
};
function icono(f) {
  if (f.tipo === 'cuenta') return iconoCategoria(f.categoria?.nombre) ?? 'repeat';
  if (f.tipo === 'compra') return iconoCategoria(f.categoria?.nombre) ?? 'calendar';
  return iconoCategoria(f.categoria?.nombre ?? f.titulo) ?? 'receipt';
}
function quienPago(f) {
  if (f.tipo === 'cuenta' && f.pagoAutomatico) return `Se pagó sola · ${f.pagador?.nombre?.split(' ')[0] ?? ''}`;
  if (!f.pagador) return '';
  return f.pagador.id === yo.value ? 'Pagaste tú' : `Pagó ${f.pagador.nombre.split(' ')[0]}`;
}

// --- Detalle ---
const puedeEditar = computed(() => Boolean(auth.usuario?.esAdmin || auth.usuario?.puedeEditarGastos));
const cuotasCompra = computed(() => (detalle.value?.tipo === 'compra' ? detalle.value.registro.cuotas : []));
function editar() {
  const f = detalle.value;
  detalle.value = null;
  if (f.tipo === 'gasto') formulario.value?.abrirEdicion(f.registro);
  else if (f.tipo === 'cuenta') formulario.value?.abrirEdicionCuenta(f.registro);
  else if (f.tipo === 'compra') formulario.value?.abrirEdicionCompra(f.registro);
}
// Una cuota de una compra se edita sola, en la misma ventana.
function editarCuota(q) {
  const compra = detalle.value.registro;
  detalle.value = null;
  formulario.value?.abrirEdicion({ ...q, compra: { id: compra.id, numeroCuotas: compra.numeroCuotas } });
}

// Desde Movimientos (el pago de un gasto del hogar): /hogar?editar=gasto:<id> o cuenta:<id>
// abre su edición aquí, con la regla del hogar.
const router = useRouter();
watch(
  () => route.query.editar,
  async (pedido) => {
    if (!pedido) return;
    const [clase, id] = String(pedido).split(':');
    router.replace({ query: { ...route.query, editar: undefined } });
    await nextTick();
    try {
      if (clase === 'cuenta') formulario.value?.abrirEdicionCuenta(await obtenerCuotaCuenta(id));
      else formulario.value?.abrirEdicion(await obtenerGastoVariable(id));
    } catch (e) {
      error.value = extractErrorMessage(e);
    }
  },
  { immediate: true },
);
async function eliminar() {
  const f = detalle.value;
  const ok = f.tipo === 'gasto' ? await formulario.value?.onEliminar(f.registro) : await formulario.value?.onEliminarCompra(f.registro);
  if (ok) detalle.value = null;
}
async function pagarCuota(q) {
  const compra = detalle.value?.registro ?? {};
  await formulario.value?.onPagarCuota({
    ...q,
    compraId: q.compraId ?? compra.id,
    pagoUsuarioId: q.pagoUsuarioId ?? compra.pagoUsuarioId,
    item: q.item ?? detalle.value?.titulo ?? '',
  });
}
async function deshacerCuota(q) {
  await formulario.value?.onDeshacerPagoCuota({ ...q, item: detalle.value?.titulo ?? '' });
}

const RANGOS = [
  { id: 'mes', texto: 'Este mes' },
  { id: 'mesAnterior', texto: 'Mes anterior' },
  { id: 'todo', texto: 'Todo' },
];
const isoDe = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function aplicarRango(id) {
  const h = new Date();
  if (id === 'mes') [filtroDesde.value, filtroHasta.value] = [isoDe(new Date(h.getFullYear(), h.getMonth(), 1)), isoDe(new Date(h.getFullYear(), h.getMonth() + 1, 0))];
  else if (id === 'mesAnterior') [filtroDesde.value, filtroHasta.value] = [isoDe(new Date(h.getFullYear(), h.getMonth() - 1, 1)), isoDe(new Date(h.getFullYear(), h.getMonth(), 0))];
  else [filtroDesde.value, filtroHasta.value] = ['', ''];
}
function limpiarFiltros() {
  busqueda.value = '';
  filtroCategoria.value = '';
  filtroPagador.value = '';
  aplicarRango('todo');
}
const campoBusqueda = ref(null);
async function abrirBusqueda() {
  buscando.value = true;
  await nextTick();
  campoBusqueda.value?.focus();
}
function cerrarBusqueda() {
  busqueda.value = '';
  buscando.value = false;
}
defineExpose({ recargar: cargar, agregar: () => formulario.value?.abrirNuevo() });
</script>

<template>
  <div>
    <div class="flex items-center gap-2">
      <div v-if="buscando" class="relative min-w-0 flex-1">
        <AppIcon name="search" class="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-tertiary" />
        <label class="sr-only" for="hog-buscar">Buscar gastos del hogar</label>
        <input id="hog-buscar" ref="campoBusqueda" v-model="busqueda" type="search" class="field !pl-10 !pr-10" placeholder="Mercado, Laura, 45000…" autocomplete="off" @keydown.esc="cerrarBusqueda" />
        <button type="button" class="btn-icon absolute right-1 top-1/2 -translate-y-1/2 !p-1.5" aria-label="Cerrar búsqueda" @click="cerrarBusqueda">
          <AppIcon name="x" class="h-4 w-4" />
        </button>
      </div>
      <div v-else class="flex min-w-0 flex-1 gap-1.5 overflow-x-auto no-scrollbar" role="tablist" aria-label="Tipo de gasto">
        <button
          v-for="t in [
            { id: 'todos', texto: 'Todos' },
            { id: 'gastos', texto: 'Gastos' },
            { id: 'cuentas', texto: 'Cuentas fijas' },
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
      <button v-if="!buscando" type="button" class="btn-icon-boxed" aria-label="Buscar" @click="abrirBusqueda"><AppIcon name="search" class="h-[18px] w-[18px]" /></button>
      <button type="button" class="btn-icon-boxed relative" :aria-label="cantidadFiltros ? `Filtros (${cantidadFiltros} ${cantidadFiltros === 1 ? 'activo' : 'activos'})` : 'Filtros'" @click="mostrarFiltros = true">
        <AppIcon name="sliders" class="h-[18px] w-[18px]" />
        <span v-if="cantidadFiltros" class="absolute -right-1 -top-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-accent px-1 text-[11px] font-bold text-accent-on">{{ cantidadFiltros }}</span>
      </button>
    </div>

    <div class="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-1 text-[13px]">
      <p v-if="!cargando" class="text-ink-tertiary">
        Gastaron <span class="font-semibold text-ink-secondary">{{ monto(totales.gastado) }}</span>
        <span class="mx-1.5" aria-hidden="true">·</span>
        Tu parte <span class="font-semibold text-ink-secondary">{{ monto(totales.miParte) }}</span>
      </p>
      <p v-if="hayFiltro" class="flex items-center gap-2 text-ink-tertiary">
        <span>{{ total }} {{ total === 1 ? 'gasto' : 'gastos' }}</span>
        <button type="button" class="font-semibold text-accent hover:underline" @click="limpiarFiltros">Quitar filtros</button>
      </p>
      <button v-else-if="puedeEditar" type="button" class="flex items-center gap-1 font-bold text-accent hover:underline" @click="formulario?.abrirNuevo()">
        <AppIcon name="plus" class="h-4 w-4" /> Agregar gasto
      </button>
    </div>

    <AlertError v-if="!detalle" class="mt-3" :message="error" />

    <div v-if="cargando" class="mt-3 space-y-1" aria-busy="true">
      <div v-for="n in 8" :key="n" class="flex items-center gap-3 px-1 py-2.5">
        <div class="h-10 w-10 shrink-0 animate-pulse rounded-full bg-surface-sunken" />
        <div class="flex-1 space-y-1.5"><div class="h-3.5 w-2/5 animate-pulse rounded bg-surface-sunken" /><div class="h-3 w-1/3 animate-pulse rounded bg-surface-sunken" /></div>
        <div class="h-3.5 w-16 animate-pulse rounded bg-surface-sunken" />
      </div>
    </div>

    <template v-else>
      <div v-if="!filas.length" class="empty py-12">
        <AppIcon name="receipt" class="mx-auto mb-2 h-6 w-6" />
        <template v-if="hayFiltro">Nada coincide con la búsqueda o los filtros.</template>
        <template v-else-if="tipo === 'compras'">No hay compras a cuotas del hogar.</template>
        <template v-else-if="tipo === 'cuentas'">Ninguna cuenta fija se ha pagado todavía.</template>
        <template v-else>Aún no hay gastos del hogar.</template>
      </div>

      <section v-for="grupo in grupos" :key="grupo.dia" :aria-label="grupo.etiqueta" class="mt-1">
        <h3 class="px-1 pb-1 pt-4 text-[13px] font-bold text-ink-primary">{{ grupo.etiqueta }}</h3>
        <ul class="divide-y divide-border/70">
          <li v-for="f in grupo.filas" :id="`${f.tipo}-hogar-${f.id}`" :key="`${f.tipo}-${f.id}`">
            <button type="button" class="fila-mov" :class="{ '!items-start': f.tipo === 'compra' }" @click="detalle = f">
              <span class="icono-mov bg-surface-sunken text-ink-secondary"><AppIcon :name="icono(f)" class="h-[18px] w-[18px]" /></span>
              <span class="min-w-0 flex-1">
                <span class="flex items-baseline justify-between gap-3">
                  <span class="truncate text-[15px] font-semibold text-ink-primary">{{ f.titulo }}</span>
                  <span class="shrink-0 text-[15px] font-bold text-ink-primary">{{ monto(f.monto) }}</span>
                </span>
                <span class="mt-0.5 flex items-center justify-between gap-3 text-[13px] text-ink-tertiary">
                  <span class="truncate">
                    <template v-if="f.tipo === 'compra'">{{ f.avance.pagadas }}/{{ f.avance.total }} cuotas · </template>{{ quienPago(f) }}<template v-if="f.miParte"> · tu parte {{ monto(f.miParte) }}</template>
                  </span>
                  <span v-if="ESTADOS[f.estado]" class="shrink-0" :class="ESTADOS[f.estado].clase">{{ ESTADOS[f.estado].texto }}</span>
                  <span v-else-if="f.estado === 'completa'" class="badge-positive shrink-0">Pagada</span>
                </span>
                <span v-if="f.tipo === 'compra'" class="mt-2 block h-1.5 overflow-hidden rounded-full bg-surface-sunken" role="progressbar" :aria-valuenow="f.avance.porcentaje" aria-valuemin="0" aria-valuemax="100" :aria-label="`${f.avance.porcentaje} % pagado`">
                  <span class="block h-full rounded-full" :class="f.estado === 'completa' ? 'bg-positive' : 'bg-accent'" :style="{ width: `${f.avance.porcentaje}%` }" />
                </span>
              </span>
            </button>
          </li>
        </ul>
      </section>

      <div ref="centinela" class="h-px" aria-hidden="true" />
      <div v-if="cargandoMas" class="flex items-center justify-center gap-2 py-5 text-[13px] text-ink-tertiary" role="status">
        <span class="h-4 w-4 animate-spin rounded-full border-2 border-accent border-t-transparent" /> Cargando más gastos…
      </div>
      <div v-else-if="siguiente" class="py-4 text-center"><button type="button" class="btn-ghost btn-sm" @click="cargarMas">Ver más</button></div>
      <p v-else-if="filas.length > POR_PAGINA" class="py-5 text-center text-[13px] text-ink-tertiary">Eso es todo.</p>
    </template>

    <!-- Filtros -->
    <AppModal v-if="mostrarFiltros" title="Filtrar gastos del hogar" @close="mostrarFiltros = false">
      <div class="space-y-5">
        <div>
          <p class="label">Período</p>
          <div class="flex flex-wrap gap-2"><button v-for="r in RANGOS" :key="r.id" type="button" class="btn-secondary btn-sm" @click="aplicarRango(r.id)">{{ r.texto }}</button></div>
          <div class="mt-3 grid grid-cols-2 gap-3">
            <div><label class="label" for="hog-desde">Desde</label><input id="hog-desde" v-model="filtroDesde" type="date" class="field" /></div>
            <div><label class="label" for="hog-hasta">Hasta</label><input id="hog-hasta" v-model="filtroHasta" type="date" class="field" /></div>
          </div>
        </div>
        <div>
          <label class="label" for="hog-pagador">Quién pagó</label>
          <select id="hog-pagador" v-model="filtroPagador" class="field">
            <option value="">Cualquiera</option>
            <option v-for="m in miembros" :key="m.id" :value="m.id">{{ m.nombre }}</option>
          </select>
        </div>
        <div>
          <label class="label" for="hog-categoria">Categoría</label>
          <select id="hog-categoria" v-model="filtroCategoria" class="field">
            <option value="">Todas</option>
            <option value="sin">Sin categoría</option>
            <option v-for="c in categorias" :key="c.id" :value="c.id">{{ c.nombre }}</option>
          </select>
        </div>
        <div class="flex justify-between gap-2 pt-1">
          <button type="button" class="btn-ghost" @click="limpiarFiltros">Quitar filtros</button>
          <button type="button" class="btn-primary" @click="mostrarFiltros = false">Ver {{ total }}</button>
        </div>
      </div>
    </AppModal>

    <!-- Detalle -->
    <AppModal v-if="detalle" :title="detalle.tipo === 'compra' ? 'Compra a cuotas' : detalle.tipo === 'cuenta' ? 'Cuenta fija' : 'Gasto del hogar'" @close="detalle = null">
      <div class="space-y-5">
        <div class="text-center">
          <span class="mx-auto grid h-12 w-12 place-items-center rounded-full bg-surface-sunken text-ink-secondary"><AppIcon :name="icono(detalle)" class="h-5 w-5" /></span>
          <p class="mt-3 text-sm font-medium text-ink-secondary">{{ detalle.titulo }}</p>
          <p class="mt-1 text-[2rem] font-extrabold tracking-tight text-ink-primary">{{ formatCurrency(detalle.monto) }}</p>
          <p class="text-[13px] text-ink-tertiary">{{ quienPago(detalle) }} · tu parte {{ formatCurrency(detalle.miParte) }}</p>
          <div class="mt-2 flex flex-wrap justify-center gap-1.5">
            <span v-if="ESTADOS[detalle.estado]" :class="ESTADOS[detalle.estado].clase">{{ ESTADOS[detalle.estado].texto }}</span>
            <span v-else-if="detalle.estado === 'cuadrado'" class="badge-positive">Cuadrado</span>
          </div>
        </div>

        <div v-if="detalle.tipo === 'compra'">
          <div class="mb-1.5 flex justify-between gap-3 text-[13px]">
            <span class="font-medium text-ink-primary">{{ detalle.avance.pagadas }} de {{ detalle.avance.total }} cuotas</span>
            <span v-if="detalle.avance.pendiente" class="text-ink-tertiary">Faltan {{ formatCurrency(detalle.avance.pendiente) }}</span>
          </div>
          <div class="h-2 overflow-hidden rounded-full bg-surface-sunken"><div class="h-full rounded-full bg-accent" :style="{ width: `${detalle.avance.porcentaje}%` }" /></div>
          <ul class="panel-sunken mt-3 divide-y divide-border text-sm">
            <li v-for="q in cuotasCompra" :key="q.id" class="flex items-center justify-between gap-3 px-4 py-2.5">
              <span class="min-w-0">
                <span class="block font-medium text-ink-primary">Cuota {{ q.numeroCuota }}</span>
                <span class="block text-[13px] text-ink-tertiary">{{ formatDate(q.fecha) }}</span>
              </span>
              <span class="flex shrink-0 items-center gap-2">
                <span class="font-semibold text-ink-primary">{{ formatCurrency(q.valorTotal) }}</span>
                <button v-if="puedeEditar" type="button" class="btn-icon !p-1.5" :aria-label="`Editar la cuota ${q.numeroCuota}`" @click="editarCuota(q)"><AppIcon name="edit" class="h-4 w-4" /></button>
                <button v-if="puedeEditar && q.estado === 'por_pagar' && detalle.registro.modoCobro === 'manual'" type="button" class="btn-secondary btn-sm" @click="pagarCuota(q)">Lo pagué</button>
                <button v-else-if="puedeEditar && q.estado === 'pagado' && detalle.registro.modoCobro === 'manual'" type="button" class="btn-ghost btn-sm" @click="deshacerCuota(q)">Deshacer</button>
                <span v-else :class="q.estado === 'por_pagar' ? 'badge-neutral' : q.estado === 'cuadrado' ? 'badge-positive' : 'badge-warning'">
                  {{ q.estado === 'por_pagar' ? 'Por pagar' : q.estado === 'cuadrado' ? 'Cuadrada' : q.estado === 'en_cuadre' ? 'En cuadre' : 'Pagada' }}
                </span>
              </span>
            </li>
          </ul>
        </div>

        <dl class="panel-sunken divide-y divide-border text-sm">
          <div class="flex justify-between gap-3 px-4 py-2.5"><dt class="text-ink-secondary">Fecha</dt><dd class="font-medium text-ink-primary">{{ formatDate(detalle.fecha) }}</dd></div>
          <div class="flex justify-between gap-3 px-4 py-2.5"><dt class="text-ink-secondary">Categoría</dt><dd class="font-medium text-ink-primary">{{ detalle.categoria?.nombre ?? 'Sin categoría' }}</dd></div>
          <div v-if="detalle.registro.metodoPago" class="flex justify-between gap-3 px-4 py-2.5"><dt class="text-ink-secondary">Con qué pagaste</dt><dd class="font-medium text-ink-primary">{{ detalle.registro.metodoPago.nombre }}</dd></div>
          <div v-if="detalle.fechaCobro" class="flex justify-between gap-3 px-4 py-2.5"><dt class="text-ink-secondary">La tarjeta lo cobra</dt><dd class="font-medium text-ink-primary">{{ formatDate(detalle.fechaCobro) }}</dd></div>
          <div v-for="r in (detalle.tipo === 'compra' ? [] : detalle.registro.repartos ?? [])" :key="r.usuarioId" class="flex justify-between gap-3 px-4 py-2.5">
            <dt class="text-ink-secondary">Le toca a {{ r.usuario?.nombre?.split(' ')[0] }}</dt><dd class="font-medium text-ink-primary">{{ formatCurrency(r.monto) }}</dd>
          </div>
        </dl>

        <p v-if="detalle.estado === 'en_tarjeta'" class="text-[13px] text-ink-tertiary">Entra al saldo y al cuadre el día en que la tarjeta lo cobra.</p>
        <div class="space-y-2">
          <!-- Se edita todo en cualquier estado; ya cuadrado, el valor no cambia (lo dice la ventana). -->
          <button v-if="puedeEditar" type="button" class="btn-primary w-full" @click="editar">
            <AppIcon name="edit" class="h-4 w-4" /> {{ detalle.tipo === 'compra' ? 'Editar compra' : 'Editar' }}
          </button>
          <template v-if="detalle.tipo !== 'cuenta' && puedeEditar && detalle.estado !== 'cuadrado'">
            <button
              v-if="detalle.tipo === 'gasto' ? ['pagado', 'en_tarjeta'].includes(detalle.estado) : !detalle.registro.cuotas.some((q) => q.estado === 'cuadrado')"
              type="button"
              class="btn-danger w-full"
              @click="eliminar"
            >
              <AppIcon name="trash" class="h-4 w-4" /> Eliminar
            </button>
          </template>
          <router-link v-if="detalle.tipo === 'cuenta'" :to="{ name: 'hogar-seccion', params: { seccion: 'cuentas' } }" class="btn-secondary w-full">Ver Cuentas fijas</router-link>
          <p v-if="detalle.estado === 'cuadrado'" class="text-center text-[13px] text-ink-tertiary">Ya entró en un cuadre cerrado: el valor no cambia; lo demás sí.</p>
        </div>
      </div>
    </AppModal>

    <!-- Formularios de siempre (agregar, editar, borrar, "Lo pagué") -->
    <PanelVariablesSection ref="formulario" solo-formulario @cambio="onCambio" />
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
