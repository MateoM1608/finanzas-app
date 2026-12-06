<script setup>
import { ref, computed, watch } from 'vue';
import { informeGastoHogar } from '../../../api/categoriasHogar.js';
import { obtenerResumenHogar } from '../../../api/cuadres.js';
import { extractErrorMessage } from '../../../api/client.js';
import { formatCurrency } from '../../../utils/format.js';
import { useAuthStore } from '../../../stores/auth.js';
import { useOcultarSaldos } from '../../../composables/useOcultarSaldos.js';
import AppIcon from '../../AppIcon.vue';
import AlertError from '../../AlertError.vue';
import GraficaRitmo from '../../panel/GraficaRitmo.vue';

/**
 * Pestaña Análisis del Panel del hogar, por mes calendario (como el informe
 * del hogar): ¿cómo vamos? (acumulado del mes contra el anterior), ¿en qué
 * gastamos? (categorías con su tope), ¿cómo vamos entre nosotros? (lo que
 * pagó cada uno contra lo que le tocaba, desde el último cuadre) y mes a mes.
 * Sin proyección: eso vive en el panel de cada uno.
 */
const props = defineProps({ saldo: { type: Object, default: null } });
const auth = useAuthStore();
const { oculto } = useOcultarSaldos();
const monto = (v) => (oculto.value ? '••••' : formatCurrency(v));
const puedeCuadrar = computed(() => Boolean(auth.usuario?.esAdmin || auth.usuario?.puedeEditarGastos));

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const hoy = new Date();
const mesActual = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
const mes = ref(mesActual);
const informe = ref(null);
const resumen = ref(null);
const cargando = ref(true);
const error = ref('');

async function cargar() {
  const pedido = mes.value;
  cargando.value = true;
  error.value = '';
  try {
    const r = await informeGastoHogar(pedido === mesActual ? null : pedido);
    if (pedido === mes.value) informe.value = r;
  } catch (e) {
    error.value = extractErrorMessage(e);
  } finally {
    if (pedido === mes.value) cargando.value = false;
  }
}
watch(mes, cargar, { immediate: true });
obtenerResumenHogar().then((r) => (resumen.value = r)).catch(() => {});
defineExpose({ recargar: () => { cargar(); obtenerResumenHogar().then((r) => (resumen.value = r)).catch(() => {}); } });

function mover(delta) {
  const [a, m] = mes.value.split('-').map(Number);
  const d = new Date(a, m - 1 + delta, 1);
  const nuevo = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  if (nuevo <= mesActual) mes.value = nuevo;
}
const nombreMes = computed(() => {
  const [a, m] = mes.value.split('-').map(Number);
  return `${MESES[m - 1]} ${a}`;
});
const nombreAnterior = computed(() => {
  const [, m] = mes.value.split('-').map(Number);
  return MESES[(m + 10) % 12];
});

// 1. ¿Cómo vamos?
const acumulado = computed(() => {
  let acc = 0;
  return (informe.value?.dias ?? []).map((d) => (d.monto == null ? null : (acc += d.monto)));
});
const diferencia = computed(() => (informe.value ? informe.value.total - informe.value.totalAnterior : 0));
const diaDelMes = computed(() => (informe.value?.enCurso ? Number(String(informe.value.hasta).slice(8, 10)) : null));

// 2. ¿En qué gastamos?
const verTodas = ref(false);
const abierta = ref(null);
const categorias = computed(() => (informe.value?.categorias ?? []).filter((c) => c.monto > 0));
const visibles = computed(() => (verTodas.value ? categorias.value : categorias.value.slice(0, 5)));
const escala = computed(() => Math.max(1, ...categorias.value.map((c) => Math.max(c.monto, c.limite ?? 0))));
const excedida = (c) => c.limite != null && c.monto > c.limite;
const cerca = (c) => c.limite != null && !excedida(c) && c.monto >= c.limite * 0.8;
function cambio(c) {
  if (!c.anterior) return c.monto ? 'Nuevo este mes' : '';
  const pct = Math.round(((c.monto - c.anterior) / c.anterior) * 100);
  if (pct === 0) return `Igual que ${nombreAnterior.value}`;
  return `${pct > 0 ? '▲' : '▼'} ${Math.abs(pct)} % vs ${nombreAnterior.value}`;
}

// 3. Entre nosotros (desde el último cuadre, no depende del mes elegido).
const miembros = computed(() => props.saldo?.balances ?? []);
const escalaMiembros = computed(() => Math.max(1, ...miembros.value.map((b) => Math.max(b.pagado ?? 0, b.parte ?? 0))));
const saldoPendiente = computed(() => miembros.value.find((b) => b.balance > 0)?.balance ?? 0);
const primer = (n) => String(n ?? '').split(' ')[0];

