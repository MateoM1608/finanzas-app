<script setup>
import { ref, computed, watch } from 'vue';
import { useRouter } from 'vue-router';
import { actualizarGasto, eliminarGasto, cambiarMetodoGasto } from '../../../api/gastosPersonales.js';
import { actualizarIngreso, eliminarIngreso, cambiarMetodoIngreso } from '../../../api/ingresosPersonales.js';
import { eliminarCompraPersonal } from '../../../api/comprasCuotas.js';
import { confirmar } from '../../../composables/useConfirm.js';
import { extractErrorMessage } from '../../../api/client.js';
import { formatCurrency, formatDate, formatUsd, esCredito } from '../../../utils/format.js';
import { editarGastoPersonal, editarIngresoPersonal, editarCompraPersonal } from '../../../stores/registro.js';
import { useAuthStore } from '../../../stores/auth.js';
import AppModal from '../../AppModal.vue';
import AlertError from '../../AlertError.vue';
import AppIcon from '../../AppIcon.vue';
import { ORIGEN_MOVIMIENTO, esDelHogar, esDeOtraPantalla, tituloMovimiento } from '../../../utils/movimientos.js';
import { iconoDeMovimiento, etiquetaGasto } from './movimientosLista.js';

/**
 * Detalle de un movimiento del panel personal (gasto, ingreso o compra a
 * cuotas) con sus acciones. `fila` = { tipo: 'gasto' | 'ingreso' | 'grupo', mov }.
 * Emite `cambio` cuando algo se guardó (la lista se recarga) y `cerrar`.
 */
const props = defineProps({
  fila: { type: Object, required: true },
  categorias: { type: Array, default: () => [] },
  metodos: { type: Array, default: () => [] },
});
const emit = defineEmits(['cerrar', 'cambio']);

const auth = useAuthStore();
const detalle = ref(props.fila);
watch(() => props.fila, (f) => (detalle.value = f));
const error = ref('');
const ocupado = ref(false);

const numeroCuota = (g) => g.numeroCuota ?? g.pagoGastoHogar?.numeroCuota ?? 0;
const cuotasPagadas = (c) => (c?.cuotas ?? []).filter((q) => q.estado === 'pagado').length;

// Cuota suelta de una compra personal (abierta desde el detalle de la compra).
const compraDelDetalle = computed(() => (detalle.value.tipo === 'gasto' && detalle.value.mov.compraId ? detalle.value.compraPadre ?? null : null));

// Desde una compra se abre una de sus cuotas; "Volver a la compra" regresa.
const grupoAnterior = ref(null);
function abrirCuota(q) {
  const padre = detalle.value.tipo === 'grupo' ? detalle.value.mov.compra : null;
  grupoAnterior.value = detalle.value.tipo === 'grupo' ? detalle.value : null;
  detalle.value = { tipo: 'gasto', mov: q, compraPadre: padre };
}
function volverAlGrupo() {
  detalle.value = grupoAnterior.value;
  grupoAnterior.value = null;
}

// Todo movimiento personal se edita en la misma ventana. El pago de un gasto
// del hogar abre la edición de ese gasto en Hogar (regla del hogar).
const router = useRouter();
const esPagoHogar = (mov) => mov.origen === 'pago_hogar';
const puedeEditar = () => true;
const puedeCambiarEstado = (mov) => !esPagoHogar(mov);
const puedeEliminar = (mov) => !mov.origenConfigId && !esDelHogar(mov) && !mov.compraId && !esDeOtraPantalla(mov);

async function onCambiarEstado() {
  const { tipo, mov } = detalle.value;
  ocupado.value = true;
  error.value = '';
  try {
    const actualizado =
      tipo === 'gasto'
        ? await actualizarGasto(mov.id, { estado: mov.estado === 'pagado' ? 'pendiente' : 'pagado' })
        : await actualizarIngreso(mov.id, { estado: mov.estado === 'recibido' ? 'pendiente' : 'recibido' });
    detalle.value = { ...detalle.value, mov: actualizado };
    emit('cambio');
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    ocupado.value = false;
  }
}

async function onCambiarMetodo(metodoPagoId) {
  const { tipo, mov } = detalle.value;
  error.value = '';
  try {
    const actualizado =
      tipo === 'gasto' ? await cambiarMetodoGasto(mov.id, metodoPagoId || null) : await cambiarMetodoIngreso(mov.id, metodoPagoId || null);
    detalle.value = { ...detalle.value, mov: actualizado };
    emit('cambio');
  } catch (e) {
    error.value = extractErrorMessage(e);
  }
}

