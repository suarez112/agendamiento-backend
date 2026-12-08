-- Uso mensual por negocio (para decidir precios con datos). Solo agrega una tabla y dos columnas: no cambia
-- datos existentes ni toca cobros, planes ni tarifas.
--
-- uso_mensual: una fila por negocio y mes. "mes" es el primer día del mes en la zona horaria del negocio.
-- Las cifras de equipo (admins, empleados, profesionales_cobrados) son una foto del momento en que corrió la tarea
-- diaria y quedan en NULL en los meses reconstruidos (no se sabe cómo era el equipo): empiezan desde que se aplica
-- esta migración. Las de citas y clientes se calculan con created_at / completada_en, así que se pueden recalcular.
-- Solo cifras: ningún dato de los clientes.

CREATE TABLE uso_mensual (
  empresa_id varchar NOT NULL REFERENCES empresas (id) ON DELETE CASCADE,
  mes date NOT NULL,
  admins integer,
  empleados integer,
  profesionales_cobrados integer,
  citas_creadas integer NOT NULL DEFAULT 0,
  citas_panel integer NOT NULL DEFAULT 0,
  citas_cliente integer NOT NULL DEFAULT 0,
  citas_completadas integer NOT NULL DEFAULT 0,
  clientes_nuevos integer NOT NULL DEFAULT 0,
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  -- Cuándo se tomó la foto del equipo (NULL en los meses reconstruidos); la tarea diaria se apoya en ella
  equipo_medido_en timestamptz,
  PRIMARY KEY (empresa_id, mes),
  CONSTRAINT uso_mensual_mes_valido CHECK (mes = date_trunc('month', mes)::date),
  CONSTRAINT uso_mensual_equipo_valido CHECK (
    (admins IS NULL OR admins >= 0) AND (empleados IS NULL OR empleados >= 0)
    AND (profesionales_cobrados IS NULL OR profesionales_cobrados >= 0)
  ),
  CONSTRAINT uso_mensual_citas_validas CHECK (
    citas_creadas >= 0 AND citas_panel >= 0 AND citas_cliente >= 0 AND citas_completadas >= 0 AND clientes_nuevos >= 0
  )
);

CREATE INDEX uso_mensual_mes_idx ON uso_mensual (mes);

-- Último inicio de sesión correcto. Solo el instante: no se guarda IP ni ningún dato que identifique.
-- Lo actualiza el login como máximo una vez cada pocas horas (no en cada solicitud).
ALTER TABLE barberos ADD COLUMN ultimo_acceso_en timestamptz;
ALTER TABLE usuarios ADD COLUMN ultimo_acceso_en timestamptz;
