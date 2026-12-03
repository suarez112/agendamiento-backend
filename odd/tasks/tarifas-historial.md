# A1 — Tarifas editables con historial (solo backend)

Objetivo: que los precios salgan de una tabla con historial que el superadmin cambia sin tocar código.
Rama: `feat/tarifas-historial` (creada desde `fix/superadmin-estado-cancelado`; solo commits locales, sin push). Pruebas: `npm run typecheck` y `npm test` (node:test, base local temporal). Riesgo ALTO: toca el cobro.

## Specs

- S1. Migración nueva con tabla `tarifas`: "id, precio_primer_profesional, precio_adicional, descuento_anual, cargo_minimo, max_profesionales, vigente_desde (timestamptz), creada_por (correo del superadmin), motivo, creada_en". Fila inicial con los valores EXACTOS de planes.ts "(35.000 / 25.000 / 0.1 / 10.000 / 10), vigente desde el pasado". "Las filas nunca se editan ni se borran: la vigente es la más reciente con vigente_desde <= now()."
- S2. "Una sola función tarifaVigente() (con caché corta de unos segundos, que se invalide al crear una tarifa). Todo el cálculo de precios (precioPara, precioPuesto, precioAnualDe, cargos proporcionales, GET /api/v1/planes) debe salir de ahí. NO debe quedar ningún precio duplicado en otro lugar." Los niveles pueden seguir en código.
- S3. "ordenes_pago.tarifa_id y activaciones_plan.tarifa_id … El webhook sigue comparando contra monto_centavos guardado; una orden pendiente NUNCA cambia de precio."
- S4. Cargos proporcionales: "usa la tarifa con la que el negocio pagó (activaciones_plan.tarifa_id) si es sencillo; si no, usa la vigente".
- S5. "Redondeo: un solo punto en el backend, centavos enteros para Wompi."
- S6. Validaciones: "números positivos, descuento_anual entre 0 y 0.5, max_profesionales entre 1 y 50, vigente_desde no más de 1 año en el futuro, motivo obligatorio. Se permite programar un precio a futuro."
- S7. "GET /superadmin/tarifas (historial y cuál es la vigente)", "POST /superadmin/tarifas (crea una fila nueva)", solo superadmin, con registro en actividad_superadmin. "Ningún PUT/PATCH/DELETE."
- S8. Pruebas obligatorias (tarifa inicial = precios de hoy; orden pendiente con su monto original; /planes = orden nueva; programada no se usa antes; redondeo; no editar/borrar y solo superadmin; webhook rechaza monto distinto; todo lo existente pasa).

- S9 (L2). "cargo_minimo debe ser menor o igual a precio_adicional. Si no, responde 400 con mensaje claro en español. Agrega la prueba (caso válido, igual, y mayor)". En /planes, agregar lo que el frontend repite por su cuenta (CARGO_MINIMO) "sin romper lo que ya lee la app".
- S10 (L3). "Separa de reajustarCobro la parte que calcula días del periodo y la tarifa del negocio, para que UNA SOLA función dé el cargo"; en /funciones un objeto "proximoProfesional" con "cargoHoy (número o null …), nuevoValorPeriodo, periodo, diasRestantes, diasPeriodo, cargoMinimo. Mismos números que se cobrarían de verdad." Nivel Pro siguiendo maximoProfesionales "si es fácil y no rompe nada".

## Tasks

| ID | Specs | Ruta | Estado |
| --- | --- | --- | --- |
| T1 | S1, S3 | inline | hecho: `db/migraciones/039_tarifas.sql` |
| T2 | S2, S5 | inline | hecho: `src/config/planes.ts` (cálculo con tarifa, `dividirRedondeando`, `aCentavos`), `src/modules/tarifas/tarifas.ts` |
| T3 | S3, S4 | inline | hecho: `pagos.servicio.ts`, `activacion.ts`, `cobro.ts` (`tarifaDelPeriodo`) |
| T4 | S6, S7 | inline | hecho: `tarifas.ts` + `superadmin.rutas.ts` |
| T6 | S9 | inline | hecho: refine en `esquemaCrearTarifa` y `cargoMinimo` en `/planes` (`test/tarifas.test.ts`, 3 pruebas nuevas) |
| T7 | S10 | inline | hecho: `calcularCargos` único en `cobro.ts` (cobro real y vista previa), `proximoProfesional` en `/funciones`, Pro hasta el máximo de la tarifa (`test/proximoProfesional.test.ts`, 7 pruebas) |
| T5 | S8 | inline | hecho: `test/tarifas.test.ts` (15 pruebas) y pruebas existentes adaptadas (`test/apoyo/tarifaInicial.ts`) |

## Log

- L1 (2026-12-03): pedido original del usuario (A1, tarifas editables con historial, solo backend; ver specs).
- Decisiones: precios en pesos enteros (`integer`); descuento `numeric(5,4)`; el redondeo usa aritmética entera (mitad hacia arriba), equivalente a `Math.round` de antes con la tarifa inicial. Caché de 5 s **por pool** (las transacciones leen siempre de la base) y que no pasa del inicio de una programada. `vigenteDesde` en el pasado se rechaza (tolerancia de 1 minuto, que cuenta como "ahora"). Relleno de la migración: solo filas cuyo precio coincide exactamente con la tarifa inicial. CHECK de profesionales de `ordenes_pago` 1-10 → 1-50. Un negocio con más profesionales que el tope de una tarifa nueva puede pagar por los suyos.
- S4: se usa la tarifa de la última activación del negocio; si no tiene `tarifa_id` (anterior al historial), la vigente.
- Verificación (2026-12-03): `npm run typecheck` limpio; `npm test` 577 de 577 (562 anteriores + 15 nuevas). La prueba de la migración 038 se limitó a aplicar hasta la 038 (la 039 amarra filas a la tarifa inicial y tiene su propia prueba).
- L2 (2026-12-03): pedido del usuario: validar cargo_minimo <= precio_adicional (400) con pruebas, y reportar los JSON de /planes y /superadmin/tarifas para el frontend. Se agregó `cargoMinimo` a /planes (campo nuevo, nada se quitó). La validación es solo en el código (la migración 039 no se edita).
- L3 (2026-12-03): pedido del usuario: exponer el cargo proporcional calculado (S10). Pro sigue el máximo de la tarifa en /planes y /funciones; /suscripcion y el superadmin conservan cupo 10.
