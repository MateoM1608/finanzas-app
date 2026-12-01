<script setup>
import { computed, ref, watch } from 'vue';
import { Bar } from 'vue-chartjs';
import { formatCurrency } from '../utils/format.js';
import { useChartTheme } from '../composables/useChartTheme.js';
import AppIcon from './AppIcon.vue';

/**
 * Informe "En qué gastas" (personal y del hogar): categorías ordenadas de
 * mayor a menor con su cambio contra el período anterior a la misma fecha y
 * su límite o tope, y el gasto día por día. Los datos vienen armados del
 * backend (utils/informeGasto.js); acá solo se dibujan.
 */
const props = defineProps({
  informe: { type: Object, required: true },
  // Cómo nombrar el período anterior: "noviembre", "el ciclo anterior"…
  anterior: { type: String, required: true },
  // "límite" (personal) o "tope" (hogar).
  palabraLimite: { type: String, default: 'límite' },
  vacio: { type: String, default: 'Todavía no hay gastos en este período.' },
});

const VISIBLES = 6;
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

const abierta = ref(null);
const todas = ref(false);
const diaElegido = ref(null);
watch(
  () => props.informe,
  () => {
    abierta.value = null;
    todas.value = false;
    diaElegido.value = null;
  },
);

function cambio(actual, anterior) {
  if (!anterior) return actual > 0 ? { texto: 'Nuevo', tono: 'neutro' } : null;
  const pct = Math.round(((actual - anterior) / anterior) * 100);
  if (pct === 0) return { texto: 'Igual', tono: 'neutro' };
  return {
    texto: `${pct > 0 ? '+' : '−'}${Math.abs(pct)} %`,
    tono: pct >= 15 ? 'malo' : pct <= -5 ? 'bueno' : 'neutro',
  };
}
const TONOS = { malo: 'text-negative', bueno: 'text-positive', neutro: 'text-ink-tertiary' };

const total = computed(() => props.informe.total);
const diferencia = computed(() => props.informe.total - props.informe.totalAnterior);
const cambioTotal = computed(() => cambio(props.informe.total, props.informe.totalAnterior));
const aEstaFecha = computed(() => (props.informe.enCurso ? ' a esta fecha' : ''));

const categorias = computed(() => props.informe.categorias);
const visibles = computed(() => (todas.value ? categorias.value : categorias.value.slice(0, VISIBLES)));
// La barra más larga es la categoría (o el límite) más grande.
const escala = computed(() => Math.max(1, ...categorias.value.map((c) => Math.max(c.monto, c.limite ?? 0))));
const ancho = (v) => `${Math.min(100, (v / escala.value) * 100)}%`;

// Día por día.
const { paleta, opcionesBarras } = useChartTheme();
const dias = computed(() => props.informe.dias);
const diasConDato = computed(() => dias.value.filter((d) => d.monto != null));
const promedio = computed(() => {
  const n = diasConDato.value.length;
  return n ? diasConDato.value.reduce((a, d) => a + d.monto, 0) / n : 0;
});
const diaMayor = computed(() => diasConDato.value.reduce((m, d) => (d.monto > (m?.monto ?? 0) ? d : m), null));
const etiquetaDia = (fecha) => `${Number(fecha.slice(8))} ${MESES[Number(fecha.slice(5, 7)) - 1]}`;

const datosDias = computed(() => {
  const p = paleta.value;
  return {
    labels: dias.value.map((d) => Number(d.fecha.slice(8))),
    datasets: [
      {
        type: 'line',
        label: 'Promedio',
        data: dias.value.map(() => Math.round(promedio.value)),
        borderColor: p.ticks,
        borderDash: [4, 4],
        borderWidth: 1.5,
        pointRadius: 0,
        pointHoverRadius: 0,
      },
      {
        label: 'Gastado',
        data: dias.value.map((d) => d.monto),
        backgroundColor: dias.value.map((d) => (d.fecha === diaElegido.value?.fecha ? p.series[1] : p.series[0])),
        borderRadius: 3,
        maxBarThickness: 14,
      },
    ],
  };
});
const baseDias = opcionesBarras();
const opcionesDias = computed(() => ({
  ...baseDias.value,
  interaction: { mode: 'nearest', axis: 'x', intersect: false },
  plugins: {
    ...baseDias.value.plugins,
    tooltip: {
      ...baseDias.value.plugins.tooltip,
      filter: (item) => item.dataset.label !== 'Promedio',
      callbacks: { ...baseDias.value.plugins.tooltip.callbacks, title: (items) => etiquetaDia(dias.value[items[0].dataIndex].fecha) },
    },
  },
  scales: {
    ...baseDias.value.scales,
    x: { ...baseDias.value.scales.x, ticks: { ...baseDias.value.scales.x.ticks, autoSkip: true, maxRotation: 0, maxTicksLimit: 11 } },
  },
  onClick: (_e, elementos) => {
    const el = elementos.find((x) => x.datasetIndex === 1) ?? elementos[0];
    if (!el) return;
    const d = dias.value[el.index];
    diaElegido.value = d.monto != null && d.fecha !== diaElegido.value?.fecha ? d : null;
  },
}));
</script>

