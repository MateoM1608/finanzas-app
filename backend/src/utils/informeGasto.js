/**
 * Informe "En qué gastas" (personal y del hogar): lo gastado en un período
 * por categoría y por día, comparado contra el período anterior hasta la
 * misma altura (en el período en curso, "a esta fecha").
 *
 * Recibe los gastos ya normalizados a { clave, nombre, monto, fecha,
 * descripcion } y solo agrupa: qué cuenta como gasto lo decide cada lado
 * (consumo personal en utils/consumo.js, lo pagado del hogar en
 * utils/topesHogar.js).
 */
const DIA_MS = 24 * 60 * 60 * 1000;
const TOP_DETALLE = 4;

const claveDia = (fecha) => new Date(fecha).toISOString().slice(0, 10);

/**
 * Hasta dónde se mira cada período: el actual hasta hoy (o su fin, si ya
 * pasó) y el anterior hasta el mismo número de días desde su inicio, sin
 * pasarse de su fin (un mes de 30 días contra uno de 31).
 */
export function cortesDelInforme(periodo, anterior, hoy) {
  const hasta = periodo.fin < hoy ? periodo.fin : hoy;
  const dias = Math.round((hasta - periodo.inicio) / DIA_MS);
  const corte = new Date(anterior.inicio.getTime() + dias * DIA_MS);
  return { hasta, hastaAnterior: corte < anterior.fin ? corte : anterior.fin, enCurso: hasta < periodo.fin };
}

/**
 * @param items gastos del período (hasta `hasta`)
 * @param itemsAnterior gastos del período anterior (hasta el mismo día)
 * @param limites Map clave → monto del límite o tope de esa categoría
 */
export function armarInforme({ periodo, hasta, enCurso, items, itemsAnterior, limites = new Map(), limiteTotal = null }) {
  const categorias = new Map();
  for (const g of items) {
    const c = categorias.get(g.clave) ?? { clave: g.clave, nombre: g.nombre, monto: 0, anterior: 0, detalle: new Map() };
    c.monto += g.monto;
    const desc = (g.descripcion || 'Sin descripción').trim();
    const d = c.detalle.get(desc.toLowerCase()) ?? { descripcion: desc, monto: 0, veces: 0 };
    d.monto += g.monto;
    d.veces += 1;
    c.detalle.set(desc.toLowerCase(), d);
    categorias.set(g.clave, c);
  }
  for (const g of itemsAnterior) {
    const c = categorias.get(g.clave) ?? { clave: g.clave, nombre: g.nombre, monto: 0, anterior: 0, detalle: new Map() };
    c.anterior += g.monto;
    categorias.set(g.clave, c);
  }

  const total = items.reduce((a, g) => a + g.monto, 0);
  const totalAnterior = itemsAnterior.reduce((a, g) => a + g.monto, 0);

  const filas = [...categorias.values()]
    .map((c) => {
      const detalle = [...c.detalle.values()].sort((a, b) => b.monto - a.monto);
      return {
        clave: c.clave,
        nombre: c.nombre,
        monto: c.monto,
        anterior: c.anterior,
        porcentaje: total ? Math.round((c.monto / total) * 100) : 0,
        limite: limites.get(c.clave) ?? null,
        movimientos: detalle.reduce((a, d) => a + d.veces, 0),
        detalle: detalle.slice(0, TOP_DETALLE),
        otrosDetalle: Math.max(0, detalle.length - TOP_DETALLE),
      };
    })
    // Las que solo tenían gasto el período anterior van al final (bajaron a 0).
    .sort((a, b) => b.monto - a.monto || b.anterior - a.anterior);

  const porDia = new Map();
  for (const g of items) porDia.set(claveDia(g.fecha), (porDia.get(claveDia(g.fecha)) ?? 0) + g.monto);
  const dias = [];
  for (let t = periodo.inicio.getTime(); t <= periodo.fin.getTime(); t += DIA_MS) {
    const fecha = claveDia(t);
    dias.push({ fecha, monto: porDia.get(fecha) ?? (t <= hasta.getTime() ? 0 : null) });
  }

  return {
    inicio: claveDia(periodo.inicio),
    fin: claveDia(periodo.fin),
    hasta: claveDia(hasta),
    enCurso,
    total,
    totalAnterior,
    limiteTotal,
    categorias: filas,
    dias,
  };
}
