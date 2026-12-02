<script setup>
import { ref, computed, onMounted, watch } from 'vue';
import { obtenerResumenPersonal } from '../api/resumenPersonal.js';
import { extractErrorMessage } from '../api/client.js';
import { formatCurrency } from '../utils/format.js';
import { registro } from '../stores/registro.js';
import AppLayout from '../components/AppLayout.vue';
import AppIcon from '../components/AppIcon.vue';
import AlertError from '../components/AlertError.vue';
import AvisosPagar from '../components/AvisosPagar.vue';
import { SECCIONES_PERSONAL } from '../utils/seccionesPersonal.js';

/**
 * Personal: la página base de lo personal, como Hogar lo es de lo
 * compartido. El Disponible como cifra protagonista, lo que hay que pagar y
 * una entrada a cada parte (Análisis, Tarjetas y cuentas, Patrimonio,
 * Configuración). Los movimientos viven en Movimientos y registrar, en el +.
 */
const resumen = ref(null);
const loading = ref(true);
const error = ref('');
const avisosRef = ref(null);
const oculto = ref(localStorage.getItem('finanzas:ocultar-saldos') === '1');
watch(oculto, (v) => localStorage.setItem('finanzas:ocultar-saldos', v ? '1' : '0'));

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

async function cargar() {
  error.value = '';
  try {
    resumen.value = await obtenerResumenPersonal(0);
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    loading.value = false;
  }
}
onMounted(cargar);
watch(
  () => registro.version,
  () => {
    cargar();
    avisosRef.value?.recargar();
  },
);

const nombreMes = computed(() => {
  const inicio = resumen.value?.ciclo?.inicio;
  if (!inicio) return 'este ciclo';
  if (resumen.value.ciclo.frecuencia !== 'mensual') return 'este ciclo';
  return MESES[new Date(inicio).getUTCMonth()];
});
const neto = computed(() => resumen.value?.neto?.actual ?? 0);

function cifra(valor) {
  return oculto.value ? '$ ••••••' : formatCurrency(valor);
}
// En las tres cifras pequeñas: millones abreviados para que quepan en el celular.
function corta(valor) {
  if (oculto.value) return '••••';
  const abs = Math.abs(valor);
  if (abs < 1_000_000) return formatCurrency(valor);
  const m = (abs / 1_000_000).toFixed(abs >= 10_000_000 ? 1 : 2).replace('.', ',').replace(/,?0+$/, '');
  return `${valor < 0 ? '−' : ''}$ ${m} M`;
}
</script>

<template>
  <AppLayout title="Personal" subtitle="Tu plata: lo que tienes, lo que debes y cómo vas.">
    <div class="space-y-6">
      <AlertError :message="error" />

      <!-- Disponible -->
      <section class="card-brand card-pad overflow-hidden" aria-labelledby="disponible-titulo">
        <div v-if="loading" class="animate-pulse" aria-busy="true">
          <div class="h-3 w-24 rounded bg-surface-sunken" />
          <div class="mt-4 h-10 w-56 max-w-full rounded bg-surface-sunken" />
          <div class="mt-6 h-12 rounded bg-surface-sunken" />
        </div>
        <template v-else-if="resumen">
          <div class="flex items-center justify-between gap-3">
            <p id="disponible-titulo" class="stat-label flex items-center gap-1.5">
              <AppIcon name="wallet" class="h-3.5 w-3.5" />
              Disponible
            </p>
            <button
              type="button"
              class="btn-icon tap-target !p-1.5"
              :aria-label="oculto ? 'Mostrar saldos' : 'Ocultar saldos'"
              :aria-pressed="oculto"
              @click="oculto = !oculto"
            >
              <AppIcon :name="oculto ? 'eye-off' : 'eye'" class="h-4 w-4" />
            </button>
          </div>
          <p class="mt-2 text-[2.5rem] sm:text-[3.25rem] font-extrabold leading-none tracking-[-0.04em] text-ink-primary">
            {{ cifra(resumen.disponible) }}
          </p>
          <p class="mt-2 text-[13px] text-ink-secondary">La plata que tienes hoy en tus cuentas.</p>

          <div class="mt-5 grid grid-cols-3 gap-2 sm:gap-3">
            <router-link
              :to="{ name: 'analisis' }"
              class="rounded-2xl bg-surface-sunken/70 px-3 py-2.5 transition-colors hover:bg-surface-hover"
            >
              <span class="block truncate text-[11px] sm:text-xs font-medium text-ink-tertiary">Neto<span class="hidden sm:inline"> de {{ nombreMes }}</span><span class="sm:hidden"> del mes</span></span>
              <span class="mt-0.5 block truncate text-sm sm:text-base font-bold" :class="neto < 0 ? 'text-negative' : 'text-positive'">
                <span class="sm:hidden">{{ (neto > 0 && !oculto ? '+' : '') + corta(neto) }}</span><span class="hidden sm:inline">{{ (neto > 0 && !oculto ? '+' : '') + (oculto ? '••••' : formatCurrency(neto)) }}</span>
              </span>
            </router-link>
            <router-link
              :to="{ name: 'tarjetas' }"
              class="rounded-2xl bg-surface-sunken/70 px-3 py-2.5 transition-colors hover:bg-surface-hover"
            >
              <span class="block truncate text-[11px] sm:text-xs font-medium text-ink-tertiary">Tarjetas</span>
              <span class="mt-0.5 block truncate text-sm sm:text-base font-bold text-ink-primary"><span class="sm:hidden">{{ corta(resumen.deudaTarjetas) }}</span><span class="hidden sm:inline">{{ oculto ? '••••' : formatCurrency(resumen.deudaTarjetas) }}</span></span>
            </router-link>
            <router-link
              :to="{ name: 'patrimonio' }"
              class="rounded-2xl bg-surface-sunken/70 px-3 py-2.5 transition-colors hover:bg-surface-hover"
            >
              <span class="block truncate text-[11px] sm:text-xs font-medium text-ink-tertiary">Patrimonio</span>
              <span class="mt-0.5 block truncate text-sm sm:text-base font-bold text-ink-primary">
                <span class="sm:hidden">{{ corta(resumen.patrimonio?.total ?? 0) }}</span><span class="hidden sm:inline">{{ oculto ? '••••' : formatCurrency(resumen.patrimonio?.total ?? 0) }}</span>
              </span>
            </router-link>
          </div>
        </template>
      </section>

      <AvisosPagar ref="avisosRef" ambito="personal" />

      <!-- Cada parte de lo personal -->
      <nav aria-label="Secciones personales" class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <router-link
          v-for="s in SECCIONES_PERSONAL"
          :key="s.id"
          :to="s.to"
          class="card flex items-center gap-3 px-4 py-4 transition-colors hover:bg-surface-hover"
        >
          <span class="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-surface-sunken text-accent">
            <AppIcon :name="s.icono" class="h-5 w-5" />
          </span>
          <span class="min-w-0 flex-1">
            <span class="block text-sm font-bold text-ink-primary">{{ s.titulo }}</span>
            <span class="block text-[13px] text-ink-tertiary">{{ s.texto }}</span>
          </span>
          <AppIcon name="chevronRight" class="h-4 w-4 shrink-0 text-ink-tertiary" />
        </router-link>
      </nav>
    </div>
  </AppLayout>
</template>
