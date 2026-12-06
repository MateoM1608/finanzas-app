<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { useRouter } from 'vue-router';
import { obtenerAvisos } from '../../api/avisos.js';
import { actualizarGasto } from '../../api/gastosPersonales.js';
import { pagarCuotaVariable, deshacerPagoCuotaVariable } from '../../api/gastosVariables.js';
import { extractErrorMessage } from '../../api/client.js';
import { formatCurrency, formatDate, hoyISO } from '../../utils/format.js';
import { irAAncla } from '../../composables/useAncla.js';
import { registro } from '../../stores/registro.js';
import AppModal from '../AppModal.vue';
import AppIcon from '../AppIcon.vue';
import AlertError from '../AlertError.vue';

/**
 * "Para pagar": lo mío y lo del hogar que me toca, por urgencia (atrasado,
 * hoy, próximos días; lo del hogar aparte). Cada fila tiene la acción que le
 * corresponde: un gasto pendiente o una cuota manual se pagan aquí mismo
 * (con unos segundos para deshacer); la tarjeta abre su pago; un préstamo o
 * una cuenta fija del hogar llevan a su pantalla, donde se piden más datos.
 */
const emit = defineEmits(['cerrar', 'cambio']);
const router = useRouter();

const datos = ref(null);
const cargando = ref(true);
const error = ref('');
async function cargar() {
  try {
    datos.value = await obtenerAvisos();
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    cargando.value = false;
  }
}
onMounted(cargar);

const avisos = computed(() => {
  if (!datos.value) return [];
  return [...datos.value.personales, ...datos.value.hogar.filter((a) => a.paraMi)];
});
const porFecha = (a, b) => new Date(a.fecha) - new Date(b.fecha);
const grupos = computed(() => {
  const personales = avisos.value.filter((a) => a.ambito === 'personal').sort(porFecha);
  const hogar = avisos.value.filter((a) => a.ambito === 'hogar').sort(porFecha);
  return [
    { id: 'atrasado', titulo: 'Atrasado', color: 'bg-negative', filas: personales.filter((a) => a.estado === 'atrasado') },
    { id: 'hoy', titulo: 'Hoy', color: 'bg-warning', filas: personales.filter((a) => a.estado === 'hoy') },
    { id: 'pronto', titulo: 'Próximos días', color: 'bg-ink-tertiary', filas: personales.filter((a) => a.estado !== 'atrasado' && a.estado !== 'hoy') },
    { id: 'hogar', titulo: 'Del hogar, a tu nombre', color: 'bg-accent', filas: hogar },
  ].filter((g) => g.filas.length);
});
const total = computed(() => avisos.value.reduce((s, a) => s + (a.monto ?? 0), 0));

function cuando(a) {
  if (a.estado === 'atrasado') return { texto: -a.dias === 1 ? 'venció ayer' : `atrasado ${-a.dias} días`, clase: 'text-negative font-semibold' };
  if (a.estado === 'hoy') return { texto: 'vence hoy', clase: 'text-warning font-semibold' };
  return { texto: a.dias === 1 ? 'mañana' : formatDate(a.fecha), clase: '' };
}
const ICONO = { gasto: 'receipt', cuota_compra: 'calendar', cuota_prestamo: 'receipt', tarjeta: 'creditCard', cuenta_hogar: 'home' };

// Qué hace el botón de cada aviso.
const idDe = (a) => String(a.id).split(':')[1];
function accion(a) {
  if (a.ambito === 'personal' && (a.tipo === 'gasto' || a.tipo === 'cuota_compra')) return { texto: 'Pagar', directa: true };
  if (a.ambito === 'hogar' && a.tipo === 'cuota_compra') return { texto: 'Lo pagué', directa: true };
  if (a.tipo === 'tarjeta') return { texto: 'Pagar' };
  if (a.tipo === 'cuenta_hogar') return { texto: 'Lo pagué' };
  return { texto: 'Pagar' };
}

