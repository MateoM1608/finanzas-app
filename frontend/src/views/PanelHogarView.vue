<script setup>
import { ref, computed, onMounted, watch, nextTick } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { obtenerSaldoHogar } from '../api/cuadres.js';
import { obtenerHogarActual } from '../api/hogares.js';
import { obtenerAvisos } from '../api/avisos.js';
import { extractErrorMessage } from '../api/client.js';
import { formatCurrency } from '../utils/format.js';
import { registro } from '../stores/registro.js';
import { useAuthStore } from '../stores/auth.js';
import { useOcultarSaldos } from '../composables/useOcultarSaldos.js';
import { irAAncla } from '../composables/useAncla.js';
import AppLayout from '../components/AppLayout.vue';
import AppIcon from '../components/AppIcon.vue';
import HojaOpciones from '../components/panel/HojaOpciones.vue';
import AlertError from '../components/AlertError.vue';
import PanelPlantilla from '../components/panel/PanelPlantilla.vue';
import GastosHogarLista from '../components/hogar/panel/GastosHogarLista.vue';
import AnalisisHogar from '../components/hogar/panel/AnalisisHogar.vue';

/**
 * Panel del hogar: la misma plantilla que el Panel personal. El saldo entre
 * los miembros dicho desde quien mira ("Laura te debe"), las acciones del
 * hogar (Cuadrar destacada), lo atrasado y dos pestañas — Gastos (todo lo
 * que gastó el hogar, de a 30) y Análisis (por mes calendario).
 */
const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const { oculto, cifra } = useOcultarSaldos();
const yo = computed(() => auth.usuario?.id);
const puedeEditar = computed(() => Boolean(auth.usuario?.esAdmin || auth.usuario?.puedeEditarGastos));

const saldo = ref(null);
const hogar = ref(null);
const avisos = ref(null);
const cargando = ref(true);
const error = ref('');

async function cargarSaldo() {
  error.value = '';
  try {
    saldo.value = await obtenerSaldoHogar();
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    cargando.value = false;
  }
}
const cargarAvisos = () => obtenerAvisos().then((a) => (avisos.value = a)).catch(() => {});
onMounted(() => {
  cargarSaldo();
  cargarAvisos();
  obtenerHogarActual().then((h) => (hogar.value = h?.hogar ?? h)).catch(() => {});
});
const analisisRef = ref(null);
function recargarTodo() {
  cargarSaldo();
  cargarAvisos();
  analisisRef.value?.recargar();
}
watch(() => registro.version, recargarTodo);

const iniciales = (n) => String(n ?? '?').split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();
const primer = (n) => String(n ?? '').split(' ')[0];
const miembros = computed(() => saldo.value?.balances ?? []);
const mio = computed(() => miembros.value.find((b) => b.usuario.id === yo.value));
const otros = computed(() => miembros.value.filter((b) => b.usuario.id !== yo.value));

// El saldo dicho desde quien mira.
const frase = computed(() => {
  const b = mio.value?.balance ?? 0;
  if (!saldo.value || b === 0) return 'Están al día';
  if (otros.value.length === 1) return b > 0 ? `${primer(otros.value[0].usuario.nombre)} te debe` : `Le debes a ${primer(otros.value[0].usuario.nombre)}`;
  return b > 0 ? 'Te deben' : 'Debes';
});
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const textoSinCuadrar = computed(() => {
  const s = saldo.value;
  if (!s?.cantidadSinCuadrar) return 'Nada sin cuadrar';
  const desde = s.desde ? ` · desde el ${new Date(s.desde).getUTCDate()} ${MESES_CORTOS[new Date(s.desde).getUTCMonth()]}` : '';
  return `${s.cantidadSinCuadrar} ${s.cantidadSinCuadrar === 1 ? 'gasto' : 'gastos'} sin cuadrar${desde}`;
});

// Lo atrasado del hogar.
const atrasados = computed(() => (avisos.value?.hogar ?? []).filter((a) => a.estado === 'atrasado').sort((a, b) => (b.paraMi ? 1 : 0) - (a.paraMi ? 1 : 0)));
const atrasado = computed(() => atrasados.value[0] ?? null);

const acciones = computed(() => [
  { id: 'cuadrar', texto: 'Cuadrar', icono: 'scale', to: { name: 'cuadres' }, destacada: true },
  { id: 'cuentas', texto: 'Cuentas fijas', icono: 'repeat', to: { name: 'hogar-seccion', params: { seccion: 'cuentas' } }, insignia: atrasados.value.length || null },
  { id: 'metas', texto: 'Metas', icono: 'target', to: { name: 'hogar-seccion', params: { seccion: 'metas' } } },
  { id: 'topes', texto: 'Topes', icono: 'gauge', to: { name: 'hogar-seccion', params: { seccion: 'topes' } } },
]);
const verMas = ref(false);
const MAS = [
  { id: 'actividad', texto: 'Actividad', detalle: 'Lo último que registraron o pagaron', icono: 'activity', to: { name: 'hogar-seccion', params: { seccion: 'actividad' } } },
  { id: 'informe', texto: 'Informe', detalle: 'Gasto por mes y por categoría', icono: 'chart', to: { name: 'hogar-seccion', params: { seccion: 'informe' } } },
  { id: 'cuadres', texto: 'Cuadres', detalle: 'Borrador e historial de cuadres', icono: 'clock', to: { name: 'cuadres' } },
  { id: 'config', texto: 'Configuración del hogar', detalle: 'Miembros, permisos, split, cuentas y categorías', icono: 'sliders', to: { name: 'configuracion-hogar' } },
];

