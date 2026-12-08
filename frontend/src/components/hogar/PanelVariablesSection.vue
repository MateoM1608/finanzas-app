<script setup>
import { ref, computed, onMounted, watch, nextTick } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  listarGastosVariables,
  crearGastoVariable,
  actualizarGastoVariable,
  eliminarGastoVariable,
  pagarCuotaVariable,
  deshacerPagoCuotaVariable,
  convertirGastoHogarACompra,
} from '../../api/gastosVariables.js';
import {
  listarComprasHogar,
  crearCompraHogar,
  actualizarCompraHogar,
  eliminarCompraHogar,
  sugerirPrimeraCuota,
  convertirCompraHogarAGasto,
} from '../../api/comprasCuotas.js';
import RepartoMiembros from './RepartoMiembros.vue';
import { editarCuotaCuenta } from '../../api/cuentasHogar.js';
import EstadoHogarBadge from './EstadoHogarBadge.vue';
import { listarMetodosPago } from '../../api/metodosPagoPersonales.js';
import { useAuthStore } from '../../stores/auth.js';
import { confirmar } from '../../composables/useConfirm.js';
import { listarMiembros } from '../../api/hogares.js';
import { listarCategoriasHogar } from '../../api/categoriasHogar.js';
import { extractErrorMessage } from '../../api/client.js';
import { formatCurrency, formatDate, formatReparto, hoyISO, modoCobroSugerido, formatTasa, esCredito } from '../../utils/format.js';
import FormField from '../FormField.vue';
import AlertError from '../AlertError.vue';
import AppModal from '../AppModal.vue';
import AppIcon from '../AppIcon.vue';
import { useAncla } from '../../composables/useAncla.js';

const emit = defineEmits(['cambio']);
// soloFormulario: sin la lista, solo los formularios y acciones (los usa el
// Panel del hogar desde el detalle de cada gasto).
const props = defineProps({ soloFormulario: { type: Boolean, default: false } });

const gastos = ref([]);
const miembros = ref([]);
const loading = ref(true);
const error = ref('');
const eliminandoId = ref(null);
const mostrarForm = ref(false);

const item = ref('');
const valorTotal = ref('');
const pagoUsuarioId = ref('');
const fecha = ref(hoyISO());
const creando = ref(false);

const personalizarReparto = ref(false);
// { montos: [{ usuarioId, monto }], valido, cambiado } — de RepartoMiembros (en % o en pesos).
const repartoManual = ref({ montos: [], valido: false });

const auth = useAuthStore();
// Crear, editar y borrar gastos del hogar pide permiso; sin él, solo se ve.
const puedeEditar = computed(() => Boolean(auth.usuario?.esAdmin || auth.usuario?.puedeEditarGastos));
const LIMITE_LISTA = 8;
const verTodo = ref(false);
// Las cuotas futuras de una compra no se listan hasta su fecha (se ven en
// "Compras a cuotas" y en Cuadres → Próximos).
const gastosALaFecha = computed(() => {
  const hoy = hoyISO();
  return gastos.value.filter((g) => !g.compraId || g.fecha.slice(0, 10) <= hoy);
});
const visibles = computed(() =>
  verTodo.value ? gastosALaFecha.value : gastosALaFecha.value.slice(0, LIMITE_LISTA),
);

// --- Compras a cuotas ---
const compras = ref([]);
const misMetodos = ref([]);
const aCuotas = ref(false);
const numeroCuotas = ref('3');
const primeraCuota = ref('');
const modoCobro = ref('automatico');
// Compra que ya venía en curso: cuántas cuotas se pagaron antes de registrarla.
const enCurso = ref(false);
const cuotasPagadasAntes = ref('');
const hInteres = ref('sin');
const hTasa = ref('');
const hSistema = ref('capital_fijo');
const metodoPagoId = ref('');
// Categorías del hogar (E4): opcional al registrar, se cambia en cualquier momento.
const categorias = ref([]);
const categoriaId = ref('');
const categoriasPara = (gasto) => categorias.value.filter((c) => c.activo || c.id === gasto.categoriaId);
// En el formulario: las activas más la que ya tenía lo que se edita.
const categoriasForm = computed(() => categorias.value.filter((c) => c.activo || c.id === categoriaId.value));
const cambiandoCategoriaId = ref(null);
const eliminandoCompraId = ref(null);
const pagandoId = ref(null);

async function onCambiarCategoria(gasto, valor) {
  error.value = '';
  cambiandoCategoriaId.value = gasto.id;
  try {
    const actualizado = await actualizarGastoVariable(gasto.id, { categoriaId: valor || null });
    const idx = gastos.value.findIndex((g) => g.id === gasto.id);
    gastos.value[idx] = actualizado;
    emit('cambio');
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    cambiandoCategoriaId.value = null;
  }
}

// Solo quien paga puede asociar uno de SUS métodos de pago (privados).
const pagaYo = computed(() => pagoUsuarioId.value && pagoUsuarioId.value === auth.usuario?.id);

async function actualizarSugerencia() {
  if (llenando || !aCuotas.value || !fecha.value) return;
  const metodo = pagaYo.value ? misMetodos.value.find((m) => m.id === metodoPagoId.value) : null;
  modoCobro.value = modoCobroSugerido(metodo);
  hInteres.value = metodo?.tasaMensual > 0 ? 'tarjeta' : 'sin';
  try {
    primeraCuota.value = await sugerirPrimeraCuota(fecha.value, pagaYo.value ? metodoPagoId.value || undefined : undefined);
  } catch {
    // sin sugerencia
  }
}
watch([aCuotas, metodoPagoId, fecha, pagoUsuarioId], actualizarSugerencia);

