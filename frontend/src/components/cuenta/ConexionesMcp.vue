<script setup>
import { computed, ref, onMounted } from 'vue';
import { api, extractErrorMessage } from '../../api/client.js';
import { formatDate } from '../../utils/format.js';
import { confirmar } from '../../composables/useConfirm.js';
import AlertError from '../AlertError.vue';
import FormField from '../FormField.vue';

/**
 * Conexiones MCP: dejan que un asistente (Claude Code, Claude Desktop…) lea
 * tus finanzas y, si lo permites, registre gastos e ingresos. Cada conexión
 * es un token que se muestra una sola vez; se revoca borrándola. Cambiar la
 * contraseña o cerrar las demás sesiones también las corta.
 */
const conexiones = ref([]);
const cargando = ref(true);
const error = ref('');

const nombre = ref('');
const puedeRegistrar = ref(false);
const password = ref('');
const creando = ref(false);
const nueva = ref(null); // { conexion, token } recién creada
const copiado = ref('');

const urlServidor = `${window.location.origin}/api/mcp`;

async function cargar() {
  try {
    conexiones.value = (await api.get('/api/conexiones-mcp')).data.conexiones;
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    cargando.value = false;
  }
}
onMounted(cargar);

async function crear() {
  error.value = '';
  creando.value = true;
  try {
    nueva.value = (
      await api.post('/api/conexiones-mcp', {
        nombre: nombre.value,
        puedeRegistrar: puedeRegistrar.value,
        password: password.value,
      })
    ).data;
    nombre.value = '';
    puedeRegistrar.value = false;
    password.value = '';
    await cargar();
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    creando.value = false;
  }
}

async function eliminar(c) {
  const ok = await confirmar(`¿Quitar la conexión "${c.nombre}"? El asistente que la use dejará de tener acceso.`, {
    textoAceptar: 'Quitar conexión',
  });
  if (!ok) return;
  try {
    await api.delete(`/api/conexiones-mcp/${c.id}`);
    if (nueva.value?.conexion.id === c.id) nueva.value = null;
    await cargar();
  } catch (e) {
    error.value = extractErrorMessage(e);
  }
}

const comandoClaudeCode = computed(
  () => `claude mcp add --transport http finanzas ${urlServidor} --header "Authorization: Bearer ${nueva.value?.token}"`,
);
const configDesktop = computed(() =>
  JSON.stringify(
    {
      mcpServers: {
        finanzas: {
          command: 'npx',
          args: ['-y', 'mcp-remote', urlServidor, '--header', `Authorization: Bearer ${nueva.value?.token}`],
        },
      },
    },
    null,
    2,
  ),
);

async function copiar(texto, que) {
  try {
    await navigator.clipboard.writeText(texto);
    copiado.value = que;
    setTimeout(() => (copiado.value = ''), 2000);
  } catch {
    error.value = 'No se pudo copiar: selecciónalo y cópialo a mano.';
  }
}
</script>

