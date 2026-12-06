<script setup>
import { ref, computed, watch } from 'vue';
import { obtenerResumenPersonal, obtenerInformeGasto } from '../../../api/resumenPersonal.js';
import { obtenerProyeccion } from '../../../api/proyeccionPersonal.js';
import { extractErrorMessage } from '../../../api/client.js';
import { formatCurrency } from '../../../utils/format.js';
import { registro } from '../../../stores/registro.js';
import AppIcon from '../../AppIcon.vue';
import AlertError from '../../AlertError.vue';
import { useOcultarSaldos } from '../../../composables/useOcultarSaldos.js';

/**
 * Pestaña Análisis del Panel personal: cuatro preguntas sobre el ciclo.
 * 1. ¿Cómo voy? — gasto acumulado día a día contra el ciclo anterior.
 * 2. ¿En qué se me va? — categorías con su límite dentro.
 * 3. ¿Cómo vengo mes a mes? — ingresos contra consumo.
 * 4. ¿Cómo me va a ir? — próximos meses (solo en el ciclo actual).
 * Cada sección carga por su lado: la primera que llega se ve de una vez.
 */
const emit = defineEmits(['ver-movimientos']);
const { oculto } = useOcultarSaldos();
const monto = (v) => (oculto.value ? '••••' : formatCurrency(v));

const CICLOS_HACIA_ATRAS = 24;
const ciclo = ref(0);
const informe = ref(null);
const resumen = ref(null);
const proyeccion = ref(null);
const error = ref('');
const cargandoInforme = ref(true);
const cargandoResumen = ref(true);

async function cargar() {
  error.value = '';
  const c = ciclo.value;
  cargandoInforme.value = true;
  cargandoResumen.value = true;
  obtenerInformeGasto(c)
    .then((r) => c === ciclo.value && (informe.value = r))
    .catch((e) => (error.value = extractErrorMessage(e)))
    .finally(() => c === ciclo.value && (cargandoInforme.value = false));
  obtenerResumenPersonal(c)
    .then((r) => c === ciclo.value && (resumen.value = r))
    .catch((e) => (error.value = extractErrorMessage(e)))
    .finally(() => c === ciclo.value && (cargandoResumen.value = false));
  if (c === 0 && !proyeccion.value) obtenerProyeccion(3).then((r) => (proyeccion.value = r)).catch(() => {});
}
watch(ciclo, cargar, { immediate: true });
watch(() => registro.version, () => {
  proyeccion.value = null;
  cargar();
});

// --- Ciclo ---
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const utc = (iso) => new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
const nombreCiclo = computed(() => {
  const info = resumen.value?.ciclo;
  if (!info) return '…';
  const ini = utc(info.inicio);
  const fin = utc(info.fin);
  if (info.frecuencia === 'mensual') return `${MESES[ini.getUTCMonth()]} ${ini.getUTCFullYear()}`;
  const mismoMes = ini.getUTCMonth() === fin.getUTCMonth();
  return `${mismoMes ? ini.getUTCDate() : `${ini.getUTCDate()} ${MESES_CORTOS[ini.getUTCMonth()]}`}–${fin.getUTCDate()} ${MESES_CORTOS[fin.getUTCMonth()]} ${fin.getUTCFullYear()}`;
});
const nombreAnterior = computed(() => {
  const a = informe.value?.anterior;
  if (!a) return 'el ciclo anterior';
  return resumen.value?.ciclo?.frecuencia === 'mensual' ? MESES[utc(a.inicio).getUTCMonth()] : 'el ciclo anterior';
});
const diaDelCiclo = computed(() => {
  const inf = informe.value;
  if (!inf) return null;
  return Math.round((utc(inf.hasta) - utc(inf.inicio)) / 86400000) + 1;
});
function mover(delta) {
  ciclo.value = Math.min(0, Math.max(-CICLOS_HACIA_ATRAS, ciclo.value + delta));
}

