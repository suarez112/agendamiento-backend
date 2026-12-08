-- Tarifas editables con historial. Los precios dejan de estar escritos en src/config/planes.ts: salen de esta tabla.
-- Cada cambio de precio es una fila NUEVA: las filas nunca se editan ni se borran (trigger, como la auditoría).
-- La tarifa vigente es la de vigente_desde más reciente que ya llegó (vigente_desde <= now()); se puede programar
-- una tarifa a futuro. Precios y cargo mínimo en pesos COP enteros; descuento_anual es una fracción (0.1 = 10 %).
-- Las órdenes de pago y las activaciones quedan amarradas a la tarifa con la que se calcularon (tarifa_id).
-- Solo agrega la tabla y columnas que pueden quedar vacías; no cambia precios, montos ni estados guardados.

CREATE TABLE tarifas (
  id bigserial PRIMARY KEY,
  precio_primer_profesional integer NOT NULL,
  precio_adicional integer NOT NULL,
  descuento_anual numeric(5, 4) NOT NULL,
  cargo_minimo integer NOT NULL,
  max_profesionales integer NOT NULL,
  vigente_desde timestamptz NOT NULL,
  -- Correo del superadmin que la creó ('sistema' para la tarifa inicial)
  creada_por varchar(254) NOT NULL,
  motivo varchar(300) NOT NULL,
  creada_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tarifas_precio_primer_valido CHECK (precio_primer_profesional > 0),
  CONSTRAINT tarifas_precio_adicional_valido CHECK (precio_adicional > 0),
  CONSTRAINT tarifas_descuento_valido CHECK (descuento_anual >= 0 AND descuento_anual <= 0.5),
  CONSTRAINT tarifas_cargo_minimo_valido CHECK (cargo_minimo > 0),
  CONSTRAINT tarifas_max_profesionales_valido CHECK (max_profesionales BETWEEN 1 AND 50),
  CONSTRAINT tarifas_motivo_valido CHECK (length(btrim(motivo)) > 0)
);

CREATE INDEX tarifas_vigente_desde_idx ON tarifas (vigente_desde DESC, id DESC);

-- Solo inserción: cualquier UPDATE, DELETE o TRUNCATE se rechaza, también para el usuario postgres
CREATE FUNCTION tarifas_inmutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Las tarifas son solo de inserción: no se pueden modificar ni borrar. Crea una tarifa nueva.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER tarifas_sin_cambios
  BEFORE UPDATE OR DELETE ON tarifas
  FOR EACH ROW EXECUTE FUNCTION tarifas_inmutable();

CREATE TRIGGER tarifas_sin_truncate
  BEFORE TRUNCATE ON tarifas
  FOR EACH STATEMENT EXECUTE FUNCTION tarifas_inmutable();

-- El rol limitado de la app (si existe en esta base) solo lee e inserta tarifas
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agendamiento_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON tarifas FROM agendamiento_app;
  END IF;
END
$$;

-- Tarifa inicial: los valores EXACTOS que tenía src/config/planes.ts, vigente desde el pasado
INSERT INTO tarifas (precio_primer_profesional, precio_adicional, descuento_anual, cargo_minimo, max_profesionales,
                     vigente_desde, creada_por, motivo)
VALUES (35000, 25000, 0.1, 10000, 10, '2000-01-01T00:00:00Z', 'sistema',
        'Tarifa inicial: valores que tenía src/config/planes.ts al crear el historial de tarifas');

-- Órdenes y activaciones amarradas a su tarifa (vacío = anterior a este historial y sin precio de lista reconocible)
ALTER TABLE ordenes_pago ADD COLUMN tarifa_id bigint REFERENCES tarifas (id);
ALTER TABLE activaciones_plan ADD COLUMN tarifa_id bigint REFERENCES tarifas (id);

-- Las filas anteriores se amarran a la tarifa inicial SOLO si su precio coincide exactamente con el que da esa
-- tarifa para sus profesionales y periodo (así no se le atribuye una tarifa a un monto que salió de otros precios).
-- Mensual = 35000 + 25000 × (n − 1); anual = mensual × 12 × 0.9 redondeado.
UPDATE ordenes_pago o
SET tarifa_id = t.id
FROM tarifas t
WHERE o.tarifa_id IS NULL
  AND o.monto_centavos = 100 * CASE o.periodo
                                 WHEN 'mensual' THEN 35000 + 25000 * (GREATEST(o.profesionales, 1) - 1)
                                 ELSE round((35000 + 25000 * (GREATEST(o.profesionales, 1) - 1)) * 12 * 0.9)
                               END;

UPDATE activaciones_plan a
SET tarifa_id = t.id
FROM tarifas t
WHERE a.tarifa_id IS NULL
  AND a.precio = CASE a.periodo
                   WHEN 'mensual' THEN 35000 + 25000 * (GREATEST(a.profesionales, 1) - 1)
                   ELSE round((35000 + 25000 * (GREATEST(a.profesionales, 1) - 1)) * 12 * 0.9)
                 END;

-- El máximo de profesionales ahora sale de la tarifa (hasta 50): la orden acepta hasta ese tope
ALTER TABLE ordenes_pago DROP CONSTRAINT ordenes_pago_profesionales_valido;
ALTER TABLE ordenes_pago ADD CONSTRAINT ordenes_pago_profesionales_valido CHECK (profesionales BETWEEN 1 AND 50);