// 4. Mes a mes
const serie = computed(() => (resumen.value?.serieMensual ?? []).map((m) => ({ ...m, total: (m.totalCuentasFijas ?? 0) + (m.totalVariables ?? 0) })));
const escalaMeses = computed(() => Math.max(1, ...serie.value.map((m) => m.total)));
const promedio = computed(() => {
  const cerrados = serie.value.filter((m) => m.periodo !== mesActual);
  return cerrados.length ? Math.round(cerrados.reduce((s, m) => s + m.total, 0) / cerrados.length) : 0;
});
const mesCorto = (p) => MESES_CORTOS[Number(p.slice(5, 7)) - 1];
</script>

<template>
  <div class="space-y-3">
    <div class="flex items-center justify-between gap-3 px-1">
      <button type="button" class="btn-icon-boxed !h-10 !w-10 !rounded-full !bg-surface border border-border" aria-label="Mes anterior" @click="mover(-1)">
        <AppIcon name="chevronLeft" class="h-4 w-4" />
      </button>
      <div class="text-center" aria-live="polite">
        <p class="text-[15px] font-bold capitalize text-ink-primary">{{ nombreMes }}</p>
        <p class="text-xs font-medium text-ink-tertiary">
          <template v-if="mes === mesActual && diaDelMes">Mes calendario · vas en el día {{ diaDelMes }}</template>
          <button v-else-if="mes !== mesActual" type="button" class="font-semibold text-accent hover:underline" @click="mes = mesActual">Volver al actual</button>
        </p>
      </div>
      <button type="button" class="btn-icon-boxed !h-10 !w-10 !rounded-full !bg-surface border border-border" aria-label="Mes siguiente" :disabled="mes >= mesActual" @click="mover(1)">
        <AppIcon name="chevronRight" class="h-4 w-4" />
      </button>
    </div>

    <AlertError :message="error" />

    <!-- 1 -->
    <section class="card card-pad" aria-labelledby="ah-vamos">
      <h3 id="ah-vamos" class="text-[13px] font-bold text-ink-secondary">{{ mes === mesActual ? '¿Cómo vamos este mes?' : '¿Cómo nos fue ese mes?' }}</h3>
      <div v-if="cargando && !informe" class="mt-3 space-y-2" aria-busy="true"><div class="h-8 w-40 animate-pulse rounded bg-surface-sunken" /><div class="h-36 animate-pulse rounded-xl bg-surface-sunken" /></div>
      <template v-else-if="informe">
        <p class="mt-2 text-xs font-medium text-ink-tertiary">{{ mes === mesActual ? 'Llevan gastado entre todos' : 'Gastaron entre todos' }}</p>
        <p class="text-[1.9rem] font-extrabold leading-tight tracking-tight text-ink-primary">{{ monto(informe.total) }}</p>
        <p v-if="informe.total || informe.totalAnterior" class="mt-1 inline-block rounded-lg px-2 py-0.5 text-xs font-semibold" :class="diferencia > 0 ? 'bg-warning/10 text-warning' : 'bg-positive/10 text-positive'">
          <template v-if="diferencia === 0">Igual que {{ informe.enCurso ? 'a esta altura de' : 'en' }} {{ nombreAnterior }}</template>
          <template v-else>{{ monto(Math.abs(diferencia)) }} {{ diferencia > 0 ? 'más' : 'menos' }} que {{ informe.enCurso ? 'a esta altura de' : 'en' }} {{ nombreAnterior }}</template>
        </p>
        <GraficaRitmo
          :actual="acumulado"
          :anterior="informe.acumuladoAnterior ?? []"
          :etiqueta-actual="mes === mesActual ? 'Este mes' : 'Ese mes'"
          :etiqueta-anterior="nombreAnterior"
          :descripcion="`Gasto acumulado del hogar: ${monto(informe.total)}`"
        />
      </template>
    </section>

    <!-- 2 -->
    <section class="card card-pad" aria-labelledby="ah-que">
      <h3 id="ah-que" class="text-[13px] font-bold text-ink-secondary">¿En qué gastamos?</h3>
      <div v-if="cargando && !informe" class="mt-3 space-y-3" aria-busy="true"><div v-for="n in 4" :key="n" class="h-10 animate-pulse rounded bg-surface-sunken" /></div>
      <template v-else-if="informe">
        <p v-if="informe.limiteTotal" class="mt-3 flex items-center gap-2 rounded-xl bg-surface-sunken px-3 py-2 text-xs font-semibold text-ink-secondary">
          <span class="h-2 w-2 shrink-0 rounded-full" :class="informe.total > informe.limiteTotal ? 'bg-negative' : informe.total >= informe.limiteTotal * 0.8 ? 'bg-warning' : 'bg-positive'" />
          Tope del mes: {{ monto(informe.total) }} de {{ monto(informe.limiteTotal) }}
        </p>
        <p v-if="!categorias.length" class="mt-3 text-sm text-ink-tertiary">Aún no hay gastos este mes.</p>
        <ul class="mt-3 space-y-4">
          <li v-for="c in visibles" :key="c.clave">
            <button type="button" class="w-full text-left" :aria-expanded="abierta === c.clave" @click="abierta = abierta === c.clave ? null : c.clave">
              <span class="flex items-baseline justify-between gap-3">
                <span class="truncate text-sm font-semibold text-ink-primary">{{ c.nombre }}</span>
                <span class="shrink-0 text-sm font-bold" :class="excedida(c) ? 'text-negative' : 'text-ink-primary'">{{ monto(c.monto) }}</span>
              </span>
              <span class="relative mt-1.5 block h-2 rounded-full bg-surface-sunken">
                <span class="absolute inset-y-0 left-0 rounded-full" :class="excedida(c) ? 'bg-negative' : cerca(c) ? 'bg-warning' : 'bg-accent'" :style="{ width: `${Math.max(2, (c.monto / escala) * 100)}%` }" />
                <span v-if="c.limite != null" class="absolute -top-[3px] h-[14px] w-[2px] rounded bg-ink-primary" :style="{ left: `calc(${(c.limite / escala) * 100}% - 1px)` }" aria-hidden="true" />
              </span>
              <span class="mt-1 flex justify-between gap-3 text-xs font-medium text-ink-tertiary">
                <span>{{ c.limite != null ? `Tope ${monto(c.limite)}` : `${c.porcentaje} % del gasto` }}</span>
                <span :class="excedida(c) ? 'font-semibold text-negative' : cerca(c) ? 'font-semibold text-warning' : ''">
                  {{ excedida(c) ? `Se pasaron ${monto(c.monto - c.limite)}` : cerca(c) ? `Van en el ${Math.round((c.monto / c.limite) * 100)} % del tope` : cambio(c) }}
                </span>
              </span>
            </button>
            <ul v-if="abierta === c.clave" class="panel-sunken mt-2 divide-y divide-border text-[13px]">
              <li v-for="d in c.detalle" :key="d.descripcion" class="flex justify-between gap-3 px-3 py-2">
                <span class="min-w-0 truncate text-ink-secondary">{{ d.descripcion }}<template v-if="d.veces > 1"> · {{ d.veces }} veces</template></span>
                <span class="shrink-0 font-semibold text-ink-primary">{{ monto(d.monto) }}</span>
              </li>
            </ul>
          </li>
        </ul>
        <div class="mt-4 flex flex-wrap items-center justify-between gap-2">
          <button v-if="categorias.length > 5" type="button" class="flex items-center gap-1 text-sm font-bold text-accent" @click="verTodas = !verTodas">
            {{ verTodas ? 'Ver menos' : `Ver todas (${categorias.length})` }} <AppIcon :name="verTodas ? 'chevronDown' : 'chevronRight'" class="h-4 w-4" />
          </button>
          <router-link :to="{ name: 'hogar-seccion', params: { seccion: 'topes' } }" class="text-[13px] font-semibold text-ink-tertiary hover:text-accent">Topes del hogar</router-link>
        </div>
      </template>
    </section>

    <!-- 3 -->
    <section class="card card-pad" aria-labelledby="ah-nos">
      <h3 id="ah-nos" class="text-[13px] font-bold text-ink-secondary">¿Cómo vamos entre nosotros?</h3>
      <div v-if="!saldo" class="mt-3 h-24 animate-pulse rounded-xl bg-surface-sunken" aria-busy="true" />
      <template v-else>
        <p class="mt-1 text-xs font-medium text-ink-tertiary">
          Lo pagado y sin cuadrar<template v-if="saldo.desde"> desde el {{ new Date(saldo.desde).getUTCDate() }} {{ MESES_CORTOS[new Date(saldo.desde).getUTCMonth()] }}</template>
        </p>
        <p v-if="!saldo.cantidadSinCuadrar" class="mt-3 text-sm text-ink-tertiary">Están al día: no hay nada sin cuadrar.</p>
        <ul v-else class="mt-3 space-y-4">
          <li v-for="b in miembros" :key="b.usuario.id">
            <div class="flex items-center gap-2">
              <span class="grid h-7 w-7 shrink-0 place-items-center rounded-full text-[10px] font-extrabold" :class="b.usuario.id === auth.usuario?.id ? 'bg-accent text-accent-on' : 'bg-highlight text-highlight-on'">
                {{ b.usuario.nombre.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase() }}
              </span>
              <span class="min-w-0 flex-1 truncate text-sm font-bold text-ink-primary">{{ b.usuario.id === auth.usuario?.id ? 'Tú' : primer(b.usuario.nombre) }}</span>
              <span class="shrink-0 text-[13px] font-bold text-ink-primary">{{ b.usuario.id === auth.usuario?.id ? 'pagaste' : 'pagó' }} {{ monto(b.pagado) }}</span>
            </div>
            <div class="relative mt-1.5 h-2.5 rounded-full bg-surface-sunken">
              <span class="absolute inset-y-0 left-0 rounded-full" :class="b.usuario.id === auth.usuario?.id ? 'bg-accent' : 'bg-highlight'" :style="{ width: `${Math.max(2, (b.pagado / escalaMiembros) * 100)}%` }" />
              <span class="absolute -top-[3px] h-[16px] w-[2px] rounded bg-ink-primary" :style="{ left: `calc(${(b.parte / escalaMiembros) * 100}% - 1px)` }" aria-hidden="true" />
            </div>
            <div class="mt-1 flex justify-between gap-3 text-xs font-medium text-ink-tertiary">
              <span>{{ b.usuario.id === auth.usuario?.id ? 'Te tocaba' : 'Le tocaba' }} {{ monto(b.parte) }}</span>
              <span :class="b.balance > 0 ? 'font-semibold text-positive' : b.balance < 0 ? 'font-semibold text-warning' : ''">
                <template v-if="b.usuario.id === auth.usuario?.id">{{ b.balance > 0 ? `Pusiste ${monto(b.balance)} de más` : b.balance < 0 ? `Te faltan ${monto(-b.balance)}` : 'Al día' }}</template>
                <template v-else>{{ b.balance > 0 ? `Puso ${monto(b.balance)} de más` : b.balance < 0 ? `Le faltan ${monto(-b.balance)}` : 'Al día' }}</template>
              </span>
            </div>
          </li>
        </ul>
        <router-link v-if="puedeCuadrar && saldoPendiente" :to="{ name: 'cuadres' }" class="btn-primary mt-4 w-full">
          <AppIcon name="scale" class="h-4 w-4" /> Cuadrar {{ monto(saldoPendiente) }}
        </router-link>
      </template>
    </section>

    <!-- 4 -->
    <section class="card card-pad" aria-labelledby="ah-mes">
      <h3 id="ah-mes" class="text-[13px] font-bold text-ink-secondary">¿Cómo venimos mes a mes?</h3>
      <div v-if="!resumen" class="mt-3 h-40 animate-pulse rounded-xl bg-surface-sunken" aria-busy="true" />
      <template v-else-if="serie.length">
        <p v-if="promedio" class="mt-2 text-base font-bold text-ink-primary">Promedio por mes: {{ monto(promedio) }}</p>
        <div class="mt-4 flex h-36 items-end justify-between gap-2" role="img" :aria-label="serie.map((m) => `${mesCorto(m.periodo)}: ${formatCurrency(m.total)}`).join('; ')">
          <div v-for="m in serie" :key="m.periodo" class="flex h-full flex-1 flex-col items-center justify-end gap-1.5">
            <span class="w-full max-w-[28px] rounded-t" :class="m.periodo === mesActual ? 'bg-accent/30' : promedio && m.total > promedio * 1.1 ? 'bg-warning' : 'bg-accent'" :style="{ height: `${(m.total / escalaMeses) * 100}%` }" />
            <span class="text-[11px] capitalize" :class="m.periodo === mesActual ? 'font-bold text-ink-primary' : 'font-medium text-ink-tertiary'">{{ mesCorto(m.periodo) }}</span>
          </div>
        </div>
        <p class="mt-3 text-[11px] font-medium text-ink-tertiary">En ámbar, los meses que pasaron el promedio; el mes en curso va en claro.</p>
      </template>
      <p v-else class="mt-3 text-sm text-ink-tertiary">Aún no hay meses para comparar.</p>
    </section>
  </div>
</template>
