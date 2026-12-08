import { registrarUltimoAcceso } from '../uso/ultimoAcceso.js';
import type pg from 'pg';
import { esCodigoReservado, MENSAJE_CODIGO_RESERVADO } from '../../config/codigosReservados.js';
import { CODIGO_PG, enTransaccion, esErrorPg } from '../../db/pool.js';
import { errores } from '../../shared/errores.js';
import { aIsoEnZona } from '../../shared/zonaHoraria.js';
import { cifrarContrasena, verificarContrasena } from '../auth/contrasenas.js';
import type { ServicioTokens } from '../auth/tokens.js';
import type { PerfilEmpresa } from '../empresas/empresas.esquemas.js';
import { CODIGO_REPETIDO } from '../empresas/empresas.servicio.js';
import { enlacePublico } from '../empresas/enlace.js';
import { guardarHorario } from '../empresas/horario.js';
import { DIAS_PRUEBA } from '../empresas/suscripcion.js';
import type { ServicioCategorias } from '../categorias/categorias.servicio.js';
import { type ContextoPeticion, registrarAutorizacion, tieneAutorizacionVigente } from '../legal/legal.js';
import * as repositorio from './cuentas.repositorio.js';
import type { FilaUsuario, Rol } from './cuentas.repositorio.js';

// Sesión de una cuenta (tabla usuarios). Rol y empresa salen de la base.
export type SesionCuenta = { usuarioId: string; rol: Rol; empresaId: string | null };

type Dependencias = {
  pool: pg.Pool;
  tokens: ServicioTokens;
  categorias: Pick<ServicioCategorias, 'validarActiva'>;
  // Dirección base de los enlaces públicos (ej. https://agendaya.app)
  enlaceBase: string;
};
type Credenciales = { correo: string; clave: string };
export type DatosRegistroEmpresa = PerfilEmpresa & {
  correo: string;
  usuario: string;
  clave: string;
  pais: string;
  zonaHoraria: string;
};
export type DatosRegistroCliente = {
  nombre: string;
  telefono: string;
  indicativo: string;
  correo?: string;
  usuario?: string;
  clave: string;
};

// Correo, usuario o teléfono repetidos: un solo mensaje para los tres, así nadie puede comprobar si una persona
// ya tiene cuenta (hallazgo B-1). Quien ya la tiene sabe qué hacer: iniciar sesión o recuperar la contraseña.
export const CUENTA_NO_CREADA =
  'No pudimos crear la cuenta con esos datos. Si ya tienes una, inicia sesión o recupera tu contraseña.';

// Traduce los choques con índices únicos a un 409 con un mensaje claro
const traducirDuplicado = (error: unknown): never => {
  if (esErrorPg(error, CODIGO_PG.violacionUnica)) {
    const restriccion = (error as { constraint?: string }).constraint;
    // El usuario no puede repetirse entre cuentas ni con el equipo (trigger de la migración 007) y el teléfono
    // es único entre las cuentas de cliente (migración 011)
    if (
      restriccion === 'usuarios_correo_lower_key' ||
      restriccion === 'usuarios_usuario_lower_key' ||
      restriccion === 'usuario_login_unico' ||
      restriccion === 'usuarios_telefono_cliente_key'
    ) {
      throw errores.conflicto(CUENTA_NO_CREADA);
    }
    // El código del negocio es público por diseño (se comparte como enlace y se consulta con codigo-disponible)
    if (restriccion === 'empresas_codigo_acceso_key') throw errores.conflicto(CODIGO_REPETIDO);
  }
  throw error;
};

