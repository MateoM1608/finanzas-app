<script setup>
import { ref, computed, onMounted, watch, nextTick } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { obtenerResumenPersonal } from '../api/resumenPersonal.js';
import { obtenerAvisos } from '../api/avisos.js';
import { extractErrorMessage } from '../api/client.js';
import { formatCurrency } from '../utils/format.js';
import { registro } from '../stores/registro.js';
import { useAuthStore } from '../stores/auth.js';
import { useOcultarSaldos } from '../composables/useOcultarSaldos.js';
import { irAAncla } from '../composables/useAncla.js';
import AppLayout from '../components/AppLayout.vue';
import AppIcon from '../components/AppIcon.vue';
import AppModal from '../components/AppModal.vue';
import AlertError from '../components/AlertError.vue';
import HojaParaPagar from '../components/panel/HojaParaPagar.vue';
import HojaOpciones from '../components/panel/HojaOpciones.vue';
import ExportarDatos from '../components/ExportarDatos.vue';
import PanelPlantilla from '../components/panel/PanelPlantilla.vue';
import MovimientosLista from '../components/personal/panel/MovimientosLista.vue';
import AnalisisPersonal from '../components/personal/panel/AnalisisPersonal.vue';

/**
 * Panel personal: el Disponible arriba, las acciones de lo personal y dos
 * pestañas que son la página — Movimientos (la caja, de a 30 filas) y
 * Análisis (cómo vas en el ciclo). Nada del hogar: el hogar tiene su propio
 * panel con la misma plantilla (PanelPlantilla).
 */
const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const { oculto, cifra } = useOcultarSaldos();

const resumen = ref(null);
const avisos = ref(null);
const cargando = ref(true);
const error = ref('');

async function cargar() {
  error.value = '';
  try {
    resumen.value = await obtenerResumenPersonal(0);
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    cargando.value = false;
  }
}
async function cargarAvisos() {
  try {
    avisos.value = await obtenerAvisos();
  } catch {
    // Informativo: sin avisos no se muestra nada.
  }
}
onMounted(() => {
  cargar();
  cargarAvisos();
});
watch(() => registro.version, () => {
  cargar();
  cargarAvisos();
});

const primerNombre = computed(() => String(auth.usuario?.nombre ?? '').split(' ')[0]);
const iniciales = computed(() => (auth.usuario?.nombre ?? '?').split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase());
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const textoCiclo = computed(() => {
  const c = resumen.value?.ciclo;
  if (!c) return '';
  return c.frecuencia === 'mensual' ? `Ciclo de ${MESES[new Date(c.inicio).getUTCMonth()]}` : 'Ciclo actual';
});
const variacion = computed(() => resumen.value?.neto?.variacionPct);

// "Para pagar": lo mío y lo del hogar que me toca.
const paraPagar = computed(() => {
  if (!avisos.value) return [];
  return [...avisos.value.personales, ...avisos.value.hogar.filter((a) => a.paraMi)].sort((a, b) => new Date(a.fecha) - new Date(b.fecha));
});
const atrasado = computed(() => paraPagar.value.find((a) => a.estado === 'atrasado') ?? null);
const atrasados = computed(() => paraPagar.value.filter((a) => a.estado === 'atrasado').length);
// Lo que queda del mes (se puede pagar por adelantado), para que la entrada no
// desaparezca cuando no hay nada urgente.
const delMes = computed(() => (avisos.value?.masAdelante ?? []).filter((a) => a.paraMi));
// Las cuotas de un mismo crédito que vencen el mismo día cuentan como un pago.
const pendientesMes = computed(
  () => new Set([...paraPagar.value, ...delMes.value].map((a) => (a.credito ? `${a.credito.id}:${String(a.fecha).slice(0, 10)}` : a.id))).size,
);
// Una cuota que ya va dentro del pago de su crédito no se suma dos veces.
const totalMes = computed(() => {
  const lista = [...paraPagar.value, ...delMes.value];
  const conPago = new Set(lista.filter((a) => a.tipo === 'tarjeta' && a.credito).map((a) => `${a.credito.id}:${String(a.fecha).slice(0, 10)}`));
  return lista
    .filter((a) => !(a.incluidoEnPago && conPago.has(`${a.credito.id}:${String(a.fecha).slice(0, 10)}`)))
    .reduce((s, a) => s + (a.monto ?? 0), 0);
});
const verParaPagar = ref(false);
const textoAtraso = (a) => (-a.dias === 1 ? 'venció ayer' : `atrasado ${-a.dias} días`);