// La tasa de la tarjeta solo se conoce si quien paga es el usuario actual (sus métodos).
const metodoCompraHogar = computed(() => (pagaYo.value ? misMetodos.value.find((m) => m.id === metodoPagoId.value) : null));

const valorCuota = computed(() => {
  const n = Number(numeroCuotas.value);
  return n >= 2 && Number(valorTotal.value) > 0 ? Math.floor(Number(valorTotal.value) / n) : null;
});

const comprasActivas = computed(() => compras.value.filter((c) => c.cuotas.some((q) => q.estado !== 'cuadrado')));

// Incluye las que se pagaron antes de registrar la compra (en curso).
function cuotasCuadradas(compra) {
  return (compra.cuotasPagadasAntes ?? 0) + compra.cuotas.filter((q) => q.estado === 'cuadrado').length;
}

async function cargarCompras() {
  compras.value = await listarComprasHogar();
}

async function onEliminarCompra(compra) {
  const ok = await confirmar(`¿Eliminar la compra "${compra.item}" con sus ${compra.numeroCuotas} cuotas?`, {
    textoAceptar: 'Eliminar',
    peligroso: true,
  });
  if (!ok) return;
  error.value = '';
  eliminandoCompraId.value = compra.id;
  try {
    await eliminarCompraHogar(compra.id);
    emit('cambio');
    await Promise.all([cargarCompras(), recargarGastos()]);
    return true;
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    eliminandoCompraId.value = null;
  }
}

// Cuota de una compra mía con un crédito de almacén (Addi…): antes de marcarla
// pagada se pregunta de qué cuenta salió la plata. { gasto, metodoPagoId, fechaPago }
const pagoConCuenta = ref(null);
const misCuentas = computed(() => misMetodos.value.filter((m) => !esCredito(m)));
function compraConAlmacen(gasto) {
  if (gasto.pagoUsuarioId !== auth.usuario?.id) return false;
  const compra = compras.value.find((c) => c.id === gasto.compraId);
  return misMetodos.value.find((m) => m.id === compra?.metodoPagoId)?.tipo === 'credito_almacen';
}

async function onPagarCuota(gasto, datosPago = null) {
  if (!datosPago && compraConAlmacen(gasto)) {
    const sugerida = misCuentas.value.find((m) => m.tipo === 'debito') ?? misCuentas.value[0];
    pagoConCuenta.value = { gasto, metodoPagoId: sugerida?.id ?? '', fechaPago: hoyISO() };
    return;
  }
  error.value = '';
  pagandoId.value = gasto.id;
  try {
    const actualizado = await pagarCuotaVariable(
      gasto.id,
      datosPago ? { fechaPago: datosPago.fechaPago, metodoPagoId: datosPago.metodoPagoId || null } : { fechaPago: hoyISO() },
    );
    pagoConCuenta.value = null;
    const idx = gastos.value.findIndex((g) => g.id === gasto.id);
    if (idx >= 0) gastos.value[idx] = actualizado;
    await cargarCompras();
    emit('cambio');
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    pagandoId.value = null;
  }
}

async function onDeshacerPagoCuota(gasto) {
  const ok = await confirmar(
    `¿Deshacer el pago de "${gasto.item}" de ${formatCurrency(gasto.valorTotal)}? Vuelve a quedar por pagar y sale del saldo del hogar.`,
    { textoAceptar: 'Deshacer pago', peligroso: false },
  );
  if (!ok) return;
  error.value = '';
  pagandoId.value = gasto.id;
  try {
    const actualizado = await deshacerPagoCuotaVariable(gasto.id);
    const idx = gastos.value.findIndex((g) => g.id === gasto.id);
    gastos.value[idx] = actualizado;
    await cargarCompras();
    emit('cambio');
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    pagandoId.value = null;
  }
}

async function recargarGastos() {
  gastos.value = ordenar(await listarGastosVariables());
}

function ordenar(lista) {
  return [...lista].sort((a, b) => new Date(b.fecha) - new Date(a.fecha));
}

function esEditable(gasto) {
  return puedeEditar.value && gasto.estado === 'pagado' && !gasto.compraId;
}

const repartoManualValido = computed(() => repartoManual.value.valido);

async function cargar() {
  loading.value = true;
  try {
    const [listaGastos, listaMiembros, listaCompras, metodos, listaCategorias] = await Promise.all([
      listarGastosVariables(),
      listarMiembros(),
      listarComprasHogar(),
      listarMetodosPago(),
      listarCategoriasHogar().catch(() => []),
    ]);
    categorias.value = listaCategorias;
    gastos.value = ordenar(listaGastos);
    miembros.value = listaMiembros;
    compras.value = listaCompras;
    misMetodos.value = metodos;
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    loading.value = false;
  }
}

