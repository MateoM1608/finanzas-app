<script setup>
import { ref, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import AppIcon from '../AppIcon.vue';
import { useOcultarSaldos } from '../../composables/useOcultarSaldos.js';

/**
 * Plantilla de los paneles (Personal y Hogar), igual en los dos:
 * - encabezado verde (slot `encabezado`) que al bajar se encoge a una barra
 *   con `titulo` y la cifra principal;
 * - tarjeta de acciones (4 visibles + "Más opciones");
 * - un aviso opcional (slot `aviso`);
 * - pestañas fijas al bajar que son la página (slot `tab-<id>` por pestaña).
 *   La elegida queda en la URL (?tab=) y cada una recuerda su scroll; se
 *   montan la primera vez que se abren.
 */
const props = defineProps({
  titulo: { type: String, required: true },
  etiquetaCifra: { type: String, default: '' },
  cifra: { type: String, default: '' },
  tabs: { type: Array, required: true }, // [{ id, texto }] — la primera es la de entrada
  acciones: { type: Array, default: () => [] }, // [{ id, texto, icono, to?, insignia?, insigniaClase?, destacada? }]
  masOpciones: { type: Object, default: null }, // ruta
  textoMasOpciones: { type: String, default: 'Más opciones' },
});
const emit = defineEmits(['accion']);

const route = useRoute();
const router = useRouter();
const { oculto } = useOcultarSaldos();

const primera = props.tabs[0].id;
const deQuery = (t) => (props.tabs.some((x) => x.id === t) ? t : primera);
const tab = ref(deQuery(route.query.tab));
const montadas = ref(new Set([tab.value]));
const scrollPorTab = {};
const pestanas = ref(null);

// --- Encabezado compacto al bajar ---
const hero = ref(null);
const compacto = ref(false);
let observador = null;
const alturaFija = () => (window.innerWidth >= 1024 ? 0 : 56) + (compacto.value ? 52 : 0);
onMounted(() => {
  observador = new IntersectionObserver(([e]) => (compacto.value = !e.isIntersecting), { rootMargin: '-120px 0px 0px 0px' });
  if (hero.value) observador.observe(hero.value);
});
onBeforeUnmount(() => observador?.disconnect());

async function elegir(t) {
  if (t === tab.value) return;
  const fija = pestanas.value && window.scrollY > pestanas.value.offsetTop - alturaFija();
  scrollPorTab[tab.value] = window.scrollY;
  tab.value = t;
  montadas.value.add(t);
  router.replace({ query: { ...route.query, tab: t === primera ? undefined : t }, hash: '' });
  await nextTick();
  if (fija) window.scrollTo({ top: Math.max(scrollPorTab[t] ?? 0, pestanas.value.offsetTop - alturaFija()) });
}
watch(() => route.query.tab, (t) => {
  const nueva = deQuery(t);
  if (nueva !== tab.value) elegir(nueva);
});

/** Abre una pestaña sin tocar la URL (p. ej. un enlace con #ancla). */
function mostrar(t) {
  tab.value = t;
  montadas.value.add(t);
}
defineExpose({ elegir, mostrar, tab });
</script>

<template>
  <div>
    <!-- Barra compacta al bajar -->
    <Transition name="compacta">
      <div
        v-if="compacto"
        class="scope-brand fixed inset-x-0 top-14 z-20 flex h-[52px] items-center justify-between gap-3 px-4 shadow-pop lg:left-64 lg:top-0 lg:px-10"
      >
        <span class="truncate text-[17px] font-bold">{{ titulo }}</span>
        <span class="flex shrink-0 items-center gap-2">
          <span v-if="etiquetaCifra" class="text-xs font-semibold text-ink-secondary">{{ etiquetaCifra }}</span>
          <span class="text-[17px] font-extrabold tracking-tight">{{ cifra || '…' }}</span>
          <button type="button" class="btn-icon !p-1.5" :aria-label="oculto ? 'Mostrar saldos' : 'Ocultar saldos'" :aria-pressed="oculto" @click="oculto = !oculto">
            <AppIcon :name="oculto ? 'eye-off' : 'eye'" class="h-4 w-4" />
          </button>
        </span>
      </div>
    </Transition>

    <!-- Encabezado -->
    <section ref="hero" class="card-brand relative -mx-3 -mt-4 rounded-none px-5 pb-16 pt-5 sm:mx-0 sm:mt-0 sm:rounded-3xl sm:px-8">
      <slot name="encabezado" />
    </section>

    <div class="relative -mt-11 space-y-3">
      <!-- Acciones -->
      <section v-if="acciones.length" class="card overflow-hidden shadow-pop" aria-label="Acciones">
        <div class="grid grid-cols-4 px-2 pb-3 pt-4">
          <component
            :is="a.to ? 'router-link' : 'button'"
            v-for="a in acciones"
            :key="a.id"
            :to="a.to"
            :type="a.to ? undefined : 'button'"
            class="group flex flex-col items-center gap-2 rounded-2xl px-1 py-1 text-center"
            @click="!a.to && emit('accion', a.id)"
          >
            <span
              class="relative grid h-12 w-12 place-items-center rounded-full transition-colors"
              :class="a.destacada ? 'bg-accent text-accent-on group-hover:bg-accent-hover' : 'bg-accent/10 text-accent group-hover:bg-accent/20'"
            >
              <AppIcon :name="a.icono" class="h-[22px] w-[22px]" />
              <span
                v-if="a.insignia"
                class="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full px-1 text-[11px] font-bold text-accent-on"
                :class="a.insigniaClase ?? 'bg-negative'"
              >{{ a.insignia }}</span>
            </span>
            <span class="text-xs font-semibold text-ink-secondary">{{ a.texto }}</span>
          </component>
        </div>
        <component
          :is="masOpciones ? 'router-link' : 'button'"
          :to="masOpciones ?? undefined"
          :type="masOpciones ? undefined : 'button'"
          class="block w-full border-t border-border py-3 text-center text-sm font-bold text-accent hover:bg-surface-hover"
          @click="!masOpciones && emit('accion', 'mas')"
        >
          {{ textoMasOpciones }}
        </component>
      </section>

      <slot name="aviso" />

      <!-- Pestañas -->
      <div ref="pestanas" class="sticky z-10 -mx-3 bg-canvas/95 px-3 py-2 backdrop-blur-md sm:mx-0 sm:px-0" :class="compacto ? 'top-[108px] lg:top-[52px]' : 'top-14 lg:top-0'">
        <div class="segmento" role="tablist" :aria-label="titulo">
          <button
            v-for="t in tabs"
            :key="t.id"
            type="button"
            role="tab"
            class="segmento-item"
            :class="{ 'segmento-item-activo': tab === t.id }"
            :aria-selected="tab === t.id"
            @click="elegir(t.id)"
          >
            {{ t.texto }}
          </button>
        </div>
      </div>

      <template v-for="t in tabs" :key="t.id">
        <div v-if="montadas.has(t.id)" v-show="tab === t.id" role="tabpanel" :aria-label="t.texto">
          <slot :name="`tab-${t.id}`" />
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.compacta-enter-active,
.compacta-leave-active {
  transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s;
}
.compacta-enter-from,
.compacta-leave-to {
  transform: translateY(-100%);
  opacity: 0;
}
</style>
