# Pagos reales en el panel del superadmin

Objetivo: ingresos reales (no estimados) en el superadmin, datos de contacto y fin real por negocio, y códigos reservados.
Rama: `feat/pagos-reales-superadmin` (sin commit ni push por pedido del usuario). Pruebas: `npm run typecheck` y `npm test` (node:test, base local).

## Specs

- S1. Migración 038 "(solo agrega columnas que pueden quedar vacías) en activaciones_plan: metodo_pago (CHECK: wompi, transferencia, efectivo, cortesia), monto_cobrado numeric(12,2), referencia_pago varchar(100), registrado_por (correo del superadmin). No toques filas existentes ni inventes método a las antiguas." Con una prueba que confirme que los datos actuales no cambian.
- S2. `POST /superadmin/negocios/:id/plan` acepta `metodoPago`, `monto` y `referenciaPago`: manual = transferencia, efectivo o cortesia (nunca wompi); transferencia y efectivo exigen monto > 0; cortesía fuerza monto 0 e ignora lo que llegue; referenciaPago opcional, máx. 100, saneada. Origen 'manual' con metodoPago; sin metodoPago, comportamiento actual (origen 'panel'). Guarda registrado_por. El detalle de actividad incluye método, monto y referencia.
- S3. `/superadmin/ingresos` pasa a ingresos REALES: pasarela (COALESCE(monto_cobrado, precio)) + manual transferencia/efectivo (monto_cobrado). Cortesías no cuentan. Comisión solo a pasarela. Cargos con pagado_por='comando' no cuentan. Filas sin método (panel, comando, histórico) aparte en `sinClasificar` (total y porMes). Se conservan los campos actuales. `ingresoMensualEstimado` no cambia.
- S4. Investigar cómo distinguir pagos Wompi sandbox de producción (sin excluirlos automáticamente) y proponer qué hacer.
- S5. Contacto: `e.whatsapp_contacto` en NEGOCIOS, FilaDetalleNegocio y buscarNegocio; `detalleNegocio.contacto = { whatsapp, whatsappUrl }`.
- S6. `fin_real = COALESCE(e.suscripcion_fin, (e.trial_ends_at AT TIME ZONE e.zona_horaria)::date)` en NEGOCIOS; `armarNegocio` agrega `fechaFin` y `diasDesdeFin` (fin_real menos hoy, puede ser negativo). No cambian diasRestantes, fin, suscripcion.fechaFin ni por_vencer.
- S7. Lista única de códigos reservados (sin distinguir mayúsculas), aplicada al registro de empresa y al cambio de código en `PATCH /admin/empresa`, con mensaje claro. Derivada de las rutas de la app y de public/, más palabras del sistema. Más la consulta SQL para revisar negocios existentes (solo base local).

## Tasks

| ID | Specs | Ruta | Estado |
| --- | --- | --- | --- |
| T1 | S1 | inline | hecho |
| T2 | S2 | inline | hecho |
| T3 | S3 | inline | hecho |
| T4 | S4 | inline (solo lectura) | hecho |
| T5 | S5, S6 | inline | hecho |
| T6 | S7 | inline | hecho |
| T7 | todas | inline: typecheck + suite completa | hecho |

## Log

- L1 (2026-11-30): pedido original del usuario (pagos reales, contacto, fin real, códigos reservados; sin commit, sin push, sin tocar .env ni producción).
- L2: decisiones. Los cargos pagados por 'comando' o 'panel' (sin evidencia de cobro) van a `sinClasificar`, no a los reales. Las activaciones con origen 'manual' anteriores al retiro del flujo manual no tienen método: van a `sinClasificar`. Un código reservado solo se rechaza si cambia (un negocio que ya lo tiene puede seguir editando Mi negocio). `codigo-disponible` responde `disponible: false` y `reservado: true` para un código reservado. `estimado` pasa a `false` en `/ingresos`.
