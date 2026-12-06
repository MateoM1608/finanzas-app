// Bancos y billeteras con logo en la app (frontend/public/logos/entidades)
// y franquicias (frontend/public/logos/franquicias). Los logos son los
// oficiales de cada entidad, guardados en la app: nunca se piden a un
// servicio externo. Una entidad sin logo ("otra") se muestra con iniciales.
// `relleno`: el logo es un ícono que ocupa todo el cuadro (sin margen blanco).
export const ENTIDADES = [
  { id: 'bancolombia', nombre: 'Bancolombia', logo: '/logos/entidades/bancolombia.svg' },
  { id: 'davivienda', nombre: 'Davivienda', logo: '/logos/entidades/davivienda.png', relleno: true },
  { id: 'bbva', nombre: 'BBVA', logo: '/logos/entidades/bbva.svg' },
  { id: 'bogota', nombre: 'Banco de Bogotá', logo: '/logos/entidades/bogota.svg' },
  { id: 'nequi', nombre: 'Nequi', logo: '/logos/entidades/nequi.png' },
  { id: 'daviplata', nombre: 'Daviplata', logo: '/logos/entidades/daviplata.svg', relleno: true },
  { id: 'nu', nombre: 'Nu', logo: '/logos/entidades/nu.png' },
  { id: 'global66', nombre: 'Global66', logo: '/logos/entidades/global66.svg', relleno: true },
  { id: 'lulo', nombre: 'Lulo', logo: '/logos/entidades/lulo.png', relleno: true },
  { id: 'falabella', nombre: 'Banco Falabella', logo: '/logos/entidades/falabella.png', relleno: true },
  { id: 'otra', nombre: 'Otra', logo: null },
];

export const FRANQUICIAS = [
  { id: 'visa', nombre: 'Visa', logo: '/logos/franquicias/visa.svg', logoClaro: '/logos/franquicias/visa-blanco.svg' },
  { id: 'mastercard', nombre: 'Mastercard', logo: '/logos/franquicias/mastercard.svg' },
  { id: 'amex', nombre: 'Amex', logo: '/logos/franquicias/amex.svg' },
  { id: 'diners', nombre: 'Diners', logo: '/logos/franquicias/diners.svg' },
];

export const entidadPorId = (id) => ENTIDADES.find((e) => e.id === id) ?? null;
export const franquiciaPorId = (id) => FRANQUICIAS.find((f) => f.id === id) ?? null;

/** Iniciales para una cuenta sin logo: "Cooperativa X" → "CX". */
export function iniciales(nombre) {
  return String(nombre ?? '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase();
}
