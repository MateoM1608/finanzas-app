<script setup>
import { computed } from 'vue';

/**
 * Insignia del estado de un gasto del hogar (cuota de cuenta fija o gasto
 * variable) en su ciclo por_pagar → pagado → en_cuadre → cuadrado.
 * `estados` limita cuáles se muestran (ej. solo "En cuadre").
 */
const props = defineProps({
  estado: { type: String, default: null },
  estados: { type: Array, default: null },
});

const ESTADO_INFO = {
  por_pagar: { label: 'Por pagar', clase: 'badge-negative' },
  pagado: { label: 'Sin cuadrar', clase: 'badge-warning' },
  en_cuadre: { label: 'En cuadre', clase: 'badge-accent' },
  cuadrado: { label: 'Cuadrado', clase: 'badge-positive' },
};

const info = computed(() => {
  if (props.estados && !props.estados.includes(props.estado)) return null;
  return ESTADO_INFO[props.estado] ?? null;
});
</script>

<template>
  <span v-if="info" :class="info.clase">{{ info.label }}</span>
</template>
