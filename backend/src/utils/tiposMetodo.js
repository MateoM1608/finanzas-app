/**
 * Métodos de pago que son crédito: una tarjeta de crédito o un crédito de
 * almacén (Addi, Sistecrédito…). Lo que se compra con ellos sube su deuda y
 * no baja el Disponible hasta que se les paga desde una cuenta (pago_tarjeta).
 */
export const TIPOS_CREDITO = ['tarjeta_credito', 'credito_almacen'];

export const esCredito = (tipo) => TIPOS_CREDITO.includes(tipo);
