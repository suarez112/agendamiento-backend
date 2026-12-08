-- Profesional "pendiente de pago": al agregar un profesional que genera cargo proporcional, el profesional se guarda
-- inactivo y se crea una orden de la pasarela por ese cargo; se activa solo cuando la pasarela aprueba el pago.
-- Solo agrega columnas, índices y valores permitidos: los datos existentes no cambian (los cargos pendientes de
-- antes se siguen perdonando como hasta hoy).

-- 1) Órdenes de pago: tipo de orden y datos del cargo
ALTER TABLE ordenes_pago
  -- plan: activa o renueva el plan (todas las órdenes de antes) | cargo_profesional: activa a un profesional pendiente
  ADD COLUMN tipo varchar(20) NOT NULL DEFAULT 'plan',
  -- Profesional que se activa al aprobar (solo cargo_profesional). Sin llave foránea, como el resto de la tabla
  ADD COLUMN barbero_id varchar,
  -- Días que faltaban del periodo y días del periodo cuando se calculó el cargo (solo cargo_profesional)
  ADD COLUMN dias_restantes integer,
  ADD COLUMN dias_periodo integer,
  -- La administradora canceló la invitación del profesional antes de que se aprobara el pago
  ADD COLUMN cancelada_en timestamptz,
  -- Pago aprobado que no se pudo aplicar (por ejemplo, invitación cancelada): soporte debe revisarlo
  ADD COLUMN requiere_revision varchar(40),
  ADD CONSTRAINT ordenes_pago_tipo_valido CHECK (tipo IN ('plan', 'cargo_profesional')),
  ADD CONSTRAINT ordenes_pago_cargo_con_profesional CHECK (
    (tipo = 'cargo_profesional') = (barbero_id IS NOT NULL)
    AND (tipo = 'plan' OR (dias_restantes IS NOT NULL AND dias_periodo IS NOT NULL))
  ),
  ADD CONSTRAINT ordenes_pago_revision_valida CHECK (
    requiere_revision IS NULL
    OR (estado = 'aprobada' AND activada_en IS NULL
        AND requiere_revision IN ('invitacion_cancelada', 'profesional_ya_activo', 'profesional_no_existe'))
  );

-- Una sola orden pendiente (no cancelada) por profesional: reintentar un pago rechazado crea otra, nunca dos a la vez
CREATE UNIQUE INDEX ordenes_pago_cargo_pendiente_key ON ordenes_pago (barbero_id)
  WHERE tipo = 'cargo_profesional' AND estado = 'pendiente' AND cancelada_en IS NULL;

-- 2) Profesionales: orden pendiente que los activa
ALTER TABLE barberos
  ADD COLUMN orden_pago_id bigint REFERENCES ordenes_pago (id),
  -- Un profesional pendiente de pago nunca está activo (no inicia sesión, no atiende y no se cobra)
  ADD CONSTRAINT barberos_pendiente_inactivo CHECK (orden_pago_id IS NULL OR NOT activo);

-- El usuario de un profesional pendiente queda ocupado: nadie más lo puede tomar mientras se espera el pago
DROP INDEX barberos_usuario_activo_key;
CREATE UNIQUE INDEX barberos_usuario_activo_key ON barberos (lower(usuario)) WHERE activo OR orden_pago_id IS NOT NULL;

-- Mismo criterio en el usuario único entre cuentas y personal (migraciones 007 y 008)
CREATE OR REPLACE FUNCTION verificar_usuario_login_unico() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  repetido boolean;
BEGIN
  IF NEW.usuario IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'barberos' THEN
    -- Un barbero eliminado ya no ocupa su usuario; uno pendiente de pago sí
    IF NOT NEW.activo AND NEW.orden_pago_id IS NULL THEN
      RETURN NEW;
    END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('usuario_login:' || lower(NEW.usuario)));
  IF TG_TABLE_NAME = 'barberos' THEN
    SELECT EXISTS (SELECT 1 FROM usuarios WHERE lower(usuario) = lower(NEW.usuario)) INTO repetido;
  ELSE
    SELECT EXISTS (
      SELECT 1 FROM barberos WHERE (activo OR orden_pago_id IS NOT NULL) AND lower(usuario) = lower(NEW.usuario)
    ) INTO repetido;
  END IF;
  IF repetido THEN
    RAISE EXCEPTION 'El usuario % ya está en uso', NEW.usuario
      USING ERRCODE = 'unique_violation', CONSTRAINT = 'usuario_login_unico';
  END IF;
  RETURN NEW;
END;
$$;

-- 3) Cargos: el que cobra la pasarela al activar al profesional
ALTER TABLE cargos
  ADD COLUMN orden_pago_id bigint REFERENCES ordenes_pago (id),
  DROP CONSTRAINT cargos_pagado_por_valido,
  ADD CONSTRAINT cargos_pagado_por_valido CHECK (pagado_por IS NULL OR pagado_por IN ('comando', 'activacion', 'panel', 'pasarela'));
