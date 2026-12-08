# Vista de pagos y re-sincronización en el panel del superadmin

Objetivo: dar a la pantalla "Pagos" la lista de órdenes y una forma segura de re-sincronizar una orden con la pasarela.
Rama: `feat/superadmin-pagos-vista` (creada desde `feat/pagos-reales-superadmin`; sin push). Pruebas: `npm run typecheck` y `npm test` (node:test, base local, pasarela simulada con un doble).

## Specs

- S1. "GET /superadmin/pagos: lista de órdenes de pago (ordenes_pago) … Cada fila: referencia, negocio (id y nombre), proveedor, periodo, profesionales, monto (en pesos, ya convertido desde centavos), estado, id_externo, fecha de creación y fecha de activación. Filtros opcionales por estado, negocio y mes; ordenada de la más reciente a la más antigua; paginación con límite máximo. Solo superadmin."
- S2. "POST /superadmin/pagos/:referencia/resincronizar: pide a Wompi el estado actual … y, si está aprobada, activa el plan con la MISMA función idempotente que usa el webhook (no dupliques lógica). Solo para órdenes que no estén aprobadas; si ya está aprobada responde sin cambios y sin duplicar nada; si Wompi dice rechazada o pendiente, actualiza el estado sin activar; si Wompi falla o no responde, devuelve error claro (502) sin cambiar nada. Registra la acción en el registro de actividad de Superadmin con quién la hizo y el resultado. Respuestas con mensajes claros en español."
- S3. Pruebas con node:test: lista con filtros y paginación; re-sincronizar aprobada (una sola vez), repetida, rechazada, pendiente, error de Wompi, y no superadmin 401/403.
- S4. Contratos documentados en AGENTS.md y en odd/tasks/. "NO hagas marcado de pagos sandbox."

## Tasks

| ID | Specs | Ruta | Estado |
| --- | --- | --- | --- |
| T1 | S1 | inline | hecho (`listarPagos` / `buscarPago` en el repositorio, ruta y servicio) |
| T2 | S2 | inline | hecho (`resincronizar` en `pagos.servicio.ts`; `resincronizarPago` en el servicio de superadmin) |
| T3 | S3 | inline | hecho (`test/superadminPagosVista.test.ts`, 13 pruebas) |
| T4 | S4 | inline | hecho (AGENTS.md "Pagos en el panel del superadmin") |

## Contratos

Ver AGENTS.md, sección "Pagos en el panel del superadmin (`/superadmin/pagos`)".

- `GET /superadmin/pagos?estado=&negocio=&mes=AAAA-MM&pagina=&limite=` (máx. 100) → `{ total, pagina, limite, datos: [{ referencia, negocio: { id, codigoAcceso, nombre }, proveedor, periodo, profesionales, monto, moneda, estado, idExterno, creadaEn, activadaEn, zonaHoraria }] }`.
- `POST /superadmin/pagos/:referencia/resincronizar` → `{ resultado, mensaje, pago }`; `resultado` = `activada` | `ya_aprobada` | `rechazada` | `anulada` | `pendiente` | `sin_registro`. Errores 404, 409, 502, 503.

## Log

- L1 (2026-12-01): pedido original del usuario (lista de pagos y re-sincronización para la pantalla "Pagos"; sin push, sin tocar frontend, `.env` ni producción; sin llaves ni llamadas reales a Wompi; sin marcar pagos sandbox).
- L2: decisiones. La re-sincronización reutiliza `aplicar` (la función del webhook): no se duplicó lógica. Una orden ya aprobada no consulta a la pasarela. El intento fallido (502) también queda en la actividad (`error_pasarela`) sin cambiar la orden. Una orden `manual` o de una pasarela distinta de la activa responde 409. `Cache-Control: no-store` heredado del router. Sin migración nueva.
