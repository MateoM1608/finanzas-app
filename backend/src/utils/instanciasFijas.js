function inicioDeDiaUTC(fecha) {
  return new Date(Date.UTC(fecha.getUTCFullYear(), fecha.getUTCMonth(), fecha.getUTCDate()));
}

/**
 * La n-ésima ocurrencia (0 = la de `inicio`), calculada siempre desde el
 * inicio y no encadenada sobre la anterior. En mensual se usa el día ancla
 * de `inicio`: un fijo del 31 cae el 28 en febrero y vuelve al 31 en marzo
 * (antes se encadenaba y quedaba en 28 para siempre).
 */
function ocurrencia(inicio, frecuencia, n) {
  const anio = inicio.getUTCFullYear();
  const mes = inicio.getUTCMonth();
  const dia = inicio.getUTCDate();
  if (frecuencia === 'semanal') return new Date(Date.UTC(anio, mes, dia + 7 * n));
  if (frecuencia === 'quincenal') return new Date(Date.UTC(anio, mes, dia + 15 * n));
  // mensual: si el mes no tiene el día ancla (31 en febrero), cae al último día.
  const ultimoDia = new Date(Date.UTC(anio, mes + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(anio, mes + n, Math.min(dia, ultimoDia)));
}

/**
 * Fechas de ocurrencia de un concepto fijo entre su `fechaInicio` (inclusive)
 * y `hastaFecha` (inclusive) — sin "puntos de corte" compartidos: cada
 * concepto fijo tiene su propio ancla y calendario, independiente de
 * cualquier otro concepto o del hogar.
 */
export function calcularFechasPendientes(fechaInicio, frecuencia, hastaFecha) {
  const fechas = [];
  const inicio = inicioDeDiaUTC(new Date(fechaInicio));
  const limite = inicioDeDiaUTC(new Date(hastaFecha));
  for (let n = 0; ; n += 1) {
    const fecha = ocurrencia(inicio, frecuencia, n);
    if (fecha > limite) break;
    fechas.push(fecha);
  }
  return fechas;
}

/**
 * Fechas de un fijo (GastoFijoConfig / IngresoFijoConfig) hasta `hastaFecha`,
 * desde su `generarDesde` si lo tiene: al reactivarlo o cambiarle la
 * frecuencia no se crean las del tiempo en que estuvo apagado. El calendario
 * (día ancla) sigue saliendo de `fechaInicio`.
 */
export function fechasDeFijo(config, hastaFecha) {
  const fechas = calcularFechasPendientes(config.fechaInicio, config.frecuencia, hastaFecha);
  if (!config.generarDesde) return fechas;
  const desde = inicioDeDiaUTC(new Date(config.generarDesde));
  return fechas.filter((f) => f >= desde);
}

/**
 * Datos para guardar al editar un fijo: si se reactiva o cambia de
 * frecuencia, `generarDesde` queda en la fecha elegida o en hoy.
 */
export function datosEdicionFijo(actual, data, hoy) {
  const { generarDesde, ...resto } = data;
  const seReactiva = data.activo === true && !actual.activo;
  const cambiaFrecuencia = data.frecuencia !== undefined && data.frecuencia !== actual.frecuencia;
  if (!seReactiva && !cambiaFrecuencia) return resto;
  return { ...resto, generarDesde: generarDesde ?? hoy };
}

/**
 * Llave de "esta ocurrencia ya existe". En mensual es el mes: las
 * ocurrencias generadas antes del arreglo del día ancla pueden tener otra
 * fecha (el 28 en vez del 31) y no deben duplicarse ni moverse. En semanal y
 * quincenal la fecha exacta (su cálculo no cambió).
 */
export function claveOcurrencia(fecha, frecuencia) {
  const f = new Date(fecha);
  if (frecuencia === 'mensual') return `${f.getUTCFullYear()}-${f.getUTCMonth()}`;
  return String(inicioDeDiaUTC(f).getTime());
}
