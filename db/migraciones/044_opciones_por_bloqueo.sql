-- Las opciones de los bloqueos pasan del negocio a cada bloqueo (la 043 las había puesto en empresas; nunca llegaron
-- a producción). Cada bloqueo guarda las suyas, apagadas por defecto: los bloqueos que ya existían quedan en false.
-- * oferta_desde_fin: tras este bloqueo, si termina fuera de la malla del intervalo, ofrecer la hora en que termina
--   (true) o la siguiente hora de la malla (false).
-- * permite_cruce: una cita puede empezar antes de este bloqueo y terminar dentro de él, como máximo cuando termina
--   (true); con false no puede cruzarse con él.
-- IF EXISTS: funciona aunque la 043 no se haya aplicado en esa base. No cambia otros datos.
ALTER TABLE bloqueos
  ADD COLUMN oferta_desde_fin boolean NOT NULL DEFAULT false,
  ADD COLUMN permite_cruce boolean NOT NULL DEFAULT false;

ALTER TABLE empresas
  DROP COLUMN IF EXISTS bloqueo_oferta_desde_fin,
  DROP COLUMN IF EXISTS bloqueo_permite_cruce;
