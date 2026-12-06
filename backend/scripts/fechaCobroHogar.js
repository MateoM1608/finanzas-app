// Pasa lo que ya existe a la regla "con tarjeta, se cuadra cuando la tarjeta lo cobra"
// y quita las compras a 1 cuota (desde 2026-12-06 una compra a cuotas es de 2 o más):
//  1. Gastos sueltos del hogar pagados con tarjeta y sin cuadrar: les pone su día de
//     cobro (corte y pago de la tarjeta). Si ese día no ha llegado y estaban en el
//     cuadre en curso, salen de él (vuelven a entrar desmarcados, para adelantarlos).
//  2. Compras del hogar a 1 cuota, automáticas y sin cuadrar: su cuota pasa a ser un
//     gasto suelto con la fecha de la compra y como día de cobro la fecha de esa cuota.
//  3. Compras personales a 1 cuota, automáticas: su cuota pasa a ser un gasto suelto
//     con la tarjeta, en la fecha de la compra.
// Lo cuadrado no se toca. Por defecto solo muestra qué haría; con --aplicar lo hace.
//   npm run fecha-cobro-hogar                          (pruebas, solo muestra)
//   npm run fecha-cobro-hogar -- --aplicar             (pruebas)
//   npm run fecha-cobro-hogar -- --produccion          (producción, solo muestra)
//   npm run fecha-cobro-hogar -- --produccion --aplicar
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

const aplicar = process.argv.includes('--aplicar');
const produccion = process.argv.includes('--produccion');
if (produccion) {
  const archivo = path.resolve('.env.produccion');
  if (!fs.existsSync(archivo)) {
    console.error('Falta backend/.env.produccion.');
    process.exit(1);
  }
  const vars = dotenv.parse(fs.readFileSync(archivo));
  if (!vars.DIRECT_URL?.includes('supabase')) {
    console.error('DIRECT_URL de .env.produccion no apunta a Supabase: no sigo.');
    process.exit(1);
  }
  process.env.DATABASE_URL = vars.DIRECT_URL;
} else {
  dotenv.config();
}
console.log(`Base: ${produccion ? 'PRODUCCIÓN' : 'pruebas'} · ${aplicar ? 'APLICANDO' : 'solo muestra'}`);

const { prisma } = await import('../src/config/prisma.js');
const { fechaCobroTarjeta } = await import('../src/utils/fechaCobroHogar.js');
const { sincronizarPagoGasto } = await import('../src/utils/movimientosHogar.js');
const { hoyUTC } = await import('../src/utils/fechas.js');

const hoy = hoyUTC();
const dia = (f) => (f ? new Date(f).toISOString().slice(0, 10) : '—');
const METODO = { select: { tipo: true, diaCorte: true, diaPago: true, nombre: true } };

// Ítems del cuadre en curso de cada hogar, para sacar lo que todavía no se cobra.
const abiertos = await prisma.cuadre.findMany({ where: { estado: 'abierto' }, select: { id: true, hogarId: true } });
const cuadreAbierto = new Map(abiertos.map((c) => [c.hogarId, c.id]));

// 1. Gastos sueltos con tarjeta.
const sueltos = await prisma.gastoVariablePareja.findMany({
  where: {
    compraId: null,
    prestamoId: null,
    abonoPrestamoId: null,
    estado: { in: ['pagado', 'en_cuadre'] },
    metodoPago: { tipo: 'tarjeta_credito' },
  },
  include: { metodoPago: METODO },
  orderBy: { fecha: 'asc' },
});
const cambiosSueltos = sueltos
  .map((g) => ({ g, cobro: fechaCobroTarjeta(g.fecha, g.metodoPago) }))
  .filter(({ g, cobro }) => (cobro?.getTime() ?? null) !== (g.fechaCobro?.getTime() ?? null));
console.log(`\n1. Gastos del hogar con tarjeta sin cuadrar: ${cambiosSueltos.length} a cambiar`);
for (const { g, cobro } of cambiosSueltos) {
  const sale = g.estado === 'en_cuadre' && cobro && cobro > hoy;
  console.log(`  ${dia(g.fecha)} ${g.item} $${g.valorTotal} · ${g.metodoPago.nombre} → se cobra ${dia(cobro)}${sale ? ' (sale del cuadre en curso)' : ''}`);
}