// --- Agregar y editar: el mismo formulario ---
// Es la única ventana de edición del hogar: gasto suelto, compra, cuota de una
// compra o de un préstamo, y cuota de una cuenta fija.
// editando = { tipo: 'gasto' | 'compra' | 'cuota' | 'cuenta', registro } o null (agregando).
const editando = ref(null);
const esCuenta = computed(() => editando.value?.tipo === 'cuenta');
// Ya cuadrado: el valor, quién pagó y el reparto no cambian (el cuadre ya se cerró).
const cuadrado = computed(() => editando.value?.registro?.estado === 'cuadrado');
// Cuota de cuenta fija sin pagar: solo el valor esperado.
const cuentaPorPagar = computed(() => esCuenta.value && editando.value.registro.estado === 'por_pagar');
// Solo un gasto suelto (o una compra) pasa a ser compra a cuotas y al revés.
const puedeSerCompra = computed(() => !editando.value || (['gasto', 'compra'].includes(editando.value.tipo) && !cuadrado.value));
const origenEdicion = computed(() => {
  const ed = editando.value;
  if (!ed) return '';
  const r = ed.registro;
  let texto = '';
  if (ed.tipo === 'cuenta') texto = `Cuota del ${formatDate(r.fecha)} de la cuenta fija ${r.concepto?.nombre ?? ''}. La fecha de la cuota se cambia editando la cuenta.`;
  else if (r.compraId) texto = `Cuota ${r.numeroCuota}${r.compra?.numeroCuotas ? ` de ${r.compra.numeroCuotas}` : ''} de una compra a cuotas: el cambio aplica solo a esta cuota.`;
  else if (r.prestamoId) texto = 'Cuota de un préstamo del hogar: el cambio aplica solo a esta cuota.';
  else if (r.abonoPrestamoId) texto = 'Abono a un préstamo del hogar: si cambias el valor o la fecha, sus cuotas se recalculan.';
  if (cuadrado.value) texto = `${texto} Ya está cuadrado: el valor, quién pagó y el reparto no cambian.`.trim();
  else if (cuentaPorPagar.value) texto = `${texto} Todavía no se ha pagado: aquí cambias el valor esperado.`;
  return texto;
});
// Mientras se llena el formulario para editar, las sugerencias (primera
// cuota, modo, interés) no pisan lo que ya tiene.
let llenando = false;
const formKey = ref(0);
// Reparto con que se abre la edición: { montos: { usuarioId: monto }, total }.
const repartoInicial = ref(null);
// Compra con cuotas cuadradas o pagadas a mano: solo se guardan nombre, categoría y cuenta.
const compraBloqueada = computed(() => {
  const c = editando.value?.tipo === 'compra' ? editando.value.registro : null;
  return Boolean(
    c?.cuotas.some((q) => q.estado === 'cuadrado' || (c.modoCobro === 'manual' && ['pagado', 'en_cuadre'].includes(q.estado))),
  );
});

function limpiarFormulario() {
  item.value = '';
  valorTotal.value = '';
  pagoUsuarioId.value = '';
  fecha.value = hoyISO();
  categoriaId.value = '';
  metodoPagoId.value = '';
  aCuotas.value = false;
  numeroCuotas.value = '3';
  primeraCuota.value = '';
  modoCobro.value = 'automatico';
  enCurso.value = false;
  cuotasPagadasAntes.value = '';
  hInteres.value = 'sin';
  hTasa.value = '';
  hSistema.value = 'capital_fijo';
  personalizarReparto.value = false;
  repartoInicial.value = null;
}

async function llenar(fn) {
  llenando = true;
  fn();
  formKey.value += 1;
  await nextTick();
  llenando = false;
}

async function abrirNuevo() {
  error.value = '';
  editando.value = null;
  await llenar(limpiarFormulario);
  mostrarForm.value = true;
}

async function abrirEdicion(gasto) {
  error.value = '';
  const esCuota = Boolean(gasto.compraId || gasto.prestamoId || gasto.abonoPrestamoId);
  editando.value = { tipo: esCuota ? 'cuota' : 'gasto', registro: gasto };
  await llenar(() => {
    limpiarFormulario();
    item.value = gasto.item;
    valorTotal.value = String(gasto.valorTotal);
    pagoUsuarioId.value = gasto.pagoUsuarioId;
    fecha.value = gasto.fecha.slice(0, 10);
    categoriaId.value = gasto.categoriaId ?? '';
    metodoPagoId.value = gasto.metodoPagoId ?? '';
    personalizarReparto.value = gasto.estado !== 'cuadrado';
    repartoInicial.value = {
      montos: Object.fromEntries(gasto.repartos.map((x) => [x.usuarioId, x.monto])),
      total: gasto.valorTotal,
    };
  });
  mostrarForm.value = true;
}

// Cuota de una cuenta fija (GastoRecurrenteInstancia).
async function abrirEdicionCuenta(cuota) {
  error.value = '';
  editando.value = { tipo: 'cuenta', registro: cuota };
  await llenar(() => {
    limpiarFormulario();
    item.value = cuota.concepto?.nombre ?? '';
    valorTotal.value = cuota.monto != null ? String(cuota.monto) : '';
    pagoUsuarioId.value = cuota.pagoUsuarioId ?? '';
    fecha.value = String(cuota.fechaPago ?? cuota.fecha).slice(0, 10);
    metodoPagoId.value = cuota.metodoPagoId ?? '';
    const conReparto = cuota.estado !== 'por_pagar' && cuota.estado !== 'cuadrado' && cuota.repartos?.length;
    personalizarReparto.value = Boolean(conReparto);
    repartoInicial.value = conReparto
      ? { montos: Object.fromEntries(cuota.repartos.map((x) => [x.usuarioId, x.monto])), total: cuota.monto }
      : null;
  });
  mostrarForm.value = true;
}

