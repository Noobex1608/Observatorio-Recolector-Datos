import { initialMapView, toLatLng } from './location-picker.component';

describe('Mapa para elegir la ubicación', () => {
  it('acepta coordenadas válidas, también como texto, y descarta las demás', () => {
    expect(toLatLng(-0.95, -80.73)).toEqual({ latitude: -0.95, longitude: -80.73 });
    expect(toLatLng('-0.95', '-80.73')).toEqual({ latitude: -0.95, longitude: -80.73 });
    expect(toLatLng(null, -80)).toBeNull();
    expect(toLatLng('', '')).toBeNull();
    expect(toLatLng(91, 0)).toBeNull();
    expect(toLatLng(0, 181)).toBeNull();
  });

  it('abre en el punto elegido, si no en la referencia, si no en Ecuador', () => {
    const elegido = { latitude: -0.9, longitude: -80.7 };
    const zona = { latitude: -1.05, longitude: -80.45 };
    expect(initialMapView(elegido, zona)).toEqual({ center: elegido, zoom: 17 });
    expect(initialMapView(null, zona)).toEqual({ center: zona, zoom: 15 });
    expect(initialMapView(null, null).zoom).toBe(7);
  });
});