const acciones = computed(() => [
  {
    id: 'pagar',
    texto: 'Para pagar',
    icono: 'calendar',
    insignia: pendientesMes.value || null,
    insigniaClase: atrasados.value ? 'bg-negative' : paraPagar.value.length ? 'bg-warning' : 'bg-ink-tertiary',
  },
  { id: 'tarjetas', texto: 'Tarjetas', icono: 'creditCard', to: { name: 'tarjetas' } },
  { id: 'ahorros', texto: 'Ahorros', icono: 'piggy', to: { name: 'ahorros' } },
  { id: 'proyeccion', texto: 'Proyección', icono: 'trendingUp', to: { name: 'proyeccion' } },
]);
const verMas = ref(false);
const exportando = ref(false);
function onAccion(id) {
  if (id === 'pagar') verParaPagar.value = true;
  if (id === 'mas') verMas.value = true;
}
const MAS_OPCIONES = [
  { id: 'fijos', texto: 'Gastos e ingresos fijos', detalle: 'Arriendo, salario, suscripciones', icono: 'repeat', to: { name: 'configuracion-personal', query: { tab: 'gastosFijos' } } },
  { id: 'limites', texto: 'Límites', detalle: 'Cuánto quieres gastar por categoría', icono: 'gauge', to: { name: 'configuracion-personal', query: { tab: 'limites' } } },
  { id: 'metas', texto: 'Metas de ahorro', detalle: 'Lo que llevas y lo que aportas', icono: 'piggy', to: { name: 'ahorros' } },
  { id: 'categorias', texto: 'Categorías', detalle: 'Crear, editar y ordenar', icono: 'grid', to: { name: 'configuracion-personal', query: { tab: 'categorias' } } },
  { id: 'ciclo', texto: 'Ciclo personal', detalle: 'Mensual, quincenal o semanal', icono: 'calendar', to: { name: 'configuracion-personal', query: { tab: 'ciclo' } } },
  { id: 'exportar', texto: 'Exportar datos', detalle: 'Excel o CSV', icono: 'arrowUpRight' },
  { id: 'cuenta', texto: 'Tu cuenta', detalle: 'Perfil, seguridad y conexiones', icono: 'user', to: { name: 'cuenta' } },
];
function onOpcion(id) {
  if (id === 'exportar') {
    verMas.value = false;
    exportando.value = true;
  }
}