async function onEliminar() {
  const { tipo, mov } = detalle.value;
  if (!(await confirmar(`¿Eliminar "${tituloMovimiento(mov, tipo)}" de ${formatCurrency(mov.monto)}? No se puede deshacer.`))) return;
  ocupado.value = true;
  error.value = '';
  try {
    if (tipo === 'gasto') await eliminarGasto(mov.id);
    else await eliminarIngreso(mov.id);
    emit('cambio');
    emit('cerrar');
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    ocupado.value = false;
  }
}

async function onEliminarCompra(compra) {
  const ok = await confirmar(`¿Eliminar la compra "${compra.descripcion}" con sus ${compra.numeroCuotas} cuotas?`, {
    textoAceptar: 'Eliminar',
    peligroso: true,
  });
  if (!ok) return;
  ocupado.value = true;
  error.value = '';
  try {
    await eliminarCompraPersonal(compra.id);
    emit('cambio');
    emit('cerrar');
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    ocupado.value = false;
  }
}

function onEditar() {
  const { tipo, mov } = detalle.value;
  emit('cerrar');
  if (esPagoHogar(mov)) {
    const editar = mov.pagoCuotaHogarId ? `cuenta:${mov.pagoCuotaHogarId}` : `gasto:${mov.pagoGastoHogarId}`;
    router.push({ name: 'panel-hogar', query: { tab: 'gastos', editar } });
    return;
  }
  if (tipo === 'grupo') editarCompraPersonal(mov.compra);
  else if (tipo === 'ingreso') editarIngresoPersonal(mov);
  else editarGastoPersonal(mov);
}
function onEditarCompraDeCuota() {
  const compra = compraDelDetalle.value;
  emit('cerrar');
  if (compra) editarCompraPersonal(compra);
}

</script>