// 2. Compras del hogar a 1 cuota.
const comprasHogar = await prisma.compraCuotasHogar.findMany({
  where: { numeroCuotas: 1 },
  include: { cuotas: true, metodoPago: METODO },
});
console.log(`\n2. Compras del hogar a 1 cuota: ${comprasHogar.length}`);
const convertiblesHogar = [];
for (const c of comprasHogar) {
  const cuota = c.cuotas[0];
  let motivo = null;
  if (c.cuotas.length !== 1) motivo = `tiene ${c.cuotas.length} cuotas`;
  else if (c.modoCobro !== 'automatico') motivo = 'es de cobro manual';
  else if (cuota.estado === 'cuadrado') motivo = 'ya está cuadrada';
  console.log(`  ${dia(c.fechaCompra)} ${c.item} $${c.montoTotal} · cuota ${dia(cuota?.fecha)} (${cuota?.estado}) → ${motivo ? `se deja: ${motivo}` : `gasto suelto del ${dia(c.fechaCompra)}, se cobra ${dia(cuota.fecha)}`}`);
  if (!motivo) convertiblesHogar.push(c);
}

// 3. Compras personales a 1 cuota.
const comprasPersonales = await prisma.compraCuotasPersonal.findMany({
  where: { numeroCuotas: 1 },
  include: { cuotas: true },
});
console.log(`\n3. Compras personales a 1 cuota: ${comprasPersonales.length}`);
const convertiblesPersonales = [];
for (const c of comprasPersonales) {
  let motivo = null;
  if (c.cuotas.length !== 1) motivo = `tiene ${c.cuotas.length} cuotas`;
  else if (c.modoCobro !== 'automatico') motivo = 'es de cobro manual';
  const fecha = c.fechaCompra ?? c.cuotas[0]?.fecha;
  console.log(`  ${dia(fecha)} ${c.descripcion} $${c.montoTotal} → ${motivo ? `se deja: ${motivo}` : `gasto suelto del ${dia(fecha)}`}`);
  if (!motivo) convertiblesPersonales.push(c);
}

if (!aplicar) {
  console.log('\nNada se cambió. Corre con --aplicar para hacerlo.');
  await prisma.$disconnect();
  process.exit(0);
}

/** Un gasto del hogar con día de cobro futuro no se queda marcado en el cuadre en curso. */
async function sacarDelCuadreSiNoSeCobra(tx, gasto, cobro) {
  if (gasto.estado !== 'en_cuadre' || !cobro || cobro <= hoy) return;
  const cuadreId = cuadreAbierto.get(gasto.hogarId);
  if (cuadreId) {
    await tx.cuadreItem.deleteMany({ where: { cuadreId, tipoOrigen: 'variable', origenId: gasto.id } });
  }
  await tx.gastoVariablePareja.update({ where: { id: gasto.id }, data: { estado: 'pagado' } });
}

await prisma.$transaction(
  async (tx) => {
    for (const { g, cobro } of cambiosSueltos) {
      await tx.gastoVariablePareja.update({ where: { id: g.id }, data: { fechaCobro: cobro } });
      await sacarDelCuadreSiNoSeCobra(tx, g, cobro);
    }

    for (const c of convertiblesHogar) {
      const cuota = c.cuotas[0];
      await tx.gastoVariablePareja.update({
        where: { id: cuota.id },
        data: {
          compraId: null,
          numeroCuota: null,
          capital: null,
          interes: null,
          fecha: c.fechaCompra,
          metodoPagoId: cuota.metodoPagoId ?? c.metodoPagoId,
          categoriaId: cuota.categoriaId ?? c.categoriaId,
        },
      });
      await tx.compraCuotasHogar.delete({ where: { id: c.id } });
      // Movimiento de caja de quien pagó: a la fecha de la compra y sin "(cuota 1/1)".
      await sincronizarPagoGasto(tx, cuota.id);
      // El día de cobro es el que ya tenía la cuota (el pago de la tarjeta).
      await tx.gastoVariablePareja.update({ where: { id: cuota.id }, data: { fechaCobro: cuota.fecha } });
      await sacarDelCuadreSiNoSeCobra(tx, cuota, cuota.fecha);
    }

    for (const c of convertiblesPersonales) {
      const cuota = c.cuotas[0];
      const fecha = c.fechaCompra ?? cuota.fecha;
      await tx.gastoPersonal.update({
        where: { id: cuota.id },
        data: {
          compraId: null,
          numeroCuota: null,
          capital: null,
          interes: null,
          capitalUsd: null,
          fecha,
          estado: fecha <= hoy ? 'pagado' : 'pendiente',
        },
      });
      await tx.compraCuotasPersonal.delete({ where: { id: c.id } });
    }
  },
  { timeout: 120000, maxWait: 20000 },
);
console.log('\nListo.');
await prisma.$disconnect();
