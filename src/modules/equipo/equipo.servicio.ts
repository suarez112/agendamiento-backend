import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { CODIGO_PG, enTransaccion, esErrorPg } from '../../db/pool.js';
import { ErrorApp, errores } from '../../shared/errores.js';
import type { Sesion } from '../auth/auth.servicio.js';
import { cifrarContrasena } from '../auth/contrasenas.js';
import {
  cargoAlAgregar,
  contarEquipoCobrable,
  MENSAJE_SOLO_ADMIN_SIN_ATENDER,
  nivelAlAgregar,
  reajustarCobro,
  validarTopes,
} from '../empresas/cobro.js';
import { incluyeFuncion } from '../../config/funciones.js';
import { funcionNoIncluida } from '../planes/funciones.js';
import type { ServicioTokens } from '../auth/tokens.js';
import { type AlmacenFotos, urlFoto } from '../empresas/fotos.js';
import * as repositorio from './equipo.repositorio.js';
import type { FilaMiembro } from './equipo.repositorio.js';
import { MENSAJE_SIN_PAGOS, type ServicioPagos } from '../pagos/pagos.servicio.js';

const NO_ENCONTRADO = 'Profesional no encontrado';

export type DatosMiembro = {
  nombre: string;
  usuario: string;
  clave: string;
  esAdmin: boolean;
  atiendeClientes: boolean;
  especialidad: string | null | undefined;
  porcentajeGanancia: number;
};

type PagoPendiente = { referencia: string; monto: number; moneda: string; estado: string; urlPago?: string };

// activo: ya trabaja en el negocio | pendiente_pago: espera que se apruebe el pago de su cargo (no inicia sesión,
// no atiende y no aparece a los clientes) | atencion_pendiente_pago: ya está en el equipo (entra y administra) y pidió
// atender clientes, pero eso tiene cargo: no atiende hasta que se apruebe el pago
export type EstadoMiembro = 'activo' | 'pendiente_pago' | 'atencion_pendiente_pago';

// Misma forma que los barberos de /empresas/actual (sin "clave" ni "equipo"), más su estado y, si está pendiente de
// pago, la orden que lo activa
const armarMiembro = (m: FilaMiembro, urlBase: string, pago: PagoPendiente | null = null, activo = false) => ({
  id: m.id,
  nombre: m.nombre,
  usuario: m.usuario,
  // true = perfil de la cuenta de la administradora ("Yo también atiendo clientes"): entra con esa cuenta
  cuentaAdministradora: m.usuario_id !== null,
  rol: m.es_admin ? ('admin' as const) : ('empleado' as const),
  esAdmin: m.es_admin,
  atiendeClientes: m.atiende_clientes,
  especialidad: m.especialidad,
  porcentajeGanancia: Number(m.porcentaje_ganancia),
  foto: urlFoto(urlBase, m.foto_url),
  estado: (pago ? (activo ? 'atencion_pendiente_pago' : 'pendiente_pago') : 'activo') as EstadoMiembro,
  pago,
});

const PERFIL_DE_CUENTA =
  'Este perfil es el de la cuenta de la administradora: su usuario, contraseña y rol se cambian en su cuenta. ' +
  'Para que deje de recibir reservas, desactiva "Yo también atiendo clientes".';

const cuentaDe = (sesion: Sesion) => {
  if (!sesion.usuarioId) {
    throw errores.prohibido('Esta opción es solo para la cuenta de administración (la de correo). Tu perfil ya está en el equipo.');
  }
  return sesion.usuarioId;
};

const respuestaAtiende = (perfil: FilaMiembro | undefined, urlBase: string, pago: PagoPendiente | null = null) => ({
  atiendeClientes: Boolean(perfil?.atiende_clientes),
  // Id del profesional de la administradora (para filtrar su cartera o su agenda); null si nunca lo activó
  barberoId: perfil?.id ?? null,
  // Con "atencion_pendiente_pago", perfil.pago trae la orden de su cargo
  perfil: perfil ? armarMiembro(perfil, urlBase, pago, true) : null,
});