<template>
  <div class="space-y-6">
    <section class="card card-pad">
      <h2 class="section-title">Conectar un asistente</h2>
      <p class="section-hint mb-4">
        Con una conexión, Claude (en Claude Code o Claude Desktop) puede consultar tus movimientos, tu Disponible, el
        gasto por categoría, lo que tienes por pagar y el hogar, para responderte con tus datos reales. Si lo permites,
        también puede registrar gastos e ingresos por ti.
      </p>
      <AlertError :message="error" class="mb-3" />

      <div v-if="nueva" class="mb-5 space-y-4 rounded-xl border border-warning/30 bg-warning/10 p-4">
        <p class="text-[13px] font-medium text-warning">
          Copia la llave ahora: no se vuelve a mostrar. Quien la tenga puede ver tus finanzas, así que no la compartas.
        </p>
        <div>
          <p class="mb-1 text-xs text-ink-secondary">Llave de «{{ nueva.conexion.nombre }}»</p>
          <div class="flex flex-wrap items-center gap-2">
            <code class="min-w-0 flex-1 break-all rounded-lg bg-surface px-3 py-2 font-mono text-[13px] text-ink-primary">{{ nueva.token }}</code>
            <button type="button" class="btn-secondary btn-sm" @click="copiar(nueva.token, 'token')">
              {{ copiado === 'token' ? 'Copiada' : 'Copiar' }}
            </button>
          </div>
        </div>
        <div>
          <p class="mb-1 text-xs text-ink-secondary">Claude Code: corre esto en una terminal</p>
          <pre class="overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-surface px-3 py-2 font-mono text-[12px] text-ink-primary">{{ comandoClaudeCode }}</pre>
          <button type="button" class="btn-ghost btn-sm mt-1" @click="copiar(comandoClaudeCode, 'code')">
            {{ copiado === 'code' ? 'Copiado' : 'Copiar comando' }}
          </button>
        </div>
        <div>
          <p class="mb-1 text-xs text-ink-secondary">
            Claude Desktop: Configuración → Desarrollador → Editar configuración, y agrega esto en
            <span class="font-mono">claude_desktop_config.json</span> (necesita Node.js instalado)
          </p>
          <pre class="overflow-x-auto rounded-lg bg-surface px-3 py-2 font-mono text-[12px] text-ink-primary">{{ configDesktop }}</pre>
          <button type="button" class="btn-ghost btn-sm mt-1" @click="copiar(configDesktop, 'desktop')">
            {{ copiado === 'desktop' ? 'Copiada' : 'Copiar configuración' }}
          </button>
        </div>
        <button type="button" class="btn-secondary btn-sm" @click="nueva = null">Ya la guardé</button>
      </div>

      <form class="space-y-3" @submit.prevent="crear">
        <FormField v-model="nombre" label="Nombre de la conexión" placeholder="Claude en mi computador" maxlength="60" required />
        <label class="flex items-start gap-3 text-sm text-ink-primary">
          <input v-model="puedeRegistrar" type="checkbox" class="mt-1 h-4 w-4 shrink-0" />
          <span>
            Permitir que registre gastos e ingresos
            <span class="block text-xs text-ink-secondary">Si no lo marcas, solo podrá consultar.</span>
          </span>
        </label>
        <div class="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div class="flex-1">
            <FormField v-model="password" type="password" label="Tu contraseña (para confirmar)" autocomplete="current-password" required />
          </div>
          <button type="submit" class="btn-primary" :disabled="creando || !nombre.trim() || !password">
            {{ creando ? 'Creando…' : 'Crear conexión' }}
          </button>
        </div>
      </form>
    </section>

    <section class="card card-pad">
      <h2 class="section-title">Tus conexiones</h2>
      <p class="section-hint mb-4">Dirección del servidor: <span class="break-all font-mono text-ink-primary">{{ urlServidor }}</span></p>
      <p v-if="cargando" class="text-sm text-ink-secondary">Cargando…</p>
      <p v-else-if="!conexiones.length" class="text-sm text-ink-secondary">Todavía no has conectado ningún asistente.</p>
      <ul v-else class="divide-y divide-border">
        <li v-for="c in conexiones" :key="c.id" class="flex items-center gap-3 py-3">
          <div class="min-w-0 flex-1">
            <p class="truncate font-medium text-ink-primary">{{ c.nombre }}</p>
            <p class="text-xs text-ink-secondary">
              {{ c.puedeRegistrar ? 'Consulta y registra' : 'Solo consulta' }} · <span class="font-mono">{{ c.prefijo }}…</span> ·
              {{ c.ultimoUso ? `usada el ${formatDate(c.ultimoUso)}` : 'sin usar' }}
            </p>
            <p v-if="!c.vigente" class="mt-1 text-xs text-warning">
              Dejó de funcionar porque cambiaste la contraseña o cerraste las demás sesiones. Quítala y crea otra.
            </p>
          </div>
          <button type="button" class="btn-ghost btn-sm text-negative" @click="eliminar(c)">Quitar</button>
        </li>
      </ul>
    </section>
  </div>
</template>
