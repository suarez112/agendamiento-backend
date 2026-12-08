import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { aCentavos, buscarPlan, type Periodo, precioPara } from '../../config/planes.js';
import { enTransaccion } from '../../db/pool.js';
import { ErrorApp, errores } from '../../shared/errores.js';
import { registro } from '../../shared/registro.js';
import { activarPlanEmpresa } from '../empresas/activacion.js';
import { activarProfesionalPagado, contarEquipoCobrable, type CargoAlAgregar } from '../empresas/cobro.js';
import type { Consultable } from '../../db/pool.js';
import { registrarActividad } from '../superadmin/superadmin.repositorio.js';
import { tarifaVigente } from '../tarifas/tarifas.js';
import type { EstadoPago, ProveedorPago, ResultadoPago } from './proveedor.js';

export type Orden = {
  referencia: string;
  proveedor: string;
  profesionales: number;
  periodo: Periodo;
  monto: number;
  moneda: string;
  estado: EstadoPago;
  activada: boolean;
  // plan: activa o renueva el plan | cargo_profesional: activa a un profesional pendiente de pago
  tipo: TipoOrden;
  // Pago aprobado que no se pudo aplicar (por ejemplo, invitación cancelada): soporte debe revisarlo. null = no
  requiereRevision: string | null;
};

export type TipoOrden = 'plan' | 'cargo_profesional';

type FilaOrden = {
  id: string;
  referencia: string;
  empresa_id: string;
  empresa_codigo: string | null;
  proveedor: string;
  profesionales: number;
  periodo: Periodo;
  monto_centavos: string;
  moneda: string;
  estado: EstadoPago;
  id_externo: string | null;
  activada_en: Date | null;
  tarifa_id: string | null;
  tipo: TipoOrden;
  barbero_id: string | null;
  dias_restantes: number | null;
  dias_periodo: number | null;
  requiere_revision: string | null;
  cancelada_en: Date | null;
};

const COLUMNAS = `id, referencia, empresa_id, empresa_codigo, proveedor, profesionales, periodo, monto_centavos, moneda, estado,
                  id_externo, activada_en, tarifa_id::text AS tarifa_id, tipo, barbero_id, dias_restantes, dias_periodo,
                  requiere_revision, cancelada_en`;

const aOrden = (f: FilaOrden): Orden => ({
  referencia: f.referencia,
  proveedor: f.proveedor,
  profesionales: f.profesionales,
  periodo: f.periodo,
  monto: Number(f.monto_centavos) / 100,
  moneda: f.moneda,
  estado: f.estado,
  activada: f.activada_en !== null,
  tipo: f.tipo,
  requiereRevision: f.requiere_revision,
});

export const MENSAJE_SIN_PAGOS = 'Los pagos en línea no están disponibles por ahora. Comunícate con soporte para activar tu plan.';

export type DependenciasPagos = {
  pool: pg.Pool;
  // undefined = pagos desactivados (producción sin pasarela configurada)
  proveedor?: ProveedorPago;
  // URL_PAGOS: a dónde se devuelve a la persona después de pagar
  urlPagos?: string;
  // El proveedor activo cobra en modo de prueba (simulado o llaves de prueba)
  esDePrueba?: boolean;
};

export type EstadoPublico = 'aprobado' | 'pendiente' | 'rechazado';

