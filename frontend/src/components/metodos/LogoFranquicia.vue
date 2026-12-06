<script setup>
import { computed } from 'vue';
import { franquiciaPorId } from '../../utils/entidades.js';

// Logo de la franquicia (Visa, Mastercard…). `claro`: versión para fondo oscuro.
const props = defineProps({
  franquicia: { type: String, default: null },
  claro: { type: Boolean, default: false },
  alto: { type: Number, default: 18 },
});
const datos = computed(() => franquiciaPorId(props.franquicia));
const src = computed(() => (props.claro && datos.value?.logoClaro) || datos.value?.logo);
</script>

<template>
  <img v-if="datos" :src="src" :alt="datos.nombre" class="shrink-0 object-contain" :style="{ height: `${alto}px`, maxWidth: `${alto * 3}px` }" />
</template>