const TABS = [
  { id: 'gastos', texto: 'Gastos' },
  { id: 'analisis', texto: 'Análisis' },
];
const plantilla = ref(null);
const lista = ref(null);
// Un enlace a un gasto del hogar abre la pestaña Gastos; ?registrar=variable abre el formulario.
watch(() => route.hash, (h) => {
  if (/^#(gasto|compra|cuenta)-hogar-/.test(h || '')) nextTick(() => plantilla.value?.mostrar('gastos'));
}, { immediate: true });
watch(() => route.query.registrar, (r) => {
  if (r === 'variable') nextTick(() => plantilla.value?.mostrar('gastos'));
}, { immediate: true });
</script>

<template>
  <AppLayout title="Hogar" sin-encabezado>
    <PanelPlantilla
      ref="plantilla"
      :titulo="hogar?.nombre ?? 'Hogar'"
      :etiqueta-cifra="saldo ? frase : ''"
      :cifra="saldo ? cifra(Math.abs(mio?.balance ?? 0)) : ''"
      :tabs="TABS"
      :acciones="acciones"
      @accion="(id) => id === 'mas' && (verMas = true)"
    >
      <template #encabezado>
        <div class="flex min-w-0 items-center gap-2.5">
          <span class="flex shrink-0 -space-x-2">
            <span
              v-for="b in miembros"
              :key="b.usuario.id"
              class="grid h-9 w-9 place-items-center rounded-full border-2 border-brand text-[12px] font-bold"
              :class="b.usuario.id === yo ? 'bg-surface' : 'bg-highlight text-highlight-on'"
            >{{ iniciales(b.usuario.nombre) }}</span>
          </span>
          <span class="min-w-0">
            <span class="block truncate text-[15px] font-bold">{{ hogar?.nombre ?? 'Hogar' }}</span>
            <span class="block truncate text-xs font-medium text-ink-secondary">{{ miembros.map((b) => primer(b.usuario.nombre)).join(' y ') }}</span>
          </span>
        </div>
        <div class="mt-5 flex flex-col items-center text-center">
          <p class="flex items-center gap-1.5 text-[13px] font-semibold text-ink-secondary">
            {{ cargando ? 'Saldo del hogar' : frase }}
            <button type="button" class="btn-icon tap-target !p-1" :aria-label="oculto ? 'Mostrar saldos' : 'Ocultar saldos'" :aria-pressed="oculto" @click="oculto = !oculto">
              <AppIcon :name="oculto ? 'eye-off' : 'eye'" class="h-4 w-4" />
            </button>
          </p>
          <template v-if="cargando">
            <div class="mt-1 h-[54px] w-56 animate-pulse rounded-xl bg-surface-sunken" aria-busy="true" />
            <div class="mt-2 h-[30px] w-48 animate-pulse rounded-full bg-surface-sunken" />
          </template>
          <template v-else>
            <p class="text-[2.6rem] font-extrabold leading-tight tracking-[-0.035em] sm:text-[3.25rem]">
              <template v-if="mio?.balance">{{ cifra(Math.abs(mio.balance)) }}</template>
              <template v-else>{{ cifra(0) }}</template>
            </p>
            <span class="mt-2 rounded-full bg-surface px-3 py-1 text-xs font-semibold text-ink-secondary">{{ textoSinCuadrar }}</span>
          </template>
        </div>
      </template>

      <template #aviso>
        <button
          v-if="atrasado"
          type="button"
          class="flex w-full items-center gap-3 rounded-2xl border border-negative/25 bg-negative/[0.07] px-4 py-3 text-left"
          @click="irAAncla(router, atrasado.enlace)"
        >
          <AppIcon name="alert" class="h-5 w-5 shrink-0 text-negative" />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-bold text-ink-primary">{{ atrasado.titulo }}</span>
            <span class="block truncate text-xs font-semibold text-negative">
              <template v-if="atrasado.monto != null">{{ formatCurrency(atrasado.monto) }} · </template>atrasado {{ -atrasado.dias }} {{ -atrasado.dias === 1 ? 'día' : 'días' }}<template v-if="atrasado.paraMi"> · te toca a ti</template><template v-if="atrasados.length > 1"> · y {{ atrasados.length - 1 }} más</template>
            </span>
          </span>
          <span class="shrink-0 text-[13px] font-bold text-negative">Lo pagué</span>
        </button>
        <AlertError :message="error" />
      </template>

      <template #tab-gastos>
        <div class="card px-3 pb-3 pt-4 sm:px-5">
          <GastosHogarLista ref="lista" @cambio="recargarTodo" />
        </div>
      </template>
      <template #tab-analisis>
        <AnalisisHogar ref="analisisRef" :saldo="saldo" />
      </template>
    </PanelPlantilla>

    <HojaOpciones v-if="verMas" titulo="Más opciones del hogar" :opciones="MAS" @cerrar="verMas = false" />
  </AppLayout>
</template>
