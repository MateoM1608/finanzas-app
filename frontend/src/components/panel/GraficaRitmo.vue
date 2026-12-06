<script setup>
import { computed } from 'vue';

/**
 * "¿Cómo voy?": gasto acumulado día a día del período (línea sólida, hasta
 * hoy) contra el período anterior completo (línea punteada). `actual` y
 * `anterior` son acumulados por día (null = día que todavía no llega).
 */
const props = defineProps({
  actual: { type: Array, required: true },
  anterior: { type: Array, default: () => [] },
  etiquetaActual: { type: String, default: 'Este período' },
  etiquetaAnterior: { type: String, default: 'El anterior' },
  descripcion: { type: String, default: '' },
});

const W = 320;
const H = 150;
const PAD = { l: 44, r: 8, t: 8, b: 22 };

const grafica = computed(() => {
  const actual = props.actual;
  const anterior = props.anterior;
  const n = Math.max(actual.length, anterior.length, 2);
  const maxValor = Math.max(1, ...actual.filter((v) => v != null), ...anterior);
  const paso = Math.pow(10, Math.floor(Math.log10(maxValor)));
  const tope = Math.ceil(maxValor / paso) * paso;
  const x = (i) => PAD.l + (i / (n - 1)) * (W - PAD.l - PAD.r);
  const y = (v) => PAD.t + (1 - v / tope) * (H - PAD.t - PAD.b);
  const linea = (serie) =>
    serie
      .map((v, i) => (v == null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`))
      .filter(Boolean)
      .join(' ');
  const ultimo = actual.reduce((u, v, i) => (v != null ? i : u), -1);
  const corto = (v) => (v >= 1_000_000 ? `$${(v / 1_000_000).toLocaleString('es-CO', { maximumFractionDigits: 1 })} M` : `$${Math.round(v / 1000)} mil`);
  return {
    actual: linea(actual),
    anterior: linea(anterior),
    punto: ultimo >= 0 ? { x: x(ultimo), y: y(actual[ultimo]) } : null,
    ejeY: [0, tope / 2, tope].map((v) => ({ y: y(v), texto: v ? corto(v) : '$0' })),
    ejeX: [0, Math.floor((n - 1) / 2), n - 1].map((i) => ({ x: x(i), texto: String(i + 1) })),
  };
});
</script>

<template>
  <div>
    <svg :viewBox="`0 0 ${W} ${H}`" class="mt-3 w-full" role="img" :aria-label="descripcion">
      <g v-for="t in grafica.ejeY" :key="t.texto">
        <line :x1="PAD.l" :x2="W - PAD.r" :y1="t.y" :y2="t.y" class="stroke-border" stroke-width="1" />
        <text :x="PAD.l - 6" :y="t.y + 3.5" text-anchor="end" class="fill-ink-tertiary text-[10px] font-medium">{{ t.texto }}</text>
      </g>
      <text v-for="t in grafica.ejeX" :key="'x' + t.texto" :x="t.x" :y="H - 6" text-anchor="middle" class="fill-ink-tertiary text-[10px] font-medium">{{ t.texto }}</text>
      <polyline :points="grafica.anterior" fill="none" class="stroke-ink-tertiary" stroke-width="2" stroke-dasharray="4 4" stroke-linecap="round" opacity="0.6" />
      <polyline :points="grafica.actual" fill="none" class="stroke-accent" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
      <circle v-if="grafica.punto" :cx="grafica.punto.x" :cy="grafica.punto.y" r="5.5" class="fill-highlight stroke-accent" stroke-width="3" />
    </svg>
    <div class="mt-1 flex gap-4 text-xs font-medium text-ink-secondary">
      <span class="flex items-center gap-1.5"><span class="h-[3px] w-3.5 rounded bg-accent" />{{ etiquetaActual }}</span>
      <span class="flex items-center gap-1.5 capitalize"><span class="h-[3px] w-3.5 rounded bg-ink-tertiary/60" />{{ etiquetaAnterior }}</span>
    </div>
  </div>
</template>