export const crearServicioCuentas = ({ pool, tokens, categorias, enlaceBase }: Dependencias) => {
  const tokenDe = (usuario: FilaUsuario) =>
    tokens.firmarCuenta({ usuarioId: usuario.id, version: usuario.version_sesion });

  const respuestaUsuario = (usuario: FilaUsuario) => ({
    id: usuario.id,
    correo: usuario.correo,
    usuario: usuario.usuario,
    rol: usuario.rol,
    empresaId: usuario.empresa_id,
    // Solo los clientes los tienen (se usan al reservar con la sesión)
    nombre: usuario.nombre,
    telefono: usuario.telefono,
    indicativo: usuario.indicativo,
  });

  // Un cliente que no ha aceptado las versiones vigentes de la política y los
  // términos debe aceptarlas en su próxima reserva (debeAceptarDocumentos: true)
  const respuestaLogin = async (usuario: FilaUsuario) => {
    await registrarUltimoAcceso(pool, 'usuarios', usuario.id);
    return {
      mensaje: 'Autenticación exitosa',
      token: tokenDe(usuario),
      usuario: respuestaUsuario(usuario),
      ...(usuario.rol === 'cliente' && {
        debeAceptarDocumentos: !(await tieneAutorizacionVigente(pool, usuario.id)),
      }),
    };
  };

  return {
    // Crea la empresa (en prueba), su horario y su administradora en una sola
    // transacción: si algo falla, no queda nada guardado.
    async registrarEmpresa(
      { clave, correo, usuario: nombreUsuario, horario, ...datosPerfil }: DatosRegistroEmpresa,
      contexto: ContextoPeticion,
    ) {
      // Un código reservado chocaría con una pantalla de la app en el enlace público
      if (esCodigoReservado(datosPerfil.codigoAcceso)) throw errores.solicitudInvalida(MENSAJE_CODIGO_RESERVADO);
      // Solo categorías activas; se guarda el nombre oficial
      const perfil ={ ...datosPerfil, categoria: await categorias.validarActiva(datosPerfil.categoria) };
      const passwordHash = await cifrarContrasena(clave);
      const { empresa, usuario } = await enTransaccion(pool, async (cliente) => {
        const empresa = await repositorio.insertarEmpresaEnPrueba(cliente, perfil, DIAS_PRUEBA);
        if (!empresa) throw errores.conflicto(CODIGO_REPETIDO);
        await guardarHorario(cliente, empresa.id, horario);

        const usuario = await repositorio.insertarUsuario(cliente, {
          correo,
          usuario: nombreUsuario,
          passwordHash,
          rol: 'admin',
          empresaId: empresa.id,
        });
        // Prueba de que aceptó la política y los términos (la ruta ya exigió la aceptación)
        await registrarAutorizacion(cliente, { canal: 'registro_empresa', contexto, usuarioId: usuario.id, empresaId: empresa.id });
        return { empresa, usuario };
      }).catch(traducirDuplicado);

      return {
        mensaje: `Empresa registrada. Tu prueba gratuita de ${DIAS_PRUEBA} días comenzó hoy.`,
        token: tokenDe(usuario),
        usuario: respuestaUsuario(usuario),
        empresa: {
          id: empresa.id,
          nombre: empresa.nombre,
          codigoAcceso: empresa.codigo_acceso,
          enlacePublico: enlacePublico(enlaceBase, empresa.codigo_acceso),
          estadoSuscripcion: empresa.estado_suscripcion,
          trialEndsAt: aIsoEnZona(empresa.trial_ends_at, datosPerfil.zonaHoraria),
          pais: datosPerfil.pais,
          zonaHoraria: datosPerfil.zonaHoraria,
          diasPruebaRestantes: DIAS_PRUEBA,
        },
      };
    },

    // Cuenta y prueba de la autorización juntas: o se guardan las dos, o ninguna
    async registrarCliente(
      { clave, correo, usuario: nombreUsuario, ...datos }: DatosRegistroCliente,
      contexto: ContextoPeticion,
    ) {
      const passwordHash = await cifrarContrasena(clave);
      const usuario = await enTransaccion(pool, async (tx) => {
        const usuario = await repositorio.insertarUsuario(tx, {
          ...datos,
          correo: correo ?? null,
          usuario: nombreUsuario ?? null,
          passwordHash,
          rol: 'cliente',
          empresaId: null,
        });
        await registrarAutorizacion(tx, { canal: 'registro_cliente', contexto, usuarioId: usuario.id });
        return usuario;
      }).catch(traducirDuplicado);
      return {
        mensaje: 'Cuenta creada',
        token: tokenDe(usuario),
        usuario: respuestaUsuario(usuario),
      };
    },

    // Sirve para administradores de empresa y clientes
    async iniciarSesion({ correo, clave }: Credenciales) {
      const usuario = await repositorio.buscarUsuarioPorCorreo(pool, correo);
      const { valida } = await verificarContrasena(clave, usuario?.password_hash);
      if (!usuario || !valida) throw errores.noAutenticado('Correo o contraseña incorrectos');
      return await respuestaLogin(usuario);
    },

    // Cuenta con ese correo o usuario (para el login único):
    // - undefined: no hay cuenta con ese dato (puede ser alguien del personal)
    // - null: la cuenta existe pero la contraseña no coincide
    async verificarCredenciales({ correo, usuario }: { correo?: string; usuario?: string }, clave: string) {
      const cuenta = correo
        ? await repositorio.buscarUsuarioPorCorreo(pool, correo)
        : await repositorio.buscarUsuarioPorNombreDeUsuario(pool, usuario ?? '');
      if (!cuenta) return undefined;
      const { valida } = await verificarContrasena(clave, cuenta.password_hash);
      return valida ? cuenta : null;
    },

    respuestaLogin: (usuario: FilaUsuario) => respuestaLogin(usuario),

    // Cuenta de cliente del token, para reservar con la sesión. null si no hay
    // token o no es de un cliente: la reserva sigue como invitado.
    async clienteDeToken(token: string | undefined): Promise<FilaUsuario | null> {
      const datos = token ? tokens.verificarCuenta(token) : null;
      if (!datos) return null;
      const usuario = await repositorio.buscarUsuarioPorId(pool, datos.usuarioId);
      return usuario?.rol === 'cliente' && usuario.version_sesion === datos.version ? usuario : null;
    },

    // Cuenta (administradora o cliente) del token, si es válido. null si no hay token o no sirve:
    // sirve para endpoints públicos que mejoran con sesión (ej. radicar una PQRS).
    async cuentaDeToken(token: string | undefined): Promise<FilaUsuario | null> {
      const datos = token ? tokens.verificarCuenta(token) : null;
      if (!datos) return null;
      const usuario = await repositorio.buscarUsuarioPorId(pool, datos.usuarioId);
      return usuario && usuario.version_sesion === datos.version ? usuario : null;
    },

    // Convierte un token en la sesión vigente, con rol y empresa leídos de la base
    async validarSesion(token: string | undefined): Promise<SesionCuenta> {
      if (!token) throw errores.noAutenticado('Sesión no válida. Inicia sesión de nuevo.');
      const datos = tokens.verificarCuenta(token);
      if (!datos) throw errores.noAutenticado('Sesión vencida o no válida. Inicia sesión de nuevo.');
      const usuario = await repositorio.buscarUsuarioPorId(pool, datos.usuarioId);
      // Cuenta eliminada, o cambió su contraseña después de iniciar esta sesión
      if (!usuario || usuario.version_sesion !== datos.version) {
        throw errores.noAutenticado('Sesión no válida. Inicia sesión de nuevo.');
      }
      return { usuarioId: usuario.id, rol: usuario.rol, empresaId: usuario.empresa_id };
    },
  };
};

export type ServicioCuentas = ReturnType<typeof crearServicioCuentas>;