async function abrirEdicionCompra(compra) {
  error.value = '';
  editando.value = { tipo: 'compra', registro: compra };
  const metodo = misMetodos.value.find((m) => m.id === compra.metodoPagoId);
  const primera = compra.cuotas?.[0];
  await llenar(() => {
    limpiarFormulario();
    item.value = compra.item;
    valorTotal.value = String(compra.montoTotal);
    pagoUsuarioId.value = compra.pagoUsuarioId;
    fecha.value = (compra.fechaCompra ?? compra.fechaPrimeraCuota).slice(0, 10);
    categoriaId.value = compra.categoriaId ?? '';
    metodoPagoId.value = compra.metodoPagoId ?? '';
    aCuotas.value = true;
    numeroCuotas.value = String(compra.numeroCuotas);
    primeraCuota.value = compra.fechaPrimeraCuota.slice(0, 10);
    modoCobro.value = compra.modoCobro;
    enCurso.value = (compra.cuotasPagadasAntes ?? 0) > 0;
    cuotasPagadasAntes.value = compra.cuotasPagadasAntes ? String(compra.cuotasPagadasAntes) : '';
    const tasa = compra.tasaMensual ?? 0;
    hInteres.value = !tasa ? 'sin' : metodo?.tasaMensual === tasa ? 'tarjeta' : 'otra';
    hTasa.value = hInteres.value === 'otra' ? String(tasa) : '';
    hSistema.value = compra.sistemaInteres ?? 'capital_fijo';
    personalizarReparto.value = Boolean(primera?.repartos?.length);
    repartoInicial.value = primera?.repartos?.length
      ? { montos: Object.fromEntries(primera.repartos.map((x) => [x.usuarioId, x.monto])), total: primera.valorTotal }
      : null;
  });
  mostrarForm.value = true;
}

// Desde la fila de una cuota: abre la edición de su compra.
function editarCompraDe(gasto) {
  const compra = compras.value.find((c) => c.id === gasto.compraId);
  if (compra) abrirEdicionCompra(compra);
}

function cerrarFormulario() {
  mostrarForm.value = false;
  editando.value = null;
}

// Interés de la compra. Al editar va siempre explícito (si no, se quedaría el de antes).
function interesCompra(explicito) {
  if (hInteres.value === 'tarjeta') {
    return explicito
      ? {
          tasaMensual: metodoCompraHogar.value?.tasaMensual ?? 0,
          sistemaInteres: metodoCompraHogar.value?.sistemaInteres ?? hSistema.value,
        }
      : {};
  }
  return { tasaMensual: hInteres.value === 'otra' ? Number(hTasa.value) || 0 : 0, sistemaInteres: hSistema.value };
}

function payloadGasto() {
  return {
    item: item.value.trim(),
    valorTotal: Number(valorTotal.value),
    pagoUsuarioId: pagoUsuarioId.value,
    fecha: fecha.value,
    categoriaId: categoriaId.value || null,
    metodoPagoId: pagaYo.value ? metodoPagoId.value || null : null,
    ...(personalizarReparto.value ? { repartos: repartoManual.value.montos } : {}),
  };
}

function payloadCompra(explicito) {
  return {
    item: item.value.trim(),
    montoTotal: Number(valorTotal.value),
    numeroCuotas: Number(numeroCuotas.value),
    fechaCompra: fecha.value,
    fechaPrimeraCuota: primeraCuota.value,
    modoCobro: modoCobro.value,
    cuotasPagadasAntes: enCurso.value ? Number(cuotasPagadasAntes.value) || 0 : 0,
    ...interesCompra(explicito),
    pagoUsuarioId: pagoUsuarioId.value,
    metodoPagoId: pagaYo.value ? metodoPagoId.value || null : null,
    categoriaId: categoriaId.value || null,
    ...(personalizarReparto.value ? { repartos: repartoManual.value.montos } : {}),
  };
}

async function guardarEdicion() {
  const { tipo, registro } = editando.value;
  if (tipo === 'cuenta') {
    if (cuentaPorPagar.value) {
      await editarCuotaCuenta(registro.id, { monto: Number(valorTotal.value) });
      return;
    }
    const monto = Number(valorTotal.value);
    const conReparto = personalizarReparto.value && (repartoManual.value.cambiado || monto !== registro.monto);
    await editarCuotaCuenta(registro.id, {
      monto,
      pagoUsuarioId: pagoUsuarioId.value,
      fechaPago: fecha.value,
      ...(pagaYo.value ? { metodoPagoId: metodoPagoId.value || null } : {}),
      ...(conReparto ? { repartos: repartoManual.value.montos } : {}),
    });
    return;
  }
  if (tipo === 'cuota') {
    const datos = payloadGasto();
    if (datos.repartos && !repartoManual.value.cambiado && datos.valorTotal === registro.valorTotal) delete datos.repartos;
    await actualizarGastoVariable(registro.id, datos);
    return;
  }
  if (tipo === 'gasto') {
    if (aCuotas.value) {
      await convertirGastoHogarACompra(registro.id, payloadCompra(false));
    } else {
      const datos = payloadGasto();
      // El reparto solo se manda si cambió o si cambió el valor (en % se reescala).
      if (datos.repartos && !repartoManual.value.cambiado && datos.valorTotal === registro.valorTotal) delete datos.repartos;
      await actualizarGastoVariable(registro.id, datos);
    }
  } else if (!aCuotas.value) {
    await convertirCompraHogarAGasto(registro.id, payloadGasto());
  } else if (compraBloqueada.value) {
    await actualizarCompraHogar(registro.id, {
      item: item.value.trim(),
      categoriaId: categoriaId.value || null,
      ...(pagaYo.value ? { metodoPagoId: metodoPagoId.value || null } : {}),
    });
  } else {
    const datos = payloadCompra(true);
    // Un reparto igual al de antes no recalcula las cuotas.
    if (datos.repartos && !repartoManual.value.cambiado) delete datos.repartos;
    await actualizarCompraHogar(registro.id, datos);
  }
}

