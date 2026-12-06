<script setup>
import AppLayout from '../components/AppLayout.vue';
import AppIcon from '../components/AppIcon.vue';
import AhorrosPersonalesSection from '../components/personal/AhorrosPersonalesSection.vue';

// Ahorros personales: metas, aportes y retiros. Se abre desde la acción
// "Ahorros" del Panel personal (más adelante vivirá en Patrimonio).
</script>

<template>
  <AppLayout title="Ahorros" subtitle="Tus metas de ahorro, lo que llevas y lo que aportas cada ciclo.">
    <template #actions>
      <router-link :to="{ name: 'personal' }" class="btn-ghost btn-sm"><AppIcon name="chevronLeft" class="h-4 w-4" /> Personal</router-link>
      <router-link :to="{ name: 'configuracion-personal', query: { tab: 'ahorros' } }" class="btn-secondary btn-sm">Configurar</router-link>
    </template>
    <section class="card card-pad">
      <AhorrosPersonalesSection :ciclo="0" />
    </section>
  </AppLayout>
</template>