<template>
  <AppModal
    :title="detalle.tipo === 'grupo' ? 'Compra a cuotas' : detalle.tipo === 'ingreso' ? 'Ingreso' : 'Gasto'"
    @close="emit('cerrar')"
  >
    <!-- Compra a cuotas con su avance y sus cuotas -->
    <div v-if="detalle.tipo === 'grupo'" class="space-y-5">
      <div class="text-center">
        <p class="text-sm font-medium text-ink-secondary">{{ detalle.mov.descripcion }}</p>
        <p class="mt-1 text-[2rem] font-extrabold tracking-tight text-ink-primary">−{{ formatCurrency(detalle.mov.monto) }}</p>
        <p class="text-[13px] text-ink-tertiary">
          Compra del {{ formatDate(detalle.mov.fecha) }}<template v-if="detalle.mov.esHogar"> · las cuotas del hogar que pagaste tú</template>
        </p>
        <div v-if="detalle.mov.completa" class="mt-2 flex justify-center"><span class="badge-positive">Pagado</span></div>
      </div>
      <div>
        <div class="mb-1.5 flex justify-between gap-3 text-[13px]">
          <span class="font-medium text-ink-primary">Pagado {{ formatCurrency(detalle.mov.pagado) }}</span>
          <span class="text-ink-tertiary">{{ detalle.mov.pagadas }} de {{ detalle.mov.total }} cuotas</span>
        </div>
        <div class="h-2 overflow-hidden rounded-full bg-surface-sunken" role="progressbar" :aria-valuenow="detalle.mov.porcentaje" aria-valuemin="0" aria-valuemax="100" aria-label="Avance de la compra">
          <div class="h-full rounded-full" :class="detalle.mov.completa ? 'bg-positive' : 'bg-accent'" :style="{ width: `${detalle.mov.porcentaje}%` }" />
        </div>
        <p v-if="!detalle.mov.completa" class="mt-1.5 text-[13px] text-ink-tertiary">Faltan {{ formatCurrency(detalle.mov.pendiente) }}</p>
        <p v-if="detalle.mov.antes" class="mt-1 text-[13px] text-ink-tertiary">
          Incluye {{ detalle.mov.antes }} {{ detalle.mov.antes === 1 ? 'cuota pagada' : 'cuotas pagadas' }} antes de registrarla.
        </p>
      </div>
      <ul class="panel-sunken divide-y divide-border text-sm">
        <li v-for="q in detalle.mov.cuotas" :key="q.id">
          <button type="button" class="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-surface-hover" @click="abrirCuota(q)">
            <span class="min-w-0">
              <span class="block font-medium text-ink-primary">Cuota {{ numeroCuota(q) }}</span>
              <span class="block text-[13px] text-ink-tertiary">{{ formatDate(q.fecha) }}</span>
            </span>
            <span class="flex shrink-0 items-center gap-2">
              <span class="font-semibold text-ink-primary">{{ formatCurrency(q.monto) }}</span>
              <span :class="q.estado === 'pagado' ? 'badge-positive' : 'badge-warning'">{{ q.estado === 'pagado' ? 'Pagada' : 'Pendiente' }}</span>
            </span>
          </button>
        </li>
      </ul>
      <dl class="panel-sunken divide-y divide-border text-sm">
        <div v-if="detalle.mov.metodoPago" class="flex justify-between gap-3 px-4 py-2.5">
          <dt class="text-ink-secondary">Con qué se pagó</dt>
          <dd class="font-medium text-ink-primary">{{ detalle.mov.metodoPago.nombre }}</dd>
        </div>
        <div v-if="detalle.mov.compra" class="flex justify-between gap-3 px-4 py-2.5">
          <dt class="text-ink-secondary">Cobro</dt>
          <dd class="font-medium text-ink-primary">{{ detalle.mov.compra.modoCobro === 'automatico' ? 'Automático' : 'Manual' }}</dd>
        </div>
        <div v-if="detalle.mov.montoUsd" class="flex justify-between gap-3 px-4 py-2.5">
          <dt class="text-ink-secondary">En dólares</dt>
          <dd class="font-medium text-ink-primary">{{ formatUsd(detalle.mov.montoUsd) }}</dd>
        </div>
      </dl>
      <p v-if="esCredito(detalle.mov.metodoPago)" class="text-[13px] text-ink-tertiary">
        Cada cuota cuenta como pagada en su fecha de pago; la plata sale de tu cuenta cuando registras el pago de la {{ detalle.mov.metodoPago.tipo === 'tarjeta_credito' ? 'tarjeta' : 'deuda' }} en Tarjetas y cuentas.
      </p>
      <p v-if="detalle.mov.esHogar" class="text-[13px] text-ink-tertiary">
        Es una compra del hogar: se edita en Hogar → Gastos. Toca una cuota para elegir con qué cuenta la pagaste.
      </p>
      <AlertError :message="error" />
      <div v-if="detalle.mov.compra" class="space-y-2">
        <button type="button" class="btn-primary w-full" @click="onEditar"><AppIcon name="edit" class="h-4 w-4" /> Editar compra</button>
        <button
          v-if="detalle.mov.compra.modoCobro !== 'manual' || !cuotasPagadas(detalle.mov.compra)"
          type="button"
          class="btn-danger w-full"
          :disabled="ocupado"
          @click="onEliminarCompra(detalle.mov.compra)"
        >
          <AppIcon name="trash" class="h-4 w-4" /> Eliminar
        </button>
      </div>
      <router-link v-else-if="detalle.mov.esHogar" :to="{ name: 'panel-hogar' }" class="btn-secondary w-full">
        Ver en Hogar
      </router-link>
    </div>

    <!-- Gasto o ingreso -->
    <div v-else class="space-y-5">
      <button v-if="grupoAnterior" type="button" class="-mt-1 flex items-center gap-0.5 text-sm font-semibold text-accent" @click="volverAlGrupo">
        <AppIcon name="chevronLeft" class="h-4 w-4" /> Volver a {{ grupoAnterior.mov.descripcion }}
      </button>
      <div class="text-center">
        <span
          class="mx-auto grid h-12 w-12 place-items-center rounded-full"
          :class="detalle.tipo === 'ingreso' ? 'bg-positive/10 text-positive' : 'bg-surface-sunken text-ink-secondary'"
        >
          <AppIcon :name="iconoDeMovimiento(detalle.tipo, detalle.mov)" class="h-5 w-5" />
        </span>
        <p class="mt-3 text-sm font-medium text-ink-secondary">{{ tituloMovimiento(detalle.mov, detalle.tipo) }}</p>
        <p class="mt-1 text-[2rem] font-extrabold tracking-tight" :class="detalle.tipo === 'ingreso' ? 'text-positive' : 'text-ink-primary'">
          {{ detalle.tipo === 'ingreso' ? '+' : '−' }}{{ formatCurrency(detalle.mov.monto) }}
        </p>
        <p v-if="detalle.mov.montoUsd" class="text-[13px] text-ink-tertiary">
          {{ formatUsd(detalle.mov.montoUsd) }}<template v-if="detalle.mov.trm"> a {{ formatCurrency(detalle.mov.trm) }}</template>
        </p>
        <div class="mt-2 flex flex-wrap justify-center gap-1.5">
          <span v-if="detalle.tipo === 'gasto'" :class="etiquetaGasto(detalle.mov).clase">{{ etiquetaGasto(detalle.mov).texto }}</span>
          <span v-else-if="detalle.mov.estado === 'pendiente'" class="badge-warning">Pendiente</span>
          <span v-if="detalle.mov.esObligatorio" class="badge-accent">Obligatorio</span>
          <span v-if="detalle.mov.origenConfigId" class="badge-neutral">Fijo</span>
          <span v-if="ORIGEN_MOVIMIENTO[detalle.mov.origen]" class="badge-neutral">
            {{ detalle.mov.origen === 'liquidacion_hogar' && detalle.tipo === 'ingreso' ? 'Reintegro del cuadre' : ORIGEN_MOVIMIENTO[detalle.mov.origen].badge }}
          </span>
          <span v-if="detalle.mov.compra" class="badge-neutral">Cuota {{ detalle.mov.numeroCuota }}/{{ detalle.mov.compra.numeroCuotas }}</span>
        </div>
      </div>

      <dl class="panel-sunken divide-y divide-border text-sm">
        <div class="flex justify-between gap-3 px-4 py-2.5">
          <dt class="text-ink-secondary">Fecha</dt>
          <dd class="font-medium text-ink-primary">{{ formatDate(detalle.mov.fecha) }}</dd>
        </div>
        <div class="flex justify-between gap-3 px-4 py-2.5">
          <dt class="text-ink-secondary">Categoría</dt>
          <dd class="font-medium text-ink-primary">{{ detalle.mov.categoria?.nombre ?? 'Sin categoría' }}</dd>
        </div>
        <div class="flex items-center justify-between gap-3 px-4 py-2.5">
          <dt class="text-ink-secondary">{{ detalle.tipo === 'ingreso' ? 'Dónde entró' : 'Con qué se pagó' }}</dt>
          <dd class="min-w-0 font-medium text-ink-primary">
            <template v-if="esDelHogar(detalle.mov)">
              <label for="det-metodo" class="sr-only">Cuenta</label>
              <select id="det-metodo" class="field !w-auto !py-1.5 !text-base sm:!text-[13px]" :value="detalle.mov.metodoPagoId ?? ''" @change="onCambiarMetodo($event.target.value)">
                <option value="">Sin definir</option>
                <option v-for="m in detalle.tipo === 'ingreso' ? metodos.filter((x) => !esCredito(x)) : metodos" :key="m.id" :value="m.id">
                  {{ m.nombre }}
                </option>
              </select>
            </template>
            <template v-else>{{ detalle.mov.metodoPago?.nombre ?? 'Sin definir' }}</template>
          </dd>
        </div>
        <div v-if="detalle.mov.registradoPor && detalle.mov.registradoPor.id !== auth.usuario?.id" class="flex justify-between gap-3 px-4 py-2.5">
          <dt class="text-ink-secondary">Registrado por</dt>
          <dd class="font-medium text-ink-primary">{{ detalle.mov.registradoPor.nombre }}</dd>
        </div>
      </dl>
      <p v-if="detalle.mov.pagoGastoHogar?.fechaCobro" class="text-[13px] text-ink-tertiary">
        La tarjeta lo cobra el {{ formatDate(detalle.mov.pagoGastoHogar.fechaCobro) }}: desde ese día entra al saldo y al cuadre del hogar.
      </p>
      <p v-if="esPagoHogar(detalle.mov)" class="text-[13px] text-ink-tertiary">
        Es el pago de un gasto del hogar: "Editar" abre ese gasto en Hogar. Aquí también eliges con qué cuenta salió (solo lo ves tú).
      </p>
      <p v-else-if="detalle.mov.origen === 'liquidacion_hogar'" class="text-[13px] text-ink-tertiary">
        Viene de un cuadre del hogar ya cerrado: su valor no cambia; lo demás sí.
      </p>

      <AlertError :message="error" />

      <div class="space-y-2">
        <div class="flex gap-2">
          <button v-if="puedeCambiarEstado(detalle.mov)" type="button" class="btn-secondary flex-1" :disabled="ocupado" @click="onCambiarEstado">
            <AppIcon v-if="detalle.mov.estado === 'pendiente'" name="check" class="h-4 w-4" :stroke-width="2.2" />
            <template v-if="detalle.tipo === 'gasto'">{{ detalle.mov.estado === 'pagado' ? 'Marcar pendiente' : 'Marcar pagado' }}</template>
            <template v-else>{{ detalle.mov.estado === 'recibido' ? 'Marcar pendiente' : 'Marcar recibido' }}</template>
          </button>
          <button v-if="puedeEditar(detalle.mov)" type="button" class="btn-primary flex-1" @click="onEditar">
            <AppIcon :name="esPagoHogar(detalle.mov) ? 'home' : 'edit'" class="h-4 w-4" /> {{ esPagoHogar(detalle.mov) ? 'Editar en Hogar' : 'Editar' }}
          </button>
        </div>
        <button v-if="compraDelDetalle" type="button" class="btn-secondary w-full" @click="onEditarCompraDeCuota">
          <AppIcon name="edit" class="h-4 w-4" /> Editar la compra completa
        </button>
        <button v-if="puedeEliminar(detalle.mov)" type="button" class="btn-danger w-full" :disabled="ocupado" @click="onEliminar">
          <AppIcon name="trash" class="h-4 w-4" /> Eliminar
        </button>
      </div>
    </div>
  </AppModal>
</template>
