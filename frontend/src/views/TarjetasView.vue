<script setup>
import { ref, reactive, computed, onMounted, onBeforeUnmount, watch, nextTick } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { listarCuentasYSinCuenta, registrarPagoTarjeta, crearMetodoPago, actualizarMetodoPago, guardarSaldoInicial, eliminarMetodoPago } from '../api/metodosPagoPersonales.js';
import { obtenerInformeMetodo } from '../api/informeMetodos.js';
import { extractErrorMessage } from '../api/client.js';
import { formatCurrency, formatDate, hoyISO, describirMetodo, formatUsd, formatTrm, aCentavos, esCredito, TIPOS_CREDITO } from '../utils/format.js';
import AppLayout from '../components/AppLayout.vue';
import AppIcon from '../components/AppIcon.vue';
import AlertError from '../components/AlertError.vue';
import FormField from '../components/FormField.vue';
import ExtractosSection from '../components/tarjetas/ExtractosSection.vue';
import AppModal from '../components/AppModal.vue';
import MetodoPagoForm from '../components/personal/MetodoPagoForm.vue';
import LogoEntidad from '../components/metodos/LogoEntidad.vue';
import LogoFranquicia from '../components/metodos/LogoFranquicia.vue';
import { entidadPorId } from '../utils/entidades.js';
import { confirmar } from '../composables/useConfirm.js';
import { useOcultarSaldos } from '../composables/useOcultarSaldos.js';

/**
 * Tarjetas y cuentas (entrega 3): un carrusel con todas las cuentas y
 * tarjetas, cada una con el logo de su banco y su franquicia, y una fila de
 * logos para saltar a cualquiera. Debajo, el informe de la elegida (privado).
 * Aquí también se crean y editan. Para una
 * tarjeta de crédito: deuda total (como el banco, con las cuotas que faltan),
 * lo que toca pagar en el próximo día de pago (o lo que quedó sin pagar),
 * movimientos del mes por día (cada compra a cuotas una vez, con su avance,
 * y los pagos a la tarjeta), compras a cuotas vivas, próximos cargos y, con
 * su botón, la revisión de los extractos contra el banco.
 */
const route = useRoute();
const router = useRouter();
// ?nuevo=1 abre "Nueva cuenta o tarjeta" (se lee antes de que la URL cambie al elegir una).
const pidioNuevo = Boolean(route.query.nuevo);
// ?pagar=1 (desde "Para pagar") abre el pago de la tarjeta con lo que toca pagar.
const pidioPagar = Boolean(route.query.pagar);

const metodos = ref([]);
const sinCuenta = ref(0);
async function cargarMetodos() {
  const r = await listarCuentasYSinCuenta();
  metodos.value = r.metodos;
  sinCuenta.value = r.sinCuenta ?? 0;
}
const metodoId = ref('');
const mes = ref(hoyISO().slice(0, 7));
// El informe va con el id del método al que pertenece: al cambiar de método
// el detalle no puede dibujar la tarjeta nueva con el informe de la anterior
// (una cuenta no trae `tarjeta`, y ese error de dibujo dejaba la pantalla en
// negro un instante en el celular).
const informeCargado = ref(null); // { id, datos }
const informe = computed(() => (informeCargado.value?.id === metodoId.value ? informeCargado.value.datos : null));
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
// Tarjeta o crédito de almacén (Addi…): lleva deuda y se le registran pagos.
const esCreditoSel = computed(() => esCredito(metodo.value));

async function cargarInforme() {
  const id = metodoId.value;
  if (!id) return;
  error.value = '';
  try {
    const datos = await obtenerInformeMetodo(id, mes.value);
    // Si mientras tanto se eligió otro, esta respuesta ya no sirve.
    if (id === metodoId.value) informeCargado.value = { id, datos };
  } catch (e) {
    error.value = extractErrorMessage(e);
  }
}

