<script setup>
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import { extractErrorMessage } from '../api/client.js';
import FormField from '../components/FormField.vue';
import AlertError from '../components/AlertError.vue';
import AuthLayout from '../components/AuthLayout.vue';

const router = useRouter();
const auth = useAuthStore();

const nombre = ref('');
const usuario = ref('');
const password = ref('');
const confirmarPassword = ref('');
const error = ref('');
const loading = ref(false);

async function onSubmit() {
  error.value = '';

  if (password.value !== confirmarPassword.value) {
    error.value = 'Las contraseñas no coinciden';
    return;
  }

  loading.value = true;
  try {
    await auth.register({ nombre: nombre.value, usuario: usuario.value, password: password.value });
    router.push({ name: 'onboarding' });
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <AuthLayout lema="Un panel privado para ti y uno compartido para el hogar, conectados entre sí.">
    <template #titular>Ordena tus finanzas <span class="marker">y las de tu hogar.</span></template>

    <div class="mb-7">
      <h1 class="page-title">Crea tu cuenta</h1>
      <p class="page-subtitle">Empieza a organizar tus finanzas en minutos.</p>
    </div>

    <form class="card card-pad space-y-5" @submit.prevent="onSubmit">
      <AlertError :message="error" />

      <FormField v-model="nombre" label="Nombre" autocomplete="name" required placeholder="Tu nombre" />
      <FormField
        v-model="usuario"
        label="Usuario"
        autocomplete="username"
        required
        placeholder="elige_un_usuario"
      />
      <FormField
        v-model="password"
        label="Contraseña"
        type="password"
        autocomplete="new-password"
        required
        placeholder="Mínimo 8 caracteres"
      />
      <FormField
        v-model="confirmarPassword"
        label="Confirmar contraseña"
        type="password"
        autocomplete="new-password"
        required
        placeholder="Repite tu contraseña"
      />

      <button type="submit" class="btn-primary w-full" :disabled="loading">
        {{ loading ? 'Creando cuenta…' : 'Crear cuenta' }}
      </button>
    </form>

    <p class="mt-6 text-center text-sm text-ink-secondary">
      ¿Ya tienes cuenta?
      <router-link :to="{ name: 'login' }" class="font-medium text-accent hover:text-accent-hover">
        Inicia sesión
      </router-link>
    </p>
  </AuthLayout>
</template>