async function onGuardar() {
  error.value = '';
  creando.value = true;
  try {
    if (editando.value) {
      await guardarEdicion();
    } else if (aCuotas.value) {
      await crearCompraHogar(payloadCompra(false));
    } else {
      await crearGastoVariable(payloadGasto());
    }
    // Primero se cierra y se avisa (el panel recarga su lista y el saldo);
    // las listas propias se refrescan después, sin hacer esperar.
    cerrarFormulario();
    emit('cambio');
    await llenar(limpiarFormulario);
    await Promise.all([cargarCompras(), recargarGastos()]);
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    creando.value = false;
  }
}

async function onEliminar(gasto) {
  if (!(await confirmar(`¿Eliminar "${gasto.item}" de ${formatCurrency(gasto.valorTotal)}? Cambia el saldo del hogar y no se puede deshacer.`))) return;
  error.value = '';
  eliminandoId.value = gasto.id;
  try {
    await eliminarGastoVariable(gasto.id);
    gastos.value = gastos.value.filter((g) => g.id !== gasto.id);
    emit('cambio');
    return true;
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    eliminandoId.value = null;
  }
}

onMounted(cargar);

// "Ir" desde "Para pagar" o una notificación: /hogar#gasto-hogar-<id>. Una
// cuota futura no está en la lista: se resalta su compra.
useAncla(
  (hash) => {
    if (props.soloFormulario) return null;
    const m = /^#gasto-hogar-(.+)$/.exec(hash);
    if (!m) return null;
    const gasto = gastos.value.find((g) => g.id === m[1]);
    if (!gasto) return null;
    const i = gastosALaFecha.value.findIndex((g) => g.id === gasto.id);
    if (i === -1) return gasto.compraId ? `compra-hogar-${gasto.compraId}` : null;
    if (i >= LIMITE_LISTA) verTodo.value = true;
    return `gasto-hogar-${gasto.id}`;
  },
  () => !loading.value,
);

defineExpose({ abrirNuevo, abrirEdicion, abrirEdicionCuenta, abrirEdicionCompra, onEliminar, onEliminarCompra, onPagarCuota, onDeshacerPagoCuota, puedeEditar, pagandoId });

// Botón "+" de la barra del celular: /hogar?registrar=variable abre el formulario.
const rutaHogar = useRoute();
const routerHogar = useRouter();
watch(
  () => rutaHogar.query.registrar,
  (tipo) => {
    if (tipo !== 'variable') return;
    if (puedeEditar.value) abrirNuevo();
    routerHogar.replace({ query: { ...rutaHogar.query, registrar: undefined } });
  },
  { immediate: true },
);
</script>

