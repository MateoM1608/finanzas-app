# Guía de la app de finanzas

Cómo funciona la app desde el punto de vista de quien la usa: qué hay en cada pantalla, qué significa cada cifra y cómo registrar cada situación. Montos en pesos colombianos sin decimales.

## La idea central: caja y consumo

La app separa dos cosas que casi siempre se confunden:

- **Caja**: la plata real que entra y sale de mis cuentas. Es lo que ves en Movimientos y lo que forma el **Disponible**.
- **Consumo**: lo que de verdad gasté yo. Es lo que usan los informes, el Neto, los Límites y los Ahorros.

Por qué importa, con ejemplos:

- Si pago $200.000 del mercado del hogar, en mi caja salen $200.000 (origen "Pago del hogar"), pero mi consumo es solo mi parte (por ejemplo $100.000, en la categoría "Hogar"). Cuando el hogar cuadra cuentas, la otra persona me devuelve lo suyo ("Reintegro del cuadre"), y eso entra a la caja pero **no** cuenta como ingreso.
- Una compra con **tarjeta de crédito** es consumo el día que la hago, pero baja el Disponible solo cuando pago la tarjeta ("Pago de tarjeta"). Mientras tanto aparece como deuda de esa tarjeta.
- Mover plata a un ahorro, una inversión o una meta del hogar baja la caja pero no es consumo. Retirarla sube la caja pero no es ingreso. Lo mismo con el desembolso de un préstamo.

## Cifras principales

- **Disponible**: todo lo recibido menos todo lo pagado, desde siempre. Es "cuánta plata tengo en mis cuentas según la app". No resta la deuda de tarjetas, que se muestra aparte.
- **Neto del ciclo**: ingresos reales menos consumo del ciclo actual, comparado con el ciclo anterior. El ciclo personal es mensual por defecto (se puede cambiar a quincenal u otro en Configuración personal).
- **Deuda de tarjetas**: lo que debo en tarjetas de crédito, como lo muestra el banco: incluye todas las cuotas que faltan de las compras a cuotas, desde el día de la compra. En pesos y en dólares por separado (el total usa la TRM de hoy). Lo que toca pagar en la próxima fecha de pago se muestra aparte.
- **Patrimonio**: Disponible + inversiones (mías y mi parte de las del hogar) + lo ahorrado + mis aportes a metas del hogar − deuda de tarjetas − préstamos (míos y mi parte de los del hogar).
- **Te quedaría libre** (Mis próximos meses): ingresos esperados de cada mes menos lo ya comprometido (fijos, cuotas, mi parte de las cuentas del hogar).

## Pantallas

**Movimientos** (pantalla principal): toda mi caja agrupada por día, con búsqueda (texto, categoría, cuenta o valor), pestañas Todos / Gastos / Ingresos / A cuotas y un botón Filtrar (período, categoría, cuenta). Tocar un movimiento abre su detalle con las acciones: marcar pagado o pendiente, editar, eliminar. Los gastos llevan la etiqueta **Pagado**, **Pendiente** o **Con tarjeta**. Cada compra a cuotas aparece una sola vez, en su fecha de compra, con barra de avance. Botón Exportar (Excel o CSV).

**Personal**: Disponible en grande (con un ojo para ocultar saldos), Neto, deuda de tarjetas y patrimonio, "Para pagar" y entradas a Análisis, Tarjetas y cuentas, Patrimonio y Configuración personal.

**Análisis**: se navega por ciclos (‹ ciclo ›, hasta 24 atrás) con cuatro pestañas:
- **Resumen**: "En qué gastas" (total del ciclo, cambio frente al ciclo anterior a la misma fecha, categorías ordenadas con su barra, % de cambio y marca del límite; al tocar una salen sus gastos más grandes), "Día por día" (barras con línea de promedio), "Gasto por mes" y compromisos pendientes. Mi parte del hogar aparece como categoría "Hogar".
- **Límites**: un límite por categoría, por obligatorios, por no obligatorios o por todo el gasto, en porcentaje del ingreso o en monto fijo. Verde dentro, rojo excedido.
- **Ahorros**: metas personales con una regla (porcentaje o monto fijo sobre el ingreso menos obligatorios, o sobre el disponible). Cuando todos los gastos obligatorios del período quedan pagados, la app calcula cuánto sugiere ahorrar (el pronóstico). Semáforo: 🟡 falta, 🔵 cumplido, 🟢 superado. Las metas automáticas se debitan solas; las manuales se aportan a mano.
- **Próximos meses**: por mes, ingresos esperados, comprometido y "Te quedaría libre".