<template>
  <div class="grid gap-x-8 gap-y-5 xl:grid-cols-5">
    <!-- En qué gastas -->
    <div class="xl:col-span-3 min-w-0">
      <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p class="text-2xl font-semibold tracking-tight text-ink-primary">{{ formatCurrency(total) }}</p>
        <p v-if="informe.totalAnterior || total" class="text-[13px]">
          <span v-if="cambioTotal" :class="TONOS[cambioTotal.tono]" class="mr-1 font-semibold">{{ cambioTotal.texto }}</span>
          <span class="text-ink-tertiary">
            {{ diferencia >= 0 ? `${formatCurrency(diferencia)} más` : `${formatCurrency(-diferencia)} menos` }} que {{ anterior }}{{ aEstaFecha }}
          </span>
        </p>
      </div>
      <div v-if="informe.limiteTotal" class="mt-2">
        <div class="h-1.5 overflow-hidden rounded-full bg-surface-sunken">
          <div
            class="h-full rounded-full"
            :class="total > informe.limiteTotal ? 'bg-negative' : total >= informe.limiteTotal * 0.8 ? 'bg-warning' : 'bg-accent'"
            :style="{ width: `${Math.min(100, (total / informe.limiteTotal) * 100)}%` }"
          />
        </div>
        <p class="mt-1 text-xs text-ink-tertiary">
          {{ Math.round((total / informe.limiteTotal) * 100) }} % del {{ palabraLimite }} de {{ formatCurrency(informe.limiteTotal) }}
        </p>
      </div>

      <p v-if="!categorias.length" class="empty mt-4">{{ vacio }}</p>
      <ul v-else class="mt-3 divide-y divide-border">
        <li v-for="c in visibles" :key="c.clave">
          <button
            type="button"
            class="w-full py-2 text-left"
            :aria-expanded="abierta === c.clave"
            @click="abierta = abierta === c.clave ? null : c.clave"
          >
            <span class="flex items-baseline gap-2 text-sm">
              <span class="min-w-0 flex-1 truncate" :class="c.monto ? 'text-ink-primary' : 'text-ink-tertiary'">{{ c.nombre }}</span>
              <span
                v-if="cambio(c.monto, c.anterior)"
                class="shrink-0 text-xs font-medium"
                :class="TONOS[cambio(c.monto, c.anterior).tono]"
              >{{ cambio(c.monto, c.anterior).texto }}</span>
              <span class="w-[92px] shrink-0 text-right font-semibold tabular-nums text-ink-primary">{{ formatCurrency(c.monto) }}</span>
            </span>
            <span class="relative mt-1 block h-1.5 rounded-full bg-surface-sunken">
              <span
                class="absolute inset-y-0 left-0 rounded-full"
                :class="c.limite && c.monto > c.limite ? 'bg-negative' : 'bg-accent'"
                :style="{ width: ancho(c.monto) }"
              />
              <span
                v-if="c.limite"
                class="absolute -top-0.5 h-2.5 w-0.5 rounded bg-ink-primary"
                :style="{ left: ancho(c.limite) }"
                :title="`${palabraLimite} ${formatCurrency(c.limite)}`"
              />
            </span>
          </button>
          <div v-if="abierta === c.clave" class="mb-2 rounded-lg bg-surface-sunken/60 px-3 py-2 text-[13px]">
            <p class="text-ink-tertiary">
              {{ c.porcentaje }} % del total · {{ c.movimientos }} {{ c.movimientos === 1 ? 'movimiento' : 'movimientos' }} ·
              {{ formatCurrency(c.anterior) }} en {{ anterior }}{{ aEstaFecha }}
            </p>
            <p v-if="c.limite" class="mt-0.5" :class="c.monto > c.limite ? 'text-negative' : 'text-ink-secondary'">
              {{ c.monto > c.limite ? `Pasaste el ${palabraLimite} por ${formatCurrency(c.monto - c.limite)}` : `Quedan ${formatCurrency(c.limite - c.monto)} de ${formatCurrency(c.limite)}` }}
            </p>
            <ul v-if="c.detalle.length" class="mt-1.5 space-y-0.5">
              <li v-for="d in c.detalle" :key="d.descripcion" class="flex justify-between gap-3">
                <span class="truncate text-ink-secondary">{{ d.descripcion }}<template v-if="d.veces > 1"> · {{ d.veces }} veces</template></span>
                <span class="shrink-0 tabular-nums text-ink-primary">{{ formatCurrency(d.monto) }}</span>
              </li>
            </ul>
            <p v-if="c.otrosDetalle" class="mt-0.5 text-xs text-ink-tertiary">y {{ c.otrosDetalle }} más</p>
          </div>
        </li>
      </ul>
      <button
        v-if="categorias.length > VISIBLES"
        type="button"
        class="btn-ghost btn-sm mt-1"
        @click="todas = !todas"
      >
        {{ todas ? 'Ver menos' : `Ver las ${categorias.length} categorías` }}
      </button>
    </div>

    <!-- Día por día -->
    <div class="xl:col-span-2 min-w-0 border-t border-border pt-4 xl:border-t-0 xl:border-l xl:pl-8 xl:pt-0">
      <div class="flex items-baseline justify-between gap-3">
        <h3 class="text-sm font-semibold text-ink-primary">Día por día</h3>
        <p class="text-xs text-ink-tertiary">Promedio {{ formatCurrency(Math.round(promedio)) }}</p>
      </div>
      <div class="mt-2 h-40 xl:h-52">
        <Bar :data="datosDias" :options="opcionesDias" />
      </div>
      <p class="mt-1.5 text-xs text-ink-tertiary">
        <template v-if="diaElegido">
          <AppIcon name="calendar" class="mr-1 inline h-3.5 w-3.5 align-[-2px]" />{{ etiquetaDia(diaElegido.fecha) }}:
          <span class="font-semibold text-ink-primary">{{ formatCurrency(diaElegido.monto) }}</span>
        </template>
        <template v-else-if="diaMayor">
          El día más alto fue el {{ etiquetaDia(diaMayor.fecha) }} ({{ formatCurrency(diaMayor.monto) }}). Toca un día para ver su total.
        </template>
        <template v-else>Sin gastos todavía.</template>
      </p>
    </div>
  </div>
</template>