// Pagados aquí: se muestran unos segundos con "Deshacer" antes de salir.
const pagados = ref(new Map()); // aviso.id → timer
const ocupado = ref(null);
async function pagar(a) {
  const acc = accion(a);
  if (!acc.directa) {
    emit('cerrar');
    const destino = a.tipo === 'tarjeta' ? `${a.enlace}&pagar=1` : a.enlace;
    irAAncla(router, destino);
    return;
  }
  ocupado.value = a.id;
  error.value = '';
  try {
    if (a.ambito === 'hogar') await pagarCuotaVariable(idDe(a), { fechaPago: hoyISO() });
    else await actualizarGasto(idDe(a), { estado: 'pagado' });
    const t = setTimeout(() => {
      pagados.value.delete(a.id);
      datos.value = { ...datos.value, personales: datos.value.personales.filter((x) => x.id !== a.id), hogar: datos.value.hogar.filter((x) => x.id !== a.id) };
    }, 5000);
    pagados.value.set(a.id, t);
    registro.version += 1;
    emit('cambio');
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    ocupado.value = null;
  }
}
async function deshacer(a) {
  clearTimeout(pagados.value.get(a.id));
  ocupado.value = a.id;
  try {
    if (a.ambito === 'hogar') await deshacerPagoCuotaVariable(idDe(a));
    else await actualizarGasto(idDe(a), { estado: 'pendiente' });
    pagados.value.delete(a.id);
    registro.version += 1;
    emit('cambio');
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    ocupado.value = null;
  }
}
onBeforeUnmount(() => pagados.value.forEach((t) => clearTimeout(t)));
</script>

<template>
  <AppModal title="Para pagar" @close="emit('cerrar')">
    <div class="-mt-1">
      <p v-if="avisos.length" class="text-[13px] text-ink-tertiary">
        {{ avisos.length }} {{ avisos.length === 1 ? 'pendiente' : 'pendientes' }} · Total <span class="font-bold text-ink-primary">{{ formatCurrency(total) }}</span>
      </p>
      <AlertError :message="error" class="mt-3" />

      <div v-if="cargando" class="mt-3 space-y-2" aria-busy="true">
        <div v-for="n in 4" :key="n" class="h-14 animate-pulse rounded-xl bg-surface-sunken" />
      </div>
      <p v-else-if="!avisos.length" class="empty py-10">
        <AppIcon name="check" class="mx-auto mb-2 h-6 w-6" />
        No tienes nada por pagar en los próximos días.
      </p>

      <section v-for="g in grupos" :key="g.id" class="mt-4">
        <h3 class="flex items-center gap-2 px-1 text-xs font-bold text-ink-secondary">
          <span class="h-2 w-2 rounded-full" :class="g.color" /> {{ g.titulo }}
        </h3>
        <ul class="mt-1 divide-y divide-border/70">
          <li v-for="a in g.filas" :key="a.id" class="flex items-center gap-3 px-1 py-3">
            <span class="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-surface-sunken text-ink-secondary">
              <AppIcon :name="ICONO[a.tipo] ?? 'receipt'" class="h-5 w-5" />
            </span>
            <span class="min-w-0 flex-1">
              <span class="block truncate text-[15px] font-semibold" :class="pagados.has(a.id) ? 'text-ink-tertiary line-through' : 'text-ink-primary'">{{ a.titulo }}</span>
              <span class="block truncate text-xs text-ink-tertiary">
                <template v-if="a.monto != null">{{ formatCurrency(a.monto) }} · </template><span :class="cuando(a).clase">{{ cuando(a).texto }}</span>
              </span>
            </span>
            <button v-if="pagados.has(a.id)" type="button" class="btn-ghost btn-sm shrink-0" :disabled="ocupado === a.id" @click="deshacer(a)">Deshacer</button>
            <button
              v-else
              type="button"
              class="btn-sm shrink-0"
              :class="a.estado === 'atrasado' ? 'btn-primary' : 'btn-secondary'"
              :disabled="ocupado === a.id"
              @click="pagar(a)"
            >
              {{ accion(a).texto }}
            </button>
          </li>
        </ul>
      </section>
    </div>
  </AppModal>
</template>