**Tarjetas y cuentas**: por cada método de pago, sus movimientos del mes agrupados por día. En tarjetas de crédito: deuda total (pesos y dólares, con las cuotas que faltan), cupo disponible, "Para pagar el…" (o "Sin pagar desde…" si pasó el día de pago sin registrar el pago), "Registrar pago", cada compra a cuotas con su avance (1/3, 2/3… o Pagado), compras a cuotas vivas, próximos cargos y el botón **Extractos** (por cada corte: lo que la app espera, el total del banco y los ajustes para explicar la diferencia: otro valor, cargo que faltaba, cargo que no reconozco, no lo cobró; después, "Marcar revisado").

**Patrimonio**: el total y sus partes: Cuentas, **Préstamos** (personales y del hogar, con tabla de cuotas, intereses por pagar, abonos a capital y "Si te sobra plata, abona primero a…", empezando por la tasa más alta) e **Inversiones** (CDT, fondo, acciones, cripto, finca raíz, otro; aportes, retiros, "Actualizar valor", ganancia y rentabilidad).

**Hogar**: saldo en vivo (quién le debe a quién con lo pagado y sin cuadrar), "Para pagar" y páginas para Cuentas fijas, Gastos, Topes, Metas en pareja, Informe ("En qué gastan", por mes calendario) y Actividad (quién registró qué).

**Cuadres**: cuando el hogar quiere saldar cuentas, "Cuadrar cuentas" junta todo lo pagado y sin cuadrar hasta hoy, todo marcado. Lo que se desmarca queda para el siguiente cuadre. Al confirmar, la app calcula el neto por persona y pregunta dónde recibo o con qué pago mi parte. Lo pagado con fecha futura sale aparte, desmarcado, por si se quiere adelantar.

**Configuración personal**: ciclo personal, métodos de pago (tipo, últimos 4 dígitos, día de corte y de pago, cupo, tasa, saldo o deuda inicial), categorías, gastos fijos, ingresos fijos, metas de ahorro y límites.

**Configuración del hogar**: nombre, miembros y permisos, cuentas fijas, categorías y topes, y reparto (split en porcentaje, uno general y otro para gastos variables).

**Cuenta**: perfil, seguridad (cambiar contraseña, códigos de recuperación, cerrar las demás sesiones), exportar datos y conexiones (las llaves que usa este asistente).

**Notificaciones**: la campana avisa lo que vence pronto, hoy o está atrasado, la actividad del hogar y los topes del hogar al 80 % y al pasarse.

Celular: barra inferior Movimientos · Personal · **+** · Hogar · Más. El **+** abre gasto personal, ingreso personal o gasto del hogar.

## Cómo registrar cada situación

