<script setup>
import AppLayout from '../components/AppLayout.vue';
import AppIcon from '../components/AppIcon.vue';
import ProximosMesesSection from '../components/personal/ProximosMesesSection.vue';

// Mis próximos meses: lo comprometido cada mes y lo que quedaría libre.
// Se abre desde la acción "Proyección" del Panel personal.
</script>

<template>
  <AppLayout title="Proyección" subtitle="Lo que ya tienes comprometido cada mes y lo que te quedaría libre.">
    <template #actions>
      <router-link :to="{ name: 'personal' }" class="btn-ghost btn-sm"><AppIcon name="chevronLeft" class="h-4 w-4" /> Personal</router-link>
    </template>
    <ProximosMesesSection />
  </AppLayout>
</template>
