<script setup>
import { ref } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import { extractErrorMessage } from '../api/client.js';
import FormField from '../components/FormField.vue';
import AlertError from '../components/AlertError.vue';
import AuthLayout from '../components/AuthLayout.vue';

const router = useRouter();
const route = useRoute();
const auth = useAuthStore();

const usuario = ref('');
const password = ref('');
const error = ref('');
const loading = ref(false);

async function onSubmit() {
  error.value = '';
  loading.value = true;
  try {
    await auth.login({ usuario: usuario.value, password: password.value });
    router.push(auth.hasHogar ? { name: 'inicio' } : { name: 'onboarding' });
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <AuthLayout lema="Lo personal sigue siendo privado; lo compartido se liquida sin cuentas a mano.">
    <template #titular>Tu dinero y el de tu hogar, <span class="marker">sin enredos.</span></template>

    <div class="mb-7">
      <h1 class="page-title">Bienvenido de nuevo</h1>
      <p class="page-subtitle">Ingresa a tu cuenta para continuar.</p>
    </div>

    <form class="card card-pad space-y-5" @submit.prevent="onSubmit">
      <p v-if="route.query.motivo === 'sesion' && !error" class="rounded-xl border border-warning/30 bg-warning/10 px-3.5 py-2.5 text-sm text-warning">
        Tu sesión terminó. Vuelve a iniciar sesión.
      </p>
      <AlertError :message="error" />

      <FormField
        v-model="usuario"
        label="Usuario"
        autocomplete="username"
        required
        placeholder="tu_usuario"
      />
      <FormField
        v-model="password"
        label="Contraseña"
        type="password"
        autocomplete="current-password"
        required
        placeholder="••••••••"
      />

      <button type="submit" class="btn-primary w-full" :disabled="loading">
        {{ loading ? 'Ingresando…' : 'Ingresar' }}
      </button>
      <p class="text-center text-[13px]">
        <router-link :to="{ name: 'recuperar' }" class="text-ink-secondary hover:text-accent">¿Olvidaste tu contraseña?</router-link>
      </p>
    </form>

    <p class="mt-6 text-center text-sm text-ink-secondary">
      ¿No tienes cuenta?
      <router-link :to="{ name: 'register' }" class="font-medium text-accent hover:text-accent-hover">
        Regístrate
      </router-link>
    </p>
  </AuthLayout>
</template>