| Situación | Dónde y cómo |
|---|---|
| Gasto del día a día, pagado con débito o efectivo | + → Gasto personal, estado Pagado, con su cuenta y categoría |
| Compra con tarjeta de crédito, de contado | + → Gasto personal con la tarjeta como método. Queda "Con tarjeta" y suma a la deuda |
| Compra a cuotas (personal) | + → Gasto personal → marcar "Es una compra a cuotas". La app sugiere la primera cuota según el corte de la tarjeta. Automática (se da por pagada en su fecha) o manual |
| Compra a cuotas que ya venía pagando | Igual, marcando "La compra ya va en curso" (total de cuotas, cuántas ya pagué, fecha de la próxima) |
| Compra en dólares con tarjeta | Al elegir una tarjeta de crédito aparece "Compra en dólares": US$ y tasa (sugiere la TRM oficial) |
| Pago de la tarjeta | Tarjetas y cuentas → la tarjeta → "Registrar pago" (parte en pesos o en dólares). Ahí baja el Disponible |
| Algo que pago todos los meses (arriendo propio, celular, gimnasio) | Configuración personal → Gastos fijos (frecuencia, fecha de inicio, automático o manual, obligatorio o no). La app crea cada mes la fila sola |
| Sueldo u otro ingreso recurrente | Configuración personal → Ingresos fijos |
| Ingreso suelto | + → Ingreso personal |
| Gasto del hogar que pagué yo (mercado, domicilio) | + → Gasto del hogar (o Hogar → Gastos → Agregar). Se reparte con el split vigente y entra al saldo de una vez. Si lo pagué con tarjeta de crédito, entra al saldo y al cuadre el día en que la tarjeta lo cobra ("En la tarjeta" hasta entonces) |
| Cuenta del hogar que llega cada mes (arriendo, servicios) | Configuración del hogar → Cuentas fijas (calendario, monto fijo o variable, responsable). Cada mes: Hogar → Cuentas fijas → "Lo pagué" (monto si es variable y quién pagó) |
| Cuenta del hogar que se debita sola (Netflix, ChatGPT) | Cuenta fija con monto fijo, responsable y "Se paga sola" |
| Compra a cuotas del hogar | Hogar → Gastos → Agregar, marcando a cuotas |
| Saldar cuentas con mi pareja | Cuadres → Cuadrar cuentas → revisar → Confirmar |
| Empezar a usar la app con plata o deudas que ya tenía | Configuración personal → Métodos de pago → "Saldo de hoy" (cuentas) o "Lo que debes hoy" (tarjetas) |
| Préstamo (nuevo o que ya vengo pagando) | Patrimonio → Préstamos → agregar. Tasa E.A. o mensual, cuota fija o capital fijo, seguro. Cada cuota con "Lo pagué". Abonos a capital: bajar plazo o cuota |
| Ahorrar en una meta personal | Análisis → Ahorros → Aportar (elegir la cuenta de donde sale, o sin caja si la plata llegó directo al ahorro) |
| Inversión (CDT, fondo…) | Patrimonio → Inversiones → agregar; luego Aportar / Retirar / Actualizar valor |
| Meta de ahorro en pareja | Hogar → Metas |
| Revisar el extracto del banco | Tarjetas y cuentas → la tarjeta → Extractos → el ciclo → copiar el total del banco y explicar diferencias |

## Reglas que conviene saber

- Lo personal es privado: la otra persona del hogar no ve mis gastos, ingresos, cuentas ni con qué tarjeta pagué algo del hogar.
- Una cuenta fija del hogar que nadie ha marcado como pagada no genera deuda entre nosotros.
- Un gasto del hogar pagado con tarjeta de crédito no se cuadra hasta el día de pago de la tarjeta (según su corte): si se compra el 27 de noviembre con corte el 30 y pago el 15, entra al cuadre desde el 15 de diciembre.
- Las compras a cuotas son de 2 cuotas o más; una compra de contado con tarjeta se registra como gasto normal con la tarjeta.
- Los movimientos que vienen de otra pantalla (fijos, cuotas, préstamos, ahorros, inversiones, hogar, punto de partida) no se editan ni se borran desde Movimientos: se cambian en su pantalla.
- Un gasto fijo no se borra (se regeneraría): se desactiva en Configuración personal.
- Lo pendiente no cuenta en el Disponible hasta que se marca pagado o recibido.
- El consumo cuenta lo pagado del ciclo completo, también lo que tiene fecha más adelante dentro del ciclo.

## Lo que el asistente puede hacer por la conexión

- **Consultar**: resumen personal, gasto por categoría, movimientos (con filtros), para pagar, hogar (saldo, topes, gasto por categoría del mes), límites y ahorros, patrimonio y catálogos.
- **Registrar** (si la llave lo permite): gasto personal, ingreso personal y gasto variable del hogar ya pagado (con el split vigente o con otro reparto, en pesos o en porcentaje). Las cuentas se pueden nombrar por sus últimos 4 dígitos.
- **No puede**: compras a cuotas, "Lo pagué", pagos de tarjeta, préstamos, inversiones, ahorros, cuadres, ni editar o borrar. Para eso hay que usar la app.