<template>
  <section :class="soloFormulario ? '' : 'card card-pad'" aria-labelledby="gastos-variables-titulo">
    <template v-if="!soloFormulario">
    <div class="flex flex-wrap items-start justify-between gap-3 mb-5">
      <div class="min-w-0">
        <h3 id="gastos-variables-titulo" class="section-title">Gastos variables</h3>
        <p class="section-hint">Mercado, compras y gastos puntuales. Entran al saldo de una vez; lo pagado con tarjeta de crédito, el día en que la tarjeta lo cobra.</p>
      </div>
      <button v-if="puedeEditar" class="btn-primary" @click="abrirNuevo">
        <AppIcon name="plus" class="h-4 w-4" />
        Agregar gasto variable
      </button>
    </div>

    </template>
    <AlertError v-if="!mostrarForm" :message="error" class="mb-4" />

    <AppModal
      v-if="mostrarForm"
      :title="editando ? `Editar ${editando.registro.item ?? editando.registro.concepto?.nombre ?? ''}` : 'Agregar gasto variable'"
      @close="cerrarFormulario"
    >
      <form :key="formKey" class="grid grid-cols-1 sm:grid-cols-2 gap-4" @submit.prevent="onGuardar">
        <AlertError :message="error" class="sm:col-span-2" />
        <div v-if="editando" class="sm:col-span-2 flex items-start gap-2.5 rounded-xl bg-surface-sunken px-3.5 py-2.5 text-[13px] text-ink-secondary">
          <span class="badge-accent inline-flex shrink-0 items-center gap-1"><AppIcon name="home" class="h-3.5 w-3.5" /> Hogar</span>
          <span>{{ origenEdicion || 'Gasto del hogar: se edita todo; ya cuadrado, el valor no cambia.' }}</span>
        </div>
        <p v-if="compraBloqueada" class="sm:col-span-2 rounded-lg bg-warning/10 px-3 py-2 text-[13px] font-medium text-warning">
          Esta compra ya tiene cuotas cuadradas o pagadas a mano: solo se guardan el nombre, la categoría y la cuenta.
        </p>
        <FormField v-model="item" label="Item" required placeholder="Mercado, cafetera…" :disabled="esCuenta" />
        <FormField v-model="valorTotal" type="number" :label="esCuenta || editando?.tipo === 'cuota' ? 'Valor (COP)' : 'Valor total (COP)'" required :disabled="cuadrado" />
        <div>
          <label class="label" for="gasto-variable-pagador">Quién pagó</label>
          <select id="gasto-variable-pagador" v-model="pagoUsuarioId" class="field" :required="!cuentaPorPagar" :disabled="cuadrado || cuentaPorPagar">
            <option value="" disabled>Selecciona</option>
            <option v-for="m in miembros" :key="m.id" :value="m.id">{{ m.nombre }}</option>
          </select>
        </div>
        <FormField v-model="fecha" type="date" :label="esCuenta ? 'Fecha de pago' : 'Fecha del gasto'" :required="!cuentaPorPagar" :disabled="cuentaPorPagar" />
        <div v-if="categoriasForm.length && !esCuenta">
          <label class="label" for="gasto-hogar-categoria">Categoría</label>
          <select id="gasto-hogar-categoria" v-model="categoriaId" class="field">
            <option value="">Sin categoría</option>
            <option v-for="c in categoriasForm" :key="c.id" :value="c.id">{{ c.nombre }}</option>
          </select>
        </div>

        <div v-if="pagaYo && !cuentaPorPagar">
          <label class="label" for="gasto-hogar-metodo">Con qué lo pagaste (solo lo ves tú)</label>
          <select id="gasto-hogar-metodo" v-model="metodoPagoId" class="field">
            <option value="">Sin definir</option>
            <option v-for="m in misMetodos" :key="m.id" :value="m.id">{{ m.nombre }}</option>
          </select>
        </div>

        <div v-if="puedeSerCompra" class="sm:col-span-2">
          <label class="inline-flex items-center gap-2.5 text-sm text-ink-secondary cursor-pointer">
            <input v-model="aCuotas" type="checkbox" class="checkbox" :disabled="compraBloqueada" />
            Es una compra a cuotas
          </label>
        </div>
        <template v-if="aCuotas">
          <label class="sm:col-span-2 inline-flex items-center gap-2.5 text-sm text-ink-secondary cursor-pointer">
            <input v-model="enCurso" type="checkbox" class="checkbox" />
            La compra ya va en curso (ya se pagaron algunas cuotas)
          </label>
          <FormField
            v-model="numeroCuotas"
            type="number"
            :label="enCurso ? 'Total de cuotas de la compra' : 'Número de cuotas'"
            hint="Desde 2. Si la pagas completa con el extracto, regístrala como gasto normal con la tarjeta."
            required
          />
          <FormField
            v-if="enCurso"
            v-model="cuotasPagadasAntes"
            type="number"
            label="Cuotas ya pagadas"
            required
            hint="No entran al saldo ni a los cuadres. La app crea solo las que faltan."
          />
          <FormField
            v-model="primeraCuota"
            type="date"
            :label="enCurso ? 'Fecha de la próxima cuota' : 'Primera cuota'"
            required
          />
          <div>
            <label class="label" for="compra-hogar-modo">Cómo se paga cada cuota</label>
            <select id="compra-hogar-modo" v-model="modoCobro" class="field">
              <option value="automatico">Automático (tarjeta: entra sola en su fecha)</option>
              <option value="manual">Manual (crédito de almacén: se marca al pagar)</option>
            </select>
          </div>
          <div class="sm:col-span-2 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label class="label" for="compra-hogar-interes">Interés</label>
              <select id="compra-hogar-interes" v-model="hInteres" class="field">
                <option v-if="metodoCompraHogar?.tasaMensual > 0" value="tarjeta">
                  El de la tarjeta ({{ formatTasa(metodoCompraHogar.tasaMensual) }})
                </option>
                <option value="sin">Sin interés</option>
                <option value="otra">Otra tasa</option>
              </select>
            </div>
            <template v-if="hInteres === 'otra'">
              <FormField v-model="hTasa" type="number" step="0.01" label="Tasa mensual (%)" required />
              <div class="sm:col-span-2 sm:max-w-sm">
                <label class="label" for="compra-hogar-sistema">Cómo se calcula</label>
                <select id="compra-hogar-sistema" v-model="hSistema" class="field">
                  <option value="capital_fijo">Capital fijo + interés sobre lo que falta (cuotas bajan)</option>
                  <option value="cuota_fija">Cuota fija (todas iguales)</option>
                </select>
              </div>
            </template>
          </div>
          <p class="sm:col-span-2 text-[13px] text-ink-tertiary">
            <template v-if="valorCuota">≈ {{ formatCurrency(valorCuota) }} de capital por cuota. </template>
            El valor total es el de la compra y la fecha es el día en que compraron; el reparto acordado ese día se
            aplica a todas las cuotas.
          </p>
        </template>

        <div v-if="!cuadrado && !cuentaPorPagar" class="sm:col-span-2">
          <label class="inline-flex items-center gap-2.5 text-sm text-ink-secondary cursor-pointer">
            <input v-model="personalizarReparto" type="checkbox" class="checkbox" />
            Personalizar el reparto de este gasto
          </label>
        </div>

        <RepartoMiembros
          v-if="personalizarReparto && !cuadrado && !cuentaPorPagar"
          v-model="repartoManual"
          class="sm:col-span-2"
          :miembros="miembros"
          :total="Number(valorTotal) || 0"
          :inicial="repartoInicial?.montos ?? null"
          :inicial-total="repartoInicial?.total ?? null"
          id-prefijo="reparto-form"
        />

        <div class="sm:col-span-2 pt-1">
          <p v-if="!personalizarReparto && !cuadrado && !cuentaPorPagar" class="text-[13px] text-ink-tertiary mb-3">
            El reparto se calcula automáticamente según el reparto de Configuración del hogar.
          </p>
          <p v-if="editando && aCuotas !== (editando.tipo === 'compra')" class="text-[13px] font-medium text-warning mb-3">
            {{ aCuotas ? 'Este gasto pasa a ser una compra a cuotas.' : 'Esta compra pasa a ser un gasto de un solo pago.' }}
          </p>
          <div class="flex flex-wrap justify-end gap-2">
            <button v-if="editando" type="button" class="btn-ghost" @click="cerrarFormulario">Cancelar</button>
            <button
              type="submit"
              class="btn-primary w-full sm:w-auto"
              :disabled="creando || (personalizarReparto && !compraBloqueada && !repartoManualValido)"
            >
              <template v-if="creando">Guardando…</template>
              <template v-else-if="editando">Guardar cambios</template>
              <template v-else>{{ aCuotas ? 'Agregar compra' : 'Agregar gasto' }}</template>
            </button>
          </div>
        </div>
      </form>
    </AppModal>
    <template v-if="!soloFormulario">

    <p v-if="loading" class="text-sm text-ink-tertiary">Cargando…</p>
    <div v-else-if="!gastosALaFecha.length" class="empty flex flex-col items-center gap-2">
      <AppIcon name="receipt" class="h-6 w-6" />
      Aún no hay gastos variables registrados.
    </div>

    <ul v-else class="list">
      <li v-for="gasto in visibles" :id="`gasto-hogar-${gasto.id}`" :key="gasto.id" class="py-3.5">
        <div class="flex items-start justify-between gap-4">
          <div class="min-w-0" :class="{ 'opacity-60': !esEditable(gasto) }">
            <p class="flex flex-wrap items-center gap-2 text-sm font-medium text-ink-primary">
              <span class="break-words">{{ gasto.item }}</span>
              <EstadoHogarBadge :estado="gasto.estado" :fecha-cobro="gasto.fechaCobro" />
              <span v-if="gasto.compra" class="badge-neutral">Cuota {{ gasto.numeroCuota }}/{{ gasto.compra.numeroCuotas }}</span>
            </p>
            <p class="text-[13px] text-ink-tertiary mt-1">
              {{ formatDate(gasto.fecha) }} · Pagó {{ gasto.pagador.nombre }}<template v-if="gasto.metodoPago"> con {{ gasto.metodoPago.nombre }}</template>
            </p>
            <p v-if="gasto.fechaCobro" class="text-[13px] text-ink-tertiary">
              La tarjeta lo cobra el {{ formatDate(gasto.fechaCobro) }}: {{ gasto.fechaCobro.slice(0, 10) > hoyISO() ? 'desde ese día entra' : 'desde ese día entró' }} al saldo y al cuadre.
            </p>
            <template v-if="categorias.length">
              <label :for="`categoria-${gasto.id}`" class="sr-only">Categoría de {{ gasto.item }}</label>
              <select
                v-if="puedeEditar && !gasto.compraId"
                :id="`categoria-${gasto.id}`"
                class="field mt-1.5 !w-auto !py-0.5 !pl-2.5 !pr-7 !text-base sm:!text-xs !rounded-full"
                :value="gasto.categoriaId ?? ''"
                :disabled="cambiandoCategoriaId === gasto.id"
                @change="onCambiarCategoria(gasto, $event.target.value)"
              >
                <option value="">Sin categoría</option>
                <option v-for="c in categoriasPara(gasto)" :key="c.id" :value="c.id">{{ c.nombre }}</option>
              </select>
              <span v-else-if="gasto.categoria" class="badge-neutral mt-1.5">{{ gasto.categoria.nombre }}</span>
            </template>
          </div>
          <span
            class="shrink-0 text-right text-sm font-medium text-ink-primary"
            :class="{ 'opacity-60': !esEditable(gasto) }"
          >
            {{ formatCurrency(gasto.valorTotal) }}
          </span>
        </div>

        <div v-if="gasto.compraId" class="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p class="min-w-0 text-[13px] text-ink-tertiary">Reparto: {{ formatReparto(gasto.repartos) }}</p>
          <div class="ml-auto flex items-center gap-1.5">
          <button
            v-if="puedeEditar && gasto.estado !== 'cuadrado' && compras.some((c) => c.id === gasto.compraId)"
            type="button"
            class="btn-ghost btn-sm"
            :aria-label="`Editar la compra ${gasto.item}`"
            @click="editarCompraDe(gasto)"
          >
            <AppIcon name="edit" class="h-3.5 w-3.5" />
            Editar compra
          </button>
          <button
            v-if="puedeEditar && gasto.estado === 'por_pagar'"
            type="button"
            class="btn-secondary btn-sm"
            :disabled="pagandoId === gasto.id"
            @click="onPagarCuota(gasto)"
          >
            <AppIcon name="check" class="h-3.5 w-3.5" />
            Lo pagué
          </button>
          <button
            v-else-if="puedeEditar && gasto.estado === 'pagado' && gasto.compra?.modoCobro === 'manual'"
            type="button"
            class="btn-ghost btn-sm"
            :disabled="pagandoId === gasto.id"
            @click="onDeshacerPagoCuota(gasto)"
          >
            Deshacer
          </button>
          </div>
        </div>
        <div v-else class="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p class="min-w-0 text-[13px] text-ink-tertiary" :class="{ 'opacity-60': !esEditable(gasto) }">
            Reparto: {{ formatReparto(gasto.repartos) }}
          </p>
          <div v-if="esEditable(gasto)" class="flex items-center gap-1.5 ml-auto">
            <button class="btn-ghost btn-sm" :aria-label="`Editar ${gasto.item}`" @click="abrirEdicion(gasto)">
              <AppIcon name="edit" class="h-3.5 w-3.5" />
              Editar
            </button>
            <button
              class="btn-icon tap-target !p-1.5 hover:!text-negative hover:!bg-negative/10"
              :aria-label="`Eliminar ${gasto.item}`"
              title="Eliminar"
              :disabled="eliminandoId === gasto.id"
              @click="onEliminar(gasto)"
            >
              <AppIcon name="trash" class="h-4 w-4" />
            </button>
          </div>
        </div>
      </li>
    </ul>
    <div v-if="gastosALaFecha.length > LIMITE_LISTA" class="mt-2 flex justify-center">
      <button type="button" class="btn-ghost btn-sm" @click="verTodo = !verTodo">
        {{ verTodo ? 'Ver menos' : `Ver los ${gastosALaFecha.length}` }}
      </button>
    </div>

    <div v-if="comprasActivas.length" class="mt-5 border-t border-border pt-4">
      <p class="mb-1 text-[13px] font-medium text-ink-secondary">Compras a cuotas</p>
      <ul class="list">
        <li v-for="compra in comprasActivas" :id="`compra-hogar-${compra.id}`" :key="compra.id" class="list-row !py-3 group">
          <div class="min-w-0">
            <p class="flex flex-wrap items-center gap-1.5 text-sm font-medium text-ink-primary">
              <span class="truncate">{{ compra.item }}</span>
              <span class="badge-neutral">{{ cuotasCuadradas(compra) }}/{{ compra.numeroCuotas }} cuadradas</span>
            </p>
            <p class="truncate text-[13px] text-ink-tertiary">
              {{ formatCurrency(compra.montoTotal) }} · paga {{ compra.pagador.nombre }} ·
              {{ compra.modoCobro === 'automatico' ? 'automático' : 'manual' }}
              <template v-if="compra.metodoPago"> · {{ compra.metodoPago.nombre }}</template>
            </p>
          </div>
          <div v-if="puedeEditar" class="flex shrink-0 items-center gap-1">
          <button
            type="button"
            class="btn-icon tap-target !p-1.5"
            :aria-label="`Editar ${compra.item}`"
            title="Editar compra"
            @click="abrirEdicionCompra(compra)"
          >
            <AppIcon name="edit" class="h-4 w-4" />
          </button>
          <button
            v-if="!compra.cuotas.some((q) => q.estado === 'cuadrado')"
            type="button"
            class="btn-icon tap-target !p-1.5 hover:!text-negative"
            :disabled="eliminandoCompraId === compra.id"
            :aria-label="`Eliminar ${compra.item}`"
            title="Eliminar compra"
            @click="onEliminarCompra(compra)"
          >
            <AppIcon name="trash" class="h-4 w-4" />
          </button>
          </div>
        </li>
      </ul>
    </div>
    </template>
  </section>

  <!-- "Lo pagué" de una cuota de una compra con crédito de almacén: de qué cuenta salió -->
  <AppModal v-if="pagoConCuenta" :title="`Pagar ${pagoConCuenta.gasto.item}`" @close="pagoConCuenta = null">
    <form class="grid grid-cols-1 gap-4 sm:grid-cols-2" @submit.prevent="onPagarCuota(pagoConCuenta.gasto, pagoConCuenta)">
      <AlertError :message="error" class="sm:col-span-2" />
      <p class="text-sm text-ink-secondary sm:col-span-2">
        Cuota de {{ formatCurrency(pagoConCuenta.gasto.valorTotal) }}. La compra fue con un crédito: elige la cuenta de donde salió la plata.
      </p>
      <div>
        <label class="label" for="cuota-cuenta">Con qué pagaste</label>
        <select id="cuota-cuenta" v-model="pagoConCuenta.metodoPagoId" class="field">
          <option value="">Sin definir</option>
          <option v-for="m in misCuentas" :key="m.id" :value="m.id">{{ m.nombre }}</option>
        </select>
      </div>
      <FormField v-model="pagoConCuenta.fechaPago" type="date" label="Fecha de pago" required />
      <div class="flex justify-end gap-2 sm:col-span-2">
        <button type="button" class="btn-ghost" @click="pagoConCuenta = null">Cancelar</button>
        <button type="submit" class="btn-primary" :disabled="pagandoId === pagoConCuenta.gasto.id">Marcar pagada</button>
      </div>
    </form>
  </AppModal>
</template>
