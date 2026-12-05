# Profesional pendiente de pago

Objetivo: al agregar un profesional que genera cargo proporcional, guardarlo inactivo y activarlo solo cuando Wompi aprueba el pago.
Rama: `feat/profesional-pendiente-pago` (desde `feat/uso-mensual`). Entrega: solo commits locales, sin push. Pruebas: `npm run typecheck` y `npm test` (node:test, proveedor simulado).

## Specs

- S1. "al crear con cargo, el profesional se guarda activo=false con orden_pago_id; se crea una orden en ordenes_pago con tipo='cargo_profesional', el monto de calcularCargos (la misma función que ya existe) y su tarifa_id; la respuesta de POST /equipo trae urlPago. Sin cargo (prueba, vencido o puesto ya pagado) se crea activo, igual que hoy."
- S2. "profesionales_pagados SOLO sube cuando Wompi aprueba."
- S3. "Cargos pendientes que ya existen: se perdonan como hasta hoy. No se cobra nada retroactivo ni se cambian negocios existentes."
- S4. "NO hagas limpieza automática a las 48 h. El pendiente queda inactivo hasta pagar o hasta que el administrador lo cancele ("Cancelar invitación"). Si se cancela y luego Wompi aprueba esa orden, no actives nada: deja la orden marcada como "requiere revisión" y visible en /superadmin/pagos, con aviso en el registro del servidor."
- S5. "Pago rechazado: el pendiente se queda y se puede reintentar (una sola orden pendiente por profesional, con índice único)."
- S6. "Al aprobar con condiciones cambiadas (plan vencido, máximo alcanzado, etc.): activa igual porque ya pagó y deja aviso en el registro."
- S7. "validarTopes cuenta también a los pendientes. El índice único de usuario debe contemplar pendientes (como propusiste)."
- S8. "No se llama a activarPlanEmpresa para este tipo de orden."
- S9. "/superadmin/pagos debe mostrar el tipo de orden."
- S10. Pruebas obligatorias con el proveedor simulado: "doble cobro, webhook repetido, máximo con pendientes, prueba/vencido, la fecha de fin del plan no cambia, monto/tarifa guardados, privacidad, cancelar con pago tardío, rechazo y reintento". Toda la suite pasa.
- S11. Tres commits locales en español (migración; crear pendiente + orden; activar al aprobar con pruebas y AGENTS.md), sin push, sin firmas ni Co-Authored-By. Migración 041. Sin frontend, sin producción ni .env.

## Tasks

- T1 (S1, S2, S4, S5, S7, S9) migración 041 — inline — hecho (cfb7036)
- T2 (S1, S5, S7) crear pendiente + orden, reintentar y cancelar — inline — hecho (9ee8eb9)
- T3 (S2, S4, S6, S8, S9, S10) activar al aprobar, superadmin, pruebas y AGENTS.md — inline — hecho (último commit de la rama, "feat(pagos): activar al profesional pendiente…")

Ruta: todo inline (una sola unidad de comportamiento encadenada; sin razón de escritor delegado).

## Log

- L1 (2026-12-04, pedido original): ver Specs S1-S11 (texto del usuario citado tal cual).
- L2: suposición: además de lo pedido, los cargos cobrados por la pasarela cuentan como ingreso real de la pasarela en /superadmin/ingresos (si no, quedarían mal en "sinClasificar").
- L3: evidencia: `npm run typecheck` limpio; `npm test` 618/618 (16 nuevas en test/profesionalPendientePago.test.ts). Pruebas viejas adaptadas al flujo nuevo (cobro, proximoProfesional, tarifas: pagan el pendiente con el simulado); la de la migración 039 ahora migra solo hasta 039.
- L4: el commit 2 por sí solo no tiene la rama de aprobación (una orden de cargo aprobada en ese punto iría por la del plan); solo la rama completa es válida.
- L5: pendiente fuera de alcance: PATCH /equipo/:id con atiendeClientes y "Yo también atiendo" siguen con el cargo pendiente viejo (perdonado al renovar). Reintentar y cancelar exigen suscripción vigente (permisos.admin).
- L6 (2026-12-04, pedido del usuario): "1. Cancelar invitación (DELETE /equipo/:id/invitacion) debe funcionar SIEMPRE, también con el plan vencido, para no dejar pendientes atascados. Reintentar el pago (POST /equipo/:id/pago) sigue exigiendo plan vigente. Con pruebas. 2. Cierra el hueco de PATCH atiendeClientes y "Yo también atiendo": … la atención queda pendiente de pago (atiende_clientes sigue en false hasta que Wompi apruebe), se crea la orden de cargo, y la respuesta trae urlPago y el estado, con el mismo formato que POST /equipo. Sin cargo (prueba, puesto ya pagado), sigue como hoy. … 3. Anota en AGENTS.md el punto abierto de renovar con un pendiente sin pagar."
- L7: T4 (cancelar con plan vencido) hecho en bb21fc7. T5 (atención pendiente de pago, migración 042) y T6 (nota de renovación) en los commits siguientes. Estado nuevo `atencion_pendiente_pago` (la persona ya está activa). Suite 632/632. Esto deja sin efecto L5.
