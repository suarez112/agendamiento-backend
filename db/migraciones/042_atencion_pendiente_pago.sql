-- "Atención pendiente de pago": un integrante activo (administrador o el perfil de "Yo también atiendo" de la
-- cuenta de administración) que pide atender clientes cuando eso genera cargo proporcional sigue sin atender
-- (atiende_clientes = false) y queda con la orden de su cargo en orden_pago_id hasta que la pasarela la apruebe.
-- Solo relaja una regla: un activo puede tener orden_pago_id mientras NO atienda clientes. No cambia datos.
ALTER TABLE barberos
  DROP CONSTRAINT barberos_pendiente_inactivo,
  ADD CONSTRAINT barberos_pendiente_inactivo CHECK (orden_pago_id IS NULL OR NOT activo OR NOT atiende_clientes);
