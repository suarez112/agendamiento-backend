-- Dos opciones del negocio sobre los bloqueos de horario, apagadas por defecto (los negocios que ya existían quedan
-- igual que antes de los bloqueos por rango libre):
-- * bloqueo_oferta_desde_fin: tras un bloqueo que termina fuera de la malla del intervalo, ofrecer la hora en que
--   termina (true) o la siguiente hora de la malla (false).
-- * bloqueo_permite_cruce: una cita puede empezar antes de un bloqueo y terminar dentro de él, como máximo cuando
--   el bloqueo termina (true); con false no puede cruzarse con ningún bloqueo.
-- Solo agrega columnas; no cambia ni borra datos.
ALTER TABLE empresas
  ADD COLUMN bloqueo_oferta_desde_fin boolean NOT NULL DEFAULT false,
  ADD COLUMN bloqueo_permite_cruce boolean NOT NULL DEFAULT false;