// --- 1. ¿Cómo voy? ---
const acumuladoActual = computed(() => {
  let acc = 0;
  return (informe.value?.dias ?? []).map((d) => (d.monto == null ? null : (acc += d.monto)));
});
const diferencia = computed(() => (informe.value ? informe.value.total - informe.value.totalAnterior : 0));
const W = 320;
const H = 150;
const PAD = { l: 44, r: 8, t: 8, b: 22 };
const grafica = computed(() => {
  const actual = acumuladoActual.value;
  const anterior = informe.value?.acumuladoAnterior ?? [];
  const n = Math.max(actual.length, anterior.length, 2);
  const maxValor = Math.max(1, ...actual.filter((v) => v != null), ...anterior);
  const paso = Math.pow(10, Math.floor(Math.log10(maxValor)));
  const tope = Math.ceil(maxValor / paso) * paso;
  const x = (i) => PAD.l + (i / (n - 1)) * (W - PAD.l - PAD.r);
  const y = (v) => PAD.t + (1 - v / tope) * (H - PAD.t - PAD.b);
  const linea = (serie) =>
    serie
      .map((v, i) => (v == null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`))
      .filter(Boolean)
      .join(' ');
  const ultimo = actual.reduce((u, v, i) => (v != null ? i : u), -1);
  const corto = (v) => (v >= 1_000_000 ? `$${(v / 1_000_000).toLocaleString('es-CO', { maximumFractionDigits: 1 })} M` : `$${Math.round(v / 1000)} mil`);
  return {
    actual: linea(actual),
    anterior: linea(anterior),
    punto: ultimo >= 0 ? { x: x(ultimo), y: y(actual[ultimo]) } : null,
    ejeY: [0, tope / 2, tope].map((v) => ({ y: y(v), texto: v ? corto(v) : '$0' })),
    ejeX: [0, Math.floor((n - 1) / 2), n - 1].map((i) => ({ x: x(i), texto: String(i + 1) })),
  };
});

// --- 2. ¿En qué se me va? ---
const verTodas = ref(false);
const abierta = ref(null);
const categorias = computed(() => (informe.value?.categorias ?? []).filter((c) => c.monto > 0));
const visibles = computed(() => (verTodas.value ? categorias.value : categorias.value.slice(0, 5)));
const escalaCategorias = computed(() => Math.max(1, ...categorias.value.map((c) => Math.max(c.monto, c.limite ?? 0))));
function cambio(c) {
  if (!c.anterior) return c.monto ? 'Nuevo este ciclo' : '';
  const pct = Math.round(((c.monto - c.anterior) / c.anterior) * 100);
  if (pct === 0) return `Igual que ${nombreAnterior.value}`;
  return `${pct > 0 ? '▲' : '▼'} ${Math.abs(pct)} % vs ${nombreAnterior.value}`;
}
const excedida = (c) => c.limite != null && c.monto > c.limite;
const cerca = (c) => c.limite != null && !excedida(c) && c.monto >= c.limite * 0.8;
const NOMBRE_LIMITE = { obligatorios: 'Gastos obligatorios', no_obligatorios: 'Gastos no obligatorios', todo_gasto: 'Todo el gasto' };

// --- 3. Mes a mes ---
const serie = computed(() => resumen.value?.serieMensual ?? []);
const escalaMeses = computed(() => Math.max(1, ...serie.value.map((m) => Math.max(m.total ?? 0, m.ingresos ?? 0))));
const quedaron = computed(() => serie.value.reduce((s, m) => s + (m.ingresos ?? 0) - (m.total ?? 0), 0));
const mesCorto = (periodo) => MESES_CORTOS[Number(periodo.slice(5, 7)) - 1];
const mesEnCurso = (periodo) => ciclo.value === 0 && periodo === serie.value[serie.value.length - 1]?.periodo;

// --- 4. Próximos meses ---
const proximos = computed(() => (proyeccion.value?.meses ?? []).slice(0, 3));
const nombreMes = (periodo) => {
  const t = MESES[Number(periodo.slice(5, 7)) - 1];
  return t.charAt(0).toUpperCase() + t.slice(1);
};

defineExpose({ recargar: cargar });
</script>

<template>
  <div class="space-y-3">
    <!-- Ciclo -->
    <div class="flex items-center justify-between gap-3 px-1">
      <button type="button" class="btn-icon-boxed !h-10 !w-10 !rounded-full !bg-surface border border-border" aria-label="Ciclo anterior" :disabled="ciclo <= -CICLOS_HACIA_ATRAS" @click="mover(-1)">
        <AppIcon name="chevronLeft" class="h-4 w-4" />
      </button>
      <div class="text-center" aria-live="polite">
        <p class="text-[15px] font-bold capitalize text-ink-primary">{{ nombreCiclo }}</p>
        <p class="text-xs font-medium text-ink-tertiary">
          <template v-if="ciclo === 0 && informe?.enCurso && diaDelCiclo">Vas en el día {{ diaDelCiclo }}</template>
          <button v-else-if="ciclo < 0" type="button" class="font-semibold text-accent hover:underline" @click="ciclo = 0">Volver al actual</button>
        </p>
      </div>
      <button type="button" class="btn-icon-boxed !h-10 !w-10 !rounded-full !bg-surface border border-border" aria-label="Ciclo siguiente" :disabled="ciclo >= 0" @click="mover(1)">
        <AppIcon name="chevronRight" class="h-4 w-4" />
      </button>
    </div>

    <AlertError :message="error" />

    <!-- 1. ¿Cómo voy? -->
    <section class="card card-pad" aria-labelledby="an-voy">
      <h3 id="an-voy" class="text-[13px] font-bold text-ink-secondary">{{ ciclo === 0 ? '¿Cómo voy este ciclo?' : '¿Cómo me fue en ese ciclo?' }}</h3>
      <div v-if="cargandoInforme && !informe" class="mt-3 space-y-2" aria-busy="true">
        <div class="h-8 w-40 animate-pulse rounded bg-surface-sunken" />
        <div class="h-36 animate-pulse rounded-xl bg-surface-sunken" />
      </div>
      <template v-else-if="informe">
        <p class="mt-2 text-xs font-medium text-ink-tertiary">{{ ciclo === 0 ? 'Llevas gastado' : 'Gastaste' }}</p>
        <p class="text-[1.9rem] font-extrabold leading-tight tracking-tight text-ink-primary">{{ monto(informe.total) }}</p>
        <p
          v-if="informe.totalAnterior || informe.total"
          class="mt-1 inline-block rounded-lg px-2 py-0.5 text-xs font-semibold"
          :class="diferencia > 0 ? 'bg-warning/10 text-warning' : 'bg-positive/10 text-positive'"
        >
          <template v-if="diferencia === 0">Igual que a esta altura de {{ nombreAnterior }}</template>
          <template v-else>{{ monto(Math.abs(diferencia)) }} {{ diferencia > 0 ? 'más' : 'menos' }} que a esta altura de {{ nombreAnterior }}</template>
        </p>
        <svg :viewBox="`0 0 ${W} ${H}`" class="mt-3 w-full" role="img" :aria-label="`Gasto acumulado: ${monto(informe.total)}; ${nombreAnterior} cerró en ${monto(informe.acumuladoAnterior?.at(-1) ?? 0)}`">
          <g v-for="t in grafica.ejeY" :key="t.texto">
            <line :x1="PAD.l" :x2="W - PAD.r" :y1="t.y" :y2="t.y" class="stroke-border" stroke-width="1" />
            <text :x="PAD.l - 6" :y="t.y + 3.5" text-anchor="end" class="fill-ink-tertiary text-[10px] font-medium">{{ t.texto }}</text>
          </g>
          <text v-for="t in grafica.ejeX" :key="'x' + t.texto" :x="t.x" :y="H - 6" text-anchor="middle" class="fill-ink-tertiary text-[10px] font-medium">{{ t.texto }}</text>
          <polyline :points="grafica.anterior" fill="none" class="stroke-ink-tertiary" stroke-width="2" stroke-dasharray="4 4" stroke-linecap="round" opacity="0.6" />
          <polyline :points="grafica.actual" fill="none" class="stroke-accent" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
          <circle v-if="grafica.punto" :cx="grafica.punto.x" :cy="grafica.punto.y" r="5.5" class="fill-highlight stroke-accent" stroke-width="3" />
        </svg>
        <div class="mt-1 flex gap-4 text-xs font-medium text-ink-secondary">
          <span class="flex items-center gap-1.5"><span class="h-[3px] w-3.5 rounded bg-accent" />{{ ciclo === 0 ? 'Este ciclo' : 'Ese ciclo' }}</span>
          <span class="flex items-center gap-1.5 capitalize"><span class="h-[3px] w-3.5 rounded bg-ink-tertiary/60" />{{ nombreAnterior }}</span>
        </div>
      </template>
    </section>

    <!-- 2. ¿En qué se me va? -->
    <section class="card card-pad" aria-labelledby="an-que">
      <h3 id="an-que" class="text-[13px] font-bold text-ink-secondary">¿En qué se me va?</h3>
      <div v-if="cargandoInforme && !informe" class="mt-3 space-y-3" aria-busy="true">
        <div v-for="n in 4" :key="n" class="h-10 animate-pulse rounded bg-surface-sunken" />
      </div>
      <template v-else-if="informe">
        <ul v-if="informe.limitesGenerales?.length" class="mt-3 space-y-1.5">
          <li v-for="l in informe.limitesGenerales" :key="l.id" class="flex items-center gap-2 rounded-xl bg-surface-sunken px-3 py-2 text-xs font-semibold text-ink-secondary">
            <span class="h-2 w-2 shrink-0 rounded-full" :class="l.estado === 'excedido' ? 'bg-negative' : 'bg-positive'" />
            <span class="min-w-0 truncate">{{ NOMBRE_LIMITE[l.tipoObjetivo] ?? l.nombre }}: {{ monto(l.gastado) }} de {{ monto(l.limite) }}</span>
          </li>
        </ul>
        <p v-if="!categorias.length" class="mt-3 text-sm text-ink-tertiary">Aún no hay gastos en este ciclo.</p>
        <ul class="mt-3 space-y-4">
          <li v-for="c in visibles" :key="c.clave">
            <button type="button" class="w-full text-left" :aria-expanded="abierta === c.clave" @click="abierta = abierta === c.clave ? null : c.clave">
              <span class="flex items-baseline justify-between gap-3">
                <span class="truncate text-sm font-semibold text-ink-primary">{{ c.nombre }}</span>
                <span class="shrink-0 text-sm font-bold" :class="excedida(c) ? 'text-negative' : 'text-ink-primary'">{{ monto(c.monto) }}</span>
              </span>
              <span class="relative mt-1.5 block h-2 rounded-full bg-surface-sunken">
                <span
                  class="absolute inset-y-0 left-0 rounded-full"
                  :class="excedida(c) ? 'bg-negative' : cerca(c) ? 'bg-warning' : 'bg-accent'"
                  :style="{ width: `${Math.max(2, (c.monto / escalaCategorias) * 100)}%` }"
                />
                <span v-if="c.limite != null" class="absolute -top-[3px] h-[14px] w-[2px] rounded bg-ink-primary" :style="{ left: `calc(${(c.limite / escalaCategorias) * 100}% - 1px)` }" aria-hidden="true" />
              </span>
              <span class="mt-1 flex justify-between gap-3 text-xs font-medium text-ink-tertiary">
                <span>{{ c.limite != null ? `Límite ${monto(c.limite)}` : `${c.porcentaje} % del gasto` }}</span>
                <span :class="excedida(c) ? 'font-semibold text-negative' : cerca(c) ? 'font-semibold text-warning' : ''">
                  {{ excedida(c) ? `Te pasaste ${monto(c.monto - c.limite)}` : cerca(c) ? 'Cerca del límite' : cambio(c) }}
                </span>
              </span>
            </button>
            <ul v-if="abierta === c.clave" class="panel-sunken mt-2 divide-y divide-border text-[13px]">
              <li v-for="d in c.detalle" :key="d.descripcion" class="flex justify-between gap-3 px-3 py-2">
                <span class="min-w-0 truncate text-ink-secondary">{{ d.descripcion }}<template v-if="d.veces > 1"> · {{ d.veces }} veces</template></span>
                <span class="shrink-0 font-semibold text-ink-primary">{{ monto(d.monto) }}</span>
              </li>
              <li v-if="c.otrosDetalle" class="px-3 py-2 text-ink-tertiary">y {{ c.otrosDetalle }} más</li>
            </ul>
          </li>
        </ul>
        <div class="mt-4 flex flex-wrap items-center justify-between gap-2">
          <button v-if="categorias.length > 5" type="button" class="flex items-center gap-1 text-sm font-bold text-accent" @click="verTodas = !verTodas">
            {{ verTodas ? 'Ver menos' : `Ver todas (${categorias.length})` }}
            <AppIcon :name="verTodas ? 'chevronDown' : 'chevronRight'" class="h-4 w-4" />
          </button>
          <router-link :to="{ name: 'configuracion-personal', query: { tab: 'limites' } }" class="text-[13px] font-semibold text-ink-tertiary hover:text-accent">Configurar límites</router-link>
        </div>
      </template>
    </section>

    <!-- 3. Mes a mes -->
    <section class="card card-pad" aria-labelledby="an-mes">
      <h3 id="an-mes" class="text-[13px] font-bold text-ink-secondary">¿Cómo vengo mes a mes?</h3>
      <div v-if="cargandoResumen && !resumen" class="mt-3 h-40 animate-pulse rounded-xl bg-surface-sunken" aria-busy="true" />
      <template v-else-if="serie.length">
        <p class="mt-2 text-base font-bold text-ink-primary">
          En {{ serie.length }} {{ serie.length === 1 ? 'mes' : 'meses' }} te {{ quedaron >= 0 ? 'quedaron' : 'faltaron' }} {{ monto(Math.abs(quedaron)) }}
        </p>
        <div class="mt-4 flex h-36 items-end justify-between gap-2" role="img" :aria-label="serie.map((m) => `${mesCorto(m.periodo)}: entró ${formatCurrency(m.ingresos ?? 0)}, gastaste ${formatCurrency(m.total ?? 0)}`).join('; ')">
          <div v-for="m in serie" :key="m.periodo" class="flex h-full flex-1 flex-col items-center justify-end gap-1.5">
            <div class="flex h-full w-full items-end justify-center gap-[3px]">
              <span class="w-full max-w-[16px] rounded-t bg-accent/25" :style="{ height: `${((m.ingresos ?? 0) / escalaMeses) * 100}%` }" />
              <span
                class="w-full max-w-[16px] rounded-t"
                :class="(m.total ?? 0) > (m.ingresos ?? 0) && !mesEnCurso(m.periodo) ? 'bg-negative' : 'bg-accent'"
                :style="{ height: `${((m.total ?? 0) / escalaMeses) * 100}%` }"
              />
            </div>
            <span class="text-[11px] capitalize" :class="mesEnCurso(m.periodo) ? 'font-bold text-ink-primary' : 'font-medium text-ink-tertiary'">{{ mesCorto(m.periodo) }}</span>
          </div>
        </div>
        <div class="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-medium text-ink-secondary">
          <span class="flex items-center gap-1.5"><span class="h-2.5 w-2.5 rounded-sm bg-accent/25" />Ingresos</span>
          <span class="flex items-center gap-1.5"><span class="h-2.5 w-2.5 rounded-sm bg-accent" />Gasto</span>
          <span class="flex items-center gap-1.5"><span class="h-2.5 w-2.5 rounded-sm bg-negative" />Gastaste más de lo que entró</span>
        </div>
      </template>
      <p v-else class="mt-3 text-sm text-ink-tertiary">Aún no hay meses para comparar.</p>
    </section>

    <!-- 4. Próximos meses -->
    <section v-if="ciclo === 0" class="card card-pad" aria-labelledby="an-prox">
      <h3 id="an-prox" class="text-[13px] font-bold text-ink-secondary">¿Cómo me va a ir?</h3>
      <div v-if="!proyeccion" class="mt-3 space-y-2" aria-busy="true">
        <div v-for="n in 3" :key="n" class="h-10 animate-pulse rounded bg-surface-sunken" />
      </div>
      <template v-else>
        <ul class="mt-2 divide-y divide-border">
          <li v-for="m in proximos" :key="m.periodo" class="flex items-center justify-between gap-3 py-2.5">
            <span class="min-w-0">
              <span class="block text-sm font-semibold text-ink-primary">{{ nombreMes(m.periodo) }}</span>
              <span class="block truncate text-xs text-ink-tertiary">Entra {{ monto(m.ingresosEsperados) }} · Sale {{ monto(m.comprometido) }}</span>
            </span>
            <span class="shrink-0 text-right">
              <span class="block text-[11px] font-medium text-ink-tertiary">Te quedaría</span>
              <span class="block text-[15px] font-bold" :class="m.libre < 0 ? 'text-negative' : 'text-positive'">{{ monto(m.libre) }}</span>
            </span>
          </li>
        </ul>
        <router-link :to="{ name: 'proyeccion' }" class="mt-2 inline-flex items-center gap-1 text-sm font-bold text-accent">
          Ver detalle <AppIcon name="chevronRight" class="h-4 w-4" />
        </router-link>
      </template>
    </section>

    <button v-if="resumen?.ciclo" type="button" class="mx-auto flex items-center gap-1.5 py-2 text-[13px] font-semibold text-ink-tertiary hover:text-accent" @click="emit('ver-movimientos', resumen.ciclo)">
      <AppIcon name="list" class="h-4 w-4" /> Ver los movimientos de este ciclo
    </button>
  </div>
</template>
