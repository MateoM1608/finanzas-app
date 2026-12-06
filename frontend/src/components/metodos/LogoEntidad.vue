<script setup>
import { computed } from 'vue';
import AppIcon from '../AppIcon.vue';
import { entidadPorId, iniciales } from '../../utils/entidades.js';

/**
 * Logo del banco o billetera de una cuenta, en un cuadro redondeado. Sin
 * entidad: el efectivo lleva un billete y lo demás, sus iniciales.
 */
const props = defineProps({
  entidad: { type: String, default: null },
  nombre: { type: String, default: '' },
  tipo: { type: String, default: null },
  tamano: { type: Number, default: 32 },
});
const datos = computed(() => entidadPorId(props.entidad));
const estilo = computed(() => ({ width: `${props.tamano}px`, height: `${props.tamano}px`, borderRadius: `${Math.round(props.tamano * 0.28)}px` }));
</script>

<template>
  <span v-if="datos?.logo" class="inline-grid shrink-0 place-items-center overflow-hidden bg-white ring-1 ring-black/5" :style="estilo">
    <img :src="datos.logo" :alt="datos.nombre" class="object-contain" :class="datos.relleno ? 'h-full w-full' : 'h-[72%] w-[72%]'" />
  </span>
  <span v-else-if="tipo === 'efectivo'" class="inline-grid shrink-0 place-items-center bg-positive/12 text-positive" :style="estilo" aria-hidden="true">
    <AppIcon name="wallet" :style="{ width: `${tamano * 0.55}px`, height: `${tamano * 0.55}px` }" />
  </span>
  <span v-else class="inline-grid shrink-0 place-items-center bg-accent font-extrabold text-accent-on" :style="{ ...estilo, fontSize: `${Math.round(tamano * 0.34)}px` }" aria-hidden="true">
    {{ iniciales(nombre) }}
  </span>
</template>