export const crearServicioPagos = ({ pool, proveedor, urlPagos, esDePrueba = false }: DependenciasPagos) => {
  const requerirProveedor = () => {
    if (!proveedor) throw new ErrorApp(503, MENSAJE_SIN_PAGOS);
    return proveedor;
  };

  // Crea la orden con el precio de la tarifa vigente y devuelve dónde pagar. La orden queda amarrada a esa tarifa
  // (tarifa_id) y a su monto: un cambio de tarifa posterior nunca cambia lo que se cobra por una orden ya creada.
  const crearOrden = async (empresaId: string, entrada: { profesionales: number; periodo: Periodo }) => {
    // Una sola lectura de la tarifa: el tope, el monto y tarifa_id salen de la misma
    const tarifa = await tarifaVigente(pool);
    if (entrada.profesionales > tarifa.maxProfesionales) {
      // Un negocio que ya tiene más profesionales que el tope de una tarifa nueva puede seguir pagando por los suyos
      const { cobrados: actuales } = await contarEquipoCobrable(pool, empresaId);
      if (entrada.profesionales > actuales) {
        throw errores.solicitudInvalida(`Un negocio puede tener hasta ${tarifa.maxProfesionales} profesionales`);
      }
    }
    const pasarela = requerirProveedor();
    if (!urlPagos) throw new ErrorApp(503, 'Los pagos no están configurados: falta URL_PAGOS en el servidor.');
    const empresa = (
      await pool.query<{ codigo_acceso: string; estado_suscripcion: string; suspendida_en: Date | null }>(
        'SELECT codigo_acceso, estado_suscripcion, suspendida_en FROM empresas WHERE id = $1',
        [empresaId],
      )
    ).rows[0];
    if (!empresa) throw errores.noEncontrado('Establecimiento no encontrado');
    if (empresa.estado_suscripcion === 'cancelada') throw errores.conflicto('Este negocio está cancelado y no se puede activar.');
    if (empresa.suspendida_en) throw errores.prohibido('Negocio suspendido; contacta a soporte');
    const { cobrados } = await contarEquipoCobrable(pool, empresaId);
    if (entrada.profesionales < cobrados) {
      throw errores.conflicto(
        `Tienes ${cobrados} profesional(es) que atienden clientes: elige al menos ${cobrados}, o quita primero a quien ya no trabaje en el negocio.`,
      );
    }
    const monto = precioPara(tarifa, entrada.profesionales, entrada.periodo);
    const montoCentavos = aCentavos(monto);
    const referencia = nuevaReferencia();
    const { url } = await pasarela.crearPago({
      referencia,
      montoCentavos,
      moneda: 'COP',
      urlRegreso: `${urlPagos}/${encodeURIComponent(referencia)}`,
    });
    await pool.query(
      `INSERT INTO ordenes_pago (referencia, empresa_id, empresa_codigo, proveedor, profesionales, periodo, monto_centavos, tarifa_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::bigint)`,
      [referencia, empresaId, empresa.codigo_acceso, pasarela.nombre, entrada.profesionales, entrada.periodo, montoCentavos, tarifa.id],
    );
    return {
      referencia,
      proveedor: pasarela.nombre,
      profesionales: entrada.profesionales,
      periodo: entrada.periodo,
      monto,
      moneda: 'COP',
      estado: 'pendiente' as const,
      urlPago: url,
    };
  };

  const nuevaReferencia = () => `AGD-${Date.now().toString(36)}-${randomBytes(12).toString('hex')}`.toUpperCase();

  // Dónde pagar una orden (la de la pasarela activa). Sirve para crearla y para volver a pagar la misma orden.
  const urlDePago = async (referencia: string, montoCentavos: number) => {
    const pasarela = requerirProveedor();
    if (!urlPagos) throw new ErrorApp(503, 'Los pagos no están configurados: falta URL_PAGOS en el servidor.');
    const { url } = await pasarela.crearPago({
      referencia,
      montoCentavos,
      moneda: 'COP',
      urlRegreso: `${urlPagos}/${encodeURIComponent(referencia)}`,
    });
    return { url, proveedor: pasarela.nombre };
  };

  // Orden del cargo de un profesional pendiente de pago. Corre dentro de la transacción que crea (o reintenta) al
  // profesional, con la empresa bloqueada: si algo falla, no queda ni el profesional ni la orden. El monto y la
  // tarifa salen del cálculo único del cargo (cargoAlAgregar) y quedan guardados: nunca se recalculan.
  const crearOrdenCargo = async (
    tx: Consultable,
    e: { empresaId: string; empresaCodigo: string; barberoId: string; cargo: CargoAlAgregar },
  ) => {
    const referencia = nuevaReferencia();
    const montoCentavos = aCentavos(e.cargo.monto);
    const { url, proveedor: nombre } = await urlDePago(referencia, montoCentavos);
    const id = (
      await tx.query<{ id: string }>(
        `INSERT INTO ordenes_pago (referencia, empresa_id, empresa_codigo, proveedor, profesionales, periodo, monto_centavos, tarifa_id,
                                   tipo, barbero_id, dias_restantes, dias_periodo)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::bigint, 'cargo_profesional', $9, $10, $11)
         RETURNING id::text`,
        [
          referencia,
          e.empresaId,
          e.empresaCodigo,
          nombre,
          e.cargo.k,
          e.cargo.periodo,
          montoCentavos,
          e.cargo.tarifaId,
          e.barberoId,
          e.cargo.diasRestantes,
          e.cargo.diasPeriodo,
        ],
      )
    ).rows[0].id;
    return { id, referencia, monto: montoCentavos / 100, moneda: 'COP' as const, estado: 'pendiente' as EstadoPago, urlPago: url };
  };

  const buscarOrden = async (empresaId: string, referencia: string) => {
    const f = (
      await pool.query<FilaOrden>(`SELECT ${COLUMNAS} FROM ordenes_pago WHERE referencia = $1 AND empresa_id = $2`, [referencia, empresaId])
    ).rows[0];
    if (!f) throw errores.noEncontrado('Orden no encontrada');
    return f;
  };

  // Aplica lo que dijo la pasarela, dentro de una transacción con la orden bloqueada: así dos confirmaciones a la
  // vez (volver a la app + webhook) no activan dos veces. El plan solo se activa si la pasarela dice "aprobada" Y la
  // referencia, el monto y la moneda coinciden con la orden. Una orden que ya salió de "pendiente" no se vuelve a tocar.
  const aplicar = (referencia: string, resultado: ResultadoPago | null) =>
    aplicarEnTransaccion(referencia, resultado).catch((error) => {
      // Una transacción de la pasarela solo puede pagar una orden (índice único en id_externo)
      if ((error as { code?: string }).code === '23505') {
        throw errores.conflicto('Esa transacción de la pasarela ya está asociada a otra orden. No se activó el plan: comunícate con soporte.');
      }
      throw error;
    });

  const aplicarEnTransaccion = (referencia: string, resultado: ResultadoPago | null) =>
    enTransaccion(pool, async (tx) => {
      const f = (await tx.query<FilaOrden>(`SELECT ${COLUMNAS} FROM ordenes_pago WHERE referencia = $1 FOR UPDATE`, [referencia])).rows[0];
      if (!f) throw errores.noEncontrado('Orden no encontrada');
      // Un rechazo o una anulación no cierra la orden: en Web Checkout la persona puede reintentar con la misma
      // referencia y pagar después. Una aprobación posterior sí la activa; una orden ya aprobada no se toca, y un
      // resultado que no es aprobado nunca cambia una orden que ya salió de "pendiente".
      const abierta = f.estado === 'pendiente' || (f.estado !== 'aprobada' && resultado?.estado === 'aprobada');
      if (!abierta || !resultado || resultado.estado === 'pendiente') return { orden: aOrden(f), inconsistente: false };

      const coincide =
        resultado.referencia === f.referencia && resultado.montoCentavos === Number(f.monto_centavos) && resultado.moneda === f.moneda;
      if (!coincide) {
        // Lo cobrado no es lo que se pidió: no se activa nada. Queda para revisión de soporte.
        registro.warn('pago_inconsistente', { referencia: f.referencia, proveedor: f.proveedor, estadoPasarela: resultado.estado });
        return { orden: aOrden(f), inconsistente: true };
      }
      if (resultado.estado !== 'aprobada') {
        const g = (
          await tx.query<FilaOrden>(
            `UPDATE ordenes_pago SET estado = $2, id_externo = COALESCE($3, id_externo), actualizada_en = now()
             WHERE id = $1 RETURNING ${COLUMNAS}`,
            [f.id, resultado.estado, resultado.idExterno],
          )
        ).rows[0];
        return { orden: aOrden(g), inconsistente: false };
      }

      if (f.tipo === 'cargo_profesional') return aplicarCargo(tx, f, resultado);
      const activada = await activarPlanEmpresa(tx, f.empresa_id, f.periodo, 'pasarela', {
        profesionales: f.profesionales,
        // Lo cobrado es el monto guardado en la orden (nunca se recalcula con la tarifa de hoy)
        precio: Number(f.monto_centavos) / 100,
        tarifaId: f.tarifa_id,
      });
      if (!activada) throw errores.noEncontrado('Establecimiento no encontrado');
      const g = (
        await tx.query<FilaOrden>(
          `UPDATE ordenes_pago SET estado = 'aprobada', id_externo = $2, activada_en = now(), actualizada_en = now()
           WHERE id = $1 RETURNING ${COLUMNAS}`,
          [f.id, resultado.idExterno],
        )
      ).rows[0];
      const empresa = (await tx.query<{ nombre: string }>('SELECT nombre FROM empresas WHERE id = $1', [f.empresa_id])).rows[0];
      await registrarActividad(tx, {
        superadminId: 'sistema',
        superadminCorreo: `pasarela:${f.proveedor}`,
        accion: 'pago_aprobado',
        empresa: { id: f.empresa_id, codigo_acceso: f.empresa_codigo ?? '', nombre: empresa?.nombre ?? '' },
        referencia: f.referencia,
        detalle: { periodo: f.periodo, profesionales: f.profesionales, monto: Number(f.monto_centavos) / 100, idExterno: resultado.idExterno },
      });
      return { orden: aOrden(g), inconsistente: false };
    });

  // Cargo de un profesional pendiente aprobado por la pasarela (ya bloqueada la orden y comprobados referencia, monto y
  // moneda). Nunca toca el plan (no llama a activarPlanEmpresa). Si el profesional ya no está pendiente, la orden
  // queda aprobada SIN activar nada y marcada "requiere revisión" (visible en /superadmin/pagos), con aviso en el log.
  const aplicarCargo = async (tx: pg.PoolClient, f: FilaOrden, resultado: ResultadoPago) => {
    const r = await activarProfesionalPagado(tx, {
      id: f.id,
      referencia: f.referencia,
      empresaId: f.empresa_id,
      barberoId: f.barbero_id!,
      montoCentavos: Number(f.monto_centavos),
      periodo: f.periodo,
      diasRestantes: f.dias_restantes!,
      diasPeriodo: f.dias_periodo!,
      k: f.profesionales,
    });
    if (!r.activado) {
      registro.warn('pago_requiere_revision', { referencia: f.referencia, empresaId: f.empresa_id, motivo: r.motivo });
    }
    const g = (
      await tx.query<FilaOrden>(
        `UPDATE ordenes_pago
         SET estado = 'aprobada', id_externo = $2, actualizada_en = now(),
             activada_en = CASE WHEN $3::varchar IS NULL THEN now() END, requiere_revision = $3::varchar
         WHERE id = $1 RETURNING ${COLUMNAS}`,
        [f.id, resultado.idExterno, r.activado ? null : r.motivo],
      )
    ).rows[0];
    const empresa = (await tx.query<{ nombre: string }>('SELECT nombre FROM empresas WHERE id = $1', [f.empresa_id])).rows[0];
    await registrarActividad(tx, {
      superadminId: 'sistema',
      superadminCorreo: `pasarela:${f.proveedor}`,
      accion: 'pago_aprobado',
      empresa: { id: f.empresa_id, codigo_acceso: f.empresa_codigo ?? '', nombre: empresa?.nombre ?? '' },
      referencia: f.referencia,
      detalle: {
        tipo: f.tipo,
        barberoId: f.barbero_id,
        monto: Number(f.monto_centavos) / 100,
        idExterno: resultado.idExterno,
        requiereRevision: r.activado ? null : r.motivo,
      },
    });
    return { orden: aOrden(g), inconsistente: false };
  };

  // Pregunta a la pasarela y aplica el resultado. Es seguro repetirla.
  const confirmarFila = async (orden: FilaOrden, idExterno?: string) => {
    const pasarela = requerirProveedor();
    // Solo una orden aprobada es definitiva; una rechazada o anulada se vuelve a preguntar (puede haber un reintento).
    // Las órdenes manuales de antes (flujo retirado) quedan como historial: no hay pasarela a la que preguntar.
    if (orden.estado === 'aprobada' || orden.proveedor === 'manual') return aOrden(orden);
    const resultado = await pasarela.consultarPago({ referencia: orden.referencia, idExterno: idExterno ?? orden.id_externo });
    const { orden: final, inconsistente } = await aplicar(orden.referencia, resultado);
    if (inconsistente) {
      throw errores.conflicto('El pago no coincide con la orden (monto o referencia). No se activó el plan: comunícate con soporte.');
    }
    return final;
  };

  // Al volver del pago: pregunta a la pasarela y aplica el resultado. Es seguro repetirla.
  const confirmar = async (empresaId: string, referencia: string, idExterno?: string) => {
    requerirProveedor();
    return confirmarFila(await buscarOrden(empresaId, referencia), idExterno);
  };

  // Resultado público (sin sesión): la referencia es larga y aleatoria, y solo se responde el estado, el tipo de orden y,
  // cuando está aprobada, el nivel y el vencimiento. Nada de montos ni datos de personas.
  const estadoPublico = async (referencia: string, idExterno?: string) => {
    requerirProveedor();
    const f = (await pool.query<FilaOrden>(`SELECT ${COLUMNAS} FROM ordenes_pago WHERE referencia = $1`, [referencia])).rows[0];
    if (!f) throw errores.noEncontrado('Orden no encontrada');
    const orden = await confirmarFila(f, idExterno);
    // tipo: si la orden paga el plan o el cargo de un profesional (la app decide a qué pantalla volver). Sin monto ni
    // datos del profesional.
    const tipo = f.tipo;
    if (orden.estado === 'pendiente') return { estado: 'pendiente' as EstadoPublico, tipo };
    if (orden.estado !== 'aprobada') return { estado: 'rechazado' as EstadoPublico, tipo };
    const e = (
      await pool.query<{ plan_equipo: string; suscripcion_fin: string | null }>(
        "SELECT plan_equipo, to_char(suscripcion_fin, 'YYYY-MM-DD') AS suscripcion_fin FROM empresas WHERE id = $1",
        [f.empresa_id],
      )
    ).rows[0];
    const plan = e ? buscarPlan(e.plan_equipo) : undefined;
    return {
      estado: 'aprobado' as EstadoPublico,
      tipo,
      nivel: plan ? { id: plan.id, nombre: plan.nombre } : null,
      vencimiento: e?.suscripcion_fin ?? null,
    };
  };

  // Superadmin: vuelve a preguntar a la pasarela por una orden que no está aprobada (por ejemplo, si el webhook no
  // llegó) y aplica el resultado con la MISMA función idempotente del webhook y del regreso del pago (`aplicar`).
  // Deja una fila en el registro de actividad con quién lo hizo y el resultado. Si la pasarela falla no cambia nada
  // (solo queda el registro del intento).
  const resincronizar = async (admin: { id: string; correo: string }, referencia: string) => {
    const pasarela = requerirProveedor();
    const f = (await pool.query<FilaOrden>(`SELECT ${COLUMNAS} FROM ordenes_pago WHERE referencia = $1`, [referencia])).rows[0];
    if (!f) throw errores.noEncontrado('Orden no encontrada');
    if (f.proveedor === 'manual') {
      throw errores.conflicto('Esta orden es de un flujo manual retirado: solo queda como historial y no se puede re-sincronizar.');
    }
    if (f.proveedor !== pasarela.nombre) {
      throw errores.conflicto(`Esta orden es de la pasarela "${f.proveedor}" y la activa ahora es "${pasarela.nombre}": no se puede consultar desde aquí.`);
    }

    const registrar = async (resultado: string, extra: Record<string, unknown> = {}) => {
      const empresa = (await pool.query<{ nombre: string }>('SELECT nombre FROM empresas WHERE id = $1', [f.empresa_id])).rows[0];
      await registrarActividad(pool, {
        superadminId: admin.id,
        superadminCorreo: admin.correo,
        accion: 'resincronizar_pago',
        empresa: { id: f.empresa_id, codigo_acceso: f.empresa_codigo ?? '', nombre: empresa?.nombre ?? '' },
        referencia: f.referencia,
        detalle: { resultado, estadoAnterior: f.estado, proveedor: f.proveedor, ...extra },
      });
    };
    const respuesta = (resultado: string, mensaje: string, orden: Orden) => ({ resultado, mensaje, orden });

    // Ya aprobada: definitiva. No se consulta nada ni se duplica nada.
    if (f.estado === 'aprobada') {
      await registrar('ya_aprobada');
      return respuesta('ya_aprobada', 'La orden ya está aprobada y el plan ya fue activado. No se hizo ningún cambio.', aOrden(f));
    }

    let consulta: ResultadoPago | null;
    try {
      consulta = await pasarela.consultarPago({ referencia: f.referencia, idExterno: f.id_externo });
    } catch {
      registro.warn('resincronizar_pago_fallo', { referencia: f.referencia, proveedor: f.proveedor });
      await registrar('error_pasarela').catch(() => undefined);
      throw new ErrorApp(502, 'No se pudo consultar la pasarela de pagos. No se cambió nada: intenta de nuevo en unos minutos.');
    }
    if (!consulta) {
      await registrar('sin_registro');
      return respuesta('sin_registro', 'La pasarela no tiene un pago registrado para esta orden. No se cambió nada.', aOrden(f));
    }

    const { orden, inconsistente } = await aplicar(f.referencia, consulta).catch(async (error) => {
      await registrar('error', { motivo: error instanceof ErrorApp ? error.message : 'error inesperado' }).catch(() => undefined);
      throw error;
    });
    if (inconsistente) {
      await registrar('inconsistente', { estadoPasarela: consulta.estado });
      throw errores.conflicto('El pago de la pasarela no coincide con la orden (monto, moneda o referencia). No se activó el plan.');
    }
    if (orden.requiereRevision && !f.requiere_revision) {
      await registrar('requiere_revision', { idExterno: consulta.idExterno, motivo: orden.requiereRevision });
      return respuesta(
        'requiere_revision',
        'La pasarela confirmó el pago, pero el profesional ya no estaba pendiente: no se activó nada. Revisa la orden.',
        orden,
      );
    }
    if (orden.activada && !f.activada_en) {
      await registrar('activada', { idExterno: consulta.idExterno });
      return respuesta('activada', 'La pasarela confirmó el pago: el plan quedó activado.', orden);
    }
    const mensajes: Record<string, string> = {
      pendiente: 'La pasarela aún lo muestra pendiente. No se activó el plan.',
      rechazada: 'La pasarela dice que el pago fue rechazado. Se actualizó el estado y no se activó el plan.',
      anulada: 'La pasarela dice que el pago fue anulado. Se actualizó el estado y no se activó el plan.',
      aprobada: 'La orden ya estaba aprobada. No se hizo ningún cambio.',
    };
    await registrar(orden.estado, { estadoPasarela: consulta.estado });
    return respuesta(orden.estado, mensajes[orden.estado] ?? 'Sin cambios.', orden);
  };

  // Para que la app sepa si debe avisar que los pagos son de prueba. Nunca expone llaves.
  const configuracion = () => ({
    disponible: Boolean(proveedor),
    proveedor: proveedor?.nombre ?? null,
    esDePrueba: Boolean(proveedor) && esDePrueba,
  });

  const consultar = async (empresaId: string, referencia: string) => aOrden(await buscarOrden(empresaId, referencia));

  // Webhook de la pasarela: la firma se verifica en el proveedor y el evento solo dice qué orden mirar; el estado se
  // vuelve a pedir a la pasarela. Devuelve false si la firma no es válida (la ruta responde 401).
  const procesarEvento = async (cuerpo: unknown): Promise<boolean> => {
    if (!proveedor?.verificarEvento) return false;
    const evento = await proveedor.verificarEvento(cuerpo);
    if (!evento) return false;
    const existe = (await pool.query('SELECT 1 FROM ordenes_pago WHERE referencia = $1 AND proveedor = $2', [evento.referencia, proveedor.nombre])).rowCount;
    // Una referencia que no es nuestra (la cuenta puede tener otros cobros) se reconoce y se ignora
    if (!existe) return true;
    const resultado = await proveedor.consultarPago({ referencia: evento.referencia, idExterno: evento.idExterno });
    await aplicar(evento.referencia, resultado);
    return true;
  };

  return { crearOrden, crearOrdenCargo, urlDePago, confirmar, consultar, procesarEvento, estadoPublico, configuracion, resincronizar };
};

export type ServicioPagos = ReturnType<typeof crearServicioPagos>;
