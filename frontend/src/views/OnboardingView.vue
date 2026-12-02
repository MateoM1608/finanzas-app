<script setup>
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import { crearHogar, unirseHogar } from '../api/hogares.js';
import { extractErrorMessage } from '../api/client.js';
import FormField from '../components/FormField.vue';
import AlertError from '../components/AlertError.vue';
import AppIcon from '../components/AppIcon.vue';
import AuthLayout from '../components/AuthLayout.vue';

const router = useRouter();
const auth = useAuthStore();

const modo = ref('crear'); // 'crear' | 'unirse'
const error = ref('');
const loading = ref(false);

const nombreHogar = ref('');
const codigo = ref('');

// Opciones de onboarding mostradas como tarjetas (solo presentación).
const opciones = [
  { id: 'crear', icono: 'home', titulo: 'Crear hogar', texto: 'Empieza uno nuevo e invita a los demás.' },
  { id: 'unirse', icono: 'users', titulo: 'Unirme con código', texto: 'Usa la invitación que te compartieron.' },
];

async function onCrear() {
  error.value = '';
  loading.value = true;
  try {
    const { usuario } = await crearHogar({ nombre: nombreHogar.value });
    auth.setUsuario(usuario);
    router.push({ name: 'inicio' });
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    loading.value = false;
  }
}

async function onUnirse() {
  error.value = '';
  loading.value = true;
  try {
    const { usuario } = await unirseHogar(codigo.value.trim().toUpperCase());
    auth.setUsuario(usuario);
    router.push({ name: 'inicio' });
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    loading.value = false;
  }
}

function cambiarModo(nuevo) {
  modo.value = nuevo;
  error.value = '';
}
</script>

<template>
  <AuthLayout lema="El hogar reúne los gastos compartidos; tu panel personal sigue siendo solo tuyo." ancho="md">
    <template #titular>Un hogar, <span class="marker">cuentas claras</span> para todos.</template>

    <div class="mb-7">
      <p class="text-[13px] font-medium text-accent">Un último paso</p>
      <h1 class="page-title mt-1">Configura tu hogar</h1>
      <p class="page-subtitle">Crea un hogar nuevo o únete a uno que ya exista.</p>
    </div>

    <div class="mb-4 grid grid-cols-2 gap-3" role="radiogroup" aria-label="Cómo quieres empezar">
      <button
        v-for="op in opciones"
        :key="op.id"
        type="button"
        role="radio"
        :aria-checked="modo === op.id"
        class="relative flex flex-col items-start gap-3 rounded-2xl border p-4 text-left transition-[background-color,border-color,box-shadow] duration-150"
        :class="
          modo === op.id
            ? 'border-accent bg-accent/10 ring-2 ring-accent/20'
            : 'border-border bg-surface shadow-card hover:border-border-strong hover:bg-surface-hover'
        "
        @click="cambiarModo(op.id)"
      >
        <span
          class="grid h-10 w-10 place-items-center rounded-xl"
          :class="modo === op.id ? 'bg-accent text-accent-on' : 'bg-surface-sunken text-ink-secondary'"
        >
          <AppIcon :name="op.icono" class="h-5 w-5" />
        </span>
        <span>
          <span class="block text-sm font-semibold text-ink-primary">{{ op.titulo }}</span>
          <span class="mt-0.5 block text-xs leading-snug text-ink-secondary">{{ op.texto }}</span>
        </span>
        <span
          v-if="modo === op.id"
          class="absolute right-3 top-3 grid h-5 w-5 place-items-center rounded-full bg-accent text-accent-on"
          aria-hidden="true"
        >
          <AppIcon name="check" class="h-3 w-3" :stroke-width="3" />
        </span>
      </button>
    </div>

    <form v-if="modo === 'crear'" class="card card-pad space-y-5" @submit.prevent="onCrear">
      <AlertError :message="error" />

      <FormField v-model="nombreHogar" label="Nombre del hogar" required placeholder="Casa de Mateo y Dani" />

      <p class="text-xs text-ink-tertiary">
        Sin fechas fijas de corte: registran los gastos del hogar y cuadran cuentas cuando quieran.
      </p>

      <button type="submit" class="btn-primary w-full" :disabled="loading">
        {{ loading ? 'Creando…' : 'Crear hogar' }}
      </button>
    </form>

    <form v-else class="card card-pad space-y-5" @submit.prevent="onUnirse">
      <AlertError :message="error" />

      <FormField
        v-model="codigo"
        label="Código de invitación"
        required
        placeholder="ABCD1234"
        hint="Pídelo a quien administra el hogar; es de un solo uso."
      />

      <button type="submit" class="btn-primary w-full" :disabled="loading">
        {{ loading ? 'Uniéndote…' : 'Unirme al hogar' }}
      </button>
    </form>
  </AuthLayout>
</template>
