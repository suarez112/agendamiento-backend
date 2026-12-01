-- Pagos reales en el historial de activaciones: cómo se cobró cada activación, cuánto y quién la registró.
-- Solo agrega columnas que pueden quedar vacías y sus CHECK. No cambia ni borra filas: las activaciones que ya
-- existían quedan sin método (NULL) y el panel las muestra aparte ("sin clasificar"); no se les inventa un método.

ALTER TABLE activaciones_plan
  -- wompi (pasarela) | transferencia | efectivo | cortesia (sin cobro). NULL = activación anterior o sin método
  ADD COLUMN metodo_pago varchar(15),
  -- Lo que realmente se cobró. NULL en las filas anteriores y en las de la pasarela (ahí vale el precio pagado)
  ADD COLUMN monto_cobrado numeric(12, 2),
  -- Referencia del pago (número de la transferencia, recibo…), saneada y opcional
  ADD COLUMN referencia_pago varchar(100),
  -- Correo del superadmin que registró la activación desde el panel
  ADD COLUMN registrado_por varchar(254);

ALTER TABLE activaciones_plan
  ADD CONSTRAINT activaciones_plan_metodo_pago_valido
    CHECK (metodo_pago IS NULL OR metodo_pago IN ('wompi', 'transferencia', 'efectivo', 'cortesia')),
  ADD CONSTRAINT activaciones_plan_monto_cobrado_valido
    CHECK (monto_cobrado IS NULL OR monto_cobrado >= 0),
  -- Una cortesía nunca cobra; una transferencia o un pago en efectivo siempre cobra algo (COALESCE: un monto NULL
  -- no puede colarse por la comparación con NULL)
  ADD CONSTRAINT activaciones_plan_cortesia_sin_cobro
    CHECK (metodo_pago IS DISTINCT FROM 'cortesia' OR COALESCE(monto_cobrado = 0, false)),
  ADD CONSTRAINT activaciones_plan_manual_con_cobro
    CHECK (metodo_pago IS NULL OR metodo_pago NOT IN ('transferencia', 'efectivo') OR COALESCE(monto_cobrado > 0, false));
