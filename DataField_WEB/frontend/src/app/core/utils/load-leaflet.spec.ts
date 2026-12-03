import { loadLeaflet } from './load-leaflet';

describe('loadLeaflet', () => {
  const map = () => 'mapa';

  it('acepta el módulo con las funciones directas (ng serve)', async () => {
    const L = await loadLeaflet(async () => ({ map }));
    expect(L.map).toBe(map);
  });

  it('acepta el módulo envuelto en default (build de producción)', async () => {
    const L = await loadLeaflet(async () => ({ default: { map } }));
    expect(L.map).toBe(map);
  });
});
