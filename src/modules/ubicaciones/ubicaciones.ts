import { Router } from 'express';
import { type Departamento, DEPARTAMENTOS } from './divipola.js';
import { ENTIDADES_VENEZUELA } from './venezuela.js';

// Compara sin tildes, mayúsculas ni espacios de más: "bogotá d.c." = "BOGOTA, D.C."
const normalizar = (texto: string) =>
  texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();

// Cada nombre se busca normalizado; "BOGOTÁ, D.C." también se encuentra como "Bogotá"
const claves = (nombre: string) => {
  const clave = normalizar(nombre);
  return clave.endsWith(' D C') ? [clave, clave.slice(0, -4)] : [clave];
};

// Nombres de uso común que no coinciden con el nombre oficial (código DANE → alias)
const ALIAS_COLOMBIA: Record<string, string[]> = {
  '76': ['VALLE'],
  '88': ['SAN ANDRES', 'SAN ANDRES Y PROVIDENCIA'],
  '13001': ['CARTAGENA'],
  '25843': ['UBATE'],
  '52835': ['TUMACO'],
  '54001': ['CUCUTA'],
  '73443': ['MARIQUITA'],
  '76111': ['BUGA'],
};

// Venezuela (código INE → alias): variantes de escritura cuando la lista oficial usa otro nombre
// (nombres anteriores o sin el prefijo "Autónomo"/"Bolivariano"), el estado Vargas
// (hoy La Guaira) y Caracas, que en el Distrito Capital es el municipio Libertador.
const ALIAS_VENEZUELA: Record<string, string[]> = {
  '24': ['VARGAS'],
  '0101': ['CARACAS'],
  '0201': ['ALTO ORINOCO'],
  '0202': ['ATABAPO'],
  '0203': ['ATURES'],
  '0204': ['AUTANA'],
  '0205': ['MAROA'],
  '0207': ['RIO NEGRO'],
  '0320': ['SIR ARTUR MCGREGOR'],
  '0516': ['ZAMORA'],
  '0705': ['HERES'],
  '0707': ['ANGOSTURA'],
  '0908': ['SAN CARLOS'],
  '1510': ['GUAICAIPURO'],
  '1709': ['PENINSULA DE MACANAO'],
  '2315': ['GUAJIRA'],
};

type Indice = Map<string, { nombre: string; municipios: Map<string, string> }>;

const indexar = (lista: Departamento[], alias: Record<string, string[]>): Indice =>
  new Map(
    lista.flatMap((d) => {
      const municipios = new Map(
        d.municipios.flatMap(([codigo, nombre]) =>
          [...claves(nombre), ...(alias[codigo] ?? [])].map((c) => [c, nombre] as const),
        ),
      );
      return [...claves(d.nombre), ...(alias[d.codigo] ?? [])].map((c) => [c, { nombre: d.nombre, municipios }] as const);
    }),
  );

// Lista pública para que la app ofrezca los departamentos (o estados) y sus municipios
const publica = (lista: Departamento[]) =>
  lista.map((d) => ({
    codigo: d.codigo,
    nombre: d.nombre,
    municipios: d.municipios.map(([codigo, nombre]) => ({ codigo, nombre })),
  }));

// Países con lista oficial: Colombia (DIVIPOLA del DANE) y Venezuela (INE)
const PAISES: Record<string, { indice: Indice; lista: ReturnType<typeof publica> }> = {
  CO: { indice: indexar(DEPARTAMENTOS, ALIAS_COLOMBIA), lista: publica(DEPARTAMENTOS) },
  VE: { indice: indexar(ENTIDADES_VENEZUELA, ALIAS_VENEZUELA), lista: publica(ENTIDADES_VENEZUELA) },
};

const pais = (codigo: string | null | undefined) => PAISES[(codigo ?? '').trim().toUpperCase()];

// ¿Ese país tiene lista oficial? Sin ella, departamento y ciudad se guardan tal cual
export const tieneListaOficial = (codigoPais: string | null | undefined) => pais(codigoPais) !== undefined;

// Nombre oficial del departamento (o estado); undefined si no es de la lista de ese país
export const departamentoOficial = (departamento: string, codigoPais = 'CO') =>
  pais(codigoPais)?.indice.get(normalizar(departamento))?.nombre;

// Nombre oficial del municipio dentro de ese departamento; undefined si no pertenece
export const municipioOficial = (departamento: string, municipio: string, codigoPais = 'CO') =>
  pais(codigoPais)?.indice.get(normalizar(departamento))?.municipios.get(normalizar(municipio));

export const crearRutasUbicaciones = () => {
  const rutas = Router();
  // "?pais=" es opcional: sin él o con CO responde Colombia; con VE, Venezuela; con otro país
  // responde [] (departamento y ciudad se escriben a mano, ver conUbicacionValida).
  rutas.get('/', (req, res) => {
    const codigo = typeof req.query.pais === 'string' ? req.query.pais.trim().toUpperCase() : '';
    res.set('Cache-Control', 'public, max-age=86400').json(pais(codigo || 'CO')?.lista ?? []);
  });
  return rutas;
};