const TABS = [
  { id: 'movimientos', texto: 'Movimientos' },
  { id: 'analisis', texto: 'Análisis' },
];
const plantilla = ref(null);
// Un enlace a un movimiento (#gasto-…) abre Movimientos.
watch(() => route.hash, (h) => {
  if (/^#(gasto|ingreso)-/.test(h || '')) nextTick(() => plantilla.value?.mostrar('movimientos'));
}, { immediate: true });

// Desde Análisis: "Ver los movimientos de este ciclo".
const listaRef = ref(null);
async function verMovimientosDelCiclo(c) {
  await plantilla.value?.elegir('movimientos');
  await nextTick();
  listaRef.value?.filtrarRango(String(c.inicio).slice(0, 10), String(c.fin).slice(0, 10));
}
</script>

<template>
  <AppLayout title="Personal" sin-encabezado>
    <PanelPlantilla
      ref="plantilla"
      titulo="Personal"
      etiqueta-cifra="Disponible"
      :cifra="resumen ? cifra(resumen.disponible) : ''"
      :tabs="TABS"
      :acciones="acciones"
      @accion="onAccion"
    >
      <template #encabezado>
        <div class="flex min-w-0 items-center gap-2.5">
          <span class="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-surface text-[13px] font-bold">{{ iniciales }}</span>
          <span class="min-w-0">
            <span class="block truncate text-[15px] font-bold">Hola, {{ primerNombre }}</span>
            <span class="block truncate text-xs font-medium text-ink-secondary">{{ textoCiclo }}</span>
          </span>
        </div>
        <div class="mt-5 flex flex-col items-center text-center">
          <p class="flex items-center gap-1.5 text-[13px] font-semibold text-ink-secondary">
            Disponible
            <button type="button" class="btn-icon tap-target !p-1" :aria-label="oculto ? 'Mostrar saldos' : 'Ocultar saldos'" :aria-pressed="oculto" @click="oculto = !oculto">
              <AppIcon :name="oculto ? 'eye-off' : 'eye'" class="h-4 w-4" />
            </button>
          </p>
          <template v-if="cargando">
            <div class="mt-1 h-[54px] w-56 animate-pulse rounded-xl bg-surface-sunken" aria-busy="true" />
            <div class="mt-2 h-[30px] w-40 animate-pulse rounded-full bg-surface-sunken" />
          </template>
          <template v-else>
            <router-link :to="{ name: 'tarjetas' }" class="text-[2.6rem] font-extrabold leading-tight tracking-[-0.035em] sm:text-[3.25rem]" aria-label="Ver el Disponible por cuenta">{{ resumen ? cifra(resumen.disponible) : '—' }}</router-link>
            <button
              v-if="resumen"
              type="button"
              class="mt-2 flex items-center gap-2 rounded-full bg-surface py-1 pl-3 pr-1 text-xs font-semibold text-ink-secondary"
              @click="plantilla?.elegir('analisis')"
            >
              Neto del ciclo
              <span class="rounded-full px-2 py-0.5 font-bold" :class="(resumen.neto?.actual ?? 0) < 0 ? 'bg-negative text-accent-on' : 'bg-highlight text-highlight-on'">
                <template v-if="oculto">••••</template>
                <template v-else-if="variacion != null">{{ variacion >= 0 ? '▲' : '▼' }} {{ Math.abs(Math.round(variacion)) }} %</template>
                <template v-else>{{ formatCurrency(resumen.neto?.actual ?? 0) }}</template>
              </span>
            </button>
          </template>
        </div>
      </template>

      <template #aviso>
        <button
          v-if="atrasado"
          type="button"
          class="flex w-full items-center gap-3 rounded-2xl border border-negative/25 bg-negative/[0.07] px-4 py-3 text-left"
          @click="verParaPagar = true"
        >
          <AppIcon name="alert" class="h-5 w-5 shrink-0 text-negative" />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-bold text-ink-primary">{{ atrasado.titulo }}</span>
            <span class="block truncate text-xs font-semibold text-negative">
              <template v-if="atrasado.monto != null">{{ formatCurrency(atrasado.monto) }} · </template>{{ textoAtraso(atrasado) }}<template v-if="atrasados > 1"> · y {{ atrasados - 1 }} más</template>
            </span>
          </span>
          <span class="flex shrink-0 items-center text-[13px] font-bold text-negative">Ver <AppIcon name="chevronRight" class="h-4 w-4" /></span>
        </button>
        <button
          v-else-if="pendientesMes"
          type="button"
          class="flex w-full items-center gap-3 rounded-2xl border border-border bg-surface px-4 py-3 text-left"
          @click="verParaPagar = true"
        >
          <AppIcon name="calendar" class="h-5 w-5 shrink-0 text-ink-secondary" />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-bold text-ink-primary">Pagar lo del mes</span>
            <span class="block truncate text-xs font-semibold text-ink-secondary">
              Nada atrasado · {{ pendientesMes }} por pagar<template v-if="totalMes"> · {{ cifra(totalMes) }}</template>
            </span>
          </span>
          <span class="flex shrink-0 items-center text-[13px] font-bold text-ink-primary">Ver <AppIcon name="chevronRight" class="h-4 w-4" /></span>
        </button>
        <AlertError :message="error" />
      </template>

      <template #tab-movimientos>
        <div class="card px-3 pb-3 pt-4 sm:px-5">
          <MovimientosLista ref="listaRef" />
        </div>
      </template>
      <template #tab-analisis>
        <AnalisisPersonal @ver-movimientos="verMovimientosDelCiclo" />
      </template>
    </PanelPlantilla>

    <HojaParaPagar v-if="verParaPagar" @cerrar="verParaPagar = false" @cambio="cargarAvisos" />
    <HojaOpciones v-if="verMas" :opciones="MAS_OPCIONES" @cerrar="verMas = false" @accion="onOpcion" />
    <AppModal v-if="exportando" title="Exportar" @close="exportando = false">
      <ExportarDatos />
    </AppModal>
  </AppLayout>
</template>
