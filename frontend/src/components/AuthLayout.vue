<script setup>
import AppIcon from './AppIcon.vue';
import ThemeToggle from './ThemeToggle.vue';

/**
 * Marco de las pantallas sin sesión (login, registro, onboarding,
 * recuperar): panel de marca a la izquierda en pantallas grandes (si se pasa
 * el slot `titular`) y el formulario centrado a la derecha.
 */
defineProps({
  // Frase bajo el titular del panel de marca.
  lema: { type: String, default: '' },
  // Ancho máximo del contenido: 'sm' (formularios) o 'md' (onboarding).
  ancho: { type: String, default: 'sm' },
});

const beneficios = [
  { icono: 'wallet', titulo: 'Disponible real', texto: 'Ingresos recibidos menos gastos pagados, sin estimaciones.' },
  { icono: 'scale', titulo: 'Cuadre de cuentas', texto: 'Saldo en vivo de quién le debe a quién, y cuadren cuando quieran.' },
  { icono: 'piggy', titulo: 'Ahorros y límites', texto: 'Metas con sugerencias automáticas y alertas por categoría.' },
];
</script>

<template>
  <div class="min-h-screen bg-canvas" :class="{ 'lg:grid lg:grid-cols-2': $slots.titular }">
    <!-- Panel de marca: solo en pantallas grandes -->
    <aside v-if="$slots.titular" class="scope-brand hidden lg:flex flex-col justify-between p-12 xl:p-16">
      <div class="flex items-center gap-2.5">
        <span class="grid h-9 w-9 place-items-center rounded-xl bg-accent text-accent-on">
          <AppIcon name="logo" class="h-5 w-5" :stroke-width="2.4" />
        </span>
        <span class="text-[15px] font-semibold tracking-tight text-ink-primary">Finanzas</span>
      </div>

      <div class="max-w-md">
        <h2 class="text-display text-ink-primary"><slot name="titular" /></h2>
        <p class="mt-4 text-[15px] leading-relaxed text-ink-secondary">{{ lema }}</p>

        <ul class="mt-10 space-y-6">
          <li v-for="b in beneficios" :key="b.titulo" class="flex gap-4">
            <span class="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-border bg-surface text-accent shadow-card">
              <AppIcon :name="b.icono" class="h-5 w-5" />
            </span>
            <div>
              <p class="text-sm font-semibold text-ink-primary">{{ b.titulo }}</p>
              <p class="mt-0.5 text-[13px] leading-relaxed text-ink-secondary">{{ b.texto }}</p>
            </div>
          </li>
        </ul>
      </div>

      <p class="text-xs text-ink-tertiary">Montos en pesos colombianos · datos personales privados por usuario</p>
    </aside>

    <main class="flex min-h-screen flex-col px-4 py-5 sm:px-8">
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-2.5" :class="{ 'lg:invisible': $slots.titular }">
          <span class="grid h-9 w-9 place-items-center rounded-xl bg-accent text-accent-on">
            <AppIcon name="logo" class="h-5 w-5" :stroke-width="2.4" />
          </span>
          <span class="text-[15px] font-semibold tracking-tight text-ink-primary">Finanzas</span>
        </div>
        <ThemeToggle />
      </div>

      <div class="flex flex-1 items-center justify-center py-10">
        <div class="w-full" :class="ancho === 'md' ? 'max-w-md' : 'max-w-sm'">
          <slot />
        </div>
      </div>
    </main>
  </div>
</template>