const pagoGuardado = (o: { referencia: string; monto_centavos: string; moneda?: string; estado: string }): PagoPendiente => ({
  referencia: o.referencia,
  monto: Number(o.monto_centavos) / 100,
  moneda: o.moneda ?? 'COP',
  estado: o.estado,
});

const MENSAJE_ROL_CON_CARGO =
  'Un empleado debe atender clientes, y empezar a atender tiene un cargo que se paga primero. ' +
  'Activa que atienda clientes, paga el cargo y después cambia su rol.';

// El usuario de inicio de sesión es único entre el equipo activo de todos los negocios
const traducirUsuarioRepetido = (error: unknown): never => {
  if (esErrorPg(error, CODIGO_PG.violacionUnica)) throw errores.conflicto('Ese usuario ya está en uso. Elige otro.');
  throw error;
};

const SIN_PAGO_PENDIENTE = 'Este profesional no tiene un pago pendiente';

type PagosEquipo = Pick<ServicioPagos, 'crearOrdenCargo' | 'urlDePago'>;

export const crearServicioEquipo = ({
  pool,
  fotos,
  tokens,
  pagos,
}: {
  pool: pg.Pool;
  fotos: AlmacenFotos;
  tokens: ServicioTokens;
  // Pasarela para cobrar el cargo de un profesional nuevo; sin ella, agregar uno que genera cargo responde 503
  pagos?: PagosEquipo;
}) => {
  // Orden de un pendiente para responder: con urlPago solo si sigue pendiente y se pide (para pagar ya)
  const pagoParaPagar = async (o: { referencia: string; monto_centavos: string; estado: string }, conUrl: boolean) => {
    const pago = pagoGuardado(o);
    if (!conUrl || o.estado !== 'pendiente' || !pagos) return pago;
    return { ...pago, urlPago: (await pagos.urlDePago(o.referencia, Number(o.monto_centavos))).url };
  };

  // Crea la orden del cargo de alguien que ya existe (atención pendiente). Sin pasarela no se puede cobrar: 503.
  const crearOrdenDe = async (tx: pg.PoolClient, empresaId: string, barberoId: string, cargo: NonNullable<Awaited<ReturnType<typeof cargoAlAgregar>>>) => {
    if (!pagos) throw new ErrorApp(503, MENSAJE_SIN_PAGOS);
    const empresaCodigo = (await repositorio.codigoDeEmpresa(tx, empresaId)) ?? '';
    return pagos.crearOrdenCargo(tx, { empresaId, empresaCodigo, barberoId, cargo });
  };

  // La orden ya bloqueada o, si la creó otra solicitud a la vez (después de bloquear), la guardada en la base
  const ordenGuardada = async (tx: pg.PoolClient, ordenes: repositorio.FilaOrdenCargo[], ordenId: string) =>
    ordenes.find((x) => x.id === ordenId) ?? (await repositorio.ordenDePendiente(tx, ordenId));

  return {
  // Equipo activo (con la orden de quien tiene la atención pendiente de pago) y, después, los profesionales
  // pendientes de pago (con su orden)
  async listar(empresaId: string, urlBase: string) {
    const [activos, pendientes] = await Promise.all([
      repositorio.listarEquipo(pool, empresaId),
      repositorio.listarPendientes(pool, empresaId),
    ]);
    const pagoDe = (m: repositorio.FilaPendiente) => pagoGuardado({ ...m, estado: m.estado_pago });
    const atenciones = new Map(pendientes.filter((m) => m.activo).map((m) => [m.id, pagoDe(m)]));
    return [
      ...activos.map((m) => armarMiembro(m, urlBase, atenciones.get(m.id) ?? null, true)),
      ...pendientes.filter((m) => !m.activo).map((m) => armarMiembro(m, urlBase, pagoDe(m))),
    ];
  },

  // Se cobra por cada profesional que atiende clientes; los administradores que no atienden no se cobran (máximo 2).
  // Si agregarlo genera un cargo proporcional (plan pagado y vigente, sin puesto pagado libre), el profesional queda
  // PENDIENTE DE PAGO (inactivo) y se crea la orden de la pasarela por ese cargo: se activa solo cuando la pasarela
  // aprueba el pago. Sin cargo (prueba, vencido o puesto ya pagado) queda activo de inmediato, como siempre.
  // Rol administrador y comisión (si se envió "porcentajeGanancia": eligioComision) se validan contra el nivel
  // RESULTANTE: el que tendría el negocio con esta persona (nivelAlAgregar). Va dentro de la transacción, con la
  // empresa bloqueada, para que dos altas a la vez no se salten la regla.
  async crear(empresaId: string, { clave, ...datos }: DatosMiembro, urlBase: string, { eligioComision = false } = {}) {
    if (!datos.esAdmin && !datos.atiendeClientes) throw errores.solicitudInvalida(MENSAJE_SOLO_ADMIN_SIN_ATENDER);
    const passwordHash = await cifrarContrasena(clave);
    const { miembro, pago } = await enTransaccion(pool, async (tx) => {
      if (!(await repositorio.bloquearLimiteEquipo(tx, empresaId))) throw errores.noEncontrado('Establecimiento no encontrado');
      const conteo = await contarEquipoCobrable(tx, empresaId);
      if (datos.esAdmin || eligioComision) {
        const nivel = await nivelAlAgregar(tx, empresaId, conteo, datos.atiendeClientes);
        if (datos.esAdmin && !incluyeFuncion(nivel.id, 'roles')) throw funcionNoIncluida('roles');
        if (eligioComision && !incluyeFuncion(nivel.id, 'comisiones')) throw funcionNoIncluida('comisiones');
      }
      await validarTopes(tx, conteo, datos.atiendeClientes ? { cobrados: 1 } : { adminsSinAtender: 1 });
      const id = randomUUID();
      const nuevo = { ...datos, id, empresaId, especialidad: datos.especialidad ?? null, passwordHash };
      const cargo = datos.atiendeClientes ? await cargoAlAgregar(tx, empresaId) : null;
      if (!cargo) {
        const creado = await repositorio.crearMiembro(tx, nuevo);
        await reajustarCobro(tx, empresaId, creado.id);
        return { miembro: creado, pago: null };
      }
      if (!pagos) throw new ErrorApp(503, MENSAJE_SIN_PAGOS);
      const empresaCodigo = (await repositorio.codigoDeEmpresa(tx, empresaId)) ?? '';
      // Primero la orden (el profesional la referencia); si algo falla después, la transacción deshace las dos
      const orden = await pagos.crearOrdenCargo(tx, { empresaId, empresaCodigo, barberoId: id, cargo });
      const creado = await repositorio.crearMiembro(tx, { ...nuevo, ordenPagoId: orden.id });
      const { id: _id, ...pago } = orden;
      return { miembro: creado, pago };
    }).catch(traducirUsuarioRepetido);
    return armarMiembro(miembro, urlBase, pago);
  },

  // Volver a pagar el cargo de un profesional pendiente. Si su orden sigue pendiente, devuelve la misma (misma
  // referencia y monto, así no se paga dos veces); si fue rechazada o anulada, crea otra con el MISMO monto y tarifa
  // (los guardados en la orden: nunca se recalculan).
  async reintentarPago(empresaId: string, id: string) {
    if (!pagos) throw new ErrorApp(503, MENSAJE_SIN_PAGOS);
    let atencion = false;
    const pago = await enTransaccion(pool, async (tx) => {
      const ordenes = await repositorio.bloquearOrdenesDeCargo(tx, id, empresaId);
      await repositorio.bloquearLimiteEquipo(tx, empresaId);
      const b = await repositorio.bloquearProfesional(tx, id, empresaId);
      // Profesional pendiente (inactivo) o atención pendiente (activo que aún no atiende): los dos tienen su orden
      if (!b || !b.orden_pago_id) throw errores.noEncontrado(SIN_PAGO_PENDIENTE);
      atencion = b.activo;
      const actual = ordenes.find((o) => o.id === b.orden_pago_id);
      if (!actual || actual.estado === 'aprobada') throw errores.conflicto('Este pago ya fue aprobado. Actualiza la lista del equipo.');
      if (actual.estado === 'pendiente') {
        const { url } = await pagos.urlDePago(actual.referencia, Number(actual.monto_centavos));
        return { referencia: actual.referencia, monto: Number(actual.monto_centavos) / 100, moneda: 'COP', estado: actual.estado, urlPago: url };
      }
      const empresaCodigo = (await repositorio.codigoDeEmpresa(tx, empresaId)) ?? '';
      const orden = await pagos.crearOrdenCargo(tx, {
        empresaId,
        empresaCodigo,
        barberoId: id,
        cargo: {
          k: actual.profesionales,
          monto: Number(actual.monto_centavos) / 100,
          periodo: actual.periodo,
          diasRestantes: actual.dias_restantes,
          diasPeriodo: actual.dias_periodo,
          tarifaId: actual.tarifa_id,
        },
      });
      await repositorio.cambiarOrdenDePendiente(tx, id, orden.id);
      const { id: _id, ...nuevo } = orden;
      return nuevo;
    });
    return { mensaje: atencion ? 'Paga el cargo para que empiece a atender clientes' : 'Paga el cargo para activar al profesional', pago };
  },

  // "Cancelar invitación": el profesional pendiente deja de estarlo (libera su usuario y su lugar) y sus órdenes
  // abiertas quedan canceladas. Si la pasarela aprueba una de ellas después, no se activa nada: requiere revisión.
  // En una atención pendiente (alguien activo que pidió atender clientes) solo se cancela ese pago: sigue en el equipo
  // sin atender clientes (el perfil de "Yo también atiendo" sin citas pendientes se desactiva, como al apagarlo).
  async cancelarInvitacion(empresaId: string, id: string) {
    const atencion = await enTransaccion(pool, async (tx) => {
      await repositorio.bloquearOrdenesDeCargo(tx, id, empresaId);
      await repositorio.bloquearLimiteEquipo(tx, empresaId);
      const b = await repositorio.bloquearProfesional(tx, id, empresaId);
      if (b && !b.orden_pago_id && b.activo && b.atiende_clientes) {
        throw errores.conflicto('El pago de este profesional ya se aprobó y está activo. Para quitarlo, elimínalo del equipo.');
      }
      if (!b || !b.orden_pago_id) throw errores.noEncontrado('Este profesional no tiene una invitación pendiente');
      await repositorio.cambiarOrdenDePendiente(tx, id, null);
      await repositorio.cancelarOrdenesDeCargo(tx, id, empresaId);
      if (b.activo && b.usuario_id && (await repositorio.contarCitasPendientes(tx, id, empresaId)) === 0) {
        await repositorio.cambiarPerfilDeCuenta(tx, empresaId, id, false, false);
      }
      return b.activo;
    });
    return { mensaje: atencion ? 'Pago cancelado: sigue sin atender clientes' : 'Invitación cancelada' };
  },

  // Activar "atiendeClientes" en alguien que no atiende, si eso genera cargo (plan pagado y vigente, sin puesto pagado
  // libre), deja la ATENCIÓN PENDIENTE DE PAGO: sigue sin atender (atiende_clientes = false), se crea la orden de su
  // cargo y la respuesta trae "pago" con urlPago (estado "atencion_pendiente_pago"). Sin cargo, cambia de inmediato.
  // Con la atención pendiente: pedir de nuevo atender devuelve la misma orden; "atiendeClientes": false la cancela.
  async actualizar(sesion: Sesion, id: string, { clave, ...cambios }: Partial<DatosMiembro>, urlBase: string) {
    const actual = (await repositorio.listarEquipo(pool, sesion.empresaId)).find((m) => m.id === id);
    if (actual?.usuario_id && (clave !== undefined || cambios.usuario !== undefined || cambios.esAdmin !== undefined)) {
      throw errores.solicitudInvalida(PERFIL_DE_CUENTA);
    }
    // Un barbero administrador no puede quitarse a sí mismo el rol (perdería el acceso)
    if (sesion.barberoId === id && cambios.esAdmin === false) {
      throw errores.solicitudInvalida('No puedes quitarte a ti mismo el rol de administrador.');
    }
    const passwordHash = clave === undefined ? undefined : await cifrarContrasena(clave);
    const resultado = await enTransaccion(pool, async (tx) => {
      // Mismo orden de bloqueo que la confirmación del pago: sus órdenes → empresa → profesional
      const ordenes = await repositorio.bloquearOrdenesDeCargo(tx, id, sesion.empresaId);
      await repositorio.bloquearLimiteEquipo(tx, sesion.empresaId);
      const b = await repositorio.bloquearProfesional(tx, id, sesion.empresaId);
      if (!b?.activo) return undefined;
      const datos = { ...cambios, passwordHash };
      let ordenId = b.orden_pago_id;
      let pago: PagoPendiente | null = null;
      if (ordenId && cambios.atiendeClientes === false) {
        // Deja de pedir atender: se cancela el pago pendiente (si la pasarela lo aprueba después, requiere revisión)
        await repositorio.cambiarOrdenDePendiente(tx, id, null);
        await repositorio.cancelarOrdenesDeCargo(tx, id, sesion.empresaId);
        ordenId = null;
      } else if (ordenId && cambios.atiendeClientes === true) {
        // Ya está pendiente: la misma orden (nunca dos), con su urlPago si sigue pendiente
        datos.atiendeClientes = undefined;
        const o = await ordenGuardada(tx, ordenes, ordenId);
        if (o) pago = await pagoParaPagar(o, true);
      }
      // Cambiar quién atiende cambia lo que se cobra: se revisan los topes con el equipo resultante
      const quiereAtender = datos.atiendeClientes === true && !b.atiende_clientes;
      const cargo = quiereAtender ? await cargoAlAgregar(tx, sesion.empresaId) : null;
      if (datos.atiendeClientes !== undefined || datos.esAdmin !== undefined) {
        const esAdmin = datos.esAdmin ?? b.es_admin;
        const atiende = cargo ? false : (datos.atiendeClientes ?? b.atiende_clientes);
        if (cargo && !esAdmin) throw errores.solicitudInvalida(MENSAJE_ROL_CON_CARGO);
        if (!esAdmin && !atiende) throw errores.solicitudInvalida(MENSAJE_SOLO_ADMIN_SIN_ATENDER);
        const sinAtender = (admin: boolean, atiendeAntes: boolean) => (admin && !atiendeAntes ? 1 : 0);
        await validarTopes(tx, await contarEquipoCobrable(tx, sesion.empresaId), {
          // La atención pendiente también ocupa un lugar en el máximo
          cobrados: Number(cargo ? true : atiende) - Number(b.atiende_clientes),
          adminsSinAtender: sinAtender(esAdmin, atiende) - sinAtender(b.es_admin, b.atiende_clientes),
        });
      }
      if (cargo) {
        datos.atiendeClientes = undefined;
        const orden = await crearOrdenDe(tx, sesion.empresaId, id, cargo);
        ordenId = orden.id;
        const { id: _id, ...nuevo } = orden;
        pago = nuevo;
      }
      const cambiado = await repositorio.actualizarMiembro(tx, id, sesion.empresaId, datos);
      if (cargo) await repositorio.cambiarOrdenDePendiente(tx, id, ordenId);
      if (cambiado) await reajustarCobro(tx, sesion.empresaId, cambiado.id);
      // Con la contraseña nueva se cierran sus sesiones: sus celulares tampoco deben seguir recibiendo avisos
      // (la app vuelve a registrar el suyo al iniciar sesión)
      if (cambiado && passwordHash !== undefined) await repositorio.borrarDispositivosDeMiembro(tx, cambiado.id);
      // Con la atención aún pendiente (y sin pedirla ahora), la respuesta muestra su orden guardada
      if (cambiado && ordenId && !pago) {
        const o = await ordenGuardada(tx, ordenes, ordenId);
        if (o) pago = pagoGuardado(o);
      }
      return cambiado && { miembro: cambiado, pago: ordenId ? pago : null };
    }).catch(traducirUsuarioRepetido);
    const miembro = resultado?.miembro;
    if (!miembro) throw errores.noEncontrado(NO_ENCONTRADO);
    // Una contraseña nueva cierra las sesiones abiertas de ese integrante. Si quien la cambió es él mismo, se le
    // entrega un token nuevo para que su sesión actual siga: las demás quedan cerradas.
    const propiaSesion = clave !== undefined && sesion.barberoId === id;
    return {
      ...armarMiembro(miembro, urlBase, resultado.pago, true),
      ...(propiaSesion && {
        token: tokens.firmar({ barberoId: miembro.id, empresaId: sesion.empresaId, version: miembro.version_sesion }),
      }),
    };
  },

  async borrar(sesion: Sesion, id: string) {
    if (sesion.barberoId === id) throw errores.solicitudInvalida('No puedes eliminar tu propio usuario.');
    if ((await repositorio.listarEquipo(pool, sesion.empresaId)).find((m) => m.id === id)?.usuario_id) {
      throw errores.solicitudInvalida(PERFIL_DE_CUENTA);
    }
    const pendientes = await repositorio.contarCitasPendientes(pool, id, sesion.empresaId);
    if (pendientes > 0) {
      throw errores.conflicto(
        `Este profesional tiene ${pendientes} cita(s) pendiente(s). Cancélalas antes de eliminarlo.`,
      );
    }
    // Quitar no devuelve dinero; la próxima renovación se calcula con los profesionales activos
    const borrado = await enTransaccion(pool, async (tx) => {
      await repositorio.bloquearOrdenesDeCargo(tx, id, sesion.empresaId);
      await repositorio.bloquearLimiteEquipo(tx, sesion.empresaId);
      const desactivado = await repositorio.desactivarMiembro(tx, id, sesion.empresaId);
      if (desactivado) {
        // Si tenía la atención pendiente de pago, ese pago queda cancelado (no puede quedar como invitación)
        await repositorio.cambiarOrdenDePendiente(tx, id, null);
        await repositorio.cancelarOrdenesDeCargo(tx, id, sesion.empresaId);
        await reajustarCobro(tx, sesion.empresaId);
      }
      return desactivado;
    });
    if (!borrado) throw errores.noEncontrado(NO_ENCONTRADO);
    await fotos.borrar(borrado.foto_url);
    return { mensaje: 'Profesional eliminado' };
  },

  // "Yo también atiendo clientes": solo la cuenta de la administradora (la de correo). Activarlo crea o
  // habilita su perfil de profesional vinculado a su cuenta (sin otro usuario) y cuenta como profesional cobrado.
  async estadoAtiende(sesion: Sesion, urlBase: string) {
    const perfil = await repositorio.buscarPerfilDeCuenta(pool, cuentaDe(sesion));
    const orden = perfil?.activo && perfil.orden_pago_id ? await repositorio.ordenDePendiente(pool, perfil.orden_pago_id) : undefined;
    return respuestaAtiende(
      perfil?.activo ? perfil : perfil && { ...perfil, atiende_clientes: false },
      urlBase,
      orden ? pagoGuardado(orden) : null,
    );
  },

  // Activarlo con cargo (plan pagado y vigente, sin puesto pagado libre) deja la atención PENDIENTE DE PAGO: el perfil
  // queda activo sin atender clientes, con la orden de su cargo, y perfil.pago trae urlPago. Pedirlo otra vez
  // devuelve la misma orden; desactivarlo cancela ese pago.
  async cambiarAtiende(sesion: Sesion, atiende: boolean, urlBase: string) {
    const usuarioId = cuentaDe(sesion);
    const previo = await repositorio.buscarPerfilDeCuenta(pool, usuarioId);
    const { perfil, pago } = await enTransaccion(pool, async (tx) => {
      // Mismo orden de bloqueo que la confirmación del pago: sus órdenes → empresa → perfil
      const ordenes = previo ? await repositorio.bloquearOrdenesDeCargo(tx, previo.id, sesion.empresaId) : [];
      const limite = await repositorio.bloquearLimiteEquipo(tx, sesion.empresaId);
      if (!limite) throw errores.noEncontrado('Establecimiento no encontrado');
      const actual = await repositorio.buscarPerfilDeCuenta(tx, usuarioId, true);
      let resultado: FilaMiembro | undefined;
      let pago: PagoPendiente | null = null;
      if (!atiende) {
        if (actual?.orden_pago_id) {
          await repositorio.cambiarOrdenDePendiente(tx, actual.id, null);
          await repositorio.cancelarOrdenesDeCargo(tx, actual.id, sesion.empresaId);
        }
        if (!actual?.activo) return { perfil: actual, pago };
        // Con citas pendientes sigue activo (para ver su agenda), pero ya no recibe reservas nuevas ni se cobra
        const pendientes = await repositorio.contarCitasPendientes(tx, actual.id, sesion.empresaId);
        resultado = await repositorio.cambiarPerfilDeCuenta(tx, sesion.empresaId, actual.id, pendientes > 0, false);
      } else if (actual?.activo && actual.orden_pago_id) {
        // Ya está pendiente de pago: la misma orden (nunca dos)
        const o = await ordenGuardada(tx, ordenes, actual.orden_pago_id);
        return { perfil: actual, pago: o ? await pagoParaPagar(o, true) : null };
      } else {
        const yaAtiende = Boolean(actual?.activo && actual.atiende_clientes);
        // Atender clientes lo cuenta como profesional cobrado (la atención pendiente también ocupa su lugar)
        if (!yaAtiende) await validarTopes(tx, await contarEquipoCobrable(tx, sesion.empresaId), { cobrados: 1 });
        const cargo = yaAtiende ? null : await cargoAlAgregar(tx, sesion.empresaId);
        const id = actual?.id ?? randomUUID();
        const orden = cargo ? await crearOrdenDe(tx, sesion.empresaId, id, cargo) : null;
        if (actual) {
          resultado = await repositorio.cambiarPerfilDeCuenta(tx, sesion.empresaId, actual.id, true, !orden);
          if (orden) await repositorio.cambiarOrdenDePendiente(tx, actual.id, orden.id);
        } else {
          const nombre = (await repositorio.nombreDeLaAdministradora(tx, sesion.empresaId)) ?? 'Administradora';
          resultado = await repositorio.crearPerfilDeCuenta(tx, { id, empresaId: sesion.empresaId, usuarioId, nombre, ordenPagoId: orden?.id });
        }
        if (orden) {
          const { id: _id, ...nuevo } = orden;
          pago = nuevo;
        }
      }
      await reajustarCobro(tx, sesion.empresaId, resultado?.id ?? null);
      return { perfil: resultado, pago };
    });
    const mensaje = pago
      ? 'Paga el cargo para empezar a atender clientes'
      : atiende
        ? 'Ahora también atiendes clientes'
        : 'Dejaste de recibir reservas nuevas. Tus citas se conservan.';
    return { mensaje, ...respuestaAtiende(perfil, urlBase, pago) };
  },

  // Igual que la foto del negocio: primero guarda el archivo nuevo; si la base
  // no se actualiza, lo borra. La foto anterior se borra solo al final.
  async cambiarFoto(empresaId: string, id: string, datos: Buffer, urlBase: string) {
    const ruta = await fotos.guardar(datos);
    let cambio: Awaited<ReturnType<typeof repositorio.cambiarFotoMiembro>>;
    try {
      cambio = await repositorio.cambiarFotoMiembro(pool, id, empresaId, ruta);
    } catch (error) {
      await fotos.borrar(ruta);
      throw error;
    }
    if (!cambio) {
      await fotos.borrar(ruta);
      throw errores.noEncontrado(NO_ENCONTRADO);
    }
    await fotos.borrar(cambio.foto_anterior);
    return { mensaje: 'Foto del profesional actualizada', foto: urlFoto(urlBase, ruta) };
  },
  };
};

export type ServicioEquipo = ReturnType<typeof crearServicioEquipo>;
