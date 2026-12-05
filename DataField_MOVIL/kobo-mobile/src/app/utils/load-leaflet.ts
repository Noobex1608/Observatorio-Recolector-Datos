import type * as Leaflet from 'leaflet';

/**
 * Carga Leaflet bajo demanda. Leaflet se publica como CommonJS: con `ng serve` el import dinámico trae
 * las funciones directo, pero en el build de producción vienen dentro de `default`
 * (`L.map is not a function`). Se acepta cualquiera de las dos formas.
 */
export async function loadLeaflet(
  importer: () => Promise<unknown> = () => import('leaflet'),
): Promise<typeof Leaflet> {
  const mod = (await importer()) as typeof Leaflet & { default?: typeof Leaflet };
  return typeof mod.map === 'function' ? mod : (mod.default as typeof Leaflet);
}
