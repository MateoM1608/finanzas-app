import { ref, watch } from 'vue';
import { formatCurrency } from '../utils/format.js';

// Ocultar los saldos (el ojo del panel): se recuerda en este dispositivo y
// vale para todas las pantallas que lo usen.
const CLAVE = 'finanzas:ocultar-saldos';
const oculto = ref(typeof localStorage !== 'undefined' && localStorage.getItem(CLAVE) === '1');
watch(oculto, (v) => localStorage.setItem(CLAVE, v ? '1' : '0'));

export function useOcultarSaldos() {
  const cifra = (valor) => (oculto.value ? '$ ••••••' : formatCurrency(valor));
  return { oculto, cifra };
}
