<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { useRouter } from 'vue-router';
import { obtenerAvisos } from '../../api/avisos.js';
import { actualizarGasto, eliminarGasto } from '../../api/gastosPersonales.js';
import { crearOcurrenciaFijo } from '../../api/gastosFijosConfig.js';
import { listarMetodosPago, registrarPagoTarjeta } from '../../api/metodosPagoPersonales.js';
import { pagarCuotaVariable, deshacerPagoCuotaVariable } from '../../api/gastosVariables.js';
import { extractErrorMessage } from '../../api/client.js';
import { formatCurrency, formatDate, hoyISO, esCredito } from '../../utils/format.js';
import { irAAncla } from '../../composables/useAncla.js';
import { registro } from '../../stores/registro.js';
import AppModal from '../AppModal.vue';
import AppIcon from '../AppIcon.vue';
import AlertError from '../AlertError.vue';
import FormField from '../FormField.vue';

/**
 * "Para pagar": lo mío y lo del hogar que me toca, por urgencia (atrasado,
 * hoy, próximos días; lo del hogar aparte; y lo que queda del mes, para
 * pagarlo por adelantado). Cada fila tiene la acción que le
 * corresponde: un gasto pendiente o una cuota manual abren una ventana para
 * confirmar o corregir valor, fecha y cuenta antes de pagar (y después hay
 * unos segundos para deshacer, que también devuelve los datos de antes); la
 * tarjeta abre su pago; un préstamo o una cuenta fija del hogar llevan a su
 * pantalla, donde se piden más datos.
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

// Cuentas para el pago (un gasto se puede pagar con cualquiera, también tarjeta).
const metodos = ref([]);
// Cuentas de donde sale la plata (sin tarjetas ni créditos).
const cuentas = computed(() => metodos.value.filter((m) => !esCredito(m)));
const cuentaSugerida = () => (cuentas.value.find((m) => m.tipo === 'debito') ?? cuentas.value[0])?.id ?? '';
onMounted(() => listarMetodosPago().then((m) => (metodos.value = m)).catch(() => {}));

const avisos = computed(() => {
  if (!datos.value) return [];
  return [...datos.value.personales, ...datos.value.hogar.filter((a) => a.paraMi)];
});
// Lo que vence después de los próximos días y hasta el fin de mes (mío o a mi nombre).
const masAdelante = computed(() => (datos.value?.masAdelante ?? []).filter((a) => a.paraMi));
const todos = computed(() => [...avisos.value, ...masAdelante.value]);
const porFecha = (a, b) => new Date(a.fecha) - new Date(b.fecha);
// Todo lo de un mismo crédito de almacén (Addi…) que se paga el mismo día es
// un solo pago: el "Pago de …" de lo mío (con sus cuotas, que ya van dentro) y
// las cuotas del hogar a mi nombre. Se junta en una fila con el total, y un
// solo pago desde una cuenta lo cubre todo.
const dia = (f) => String(f).slice(0, 10);
function juntarCredito(lista) {
  const fuera = [];
  const porClave = new Map();
  for (const a of lista) {
    if (!a.credito) {
      fuera.push(a);
      continue;
    }
    const clave = `${a.credito.id}:${dia(a.fecha)}`;
    if (!porClave.has(clave)) porClave.set(clave, []);
    porClave.get(clave).push(a);
  }
  for (const [clave, lista] of porClave) {
    const tarjeta = lista.find((x) => x.tipo === 'tarjeta') ?? null;
    // Sin el "Pago de …" del crédito, lo mío con él se paga aparte, como antes.
    const aparte = tarjeta ? [] : lista.filter((x) => x.incluidoEnPago);
    fuera.push(...aparte);
    const juntos = lista.filter((x) => !aparte.includes(x));
    if (!juntos.length) continue;
    if (juntos.length === 1) {
      fuera.push(juntos[0]);
      continue;
    }
    const hogar = juntos.filter((x) => x.ambito === 'hogar');
    const incluidas = juntos.filter((x) => x.incluidoEnPago);
    const { nombre } = juntos[0].credito;
    fuera.push({
      ...(tarjeta ?? hogar[0]),
      id: `credito:${clave}`,
      tipo: 'grupo_credito',
      ambito: tarjeta ? 'personal' : 'hogar',
      titulo: `Pago de ${nombre}`,
      detalle: tarjeta ? (hogar.length ? `con ${hogar.length} del hogar` : '') : `${hogar.length} cuotas`,
      monto: (tarjeta?.monto ?? 0) + hogar.reduce((s, x) => s + (x.monto ?? 0), 0),
      pideCuenta: true,
      tarjeta,
      incluidas,
      items: hogar,
      idsJuntos: juntos.map((x) => x.id),
      // Para mostrar en la ventana de pago.
      partes: [
        ...(tarjeta ? [{ id: tarjeta.id, titulo: `Tus compras con ${nombre}`, detalle: 'Lo tuyo que se paga ese día', monto: tarjeta.monto }] : []),
        ...hogar.map((x) => ({ id: x.id, titulo: x.titulo, detalle: 'Del hogar', monto: x.monto })),
      ],
    });
  }
  return fuera;
}
const grupos = computed(() => {
  const juntos = juntarCredito(avisos.value);
  const personales = juntos.filter((a) => a.ambito === 'personal').sort(porFecha);
  const hogar = juntos.filter((a) => a.ambito === 'hogar').sort(porFecha);
  return [
    { id: 'atrasado', titulo: 'Atrasado', color: 'bg-negative', filas: personales.filter((a) => a.estado === 'atrasado') },
    { id: 'hoy', titulo: 'Hoy', color: 'bg-warning', filas: personales.filter((a) => a.estado === 'hoy') },
    { id: 'pronto', titulo: 'Próximos días', color: 'bg-ink-tertiary', filas: personales.filter((a) => a.estado !== 'atrasado' && a.estado !== 'hoy') },
    { id: 'hogar', titulo: 'Del hogar, a tu nombre', color: 'bg-accent', filas: hogar },
    { id: 'mes', titulo: 'Más adelante este mes', color: 'bg-border', filas: juntarCredito(masAdelante.value).sort(porFecha) },
  ].filter((g) => g.filas.length);
});
// Cuántos pagos hay (las cuotas juntadas de un crédito cuentan como uno).
const filas = computed(() => grupos.value.reduce((n, g) => n + g.filas.length, 0));
// Sobre las filas: lo que ya va dentro del pago de un crédito no se suma dos veces.
const total = computed(() => grupos.value.reduce((s, g) => s + g.filas.reduce((t, a) => t + (a.monto ?? 0), 0), 0));

function cuando(a) {
  if (a.estado === 'atrasado') return { texto: -a.dias === 1 ? 'venció ayer' : `atrasado ${-a.dias} días`, clase: 'text-negative font-semibold' };
  if (a.estado === 'hoy') return { texto: 'vence hoy', clase: 'text-warning font-semibold' };
  return { texto: a.dias === 1 ? 'mañana' : formatDate(a.fecha), clase: '' };
}
const ICONO = { grupo_credito: 'creditCard', gasto: 'receipt', gasto_fijo: 'receipt', cuota_compra: 'calendar', cuota_prestamo: 'receipt', tarjeta: 'creditCard', cuenta_hogar: 'home' };

// Qué hace el botón de cada aviso. Un fijo que todavía no existía queda con
// el id del gasto que se creó al pagarlo (para "Deshacer").
const creados = new Map(); // aviso.id → id del gasto creado
const idDe = (a) => creados.get(a.id) ?? String(a.id).split(':')[1];
function accion(a) {
  if (a.ambito === 'personal' && (a.tipo === 'gasto' || a.tipo === 'cuota_compra' || a.tipo === 'gasto_fijo')) return { texto: 'Pagar', directa: true };
  if (a.tipo === 'grupo_credito') return { texto: a.tarjeta ? 'Pagar' : 'Lo pagué', directa: true };
  if (a.ambito === 'hogar' && a.tipo === 'cuota_compra') return { texto: 'Lo pagué', directa: true };
  if (a.tipo === 'tarjeta') return { texto: 'Pagar' };
  if (a.tipo === 'cuenta_hogar') return { texto: 'Lo pagué' };
  return { texto: 'Pagar' };
}

// Pagados aquí: se muestran unos segundos con "Deshacer" antes de salir.
const pagados = ref(new Map()); // aviso.id → timer
// Datos de antes de pagar, para que "Deshacer" los devuelva.
const previos = new Map();
// Pago registrado al crédito desde un grupo (aviso.id → id del movimiento), para "Deshacer".
const pagosCredito = new Map();
const ocupado = ref(null);
// Ventana de confirmación: { aviso, monto, fecha, metodoPagoId }. Abre con los
// datos como están: si no se corrige nada, el pago queda igual que antes.
const confirmando = ref(null);
const errorConfirmar = ref('');
function pagar(a) {
  const acc = accion(a);
  if (!acc.directa) {
    emit('cerrar');
    const destino = a.tipo === 'tarjeta' ? `${a.enlace}&pagar=1` : a.enlace;
    irAAncla(router, destino);
    return;
  }
  errorConfirmar.value = '';
  confirmando.value = {
    aviso: a,
    monto: a.monto != null ? String(a.monto) : '',
    // Lo del hogar y lo que se adelanta se marca pagado hoy; lo personal ya
    // vencido conserva su fecha salvo que se cambie.
    fecha: a.ambito === 'hogar' || String(a.fecha).slice(0, 10) > hoyISO() ? hoyISO() : String(a.fecha).slice(0, 10),
    // Una cuota de un crédito de almacén (Addi…) se paga desde una cuenta.
    metodoPagoId: a.pideCuenta || metodos.value.find((m) => m.id === a.metodoPagoId)?.tipo === 'credito_almacen' ? cuentaSugerida() : a.metodoPagoId ?? '',
  };
}
async function confirmarPago() {
  const c = confirmando.value;
  const a = c.aviso;
  ocupado.value = a.id;
  errorConfirmar.value = '';
  try {
    if (a.tipo === 'grupo_credito') {
      // Lo mío: un pago al crédito desde la cuenta; sus cuotas quedan pagadas.
      if (a.tarjeta && !pagosCredito.has(a.id)) {
        const pago = await registrarPagoTarjeta(a.credito.id, { monto: a.tarjeta.monto, fecha: c.fecha, metodoPagoId: c.metodoPagoId || undefined });
        pagosCredito.set(a.id, pago.id);
      }
      for (const x of a.incluidas) {
        if (!x.pagado) await actualizarGasto(idDe(x), { estado: 'pagado' });
        x.pagado = true;
      }
      // Lo del hogar: "Lo pagué" de cada cuota desde la misma cuenta.
      for (const x of a.items) {
        if (!x.pagado) await pagarCuotaVariable(idDe(x), { fechaPago: c.fecha, metodoPagoId: c.metodoPagoId || null });
        x.pagado = true;
      }
    } else if (a.ambito === 'hogar') {
      await pagarCuotaVariable(idDe(a), { fechaPago: c.fecha, ...(a.pideCuenta && { metodoPagoId: c.metodoPagoId || null }) });
    } else {
      if (a.tipo === 'gasto_fijo' && !creados.has(a.id)) {
        const [, configId, fecha] = String(a.id).split(':');
        creados.set(a.id, (await crearOcurrenciaFijo(configId, fecha)).id);
      }
      previos.set(a.id, { monto: a.monto, fecha: String(a.fecha).slice(0, 10), metodoPagoId: a.metodoPagoId ?? null });
      await actualizarGasto(idDe(a), { estado: 'pagado', monto: Number(c.monto), fecha: c.fecha, metodoPagoId: c.metodoPagoId || null });
    }
    confirmando.value = null;
    const t = setTimeout(() => {
      pagados.value.delete(a.id);
      const ids = new Set([a.id, ...(a.idsJuntos ?? [])]);
      const fuera = (l) => (l ?? []).filter((x) => !ids.has(x.id));
      datos.value = { ...datos.value, personales: fuera(datos.value.personales), hogar: fuera(datos.value.hogar), masAdelante: fuera(datos.value.masAdelante) };
    }, 5000);
    pagados.value.set(a.id, t);
    registro.version += 1;
    emit('cambio');
  } catch (e) {
    errorConfirmar.value = extractErrorMessage(e);
  } finally {
    ocupado.value = null;
  }
}
async function deshacer(a) {
  clearTimeout(pagados.value.get(a.id));
  ocupado.value = a.id;
  try {
    if (a.tipo === 'grupo_credito') {
      for (const x of a.items) {
        if (x.pagado) await deshacerPagoCuotaVariable(idDe(x));
        x.pagado = false;
      }
      for (const x of a.incluidas) {
        if (x.pagado) await actualizarGasto(idDe(x), { estado: 'pendiente' });
        x.pagado = false;
      }
      if (pagosCredito.has(a.id)) {
        await eliminarGasto(pagosCredito.get(a.id));
        pagosCredito.delete(a.id);
      }
    } else if (a.ambito === 'hogar') await deshacerPagoCuotaVariable(idDe(a));
    else await actualizarGasto(idDe(a), { estado: 'pendiente', ...(previos.get(a.id) ?? {}) });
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
      <p v-if="todos.length" class="text-[13px] text-ink-tertiary">
        {{ filas }} {{ filas === 1 ? 'pendiente' : 'pendientes' }} este mes · Total <span class="font-bold text-ink-primary">{{ formatCurrency(total) }}</span>
      </p>
      <AlertError :message="error" class="mt-3" />

      <div v-if="cargando" class="mt-3 space-y-2" aria-busy="true">
        <div v-for="n in 4" :key="n" class="h-14 animate-pulse rounded-xl bg-surface-sunken" />
      </div>
      <p v-else-if="!todos.length" class="empty py-10">
        <AppIcon name="check" class="mx-auto mb-2 h-6 w-6" />
        No tienes nada más por pagar este mes.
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
                <template v-if="a.monto != null">{{ formatCurrency(a.monto) }} · </template><template v-if="a.detalle">{{ a.detalle }} · </template><span :class="cuando(a).clase">{{ cuando(a).texto }}</span>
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

  <!-- Confirmar o corregir antes de pagar -->
  <AppModal v-if="confirmando" :title="confirmando.aviso.items ? confirmando.aviso.titulo : `Pagar ${confirmando.aviso.titulo}`" @close="confirmando = null">
    <form class="grid grid-cols-1 gap-4 sm:grid-cols-2" @submit.prevent="confirmarPago">
      <p class="sm:col-span-2 text-[13px] text-ink-secondary">
        Revisa los datos: si algo cambió (el valor, el día o la cuenta), corrígelo aquí antes de pagar.
      </p>
      <AlertError :message="errorConfirmar" class="sm:col-span-2" />
      <ul v-if="confirmando.aviso.partes" class="sm:col-span-2 divide-y divide-border/70 rounded-xl bg-surface-sunken px-3 text-[13px]">
        <li v-for="x in confirmando.aviso.partes" :key="x.id" class="flex justify-between gap-3 py-2">
          <span class="min-w-0">
            <span class="block truncate text-ink-primary">{{ x.titulo }}</span>
            <span v-if="x.detalle" class="block truncate text-xs text-ink-tertiary">{{ x.detalle }}</span>
          </span>
          <span class="shrink-0 font-semibold text-ink-primary">{{ formatCurrency(x.monto ?? 0) }}</span>
        </li>
      </ul>
      <FormField
        v-model="confirmando.monto"
        type="number"
        label="Valor (COP)"
        required
        :disabled="confirmando.aviso.ambito === 'hogar' || !!confirmando.aviso.partes"
        :hint="confirmando.aviso.partes ? 'Para pagar otro valor, regístralo en Tarjetas y cuentas.' : confirmando.aviso.ambito === 'hogar' ? 'El valor de una cuota del hogar se cambia editándola en Hogar.' : ''"
      />
      <FormField v-model="confirmando.fecha" type="date" :label="confirmando.aviso.ambito === 'hogar' || confirmando.aviso.partes ? 'Fecha de pago' : 'Fecha'" required />
      <div v-if="confirmando.aviso.ambito !== 'hogar' || confirmando.aviso.pideCuenta" class="sm:col-span-2">
        <label class="label" for="pagar-cuenta">Con qué pagas</label>
        <select id="pagar-cuenta" v-model="confirmando.metodoPagoId" class="field">
          <option value="">Sin definir</option>
          <option v-for="m in confirmando.aviso.pideCuenta ? cuentas : metodos" :key="m.id" :value="m.id">{{ m.nombre }}</option>
        </select>
        <p v-if="confirmando.aviso.pideCuenta" class="mt-1 text-xs text-ink-tertiary">{{ confirmando.aviso.partes ? 'Elige la cuenta de donde sale la plata para pagar el crédito.' : 'La compra fue con un crédito: elige la cuenta de donde salió la plata.' }}</p>
      </div>
      <div class="sm:col-span-2 flex justify-end gap-2">
        <button type="button" class="btn-ghost" @click="confirmando = null">Cancelar</button>
        <button type="submit" class="btn-primary" :disabled="ocupado === confirmando.aviso.id || !(Number(confirmando.monto) > 0)">
          <AppIcon name="check" class="h-4 w-4" :stroke-width="2.2" /> {{ ocupado === confirmando.aviso.id ? 'Pagando…' : 'Pagar' }}
        </button>
      </div>
    </form>
  </AppModal>
</template>
