<script setup>
import { ref, computed, onMounted, onBeforeUnmount, watch, nextTick } from 'vue';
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
import AvisosPagar from '../components/AvisosPagar.vue';
import MovimientosLista from '../components/personal/panel/MovimientosLista.vue';
import AnalisisPersonal from '../components/personal/panel/AnalisisPersonal.vue';

/**
 * Panel personal: el Disponible arriba, las acciones de lo personal y dos
 * pestañas que son la página — Movimientos (la caja, de a 30 filas) y
 * Análisis (cómo vas en el ciclo). Al bajar, el encabezado se encoge a una
 * barra con el Disponible y las pestañas quedan fijas. Nada del hogar: el
 * hogar tiene su propio panel.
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
const verParaPagar = ref(false);
function textoAtraso(a) {
  if (!a) return '';
  const dias = -a.dias;
  return dias === 1 ? 'venció ayer' : `atrasado ${dias} días`;
}

// --- Pestañas: la elegida queda en la URL y cada una recuerda su scroll ---
const tab = ref(route.query.tab === 'analisis' ? 'analisis' : 'movimientos');
const montadas = ref(new Set([tab.value]));
const scrollPorTab = { movimientos: 0, analisis: 0 };
const pestanas = ref(null);
async function elegir(t) {
  if (t === tab.value) return;
  const fija = pestanas.value && window.scrollY > pestanas.value.offsetTop - alturaFija();
  scrollPorTab[tab.value] = window.scrollY;
  tab.value = t;
  montadas.value.add(t);
  router.replace({ query: { ...route.query, tab: t === 'analisis' ? 'analisis' : undefined }, hash: '' });
  await nextTick();
  // Si las pestañas estaban fijas arriba, se vuelve a donde iba esa pestaña.
  if (fija) window.scrollTo({ top: Math.max(scrollPorTab[t], pestanas.value.offsetTop - alturaFija()) });
}
watch(() => route.query.tab, (t) => {
  const nueva = t === 'analisis' ? 'analisis' : 'movimientos';
  if (nueva !== tab.value) elegir(nueva);
});
// Un enlace a un movimiento (#gasto-…) abre Movimientos.
watch(() => route.hash, (h) => {
  if (/^#(gasto|ingreso)-/.test(h || '') && tab.value !== 'movimientos') {
    tab.value = 'movimientos';
    montadas.value.add('movimientos');
  }
}, { immediate: true });

// --- Encabezado compacto al bajar ---
const hero = ref(null);
const compacto = ref(false);
let observador = null;
const alturaFija = () => (window.innerWidth >= 1024 ? 0 : 56) + (compacto.value ? 52 : 0);
onMounted(() => {
  observador = new IntersectionObserver(([e]) => (compacto.value = !e.isIntersecting), { rootMargin: '-120px 0px 0px 0px' });
  if (hero.value) observador.observe(hero.value);
});
onBeforeUnmount(() => observador?.disconnect());

// Desde Análisis: "Ver los movimientos de este ciclo".
const listaRef = ref(null);
async function verMovimientosDelCiclo(c) {
  await elegir('movimientos');
  await nextTick();
  listaRef.value?.filtrarRango(String(c.inicio).slice(0, 10), String(c.fin).slice(0, 10));
}

const ACCIONES = [
  { id: 'pagar', texto: 'Para pagar', icono: 'calendar' },
  { id: 'tarjetas', texto: 'Tarjetas', icono: 'creditCard', to: { name: 'tarjetas' } },
  { id: 'ahorros', texto: 'Ahorros', icono: 'piggy', to: { name: 'ahorros' } },
  { id: 'proyeccion', texto: 'Proyección', icono: 'trendingUp', to: { name: 'proyeccion' } },
];
</script>

<template>
  <AppLayout title="Personal" sin-encabezado>
    <!-- Barra compacta al bajar -->
    <Transition name="compacta">
      <div
        v-if="compacto"
        class="scope-brand fixed inset-x-0 top-14 z-20 flex h-[52px] items-center justify-between gap-3 px-4 shadow-pop lg:left-64 lg:top-0 lg:px-10"
      >
        <span class="text-[17px] font-bold">Personal</span>
        <span class="flex items-center gap-2">
          <span class="text-xs font-semibold text-ink-secondary">Disponible</span>
          <span class="text-[17px] font-extrabold tracking-tight">{{ resumen ? cifra(resumen.disponible) : '…' }}</span>
          <button type="button" class="btn-icon !p-1.5" :aria-label="oculto ? 'Mostrar saldos' : 'Ocultar saldos'" :aria-pressed="oculto" @click="oculto = !oculto">
            <AppIcon :name="oculto ? 'eye-off' : 'eye'" class="h-4 w-4" />
          </button>
        </span>
      </div>
    </Transition>

    <!-- Encabezado: Disponible -->
    <section ref="hero" class="card-brand relative -mx-3 -mt-4 rounded-none px-5 pb-16 pt-5 sm:mx-0 sm:mt-0 sm:rounded-3xl sm:px-8" aria-labelledby="disponible-titulo">
      <div class="flex items-center justify-between gap-3">
        <div class="flex min-w-0 items-center gap-2.5">
          <span class="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-surface text-[13px] font-bold">
            {{ (auth.usuario?.nombre ?? '?').split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase() }}
          </span>
          <span class="min-w-0">
            <span class="block truncate text-[15px] font-bold">Hola, {{ primerNombre }}</span>
            <span class="block truncate text-xs font-medium text-ink-secondary">{{ textoCiclo }}</span>
          </span>
        </div>
      </div>

      <div class="mt-5 flex flex-col items-center text-center">
        <p id="disponible-titulo" class="flex items-center gap-1.5 text-[13px] font-semibold text-ink-secondary">
          Disponible
          <button type="button" class="btn-icon tap-target !p-1" :aria-label="oculto ? 'Mostrar saldos' : 'Ocultar saldos'" :aria-pressed="oculto" @click="oculto = !oculto">
            <AppIcon :name="oculto ? 'eye-off' : 'eye'" class="h-4 w-4" />
          </button>
        </p>
        <template v-if="cargando">
          <div class="mt-1 h-[54px] w-56 animate-pulse rounded-xl bg-surface-sunken" aria-busy="true" />
          <div class="mt-2 h-[30px] w-40 animate-pulse rounded-full bg-surface-sunken" />
        </template>
        <p v-else class="text-[2.6rem] font-extrabold leading-tight tracking-[-0.035em] sm:text-[3.25rem]">
          {{ resumen ? cifra(resumen.disponible) : '—' }}
        </p>
        <button
          v-if="resumen"
          type="button"
          class="mt-2 flex items-center gap-2 rounded-full bg-surface py-1 pl-3 pr-1 text-xs font-semibold text-ink-secondary"
          @click="elegir('analisis')"
        >
          Neto del ciclo
          <span
            class="rounded-full px-2 py-0.5 font-bold"
            :class="(resumen.neto?.actual ?? 0) < 0 ? 'bg-negative text-accent-on' : 'bg-highlight text-highlight-on'"
          >
            <template v-if="oculto">••••</template>
            <template v-else-if="variacion != null">{{ variacion >= 0 ? '▲' : '▼' }} {{ Math.abs(Math.round(variacion)) }} %</template>
            <template v-else>{{ formatCurrency(resumen.neto?.actual ?? 0) }}</template>
          </span>
        </button>
      </div>
    </section>

    <div class="relative -mt-11 space-y-3">
      <!-- Acciones -->
      <section class="card overflow-hidden shadow-pop" aria-label="Acciones">
        <div class="grid grid-cols-4 px-2 pb-3 pt-4">
          <component
            :is="a.to ? 'router-link' : 'button'"
            v-for="a in ACCIONES"
            :key="a.id"
            :to="a.to"
            :type="a.to ? undefined : 'button'"
            class="group flex flex-col items-center gap-2 rounded-2xl px-1 py-1 text-center"
            @click="a.id === 'pagar' && (verParaPagar = true)"
          >
            <span class="relative grid h-12 w-12 place-items-center rounded-full bg-accent/10 text-accent transition-colors group-hover:bg-accent/20">
              <AppIcon :name="a.icono" class="h-[22px] w-[22px]" />
              <span
                v-if="a.id === 'pagar' && paraPagar.length"
                class="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full px-1 text-[11px] font-bold text-accent-on"
                :class="atrasados ? 'bg-negative' : 'bg-warning'"
              >{{ paraPagar.length }}</span>
            </span>
            <span class="text-xs font-semibold text-ink-secondary">{{ a.texto }}</span>
          </component>
        </div>
        <router-link :to="{ name: 'configuracion-personal' }" class="block border-t border-border py-3 text-center text-sm font-bold text-accent hover:bg-surface-hover">
          Más opciones
        </router-link>
      </section>

      <!-- Lo atrasado, si hay -->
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
            <template v-if="atrasado.monto != null">{{ formatCurrency(atrasado.monto) }} · </template>{{ textoAtraso(atrasado) }}<template v-if="atrasados > 1"> · y {{ atrasados - 1 }} más</template>
          </span>
        </span>
        <span class="flex shrink-0 items-center text-[13px] font-bold text-negative">Ver <AppIcon name="chevronRight" class="h-4 w-4" /></span>
      </button>

      <AlertError :message="error" />

      <!-- Pestañas -->
      <div ref="pestanas" class="sticky z-10 -mx-3 bg-canvas/95 px-3 py-2 backdrop-blur-md sm:mx-0 sm:px-0" :class="compacto ? 'top-[108px] lg:top-[52px]' : 'top-14 lg:top-0'">
        <div class="segmento" role="tablist" aria-label="Panel personal">
          <button type="button" role="tab" class="segmento-item" :class="{ 'segmento-item-activo': tab === 'movimientos' }" :aria-selected="tab === 'movimientos'" @click="elegir('movimientos')">
            Movimientos
          </button>
          <button type="button" role="tab" class="segmento-item" :class="{ 'segmento-item-activo': tab === 'analisis' }" :aria-selected="tab === 'analisis'" @click="elegir('analisis')">
            Análisis
          </button>
        </div>
      </div>

      <div v-if="montadas.has('movimientos')" v-show="tab === 'movimientos'" role="tabpanel" aria-label="Movimientos" class="card px-3 pb-3 pt-4 sm:px-5">
        <MovimientosLista ref="listaRef" />
      </div>
      <div v-if="montadas.has('analisis')" v-show="tab === 'analisis'" role="tabpanel" aria-label="Análisis">
        <AnalisisPersonal @ver-movimientos="verMovimientosDelCiclo" />
      </div>
    </div>

    <AppModal v-if="verParaPagar" title="Para pagar" @close="verParaPagar = false">
      <AvisosPagar ambito="personal" />
      <p v-if="!paraPagar.length" class="empty py-8">No tienes nada por pagar en los próximos días.</p>
    </AppModal>
  </AppLayout>
</template>

<style scoped>
.compacta-enter-active,
.compacta-leave-active {
  transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s;
}
.compacta-enter-from,
.compacta-leave-to {
  transform: translateY(-100%);
  opacity: 0;
}
</style>
