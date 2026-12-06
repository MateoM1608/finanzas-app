<script setup>
import AppModal from '../AppModal.vue';
import AppIcon from '../AppIcon.vue';

/**
 * "Más opciones" de los paneles: lo poco frecuente en una hoja que sube
 * desde abajo y se cierra con un gesto. Cada opción lleva a una ruta (`to`)
 * o avisa con `accion` (p. ej. abrir Exportar en otra ventana).
 */
defineProps({
  titulo: { type: String, default: 'Más opciones' },
  opciones: { type: Array, required: true }, // [{ id, texto, detalle?, icono, to? }]
});
const emit = defineEmits(['cerrar', 'accion']);
</script>

<template>
  <AppModal :title="titulo" @close="emit('cerrar')">
    <ul class="-mx-1">
      <li v-for="o in opciones" :key="o.id">
        <component
          :is="o.to ? 'router-link' : 'button'"
          :to="o.to"
          :type="o.to ? undefined : 'button'"
          class="flex w-full items-center gap-3.5 rounded-xl px-2 py-3 text-left hover:bg-surface-hover focus-visible:bg-surface-hover focus-visible:outline-none"
          @click="o.to ? emit('cerrar') : emit('accion', o.id)"
        >
          <span class="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-surface-sunken text-ink-secondary">
            <AppIcon :name="o.icono" class="h-5 w-5" />
          </span>
          <span class="min-w-0 flex-1">
            <span class="block text-[15px] font-semibold text-ink-primary">{{ o.texto }}</span>
            <span v-if="o.detalle" class="block truncate text-xs text-ink-tertiary">{{ o.detalle }}</span>
          </span>
          <AppIcon name="chevronRight" class="h-4 w-4 shrink-0 text-ink-tertiary" />
        </component>
      </li>
    </ul>
  </AppModal>
</template>