onMounted(async () => {
  try {
    await cargarMetodos();
    const pedido = route.query.metodo;
    metodoId.value =
      (pedido && metodos.value.some((m) => m.id === pedido) && pedido) ||
      metodos.value.find((m) => m.tipo === 'tarjeta_credito')?.id ||
      metodos.value[0]?.id ||
      '';
    await cargarInforme();
    if (pidioNuevo) formulario.value = { modo: 'nuevo' };
    else if (pidioPagar && esCreditoSel.value) abrirPago();
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    cargando.value = false;
    await nextTick();
    if (metodoId.value) irA(metodoId.value, false);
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

// --- Carrusel ---
const { oculto, cifra } = useOcultarSaldos();
const ES_CREDITO = TIPOS_CREDITO;
// Primero las cuentas (donde está la plata), luego las tarjetas y créditos.
const ordenados = computed(() => [...metodos.value].sort((a, b) => Number(ES_CREDITO.includes(a.tipo)) - Number(ES_CREDITO.includes(b.tipo))));
const enCuentas = computed(() => metodos.value.filter((m) => !ES_CREDITO.includes(m.tipo)).reduce((s, m) => s + (m.saldo ?? 0), 0));
const deudaTotal = computed(() => metodos.value.filter(esCredito).reduce((s, m) => s + (m.deuda ?? 0), 0));
const TIPO_TEXTO = { efectivo: 'Efectivo', debito: 'Cuenta', tarjeta_credito: 'Crédito', credito_almacen: 'Crédito de almacén', otro: 'Cuenta' };
const carrusel = ref(null);
// Solo un gesto del usuario (dedo, rueda, arrastre) cambia la elegida al
// deslizar; el desplazamiento que hace la app al elegir una no cuenta.
let deslizaUsuario = false;
const marcarGesto = () => (deslizaUsuario = true);
function irA(id, suave = true) {
  metodoId.value = id;
  deslizaUsuario = false;
  const el = carrusel.value?.querySelector(`[data-metodo="${id}"]`);
  if (!el) return;
  el.scrollIntoView({ behavior: suave ? 'smooth' : 'auto', inline: 'center', block: 'nearest' });
}
// Chrome en Android vuelve a acomodar el carrusel (snap) cuando cambia el
// alto de lo de abajo —p. ej. al cargar el informe de la elegida— y a veces
// lo devuelve a la primera tarjeta: la elegida quedaba distinta a la que se
// ve. Después de cada cambio así se vuelve a centrar la elegida, salvo que el
// dedo siga encima.
let dedoEncima = false;
const alTocar = () => {
  dedoEncima = true;
  marcarGesto();
};
const alSoltar = () => (dedoEncima = false);
// Momento del último movimiento del carrusel: mientras se mueve (dedo,
// inercia o el ajuste del snap) no se le corrige nada.
let ultimoMovimiento = 0;
function centrarElegida() {
  const c = carrusel.value;
  const el = c?.querySelector(`[data-metodo="${metodoId.value}"]`);
  if (!el || dedoEncima) return;
  const quieto = Date.now() - ultimoMovimiento;
  if (quieto < 300) {
    setTimeout(centrarElegida, 300 - quieto);
    return;
  }
  const caja = c.getBoundingClientRect();
  const tarjeta = el.getBoundingClientRect();
  const desvio = tarjeta.left + tarjeta.width / 2 - (caja.left + caja.width / 2);
  if (Math.abs(desvio) > 4) {
    deslizaUsuario = false;
    c.scrollTo({ left: c.scrollLeft + desvio, behavior: 'auto' });
  }
}
// Dos cuadros: el navegador ya hizo su ajuste cuando corre el segundo.
const centrarLuego = () => requestAnimationFrame(() => requestAnimationFrame(centrarElegida));
// Solo cuando llega el informe (no cuando se vacía al elegir otra).
watch(informe, (nuevo) => nuevo && nextTick(centrarLuego), { flush: 'post' });
onMounted(() => window.addEventListener('resize', centrarLuego));
onBeforeUnmount(() => window.removeEventListener('resize', centrarLuego));

// Al deslizar, la tarjeta que queda al centro pasa a ser la elegida.
let esperaScroll = null;
function alDeslizar() {
  ultimoMovimiento = Date.now();
  if (!deslizaUsuario) return;
  clearTimeout(esperaScroll);
  esperaScroll = setTimeout(() => {
    const c = carrusel.value;
    if (!c) return;
    // Con medidas en pantalla: offsetLeft se mide desde otro contenedor y en
    // el borde elegía la penúltima en vez de la última.
    const caja = c.getBoundingClientRect();
    const centro = caja.left + caja.width / 2;
    let mejor = null;
    for (const el of c.querySelectorAll('[data-metodo]')) {
      const r = el.getBoundingClientRect();
      const d = Math.abs(r.left + r.width / 2 - centro);
      if (!mejor || d < mejor.d) mejor = { d, id: el.dataset.metodo };
    }
    if (mejor && mejor.id !== metodoId.value) metodoId.value = mejor.id;
  }, 120);
}

// --- Crear y editar ---
const formulario = ref(null); // { modo: 'nuevo' } | { modo: 'editar', metodo }
const guardandoMetodo = ref(false);
const errorForm = ref('');
async function onGuardarMetodo({ saldoInicial, ...datos }) {
  errorForm.value = '';
  guardandoMetodo.value = true;
  try {
    if (formulario.value.modo === 'nuevo') {
      const conSaldo = saldoInicial.monto > 0 || saldoInicial.montoUsd > 0;
      const nuevo = await crearMetodoPago({ ...datos, ...(conSaldo ? { saldoInicial } : {}) });
      await cargarMetodos();
      formulario.value = null;
      await nextTick();
      irA(nuevo.id, false);
    } else {
      const metodoAntes = formulario.value.metodo;
      await actualizarMetodoPago(metodoAntes.id, datos);
      const antes = metodoAntes.saldoInicial;
      const cambiaSaldo =
        (antes?.monto ?? 0) !== saldoInicial.monto ||
        (antes?.montoUsd ?? null) !== (saldoInicial.montoUsd ?? null) ||
        (saldoInicial.montoUsd && antes?.trm !== saldoInicial.trm) ||
        ((saldoInicial.monto > 0 || saldoInicial.montoUsd > 0) && antes?.fecha?.slice(0, 10) !== saldoInicial.fecha);
      if (cambiaSaldo) await guardarSaldoInicial(metodoAntes.id, saldoInicial);
      formulario.value = null;
      await recargar();
    }
  } catch (e) {
    errorForm.value = extractErrorMessage(e);
  } finally {
    guardandoMetodo.value = false;
  }
}
async function onEliminarMetodo() {
  const m = formulario.value?.metodo;
  if (!m || !(await confirmar(`¿Eliminar "${m.nombre}"? Solo se puede si no tiene movimientos.`))) return;
  errorForm.value = '';
  try {
    await eliminarMetodoPago(m.id);
    formulario.value = null;
    await cargarMetodos();
    metodoId.value = ordenados.value[0]?.id ?? '';
  } catch (e) {
    errorForm.value = extractErrorMessage(e);
  }
}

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
const cuentasOrigen = computed(() => metodos.value.filter((m) => !esCredito(m)));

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
    // Las cuotas del hogar de un crédito de almacén se pagan en el Hogar, no aquí.
    const delHogar = esTarjeta.value ? 0 : t?.hogarSinPagar ?? 0;
    const proximo = t?.proximoPago ? t.proximoPago.monto - (t.proximoPago.delHogar ?? 0) : null;
    const sugerido = deudaUsd.value ? deudaPesos.value : t?.atrasado?.monto ?? proximo ?? deudaPesos.value - delHogar;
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
    await cargarMetodos();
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
    await cargarMetodos();
    await cargarInforme();
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    guardandoPago.value = false;
  }
}
</script>

<template>
  <AppLayout title="Tarjetas y cuentas" sin-encabezado>
    <div class="space-y-5">
      <!-- Encabezado -->
      <div class="flex items-center justify-between gap-3">
        <router-link :to="{ name: 'personal' }" class="flex items-center gap-0.5 text-[15px] font-semibold text-accent">
          <AppIcon name="chevronLeft" class="h-5 w-5" /> Personal
        </router-link>
        <button type="button" class="grid h-10 w-10 place-items-center rounded-full border border-border bg-surface text-accent" aria-label="Agregar cuenta o tarjeta" @click="formulario = { modo: 'nuevo' }">
          <AppIcon name="plus" class="h-5 w-5" />
        </button>
      </div>
      <div>
        <h1 class="text-[1.6rem] font-extrabold tracking-tight text-ink-primary">Tarjetas y cuentas</h1>
        <p class="mt-0.5 text-[13px] text-ink-tertiary">
          Disponible <span class="font-bold text-ink-primary">{{ cifra(enCuentas + sinCuenta) }}</span>
          <template v-if="deudaTotal"> · Debes en tarjetas y créditos <span class="font-bold text-ink-primary">{{ cifra(deudaTotal) }}</span></template>
        </p>
        <p v-if="sinCuenta" class="mt-0.5 text-xs text-ink-tertiary">
          {{ cifra(Math.abs(sinCuenta)) }} {{ sinCuenta > 0 ? 'entraron' : 'salieron' }} sin cuenta asignada: ponles cuenta en Movimientos para que cada saldo cuadre.
        </p>
      </div>

      <AlertError :message="error" />

      <div v-if="cargando" class="h-[184px] animate-pulse rounded-[22px] bg-surface-sunken" aria-busy="true" />

      <div v-else-if="!metodos.length" class="card card-pad empty flex flex-col items-center gap-3">
        <AppIcon name="wallet" class="h-6 w-6" />
        Aún no tienes cuentas ni tarjetas.
        <button type="button" class="btn-primary btn-sm" @click="formulario = { modo: 'nuevo' }">Agregar la primera</button>
      </div>

      <template v-else>
        <!-- Carrusel -->
        <div
          ref="carrusel"
          class="no-scrollbar -mx-3 flex snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain pb-2 pt-1 sm:mx-0"
          role="listbox"
          aria-label="Cuentas y tarjetas"
          @scroll="alDeslizar"
          @touchstart.passive="alTocar"
          @touchend.passive="alSoltar"
          @touchcancel.passive="alSoltar"
          @pointerdown="marcarGesto"
          @wheel.passive="marcarGesto"
        >
          <!-- Espaciadores: dejan centrar la primera y la última (el padding de un
               contenedor que se desliza no siempre cuenta al final). -->
          <span class="w-[calc(50%-162px)] shrink-0" aria-hidden="true" />
          <button
            v-for="m in ordenados"
            :key="m.id"
            type="button"
            role="option"
            :data-metodo="m.id"
            :aria-selected="m.id === metodoId"
            class="relative flex h-[184px] w-[300px] shrink-0 snap-center flex-col justify-between overflow-hidden rounded-[22px] p-[18px] text-left transition-transform duration-200"
            :class="[ES_CREDITO.includes(m.tipo) ? 'scope-brand' : 'border border-border-strong bg-surface', m.id === metodoId ? '' : 'scale-[0.96]']"
            @click="irA(m.id)"
          >
            <span class="pointer-events-none absolute -right-20 -top-20 h-[190px] w-[190px] rounded-full" :class="ES_CREDITO.includes(m.tipo) ? 'bg-surface' : 'bg-surface-sunken'" aria-hidden="true" />
            <span class="relative flex items-center justify-between gap-2">
              <span class="flex min-w-0 items-center gap-2 rounded-full py-1 pl-1 pr-3" :class="ES_CREDITO.includes(m.tipo) ? 'bg-[#F6EFE3] text-[#0E2418]' : 'bg-surface-sunken text-ink-primary'">
                <LogoEntidad :entidad="m.entidad" :nombre="m.nombre" :tipo="m.tipo" :tamano="24" />
                <span class="truncate text-xs font-bold">{{ entidadPorId(m.entidad)?.nombre ?? m.nombre }}</span>
              </span>
              <span class="text-xs font-semibold text-ink-tertiary">{{ TIPO_TEXTO[m.tipo] }}</span>
            </span>
            <span class="relative">
              <span class="block truncate text-xs font-semibold text-ink-tertiary">{{ m.nombre }} · {{ ES_CREDITO.includes(m.tipo) ? 'Deuda' : 'Saldo' }}</span>
              <span class="block text-[1.65rem] font-extrabold leading-tight tracking-tight text-ink-primary">{{ cifra(ES_CREDITO.includes(m.tipo) ? (m.deudaPesos ?? m.deuda ?? 0) : (m.saldo ?? 0)) }}</span>
            </span>
            <span class="relative flex items-center justify-between gap-2">
              <span class="flex items-center gap-2.5 text-xs font-semibold text-ink-tertiary">
                <span v-if="m.ultimos4">•••• {{ m.ultimos4 }}</span>
                <span v-if="m.deudaUsd" class="text-positive">+ {{ oculto ? '••••' : formatUsd(m.deudaUsd) }}</span>
              </span>
              <LogoFranquicia :franquicia="m.franquicia" :claro="ES_CREDITO.includes(m.tipo)" :alto="18" />
            </span>
          </button>
          <span class="w-[calc(50%-162px)] shrink-0" aria-hidden="true" />
        </div>

        <!-- Fila de logos -->
        <div class="no-scrollbar -mx-3 flex gap-3 overflow-x-auto overscroll-x-contain px-3 sm:mx-0 sm:justify-center sm:px-0" aria-label="Ir a una cuenta">
          <button v-for="m in ordenados" :key="m.id" type="button" class="flex w-[56px] shrink-0 flex-col items-center gap-1" :aria-current="m.id === metodoId" @click="irA(m.id)">
            <span class="relative grid h-12 w-12 place-items-center rounded-2xl bg-surface" :class="m.id === metodoId ? 'ring-2 ring-accent' : 'ring-1 ring-border'">
              <LogoEntidad :entidad="m.entidad" :nombre="m.nombre" :tipo="m.tipo" :tamano="36" />
              <span v-if="m.franquicia" class="absolute -bottom-1 -right-1 grid h-[14px] place-items-center rounded bg-white px-0.5 ring-1 ring-border">
                <LogoFranquicia :franquicia="m.franquicia" :alto="8" />
              </span>
            </span>
            <span class="w-full truncate text-center text-[11px]" :class="m.id === metodoId ? 'font-bold text-accent' : 'font-semibold text-ink-tertiary'">{{ m.nombre }}</span>
          </button>
          <button type="button" class="flex w-[56px] shrink-0 flex-col items-center gap-1" @click="formulario = { modo: 'nuevo' }">
            <span class="grid h-12 w-12 place-items-center rounded-2xl border border-dashed border-border-strong text-accent"><AppIcon name="plus" class="h-5 w-5" /></span>
            <span class="text-[11px] font-semibold text-ink-tertiary">Agregar</span>
          </button>
        </div>

        <!-- Extractos: aparte, se abren con su botón -->
        <template v-if="vista === 'extractos' && esTarjeta && metodo">
          <button type="button" class="btn-ghost btn-sm" @click="vista = 'tarjeta'">
            <AppIcon name="chevronLeft" class="h-4 w-4" />
            Volver a {{ metodo.nombre }}
          </button>
          <ExtractosSection :metodo="metodo" @cambio="recargar" />
        </template>

        <template v-else-if="informe && metodo">
          <!-- Tarjeta: lo que toca pagar, cupo y acciones -->
          <template v-if="esCreditoSel">
            <section v-if="informe.tarjeta.atrasado" class="rounded-2xl border border-negative/25 bg-negative/[0.07] px-4 py-3">
              <p class="text-sm font-bold text-negative">Sin pagar desde el {{ formatDate(informe.tarjeta.atrasado.fecha) }}</p>
              <p class="text-xs text-ink-secondary">Debías {{ formatCurrency(informe.tarjeta.atrasado.monto) }} a esa fecha y no has registrado el pago.</p>
            </section>
            <section class="card card-pad">
              <div class="flex items-center justify-between gap-3">
                <div class="min-w-0">
                  <template v-if="informe.tarjeta.proximoPago">
                    <p class="text-xs font-semibold text-ink-tertiary">Para pagar el {{ formatDate(informe.tarjeta.proximoPago.fecha) }}</p>
                    <p class="text-2xl font-extrabold tracking-tight text-ink-primary">{{ cifra(informe.tarjeta.proximoPago.monto) }}</p>
                    <p class="text-xs text-ink-tertiary">
                      <template v-if="informe.tarjeta.proximoPago.registrado">Ya registraste un pago para esta fecha.</template>
                      <template v-else-if="esTarjeta">Como el extracto: lo comprado hasta el corte y la cuota del mes.</template>
                      <template v-else>Las cuotas que vencen hasta ese día.</template>
                    </p>
                    <p v-if="informe.tarjeta.proximoPago.delHogar" class="mt-1 text-xs text-ink-secondary">
                      Incluye {{ cifra(informe.tarjeta.proximoPago.delHogar) }} de cuotas del hogar: se pagan con «Lo pagué» en el Hogar, eligiendo la cuenta.
                    </p>
                  </template>
                  <template v-else>
                    <p class="text-xs font-semibold text-ink-tertiary">Deuda total</p>
                    <p class="text-2xl font-extrabold tracking-tight text-ink-primary">{{ cifra(deudaUsd ? deudaPesos : informe.tarjeta.deuda) }}</p>
                    <p class="text-xs text-ink-tertiary">Ponle día de pago (Editar) para saber cuánto pagar cada mes.</p>
                  </template>
                </div>
                <button type="button" class="btn-primary shrink-0" @click="abrirPago">Pagar</button>
              </div>
            </section>
            <section v-if="metodo.cupo" class="card card-pad">
              <div class="flex justify-between gap-3 text-[13px]">
                <span class="font-semibold text-ink-secondary">Cupo usado</span>
                <span class="font-bold text-ink-primary">{{ cifra(metodo.deuda ?? 0) }} de {{ cifra(metodo.cupo) }}</span>
              </div>
              <div class="mt-2 h-2 overflow-hidden rounded-full bg-surface-sunken">
                <div class="h-full rounded-full" :class="metodo.cupoDisponible < 0 ? 'bg-negative' : 'bg-accent'" :style="{ width: `${Math.min(100, Math.max(2, ((metodo.deuda ?? 0) / metodo.cupo) * 100))}%` }" />
              </div>
              <div class="mt-1.5 flex justify-between gap-3 text-xs text-ink-tertiary">
                <span :class="{ 'font-semibold text-negative': metodo.cupoDisponible < 0 }">{{ metodo.cupoDisponible < 0 ? `Te pasaste ${cifra(-metodo.cupoDisponible)}` : `Te quedan ${cifra(metodo.cupoDisponible)}` }}</span>
                <span v-if="metodo.diaCorte || metodo.diaPago">Corte {{ metodo.diaCorte ?? '—' }} · Pago {{ metodo.diaPago ?? '—' }}</span>
              </div>
              <p v-if="deudaUsd" class="mt-2 text-xs text-ink-tertiary">
                Además debes {{ formatUsd(deudaUsd) }}<template v-if="metodo?.trmDeuda"> (≈ {{ formatCurrency(informe.tarjeta.deuda - deudaPesos) }} a la TRM de hoy, {{ formatTrm(metodo.trmDeuda) }})</template>.
              </p>
            </section>
          </template>

          <!-- Cuenta: lo que entró y salió en el mes -->
          <div v-else class="grid grid-cols-2 gap-3">
            <section class="rounded-2xl bg-surface-sunken px-4 py-3">
              <p class="text-xs font-semibold text-ink-tertiary">Entró en <span class="capitalize">{{ nombreMes(mes) }}</span></p>
              <p class="text-lg font-extrabold text-positive">+{{ cifra(informe.mes.totalIngresos) }}</p>
            </section>
            <section class="rounded-2xl bg-surface-sunken px-4 py-3">
              <p class="text-xs font-semibold text-ink-tertiary">Salió en <span class="capitalize">{{ nombreMes(mes) }}</span></p>
              <p class="text-lg font-extrabold text-ink-primary">−{{ cifra(informe.mes.totalGastos) }}</p>
            </section>
          </div>

          <!-- Accesos -->
          <div class="no-scrollbar -mx-3 flex gap-2 overflow-x-auto px-3 sm:mx-0 sm:px-0">
            <button v-if="esTarjeta" type="button" class="chip flex items-center gap-1.5 !text-accent" @click="vista = 'extractos'"><AppIcon name="receipt" class="h-4 w-4" /> Extractos</button>
            <button type="button" class="chip flex items-center gap-1.5 !text-accent" @click="formulario = { modo: 'editar', metodo }"><AppIcon name="edit" class="h-4 w-4" /> Editar</button>
          </div>
          <p class="px-1 text-xs text-ink-tertiary">{{ describirMetodo(metodo) }}</p>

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

          <div v-if="esCreditoSel" class="grid grid-cols-1 gap-6 xl:grid-cols-2">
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
        <!-- Mientras llega el informe de la elegida -->
        <div v-else-if="metodo && !error" class="h-48 animate-pulse rounded-2xl bg-surface-sunken" aria-busy="true" />
      </template>
    </div>

    <!-- Pagar la tarjeta -->
    <AppModal v-if="pagando" :title="`Pagar ${metodo?.nombre ?? ''}`" @close="pagando = false">
          <form class="grid grid-cols-1 gap-4 sm:grid-cols-3" @submit.prevent="onRegistrarPago">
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
    </AppModal>

    <!-- Nueva o editar -->
    <AppModal v-if="formulario" :title="formulario.modo === 'nuevo' ? 'Nueva cuenta o tarjeta' : `Editar ${formulario.metodo.nombre}`" @close="formulario = null">
      <AlertError :message="errorForm" class="mb-4" />
      <MetodoPagoForm
        :id-base="formulario.modo === 'nuevo' ? 'metodo-nuevo' : `metodo-${formulario.metodo.id}`"
        :inicial="formulario.modo === 'nuevo' ? null : formulario.metodo"
        :guardando="guardandoMetodo"
        :texto-guardar="formulario.modo === 'nuevo' ? 'Agregar' : 'Guardar'"
        @guardar="onGuardarMetodo"
        @cancelar="formulario = null"
      />
      <button v-if="formulario.modo === 'editar'" type="button" class="btn-ghost btn-sm mt-4 w-full !text-negative" @click="onEliminarMetodo">
        <AppIcon name="trash" class="h-4 w-4" /> Eliminar esta cuenta
      </button>
    </AppModal>
  </AppLayout>
</template>
