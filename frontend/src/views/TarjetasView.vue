<script setup>
import { ref, reactive, computed, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { listarMetodosPago, registrarPagoTarjeta } from '../api/metodosPagoPersonales.js';
import { obtenerInformeMetodo } from '../api/informeMetodos.js';
import { extractErrorMessage } from '../api/client.js';
import { formatCurrency, formatDate, hoyISO, describirMetodo, formatUsd, formatTrm, aCentavos } from '../utils/format.js';
import AppLayout from '../components/AppLayout.vue';
import AppIcon from '../components/AppIcon.vue';
import AlertError from '../components/AlertError.vue';
import FormField from '../components/FormField.vue';
import ExtractosSection from '../components/tarjetas/ExtractosSection.vue';

/**
 * Tarjetas y cuentas: informe de cada método de pago (privado). Para una
 * tarjeta de crédito: deuda total (como el banco, con las cuotas que faltan),
 * lo que toca pagar en el próximo día de pago (o lo que quedó sin pagar),
 * movimientos del mes por día (cada compra a cuotas una vez, con su avance,
 * y los pagos a la tarjeta), compras a cuotas vivas, próximos cargos y, con
 * su botón, la revisión de los extractos contra el banco.
 */
const route = useRoute();
const router = useRouter();

const metodos = ref([]);
const metodoId = ref('');
const mes = ref(hoyISO().slice(0, 7));
const informe = ref(null);
const cargando = ref(true);
const error = ref('');

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
function nombreMes(periodo, corto = false) {
  const [a, m] = periodo.split('-').map(Number);
  return corto ? `${MESES_CORTOS[m - 1]} ${String(a).slice(2)}` : `${MESES[m - 1]} ${a}`;
}
function moverMes(delta) {
  const [a, m] = mes.value.split('-').map(Number);
  const d = new Date(a, m - 1 + delta, 1);
  mes.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

const metodo = computed(() => metodos.value.find((m) => m.id === metodoId.value));
// 'tarjeta' (lo normal) o 'extractos' (se abren con su botón).
const vista = ref('tarjeta');
const esTarjeta = computed(() => metodo.value?.tipo === 'tarjeta_credito');

async function cargarInforme() {
  if (!metodoId.value) return;
  error.value = '';
  try {
    informe.value = await obtenerInformeMetodo(metodoId.value, mes.value);
  } catch (e) {
    error.value = extractErrorMessage(e);
  }
}

onMounted(async () => {
  try {
    metodos.value = await listarMetodosPago();
    const pedido = route.query.metodo;
    metodoId.value =
      (pedido && metodos.value.some((m) => m.id === pedido) && pedido) ||
      metodos.value.find((m) => m.tipo === 'tarjeta_credito')?.id ||
      metodos.value[0]?.id ||
      '';
    await cargarInforme();
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    cargando.value = false;
  }
});

watch(metodoId, () => {
  vista.value = 'tarjeta';
  pagando.value = false;
});
watch([metodoId, mes], () => {
  router.replace({ query: { metodo: metodoId.value } });
  cargarInforme();
});

const ETIQUETA_ORIGEN = { pago_hogar: 'Hogar', liquidacion_hogar: 'Cuadre', pago_tarjeta: 'Pago de tarjeta', saldo_inicial: 'Punto de partida' };

// --- Movimientos del mes, agrupados por día como en Movimientos ---
const esEntrada = (m) => m.tipo === 'pago' || m.tipo === 'entrada';
function iconoMov(m) {
  if (m.tipo === 'pago') return 'creditCard';
  if (m.tipo === 'entrada') return 'arrowDownLeft';
  if (m.tipo === 'compra') return m.origen === 'hogar' ? 'home' : 'calendar';
  return m.origen === 'pago_hogar' ? 'home' : 'arrowUpRight';
}
function subtituloMov(m) {
  if (m.tipo === 'pago') return m.desde ? `Desde ${m.desde}` : 'Sin cuenta de origen';
  if (m.tipo === 'compra') {
    const base = `${m.origen === 'hogar' ? 'Hogar · ' : ''}Compra a ${m.numeroCuotas} cuota${m.numeroCuotas === 1 ? '' : 's'}`;
    return !m.completa && m.proximaCuota ? `${base} · próxima ${formatDate(m.proximaCuota.fecha)}` : base;
  }
  const partes = [ETIQUETA_ORIGEN[m.origen] ?? m.categoria ?? (m.tipo === 'entrada' ? 'Ingreso' : 'Gasto')];
  if (m.numeroCuota) partes.push(`Cuota ${m.numeroCuota}`);
  return partes.join(' · ');
}
function etiquetaDia(iso) {
  const hoy = hoyISO();
  const ayer = new Date(Date.now() - 86400000);
  const ayerISO = `${ayer.getFullYear()}-${String(ayer.getMonth() + 1).padStart(2, '0')}-${String(ayer.getDate()).padStart(2, '0')}`;
  if (iso === hoy) return 'Hoy';
  if (iso === ayerISO) return 'Ayer';
  return formatDate(iso);
}
const grupos = computed(() => {
  const res = [];
  for (const m of informe.value?.movimientos ?? []) {
    const dia = String(m.fecha).slice(0, 10);
    let g = res[res.length - 1];
    if (!g || g.dia !== dia) {
      g = { dia, etiqueta: etiquetaDia(dia), movs: [] };
      res.push(g);
    }
    g.movs.push(m);
  }
  return res;
});

// --- Registrar pago de la tarjeta ---
const pagando = ref(false);
// moneda: 'pesos' (la parte en pesos) o 'usd' (cuántos US$ cubre y cuántos pesos costó).
const pago = reactive({ monto: '', fecha: '', desdeId: '', moneda: 'pesos', usd: '' });
const guardandoPago = ref(false);
const cuentasOrigen = computed(() => metodos.value.filter((m) => m.tipo !== 'tarjeta_credito'));

const deudaPesos = computed(() => metodo.value?.deudaPesos ?? informe.value?.tarjeta?.deuda ?? 0);
const deudaUsd = computed(() => metodo.value?.deudaUsd ?? 0);

function sugerirPago() {
  if (pago.moneda === 'usd') {
    pago.usd = deudaUsd.value > 0 ? String(deudaUsd.value / 100) : '';
    const trm = metodo.value?.trmDeuda;
    pago.monto = deudaUsd.value > 0 && trm ? Math.round((deudaUsd.value * trm) / 100) : '';
  } else {
    // Lo que toca pagar (lo atrasado o el próximo pago); sin día de pago, toda la deuda.
    const t = informe.value?.tarjeta;
    const sugerido = deudaUsd.value ? deudaPesos.value : t?.atrasado?.monto ?? t?.proximoPago?.monto ?? deudaPesos.value;
    pago.monto = sugerido > 0 ? sugerido : '';
  }
}
watch(() => pago.moneda, sugerirPago);

function abrirPago() {
  pago.moneda = 'pesos';
  pago.usd = '';
  sugerirPago();
  pago.fecha = hoyISO();
  pago.desdeId = '';
  pagando.value = true;
}
const tasaPago = computed(() => {
  const usd = aCentavos(pago.usd);
  return pago.moneda === 'usd' && usd && Number(pago.monto) > 0 ? (Number(pago.monto) * 100) / usd : null;
});

// Un ajuste de extracto puede crear o cambiar cargos: refresca deuda e informe.
async function recargar() {
  try {
    metodos.value = await listarMetodosPago();
    await cargarInforme();
  } catch (e) {
    error.value = extractErrorMessage(e);
  }
}

async function onRegistrarPago() {
  guardandoPago.value = true;
  error.value = '';
  try {
    await registrarPagoTarjeta(metodoId.value, {
      monto: Number(pago.monto),
      fecha: pago.fecha,
      metodoPagoId: pago.desdeId || undefined,
      ...(pago.moneda === 'usd' ? { montoUsd: aCentavos(pago.usd) } : {}),
    });
    pagando.value = false;
    metodos.value = await listarMetodosPago();
    await cargarInforme();
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    guardandoPago.value = false;
  }
}
</script>

<template>
  <AppLayout title="Tarjetas y cuentas" subtitle="Qué salió y entró por cada método de pago. Solo lo ves tú.">
    <template #actions>
      <router-link :to="{ name: 'patrimonio' }" class="btn-secondary">
        <AppIcon name="chevronLeft" class="h-4 w-4" />
        Patrimonio
      </router-link>
    </template>

    <div class="space-y-6">
      <AlertError :message="error" />

      <div v-if="cargando" class="card card-pad"><p class="empty">Cargando…</p></div>

      <div v-else-if="!metodos.length" class="card card-pad empty flex flex-col items-center gap-2">
        <AppIcon name="wallet" class="h-6 w-6" />
        Aún no tienes métodos de pago. Créalos en Personal → Configuración → Métodos de pago.
      </div>

      <template v-else>
        <!-- Selector de método -->
        <div class="min-w-0">
          <label class="label" for="informe-metodo">Método de pago</label>
          <select id="informe-metodo" v-model="metodoId" class="field !w-auto min-w-[14rem]">
            <option v-for="m in metodos" :key="m.id" :value="m.id">{{ m.nombre }}</option>
          </select>
          <p v-if="metodo" class="mt-1 text-[13px] text-ink-tertiary">{{ describirMetodo(metodo) }}</p>
        </div>

        <!-- Extractos: aparte, se abren con su botón -->
        <template v-if="vista === 'extractos' && esTarjeta && metodo">
          <button type="button" class="btn-ghost btn-sm" @click="vista = 'tarjeta'">
            <AppIcon name="chevronLeft" class="h-4 w-4" />
            Volver a {{ metodo.nombre }}
          </button>
          <ExtractosSection :metodo="metodo" @cambio="recargar" />
        </template>

        <template v-else-if="informe">
          <!-- Tarjeta: deuda, lo que toca pagar y acciones -->
          <section v-if="esTarjeta" class="card card-pad relative overflow-hidden">
            <div class="pointer-events-none absolute inset-x-0 top-0 h-1 bg-warning" aria-hidden="true" />
            <div class="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <div>
                <p class="stat-label">Deuda total</p>
                <p class="stat-value-lg" :class="informe.tarjeta.deuda > 0 ? 'text-warning' : 'text-ink-primary'">
                  {{ formatCurrency(deudaUsd ? deudaPesos : informe.tarjeta.deuda) }}
                </p>
                <template v-if="deudaUsd">
                  <p class="mt-1 text-lg font-bold text-warning">+ {{ formatUsd(deudaUsd) }}</p>
                  <p class="mt-1 text-xs text-ink-tertiary">
                    En total ≈ {{ formatCurrency(informe.tarjeta.deuda) }}
                    <template v-if="metodo?.trmDeuda">(dólares a la TRM de hoy, {{ formatTrm(metodo.trmDeuda) }})</template>
                  </p>
                </template>
                <p class="mt-1 text-xs text-ink-tertiary">Como en el banco: incluye las cuotas que faltan de tus compras a cuotas.</p>
                <p v-if="metodo?.cupo" class="mt-1 text-xs text-ink-secondary">
                  Cupo disponible:
                  <span class="font-semibold" :class="metodo.cupoDisponible < 0 ? 'text-negative' : ''">{{ formatCurrency(metodo.cupoDisponible) }}</span>
                  de {{ formatCurrency(metodo.cupo) }}
                </p>
              </div>
              <div class="space-y-3">
                <div v-if="informe.tarjeta.atrasado" class="rounded-xl border border-negative/30 bg-negative/5 px-4 py-3">
                  <p class="text-sm font-semibold text-negative">Sin pagar desde el {{ formatDate(informe.tarjeta.atrasado.fecha) }}</p>
                  <p class="text-xs text-ink-secondary">Debías {{ formatCurrency(informe.tarjeta.atrasado.monto) }} a esa fecha y no has registrado el pago.</p>
                </div>
                <div v-if="informe.tarjeta.proximoPago" class="panel-sunken px-4 py-3">
                  <p class="stat-label">Para pagar el {{ formatDate(informe.tarjeta.proximoPago.fecha) }}</p>
                  <p class="text-xl font-bold text-ink-primary">{{ formatCurrency(informe.tarjeta.proximoPago.monto) }}</p>
                  <p class="text-xs text-ink-tertiary">
                    <template v-if="informe.tarjeta.proximoPago.registrado">Ya registraste un pago para esta fecha.</template>
                    <template v-else>Como el extracto: las compras hasta el corte y la cuota del mes de cada compra a cuotas.</template>
                  </p>
                </div>
                <p v-else class="text-xs text-ink-tertiary">Ponle día de pago a la tarjeta (Configuración personal → Métodos de pago) para saber cuánto pagar cada mes.</p>
                <div class="flex flex-wrap gap-2">
                  <button type="button" class="btn-primary btn-sm" @click="abrirPago">Registrar pago</button>
                  <button type="button" class="btn-secondary btn-sm" @click="vista = 'extractos'">
                    <AppIcon name="receipt" class="h-4 w-4" />
                    Extractos
                  </button>
                </div>
              </div>
            </div>
          </section>

          <!-- Registrar pago -->
          <form v-if="pagando" class="card card-pad grid grid-cols-1 gap-4 sm:grid-cols-3" @submit.prevent="onRegistrarPago">
            <p class="sm:col-span-3 section-title">Pago de {{ metodo?.nombre }}</p>
            <div v-if="deudaUsd || pago.moneda === 'usd'" class="sm:col-span-3">
              <span class="label">Qué parte pagas</span>
              <div class="tabs" role="radiogroup" aria-label="Parte de la deuda que pagas">
                <button
                  v-for="op in [{ id: 'pesos', label: 'Parte en pesos' }, { id: 'usd', label: 'Parte en dólares' }]"
                  :key="op.id"
                  type="button"
                  role="radio"
                  class="tab"
                  :class="{ 'tab-active': pago.moneda === op.id }"
                  :aria-checked="pago.moneda === op.id"
                  @click="pago.moneda = op.id"
                >
                  {{ op.label }}
                </button>
              </div>
            </div>
            <FormField
              v-if="pago.moneda === 'usd'"
              v-model="pago.usd"
              type="number"
              step="0.01"
              label="Dólares que pagas (US$)"
              required
              :hint="deudaUsd ? `Debes ${formatUsd(deudaUsd)}.` : ''"
            />
            <FormField
              v-model="pago.monto"
              type="number"
              :label="pago.moneda === 'usd' ? 'Lo que te costó en pesos (COP)' : 'Valor pagado (COP)'"
              required
              :hint="tasaPago ? `Tasa: ${formatTrm(tasaPago)} pesos por dólar.` : ''"
            />
            <FormField v-model="pago.fecha" type="date" label="Fecha" required />
            <div>
              <label class="label" for="pago-desde">Desde</label>
              <select id="pago-desde" v-model="pago.desdeId" class="field">
                <option value="">Sin definir</option>
                <option v-for="d in cuentasOrigen" :key="d.id" :value="d.id">{{ d.nombre }}</option>
              </select>
            </div>
            <div class="flex justify-end gap-2 sm:col-span-3">
              <button type="button" class="btn-ghost" @click="pagando = false">Cancelar</button>
              <button type="submit" class="btn-primary" :disabled="guardandoPago || (pago.moneda === 'usd' && !aCentavos(pago.usd))">
                {{ guardandoPago ? 'Guardando…' : 'Registrar pago' }}
              </button>
            </div>
          </form>

          <!-- Cuenta: lo que salió y entró en el mes -->
          <div v-if="!esTarjeta" class="grid grid-cols-2 gap-3 sm:gap-4">
            <section class="card card-pad">
              <p class="stat-label">Salió en <span class="capitalize">{{ nombreMes(mes) }}</span></p>
              <p class="stat-value text-ink-primary">{{ formatCurrency(informe.mes.totalGastos) }}</p>
            </section>
            <section class="card card-pad">
              <p class="stat-label">Entró en <span class="capitalize">{{ nombreMes(mes) }}</span></p>
              <p class="stat-value text-positive">{{ formatCurrency(informe.mes.totalIngresos) }}</p>
            </section>
          </div>

          <!-- Movimientos del mes, agrupados por día -->
          <div class="space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <h2 class="section-title">Movimientos</h2>
              <div class="flex items-center gap-1">
                <button type="button" class="btn-icon" aria-label="Mes anterior" @click="moverMes(-1)">
                  <AppIcon name="chevronLeft" class="h-4 w-4" />
                </button>
                <span class="min-w-[9rem] text-center text-sm font-medium capitalize text-ink-primary">{{ nombreMes(mes) }}</span>
                <button type="button" class="btn-icon" aria-label="Mes siguiente" @click="moverMes(1)">
                  <AppIcon name="chevronRight" class="h-4 w-4" />
                </button>
              </div>
            </div>

            <div v-if="!grupos.length" class="card card-pad"><p class="empty">Nada en este mes.</p></div>

            <section v-for="grupo in grupos" :key="grupo.dia" :aria-label="grupo.etiqueta">
              <h3 class="mb-1.5 px-1 text-[13px] font-semibold text-ink-tertiary">{{ grupo.etiqueta }}</h3>
              <ul class="card divide-y divide-border overflow-hidden">
                <li v-for="m in grupo.movs" :key="`${m.tipo}-${m.id}`" class="flex items-center gap-3 px-4 py-3 sm:px-5">
                  <span
                    class="grid h-10 w-10 shrink-0 place-items-center rounded-full"
                    :class="esEntrada(m) ? 'bg-positive/10 text-positive' : 'bg-surface-sunken text-ink-secondary'"
                  >
                    <AppIcon :name="iconoMov(m)" class="h-[18px] w-[18px]" />
                  </span>
                  <span class="min-w-0 flex-1">
                    <span class="block truncate text-sm font-semibold text-ink-primary">{{ m.titulo }}</span>
                    <span class="block truncate text-[13px] text-ink-tertiary">{{ subtituloMov(m) }}</span>
                  </span>
                  <span class="shrink-0 text-right">
                    <span class="block whitespace-nowrap text-sm font-bold" :class="esEntrada(m) ? 'text-positive' : 'text-ink-primary'">
                      {{ esEntrada(m) ? '+' : '−' }}{{ formatCurrency(m.monto) }}
                    </span>
                    <span v-if="m.montoUsd" class="block text-xs text-ink-tertiary">{{ formatUsd(m.montoUsd) }}</span>
                    <template v-if="m.tipo === 'compra'">
                      <span v-if="m.completa" class="badge-positive mt-0.5 inline-block">Pagado</span>
                      <span v-else class="badge-neutral mt-0.5 inline-block">{{ m.cuotasCobradas }}/{{ m.numeroCuotas }}</span>
                    </template>
                  </span>
                </li>
              </ul>
            </section>
          </div>

          <div v-if="esTarjeta" class="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <!-- Compras a cuotas vivas -->
            <section class="card card-pad">
              <h2 class="section-title">Compras a cuotas vivas</h2>
              <p class="section-hint mb-3">
                Lo que todavía falta por cobrarte en esta tarjeta.
                <template v-if="informe.tarjeta.interesesTotales">Intereses ya cobrados: {{ formatCurrency(informe.tarjeta.interesesTotales) }}.</template>
              </p>
              <p v-if="!informe.tarjeta.comprasVivas.length" class="empty">No hay compras a cuotas pendientes.</p>
              <ul v-else class="list">
                <li v-for="(c, i) in informe.tarjeta.comprasVivas" :key="i" class="list-row !py-3">
                  <div class="min-w-0">
                    <p class="flex flex-wrap items-center gap-1.5 text-sm font-medium text-ink-primary">
                      <span class="truncate">{{ c.nombre }}</span>
                      <span v-if="c.origen === 'hogar'" class="badge-neutral">Hogar</span>
                      <span class="badge-neutral">{{ c.cuotasCobradas }}/{{ c.numeroCuotas }}</span>
                      <span v-if="c.tasaMensual > 0" class="badge-warning">{{ c.tasaMensual }} % mensual</span>
                    </p>
                    <p class="truncate text-[13px] text-ink-tertiary">
                      <template v-if="c.proximaCuota">Próxima {{ formatDate(c.proximaCuota.fecha) }} · {{ formatCurrency(c.proximaCuota.monto) }} · </template>
                      termina {{ formatDate(c.terminaEn) }}
                    </p>
                  </div>
                  <span class="shrink-0 text-right">
                    <span class="block text-sm font-semibold text-ink-primary">{{ formatCurrency(c.saldoPendiente) }}</span>
                    <span v-if="c.interesPendiente" class="block text-xs text-ink-tertiary">{{ formatCurrency(c.interesPendiente) }} de interés</span>
                  </span>
                </li>
              </ul>
            </section>

            <!-- Próximos cargos -->
            <section class="card card-pad">
              <h2 class="section-title">Próximos cargos</h2>
              <p class="section-hint mb-3">Cuotas que se cobrarán en cada mes, separadas en capital e interés.</p>
              <div class="overflow-x-auto">
                <table class="w-full min-w-[360px] text-sm">
                  <thead>
                    <tr class="text-left text-[13px] text-ink-tertiary">
                      <th class="py-2 pr-3 font-medium">Mes</th>
                      <th class="py-2 pr-3 text-right font-medium">Capital</th>
                      <th class="py-2 pr-3 text-right font-medium">Interés</th>
                      <th class="py-2 text-right font-medium">Total</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-border">
                    <tr v-for="p in informe.tarjeta.proximosPagos" :key="p.periodo">
                      <td class="py-2 pr-3 capitalize text-ink-primary">{{ nombreMes(p.periodo, true) }}</td>
                      <td class="py-2 pr-3 text-right whitespace-nowrap">{{ formatCurrency(p.capital) }}</td>
                      <td class="py-2 pr-3 text-right whitespace-nowrap" :class="p.interes ? 'text-warning' : 'text-ink-tertiary'">{{ formatCurrency(p.interes) }}</td>
                      <td class="py-2 text-right whitespace-nowrap font-semibold text-ink-primary">{{ formatCurrency(p.total) }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </template>
      </template>
    </div>
  </AppLayout>
</template>
